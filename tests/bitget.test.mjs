// node --experimental-strip-types --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';

registerHooks({
  resolve(name, context, next) {
    if (
      name.startsWith('./') &&
      context.parentURL?.endsWith('.ts') &&
      existsSync(new URL(name + '.ts', context.parentURL))
    )
      return next(name + '.ts', context);
    return next(name, context);
  },
});
const { BitgetClient } = await import('../src/lib/bitgetClient.ts');
const { fetchOrders, fetchLedger, resolveDays, orderTimeLookup, DAY } =
  await import('../src/lib/bitgetHistory.ts');
const symbol = 'NAS100';
const order = (id, side = 'buy', price = 100, qty = 1) => ({
  symbol,
  orderId: String(id),
  price: String(price),
  side,
  status: 'filled',
  qty: String(qty),
});
const opened = order(1);
const closed = order(2, 'sell', 120);
const now = Date.now();
const entry = {
  symbol,
  id: '1',
  orderId: '1',
  openPrice: 101,
  closePrice: 0,
  cashFlow: 0,
  fee: 1,
  swap: 0,
  balanceChange: -1,
  qty: 1,
  ts: now - 120000,
};
const exit = {
  ...entry,
  id: '2',
  orderId: '2',
  closePrice: 119,
  fee: 0,
  swap: -2,
  cashFlow: 18,
  balanceChange: 16,
  ts: now - 60000,
};
const spec = {
  symbol,
  enable: '2',
  commissionType: '1',
  commissionRate: '1',
  contractSize: '1',
};

async function simulate(orders, ledger = [], positions = [], options = {}) {
  const client = new BitgetClient(async () => ({ demo: true }));
  const paths = [];
  client.request = async (_, path, { query }) => {
    paths.push(path);
    if (path.endsWith('instruments')) return [spec];
    if (path.endsWith('current-positions')) return positions;
    if (path.endsWith('financial-records'))
      return typeof ledger === 'function' ? ledger(query) : ledger;
    assert.ok(path.endsWith('history-order'));
    return {
      list: orders.filter(
        (o) =>
          !o.time || (o.time >= query.startTime && o.time <= query.endTime),
      ),
    };
  };
  const result = await client.syncTrades(options);
  assert.deepEqual(result.diagnostics.errors, []);
  return { ...result, requests: paths.length };
}

test('50 条整页继续读取，按字符串编号去重，不接受循环页', async () => {
  const first = Array.from({ length: 50 }, (_, i) => order(100 - i));
  const orders = await fetchOrders(
    async (_, q) => {
      if (!q.cursor) return { list: first };
      assert.equal(q.cursor, '51');
      return { list: [order(51), order(50)] };
    },
    symbol,
    now - DAY,
    now,
  );
  assert.equal(orders.length, 51);
  await assert.rejects(
    fetchOrders(async () => ({ list: first }), symbol, now - DAY, now),
    /重复/,
  );
});
test('流水分页保留长编号，区间跨 30 天无缝衔接', async () => {
  const rows = Array.from({ length: 50 }, (_, i) => ({
    ...entry,
    id: String(1912345678900000088n - BigInt(i)),
  }));
  let calls = 0;
  const data = await fetchLedger(
    async (_, q) => {
      calls++;
      if (q.endTime === now - 30 * DAY - 1) return [exit];
      if (!q.cursor) return rows;
      assert.equal(q.cursor, rows.at(-1).id);
      return [];
    },
    now - 31 * DAY,
    now,
  );
  assert.equal(calls, 3);
  assert.equal(data.get(symbol).length, 51);
});
test('开仓费用和平仓掉期仅计算一次，直接采用流水价格和流水时刻', async () => {
  const { items, requests } = await simulate([closed, opened], [entry, exit]);
  assert.equal(requests, 4);
  assert.equal(items[0].profit, 15);
  assert.equal(items[0].fee, 1);
  assert.equal(items[0].settlement.gross, 18);
  assert.equal(items[0].entryPrice, 101);
  assert.equal(items[0].exitPrice, 119);
  assert.equal(items[0].exitTime, exit.ts);
  assert.equal(items[0].entrySource, 'ledger');
});
test('空流水按开仓价计费，今天的多笔订单只补查一次，已有日期不再查', async () => {
  const { items, requests } = await simulate([closed, opened]);
  assert.equal(requests, 5);
  assert.equal(items[0].profit, 19);
  assert.equal(items[0].exitSource, 'day');
  const time = { source: 'day', time: items[0].exitTime };
  const knownTimes = new Map([
    [
      symbol,
      new Map([
        ['1', time],
        ['2', time],
      ]),
    ],
  ]);
  assert.equal(
    (await simulate([closed, opened], [], [], { knownTimes })).requests,
    5,
  );
});
test('不同本地交易日按自然日分开，跨月不把时间猜为分钟', async () => {
  const end = +new Date(2026, 3, 1, 9),
    start = +new Date(2026, 2, 2, 9);
  const points = [
    start,
    +new Date(2026, 2, 8, 3),
    +new Date(2026, 2, 30, 9),
    end,
  ];
  const times = new Map();
  await resolveDays(
    async (_, q) => ({
      list: points
        .filter((t) => t >= q.startTime && t <= q.endTime)
        .map((t) => order(t)),
    }),
    symbol,
    start,
    end,
    points.map(String),
    times,
  );
  for (const t of points)
    assert.equal(times.get(String(t)).time, new Date(t).setHours(0, 0, 0, 0));
});
test('只有日期的委托按时间区间定位至一秒左右，相同查询复用结果', async () => {
  const day = +new Date(2026, 11, 22);
  const now = day + 20 * 3600000;
  const stamp = day + 15 * 3600000 + 601234;
  let requests = 0;
  const lookup = orderTimeLookup(async (_, q) => {
    requests++;
    return {
      list: stamp >= q.startTime && stamp <= q.endTime ? [opened, closed] : [],
    };
  }, now);
  const first = await lookup(symbol, opened.orderId, day);
  assert.equal(first, Math.floor(stamp / 1000) * 1000);
  const count = requests;
  assert.equal(await lookup(symbol, closed.orderId, day), first);
  assert.equal(requests, count);
  assert.equal(await lookup(symbol, 'not-found', day), undefined);
  assert.equal(
    await orderTimeLookup(async () => [opened], now)(
      symbol,
      opened.orderId,
      day,
    ),
    undefined,
  );
});
test('委托定位以整秒分界，整秒成交、秒末成交和当天最后一秒不串秒', async () => {
  const day = +new Date(2026, 11, 22);
  const stamps = [
    '00:00:00.000',
    '22:58:07.000',
    '23:06:15.999',
    '23:59:59.999',
  ].map((t) => +new Date('2026-12-22T' + t));
  const lookup = orderTimeLookup(
    async (_, q) =>
      stamps.flatMap((ts, i) =>
        ts >= q.startTime && ts <= q.endTime ? [order(i + 1)] : [],
      ),
    day + DAY,
  );
  for (const [i, ts] of stamps.entries()) {
    assert.equal(
      await lookup(symbol, String(i + 1), day),
      Math.floor(ts / 1000) * 1000,
    );
  }
});
test('未核对的金额仍只显示正负号，缺少可统计金额时显示空值', async () => {
  const { profitTotal, stats } = await import('../src/lib/journal.ts');
  const trade = {
    source: 'bitget',
    status: 'closed',
    entryDate: '2026-12-22',
    exitDate: '2026-12-22',
  };
  assert.equal(profitTotal(stats([{ ...trade, profit: 5 }])), '+$5.00');
  assert.equal(profitTotal(stats([{ ...trade, profit: -5 }])), '−$5.00');
  assert.equal(profitTotal(stats([{ ...trade, profit: 0 }])), '$0.00');
  assert.equal(
    profitTotal(stats([{ ...trade, profit: 5, bitget: { ambiguous: true } }])),
    '+$5.00',
  );
  assert.equal(profitTotal(stats([{ ...trade, profit: null }])), '—');
});
test('部分平仓分摊手续费，剩余持仓使用持仓均价', async () => {
  const { items } = await simulate(
    [order(1, 'buy', 100, 2), closed],
    [{ ...entry, qty: 2 }, exit],
    [{ symbol, positionId: '1', side: 'buy', qty: 1, openPrice: '101' }],
  );
  assert.equal(items.find((t) => t.status === 'closed').profit, 15.5);
  assert.equal(items.find((t) => t.status === 'open').quantity, 1);
});
test('一次平掉两批开仓，只生成一笔交易，结算金额只记一次', async () => {
  const { items } = await simulate(
    [opened, order(2), order(3, 'sell', 110, 2)],
    [{ ...exit, orderId: '3', qty: 2 }],
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].profit, 16);
  assert.equal(items[0].quantity, 2);
  assert.deepEqual(items[0].entryOrderIds, ['1', '2']);
  assert.equal(items[0].settlement.allocated, false);
});
test('取消后阻止发起下一次请求', async () => {
  const task = new AbortController();
  await assert.rejects(
    simulate([opened, closed], [], [], {
      signal: task.signal,
      onProgress: () => task.abort(),
    }),
    /取消/,
  );
});
test('只有平仓流水时不重复扣估算费，零盈亏有效', async () => {
  const { items } = await simulate(
    [opened, closed],
    [{ ...exit, balanceChange: 0, cashFlow: 2 }],
  );
  assert.equal(items[0].profit, 0);
  assert.equal(items[0].settlement.entryMatched, false);
});
test('接口返回数字型长订单号时，保留每一位并匹配历史委托', async (t) => {
  const { httpGetJson } = await import('../src/lib/http.ts');
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(
        '{"data":[{"id":123456789123456789,"orderId":111111111111111112}]}',
      ),
  );
  const result = await httpGetJson(
    'https://example.test/api/v3/cfd/account/financial-records',
    {},
  );
  assert.equal(result.data.data[0].orderId, '111111111111111112');
  assert.equal(result.data.data[0].id, '123456789123456789');
});
test('可选本地历史响应回放', { skip: !process.env.BITGET_REPLAY }, async () => {
  const lines = readFileSync(process.env.BITGET_REPLAY, 'utf8').split('\n');
  const { items, query } = JSON.parse(
    JSON.parse(lines.find((l) => l.includes('cumExecQty'))).response_body,
  );
  assert.ok(items.length > 0);
  const orders = items.map((o) => ({ ...o, time: query.endTime }));
  const loggedSpec = lines
    .filter((l) => l.includes('commissionType'))
    .map((l) => {
      try {
        return JSON.parse(JSON.parse(l).response_body).items?.find(
          (t) => t.symbol === symbol,
        );
      } catch {
        return null;
      }
    })
    .find(Boolean);
  assert.ok(loggedSpec);
  const original = { ...spec };
  Object.assign(spec, loggedSpec);
  // 该日志只有委托，最后一笔买入没有对应卖出。补上模拟持仓快照以校验剩余数量。
  const latest = orders[0];
  const snapshot = [
    {
      positionId: latest.orderId,
      symbol,
      side: latest.side,
      qty: latest.qty,
      openPrice: latest.price,
    },
  ];
  const result = await simulate(orders, [], snapshot);
  Object.assign(spec, original);
  console.log({
    orders: items.length,
    totalRequests: result.requests,
    pairs: result.items.length,
  });
  assert.equal(result.diagnostics.totalOrders, items.length);
  assert.equal(result.items.filter((t) => t.status === 'closed').length, 7);
  assert.equal(result.items.filter((t) => t.status === 'open').length, 1);
  const example = result.items.find((t) => t.entryPrice === 27178.88);
  assert.equal(example.gross, 227.8);
  assert.equal(example.profit, 197.8);
  assert.ok(
    result.items.every(
      (t) =>
        (t.status === 'open' || t.exitSource === 'day') &&
        Number.isFinite(t.profit),
    ),
  );
});

const { mergeBitget, mergeGate, buildBitgetSyncPlan } =
  await import('../src/lib/syncRecords.ts');
const { excludeTrades } = await import('../src/lib/tradeExclusions.ts');
const manual = {
  id: 'manual',
  source: 'manual',
  symbol: 'OTHER',
  status: 'closed',
  profit: 5,
};
const gateItem = {
  id: '1',
  contract: 'GOLD',
  side: 'buy',
  amount: 1,
  entryPrice: 150,
  exitPrice: 140,
  isClosed: true,
  closePnl: -10,
  createTime: now / 1000 - 50,
  finishTime: now / 1000,
};
test('并行同步按最新数据合并，保留所有来源、复盘和用户标签，重复导入无需写入', async () => {
  const { items } = await simulate([opened, closed], [entry, exit]);
  const gate = mergeGate([manual], [gateItem]).next;
  const notes = { strategy: '突破', exitNotes: '保持计划', tags: ['自选'] };
  const trades = mergeBitget(gate, items).next.map((t) =>
    t.source === 'manual'
      ? t
      : { ...t, ...notes, tags: [...notes.tags, ...t.tags] },
  );
  const refreshed = mergeGate(trades, [{ ...gateItem, closePnl: -12 }]);
  assert.equal(refreshed.updated, 1);
  const again = mergeBitget(refreshed.next, items);
  assert.equal(again.created + again.updated, 0);
  assert.equal(
    mergeGate(again.next, [{ ...gateItem, closePnl: -12 }]).updated,
    0,
  );
  assert.equal(again.next.length, 3);
  for (const t of again.next.filter((t) => t.source !== 'manual')) {
    assert.equal(t.exitNotes, notes.exitNotes);
    assert.ok(t.tags.includes('自选'));
  }
  assert.deepEqual(
    again.next.map((t) => t.profit),
    [5, -12, 15],
  );
  assert.equal(
    buildBitgetSyncPlan(again.next, { mode: 'incremental' }).params.symbols,
    symbol,
  );
});
test('原有持仓变成平仓时沿用本机 ID，且不会误删未返回的 Gate 历史', async () => {
  const pos = { symbol, positionId: '1', side: 'buy', qty: 1, openPrice: 100 };
  const openTrades = (await simulate([opened], [], [pos])).items;
  const local = mergeBitget([], openTrades).next;
  local[0].setupNotes = '拉取期间写入';
  const { items } = await simulate([opened, closed]);
  const result = mergeBitget(local, items);
  assert.equal(result.next.length, 1);
  assert.equal(result.next[0].id, local[0].id);
  assert.equal(result.next[0].setupNotes, '拉取期间写入');
  assert.equal(result.next[0].status, 'closed');
  assert.equal(mergeBitget(result.next, items).next.length, 1);
  const gate = mergeGate(result.next, [gateItem]).next;
  assert.deepEqual(mergeGate(gate, []).next, gate);
});

test('删除 Bitget 分笔后跳过原平仓号，保留同仓后续平仓与其他来源', async () => {
  const position = {
    symbol,
    positionId: '1',
    side: 'buy',
    qty: 1,
    openPrice: 100,
  };
  const fills = (
    await simulate([order(1, 'buy', 100, 2), closed, order(3, 'sell', 121)])
  ).items;
  const trades = mergeBitget([manual], fills).next;
  const deleted = trades.find((t) => t.sourceOrderId === 'NAS100_2_0');
  const sibling = {
    ...deleted,
    id: 'legacy',
    sourceOrderId: 'NAS100_2_1',
    tags: [],
  };
  const remaining = (
    await simulate([order(1, 'buy', 100, 2), closed], [], [position])
  ).items;
  const open = mergeBitget(
    [],
    remaining.filter((t) => t.status === 'open'),
  ).next[0];
  const result = excludeTrades(
    [...trades, sibling, open],
    [sibling, open],
    new Set(),
  );
  assert.ok(!result.items.includes(sibling) && !result.items.includes(deleted));
  const { created, updated, next } = mergeBitget(
    result.items,
    fills,
    result.excluded,
  );
  assert.equal(created + updated, 0);
  assert.deepEqual(
    next.map((t) => t.sourceOrderId),
    [undefined, 'NAS100_3_0'],
  );
  assert.equal(mergeBitget(next, remaining, result.excluded).created, 0);
  assert.equal(mergeGate(next, [gateItem], result.excluded).created, 1);
});

test('删除 Gate 持仓后跳过同仓位的历史记录，新仓位仍会同步', () => {
  const openedGate = { ...gateItem, isClosed: false };
  const original = mergeGate([manual], [openedGate]).next;
  const result = excludeTrades(original, [original[1]], new Set());
  const again = mergeGate(
    result.items,
    [gateItem, { ...gateItem, id: '2' }],
    result.excluded,
  );
  assert.equal(again.created, 1);
  assert.deepEqual(
    again.next.map((t) => t.id),
    ['manual', 'gate_2'],
  );
});

const { ordered, stats, estimated } = await import('../src/lib/journal.ts');
const { header, reconcile } = await import('../src/lib/bitgetStatement.ts');

test('按相同订单号更新时刻，缺少流水时保留之前的净盈亏', async () => {
  const settled = (await simulate([opened, closed], [entry, exit])).items[0];
  const local = mergeBitget([], [settled]).next;
  const incoming = {
    ...settled,
    entryTime: entry.ts + 1000,
    entrySource: 'execution',
    exitSource: 'day',
    exitTime: new Date(exit.ts).setHours(0, 0, 0, 0),
    profit: 30,
    settlement: undefined,
  };
  const { next, protectedCount } = mergeBitget(local, [incoming]);
  assert.equal(protectedCount, 1);
  assert.equal(next[0].entryDate, new Date(incoming.entryTime).toISOString());
  assert.equal(next[0].exitDate, local[0].exitDate);
  assert.equal(next[0].profit, local[0].profit);
  const mismatch = mergeBitget(local, [
    { ...incoming, entryOrderIds: ['999'] },
  ]);
  assert.equal(mismatch.next[0].entryDate, local[0].entryDate);
});

test('同日按精确平仓时间倒序，仅有日期按长平仓单号倒序，不受增量写入先后影响', () => {
  const row = (id, date = '2026-12-21') => ({
    source: 'bitget',
    sourceOrderId: 'NAS100_' + id + '_0',
    status: 'closed',
    exitDate: date,
    id,
  });
  const input = [
    row('99999999999999999'),
    row('9'),
    row('100000000000000000'),
    row('2', '2026-12-21T10:14:56'),
    row('3', '2026-12-21T10:00:07'),
    row('123', '2026-12-20'),
  ];
  assert.deepEqual(
    ordered(input).map((t) => t.id),
    ['2', '3', '100000000000000000', '99999999999999999', '9', '123'],
  );
});
test('已有委托但流水为空时只补查一次 TRADE，分次成交按金额汇总，按数量加权算价', async () => {
  const first = {
    ...exit,
    qty: 0.5,
    closePrice: 118,
    cashFlow: 8.5,
    balanceChange: 7.5,
    swap: -1,
    ts: exit.ts - 1000,
  };
  const second = {
    ...first,
    id: '3',
    closePrice: 120,
    cashFlow: 9.5,
    balanceChange: 8.5,
    ts: exit.ts,
  };
  const { items, requests } = await simulate(
    [opened, closed],
    (q) => (q.type === 'TRADE' ? [entry, first, second] : []),
    [],
    { knownTimes: new Map([[symbol, new Map()]]) },
  );
  assert.equal(requests, 5);
  assert.equal(items[0].profit, 15);
  assert.equal(items[0].exitTime, exit.ts);
  assert.equal(items[0].exitPrice, 119);
  assert.equal(items[0].fee, 1);
  assert.equal(estimated(mergeBitget([], items).next[0]), false);
});
test('完整流水优先，没有流水时优先采用可用的成交均价并标记为估算', async () => {
  const orders = [
    { ...opened, avgPrice: '101' },
    { ...closed, execPrice: '125' },
  ];
  const estimate = await simulate(orders);
  assert.equal(estimate.items[0].exitPrice, 125);
  const list = mergeBitget([], estimate.items).next;
  assert.equal(stats(list).estimates, 1);
  const actual = await simulate(orders, [entry, exit]);
  assert.equal(actual.items[0].exitPrice, 119);
  assert.equal(stats(mergeBitget(list, actual.items).next).estimates, 0);
});
test('同一开仓只能唯一核对，扣费一次，保留原复盘与精确平仓时间', async () => {
  const { items } = await simulate([opened, closed]);
  const old = mergeBitget([], items).next[0];
  old.exitNotes = '复盘';
  old.exitDate = '2026-12-21';
  const line =
    'NAS100,1,做多,1,2026-12-21 10:14:10,2026-12-21 10:14:56,100,112.64,12.64,-3,0,9.64';
  const csv = header + '\n' + line;
  const t = reconcile([old], csv).updates.get(old.id);
  assert.equal(t.profit, 9.64);
  assert.equal(t.fees, 3);
  assert.equal(new Date(t.exitDate).getSeconds(), 56);
  assert.equal(estimated(t), false);
  assert.equal(t.exitNotes, '复盘');
  assert.equal(mergeBitget([t], items).next[0], t);
  assert.equal(reconcile([t], csv).updates.size, 0);
  assert.equal(reconcile([old, old], csv).updates.size, 0);
  assert.equal(reconcile([old], csv.replace('做多', '做空')).updates.size, 0);
  assert.throws(() => reconcile([old], csv.replace('9.64', '8.64')), /净盈亏/);
  assert.throws(() => reconcile([old], csv + '\n' + line), /重复/);
});
test('增量计划回查最近一周未核对的记录，包含跨日入场', () => {
  const row = (days) => ({
    source: 'bitget',
    status: 'closed',
    symbol,
    entryDate: new Date(now - (days + 1) * DAY).toISOString(),
    exitDate: new Date(now - days * DAY).toISOString(),
  });
  const plan = buildBitgetSyncPlan([row(0), row(4), row(22)], {
    mode: 'incremental',
  });
  assert.ok(plan.startTime <= now - 5 * DAY && plan.startTime > now - 7 * DAY);
});

// 模拟从跨日空单的买入平仓开始查询，旧 FIFO 会把所有后续数量错开 1 手。
const overnight = [
  order(2217119, 'sell', 27594.87),
  order(2217300, 'buy', 27690.83),
  order(2220324, 'sell', 27789.92, 10),
  order(2220450, 'buy', 27805.38, 10),
  order(2221663, 'sell', 27750.37, 10),
  order(2221700, 'buy', 27739.59, 10),
  order(2236206, 'buy', 27821.13, 10),
  order(2236453, 'sell', 27810.27, 10),
  order(2237422, 'buy', 27881.63, 10),
  order(2237457, 'sell', 27895.22, 10),
].map((o, i) => ({
  ...o,
  time: now - (i === 0 ? 3 : i < 6 ? 2 : 0) * DAY - 100000 + i * 1000,
}));
test('跨夜漏掉首笔空单开仓时补查，修复旧版 8 笔错配，重启再同步不新增', async () => {
  const previous = [
    [2236206, 2237457, 0, 1, 71.09],
    [2237422, 2237457, 1, 9, 95.31],
    [2221700, 2236453, 0, 1, 67.68],
    [2236206, 2236453, 1, 9, -124.74],
    [2221663, 2221700, 0, 9, 70.02],
    [2220450, 2221663, 0, 1, -58.01],
    [2220324, 2220450, 0, 9, -166.14],
    [2217300, 2220324, 0, 1, 96.09],
  ].map(([a, b, index, quantity, profit]) => {
    const key = symbol + '_' + b + '_' + index;
    return {
      id: 'bitget_' + key,
      source: 'bitget',
      symbol,
      sourceOrderId: key,
      quantity,
      profit,
      status: 'closed',
      tags: ['bitget-entry-' + a, 'bitget-exit-' + b, '原有标签'],
      exitNotes: '笔记' + a + '-' + b,
      entryDate: new Date(
        overnight.find((o) => o.orderId === String(a)).time,
      ).toISOString(),
      exitDate: new Date(
        overnight.find((o) => o.orderId === String(b)).time,
      ).toISOString(),
    };
  });
  assert.equal(stats(previous).sum, 51.3);
  const original = { ...spec };
  Object.assign(spec, { commissionType: '0', commissionRate: '3' });
  try {
    const { items } = await simulate([...overnight].reverse(), [], [], {
      startTime: now - 2.5 * DAY,
    });
    assert.deepEqual(
      items.map((t) => [
        t.entryOrderIds[0],
        t.exitOrderId,
        t.quantity,
        t.direction,
        t.profit,
      ]),
      [
        ['2237422', '2237457', 10, 'long', 105.9],
        ['2236206', '2236453', 10, 'long', -138.6],
        ['2221663', '2221700', 10, 'short', 77.8],
        ['2220324', '2220450', 10, 'short', -184.6],
        ['2217119', '2217300', 1, 'short', -98.96],
      ],
    );
    const gate = mergeGate([manual], [gateItem]).next;
    const { next } = mergeBitget([...previous, ...gate], items);
    const rows = next.filter((t) => t.source === 'bitget');
    assert.equal(rows.length, 5);
    assert.equal(stats(rows).sum, -238.46);
    assert.deepEqual(
      next.filter((t) => t.source !== 'bitget'),
      gate,
    );
    for (const t of previous)
      assert.ok(
        rows.some(
          (r) =>
            r.exitNotes.includes(t.exitNotes) && r.tags.includes('原有标签'),
        ),
      );
    const plan = buildBitgetSyncPlan(next, { mode: 'incremental' });
    const again = await simulate(overnight, [], [], plan.params);
    const repeat = mergeBitget(next, again.items);
    assert.deepEqual(repeat.next, next);
    assert.equal(repeat.created + repeat.updated, 0);
  } finally {
    Object.assign(spec, original);
  }
});
test('补查仍不完整时跳过品种，不拿孤立的平仓推算多空', async () => {
  const client = new BitgetClient(async () => ({ demo: true }));
  client.request = async (_, path, { query }) => {
    if (path.endsWith('instruments')) return [spec];
    if (path.endsWith('history-order'))
      return {
        list: overnight
          .slice(1)
          .filter((o) => o.time >= query.startTime && o.time <= query.endTime),
      };
    return [];
  };
  const result = await client.syncTrades({ startTime: now - 2.5 * DAY });
  assert.deepEqual(result.items, []);
  assert.match(result.diagnostics.errors[0].message, /不完整/);
  assert.deepEqual(mergeBitget([manual], result.items).next, [manual]);
});
test('加仓后合并平仓计入两批开仓费用，保留多笔独立平仓和非整数手数', async () => {
  const entries = [
    { ...entry, qty: 0.25, balanceChange: -1 },
    { ...entry, id: '12', orderId: '2', qty: 0.75, balanceChange: -2 },
  ];
  const result = await simulate(
    [
      order(1, 'buy', 101, 0.25),
      order(2, 'buy', 101, 0.75),
      order(3, 'sell', 119, 1),
    ],
    [...entries, { ...exit, orderId: '3', id: '13' }],
  );
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].profit, 13);
  assert.equal(result.items[0].fee, 3);
  assert.equal(result.items[0].settlement.entryMatched, true);
  const partial = await simulate([
    order(1, 'sell', 120, 1),
    order(2, 'buy', 100, 0.25),
    order(3, 'buy', 90, 0.75),
  ]);
  assert.equal(partial.items.length, 2);
  assert.ok(partial.items.every((t) => t.direction === 'short'));
  assert.equal(mergeBitget([], partial.items).next.length, 2);
  const weighted = await simulate([
    order(1, 'sell', 120, 1),
    order(2, 'sell', 100, 3),
    order(3, 'buy', 90, 4),
  ]);
  assert.equal(weighted.items[0].entryPrice, 105);
  assert.equal(weighted.items[0].quantity, 4);
});

test('跨日分批平仓补查时，之前已完成的平仓不重复导入，剩余持仓不被冲掉', async () => {
  const trades = [
    { ...order(1, 'sell', 112, 10), time: now - 3 * DAY },
    { ...order(2, 'buy', 104, 3), time: now - 2 * DAY },
    { ...order(3, 'buy', 103, 5), time: now - 10000 },
  ];
  const { items } = await simulate(
    trades,
    [],
    [{ symbol, positionId: '1', side: 'sell', qty: '2', openPrice: '112' }],
    { startTime: now - DAY },
  );
  assert.equal(items.length, 2);
  const [t] = items.filter((t) => t.status === 'closed');
  assert.equal(t.exitOrderId, '3');
  assert.equal(t.quantity, 5);
  assert.equal(t.direction, 'short');
  assert.equal(items.find((t) => t.status === 'open').quantity, 2);
});
test('两笔持仓合并平仓，迁移两笔持仓笔记并保留单一平仓记录', async () => {
  const orders = [opened, order(2, 'buy', 110)];
  const pos = orders.map((o) => ({
    symbol,
    positionId: o.orderId,
    side: 'buy',
    qty: '1',
    openPrice: o.price,
  }));
  const local = mergeBitget([], (await simulate(orders, [], pos)).items).next;
  local.forEach((t, i) => (t.setupNotes = '计划' + i));
  const { items } = await simulate([...orders, order(3, 'sell', 130, 2)]);
  const merged = mergeBitget(local, items).next;
  assert.equal(merged.length, 1);
  assert.ok(
    merged[0].setupNotes.includes('计划0') &&
      merged[0].setupNotes.includes('计划1'),
  );
  assert.equal(merged[0].entryPrice, 105);
  assert.deepEqual(mergeBitget(merged, items).next, merged);
});

const { tradeTimes, orderTimeTargets } =
  await import('../src/lib/tradeTimes.ts');
const { inferredEntry, hasTradeProfit } = await import('../src/lib/journal.ts');
const dayTrade = {
  source: 'bitget',
  status: 'closed',
  symbol,
  tags: ['bitget-entry-1+3', 'bitget-exit-2'],
  entryDate: '2026-12-21',
  exitDate: '2026-12-21',
  bitget: { entrySource: 'day', exitSource: 'day' },
};
const atLocal = (time) => +new Date('2026-12-21T' + time);
const cached = {
  NAS100: {
    1: atLocal('10:14:10'),
    2: atLocal('10:14:56'),
    3: atLocal('10:14:30'),
  },
};

test('旧缓存按品种、委托号和本地日期复用，合并开仓取第一笔，缺失时不补零点', () => {
  const display = tradeTimes(dayTrade, cached);
  assert.equal(display.entry.short, '约10:14:10');
  assert.equal(display.exit.short, '约10:14:56');
  assert.equal(display.elapsed, '约46秒');
  assert.equal(
    tradeTimes({ ...dayTrade, symbol: 'OTHER' }, cached).entry.short,
    '—',
  );
  const stale = tradeTimes({ ...dayTrade, entryDate: '2026-12-20' }, cached);
  assert.equal(stale.entry.full, '2026-12-20 · 仅日期');
  assert.equal(stale.elapsed, '—');
  assert.equal(dayTrade.exitDate, '2026-12-21');
  const plan = buildBitgetSyncPlan([{ ...dayTrade, bitget: undefined }], {
    mode: 'incremental',
  });
  assert.equal(plan.params.knownTimes.get(symbol).get('1').source, 'day');
});

test('核对表的下单时间只用于估算，跨午夜正确计时，成交时间优先', () => {
  const checked = {
    ...dayTrade,
    entryDate: '2026-12-18',
    exitDate: '2026-12-19T00:29:51',
    bitget: {
      entrySource: 'day',
      exitSource: 'statement',
      statement: { orderDate: '2026-12-18T23:56:51' },
    },
  };
  const display = tradeTimes(checked);
  assert.equal(display.entry.short, '约23:56:51');
  assert.equal(display.exit.short, '00:29:51');
  assert.equal(display.elapsed, '约33分');
  assert.match(display.note, /下单时间/);
  const precise = tradeTimes(
    {
      ...checked,
      entryDate: '2026-12-18T23:56:54',
      bitget: { ...checked.bitget, entrySource: 'execution' },
    },
    cached,
  );
  assert.equal(precise.elapsed, '32分57秒');
  assert.equal(precise.entry.short, '23:56:54');
});

test('旧估算、资金流水、未平仓、异常顺序和秒级交易', () => {
  const t = {
    ...dayTrade,
    entryDate: '2026-12-21T10:14:10',
    exitDate: '2026-12-21T10:14:56',
    bitget: { entrySource: 'approximate', exitSource: 'ledger' },
  };
  assert.equal(tradeTimes(t).entry.short, '约10:14:10');
  assert.match(tradeTimes(t).exit.full, /流水/);
  assert.equal(
    tradeTimes({ ...t, status: 'open', exitDate: '' }, {}, atLocal('10:15:16'))
      .elapsed,
    '约1分6秒',
  );
  assert.equal(
    tradeTimes({ ...t, exitDate: '2026-12-21T10:14:00' }).elapsed,
    '—',
  );
  assert.equal(
    tradeTimes({ ...t, source: 'manual', bitget: undefined }).elapsed,
    '46秒',
  );
  assert.equal(
    tradeTimes({ ...t, source: 'gate', bitget: undefined }).entry.short,
    '10:14:10',
  );
});

const { autoInterval, chartWindow, loadCandles, reviewStats, minute } =
  await import('../src/lib/tradeChart.ts');

test('CFD 历史行情使用独立只读接口，跨日分页按毫秒排序，去重并排除异常价格', async () => {
  const client = new BitgetClient(async () => ({ demo: true }));
  const from = atLocal('00:00:00') - minute;
  const requests = [];
  client.request = async (method, path, { query }) => {
    assert.equal(method, 'GET');
    assert.equal(path, '/api/v3/cfd/market/history-candlestick');
    assert.equal(query.symbol, symbol);
    assert.equal(query.side, 'buy');
    assert.equal(query.interval, '1m');
    assert.equal(query.limit, 100);
    assert.ok(query.endTime - query.startTime <= 90 * minute);
    requests.push(query);
    const a = [String(from), '100', '104', '99', '103'];
    return [
      a,
      [from + minute, 101, 100, 99, 101],
      [from - minute, 'bad', 2, 0, 1],
      a,
      [from - 2 * minute, 100, 100, 100, 100],
      [from + 33 * minute, 107, 109, 106, 107],
    ];
  };
  const signal = new AbortController().signal;
  const bars = await loadCandles(
    (q) => client.getCandles(q, signal),
    { symbol, side: 'buy', interval: '1m' },
    from + 500,
    from + 33 * minute,
    from + DAY,
  );
  assert.equal(requests.length, 2);
  assert.equal(requests[0].endTime, requests[1].startTime);
  assert.deepEqual(
    bars.map((b) => b.time),
    [from - 2 * minute, from, from + 33 * minute],
  );
  assert.equal(bars[1].close, 103);
  assert.equal(autoInterval(46 * 1000), '1m');
  assert.equal(autoInterval(80 * minute), '1m');
  assert.equal(autoInterval(80 * minute + 1), '5m');
  assert.equal(autoInterval(400 * minute), '5m');
  assert.equal(autoInterval(400 * minute + 1), '15m');
  assert.equal(autoInterval(NaN), undefined);
});
test('长持仓可手选 1m，首尾包含入场和平仓，分段连续且每次只请求当前段', async () => {
  const entry = atLocal('10:14:10'),
    end = atLocal('13:00:00');
  assert.equal(autoInterval(end - entry), '5m');
  assert.equal(chartWindow('1m', entry, entry + 80 * minute).count, 1);
  assert.equal(chartWindow('1m', entry, entry + 80 * minute + 1).count, 2);
  const last = chartWindow('1m', entry, end, Infinity);
  assert.equal(last.count, 3);
  assert.equal(last.index, 2);
  const requests = [];
  const query = async (q) => {
    requests.push(q);
    assert.equal(q.interval, '1m');
    const rows = [];
    for (let time = q.startTime + 1; time <= q.endTime; time += minute)
      rows.push([time, 100, 110, 90, 102]);
    return rows;
  };
  const market = { symbol, interval: '1m', side: 'sell' };
  const recent = await loadCandles(query, market, entry, end, end, last.index);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].endTime, end);
  assert.equal(recent[0].time, last.start);
  assert.equal(recent.at(-1).time, end);
  const start = await loadCandles(query, market, entry, end, end, 0);
  const middle = await loadCandles(query, market, entry, end, end, 1);
  assert.equal(start.at(-1).time + minute, middle[0].time);
  assert.equal(middle.at(-1).time + minute, recent[0].time);
  const stats = reviewStats(start, '1m', entry, end, 100, false);
  assert.equal(stats.first, 60);
  assert.equal(stats.last, -1);
  assert.equal(stats.excursion, undefined);
  const closed = await loadCandles(
    query,
    market,
    entry,
    end,
    end + DAY,
    last.index,
  );
  assert.equal(closed.at(-1).time, end + 20 * minute);
  assert.equal(
    reviewStats(closed, '1m', entry, end, 100, false).last,
    recent.length - 1,
  );
});
test('5m 跨页聚合 1m，按整五分钟定位，缺失分钟留空，当前柱只取已到时间', async () => {
  const start = atLocal('10:10:00');
  const now = start + 12 * minute + 1000;
  const requests = [];
  const bars = await loadCandles(
    async (q) => {
      assert.equal(q.interval, '1m');
      assert.equal(q.side, 'sell');
      assert.ok(q.endTime - q.startTime <= 100 * minute);
      assert.ok(q.endTime <= now);
      requests.push(q);
      const rows = [];
      for (let t = q.startTime + 1; t <= q.endTime; t += minute) {
        const i = (t - start) / minute;
        if (i === 7) continue;
        const v = 1000 + i;
        rows.push([
          t,
          v,
          v + (i === 2 ? 20 : 2),
          v - (i === 3 ? 30 : 1),
          v + 1,
        ]);
      }
      return rows.reverse();
    },
    { symbol, side: 'sell', interval: '5m' },
    start + 4 * minute + 1000,
    start + 11 * minute,
    now,
  );
  assert.ok(requests.length > 1);
  assert.deepEqual(bars[17], {
    time: start - 95 * minute,
    open: 905,
    high: 911,
    low: 904,
    close: 910,
  });
  assert.deepEqual(bars.slice(-2), [
    { time: start, open: 1000, high: 1022, low: 973, close: 1005 },
    {
      time: start + 10 * minute,
      open: 1010,
      high: 1014,
      low: 1009,
      close: 1013,
    },
  ]);
  const review = reviewStats(
    bars,
    '5m',
    start + 4 * minute,
    start + 11 * minute,
    1000,
    false,
  );
  assert.equal(review.first, 36);
  assert.equal(review.last, 37);
  assert.equal(review.before.change, 60);
  assert.equal(review.excursion, undefined);
});

test('同一分钟进出、多空对称、前一小时不含入场柱、行情缺口不推断', () => {
  const t = atLocal('10:14:00');
  const bars = Array.from({ length: 63 }, (_, i) => ({
    time: t + (i - 60) * minute,
    open: 98,
    high: 110,
    low: 90,
    close: 101,
  }));
  bars[60].high = 123;
  bars[60].low = 93;
  const statsFor = (data, end, short = false) =>
    reviewStats(data, '1m', t + 10000, end, 100, short);
  const long = statsFor(bars, t + 56000);
  assert.equal(long.first, 60);
  assert.equal(long.last, 60);
  assert.deepEqual(long.excursion, { mfe: 23, mae: 7 });
  assert.deepEqual(long.before, { position: 50, change: 3 });
  assert.deepEqual(statsFor(bars, t + 56000, true).excursion, {
    mfe: 7,
    mae: 23,
  });
  assert.equal(statsFor(bars.slice(1), t + minute).before, undefined);
  assert.equal(
    statsFor(
      bars.filter((_, i) => i !== 61),
      t + 2 * minute,
    ).excursion,
    undefined,
  );
  assert.equal(statsFor(bars, t + 3 * minute).last, -1);
});
test('止盈止损来自开仓委托，合并多笔不套用单笔，核对表保留原价位', async () => {
  const open = { ...opened, takeProfit: '127.5', stopLoss: '92.5' };
  const close = { ...closed, takeProfit: '90', stopLoss: '130' };
  const { items } = await simulate([open, close]);
  const [t] = mergeBitget([], items).next;
  assert.equal(t.bitget.takeProfit, 127.5);
  assert.equal(t.bitget.stopLoss, 92.5);
  t.exitDate = '2026-12-21';
  const line =
    'NAS100,1,做多,1,2026-12-21 10:14:10,2026-12-21 10:14:56,100,112.64,12.64,-3,0,9.64';
  const checked = reconcile([t], header + '\n' + line).updates.get(t.id);
  assert.equal(checked.bitget.takeProfit, 127.5);
  assert.equal(checked.bitget.stopLoss, 92.5);
  const old = {
    ...checked,
    bitget: { ...checked.bitget, takeProfit: undefined, stopLoss: undefined },
  };
  assert.deepEqual(mergeBitget([old], items).next, [checked]);
  const combined = await simulate([
    open,
    order(2, 'buy', 110, 1),
    order(3, 'sell', 115, 2),
  ]);
  assert.equal(combined.items[0].takeProfit, undefined);
  assert.equal(combined.items[0].stopLoss, undefined);
  const [pos] = (
    await simulate(
      [open],
      [],
      [
        {
          symbol,
          positionId: '1',
          side: 'buy',
          qty: '1',
          openPrice: '100',
          takeProfit: '128',
          stopLoss: '0',
        },
      ],
    )
  ).items;
  assert.equal(pos.takeProfit, 128);
  assert.equal(pos.stopLoss, undefined);
});

const concurrentOrders = [
  { ...order(2301012, 'buy', 27699.23, 10), takeProfit: '27672.93' },
  order(2303375, 'buy', 27645.73, 10),
  { ...order(2303394, 'buy', 27644.23, 10), takeProfit: '27660.81' },
  order(2304659, 'sell', 27660.27, 10),
  order(2304863, 'sell', 27669.77, 10),
  order(2304879, 'sell', 27673.52, 10),
];
const linkedCsv = `品种,仓位ID,方向,手数,下单时间,平仓时间,开仓价格,平仓价格,总盈亏,手续费,掉期,净盈亏,平仓单号
NAS100,2301012,做多,10,2026-12-22 15:38:47,2026-12-22 17:10:48,27699.23,27673.52,-257.10,-30,0,-287.10,2304879
NAS100,2303375,做多,10,2026-12-22 16:36:35,2026-12-22 17:10:28,27645.73,27669.77,240.40,-30,0,210.40,2304863
NAS100,2303394,做多,10,,2026-12-22 17:05:31,27644.23,27660.27,160.40,-30,0,130.40,2304659`;
test('同向三仓无流水时标记整组，按仓位与平仓号成组修正，重启同步不串单', async () => {
  const { items } = await simulate([...concurrentOrders].reverse());
  assert.ok(items.every((t) => t.ambiguous));
  const previous = mergeBitget([], items).next.map((t, i) => ({
    ...t,
    entryDate: '2026-12-22',
    exitDate: '2026-12-22',
    exitNotes: '复盘' + i,
    profit: [262, 218, -409.2][i],
  }));
  assert.equal(
    previous.reduce((sum, t) => sum + t.profit, 0).toFixed(2),
    '70.80',
  );
  assert.equal(stats(previous).closedCount, 3);
  assert.equal(stats(previous).omitted, 0);
  assert.equal(stats(previous).count, 3);
  assert.equal(stats(previous).wins, 2);
  assert.equal(stats(previous).sum, 70.8);
  const sources = {
    NAS100: {
      2303394: +new Date('2026-12-22T16:36:56'),
      2304879: +new Date('2026-12-22T17:10:48'),
    },
  };
  const times = tradeTimes(previous[0], sources);
  assert.equal(times.entry.short, '约16:36:56');
  assert.equal(times.exit.short, '约17:10:48');
  assert.equal(times.elapsed, '约33分52秒');
  assert.match(times.note, /按开仓顺序/);
  assert.ok(previous.every(inferredEntry));
  assert.ok(previous.every(hasTradeProfit));
  assert.equal(hasTradeProfit({ ...previous[0], profit: null }), false);
  assert.throws(
    () => reconcile(previous, linkedCsv.split('\n').slice(0, 2).join('\n')),
    /成组/,
  );
  assert.throws(
    () => reconcile(previous, linkedCsv.replace('2304863', '2304879')),
    /重复/,
  );
  const onlyPosition = linkedCsv
    .split('\n')
    .slice(0, 2)
    .map((line) => line.slice(0, line.lastIndexOf(',')))
    .join('\n');
  assert.equal(reconcile(previous, onlyPosition).updates.size, 0);
  const { updates, skipped } = reconcile(previous, linkedCsv);
  assert.deepEqual(skipped, []);
  const fixed = previous.map((t) => updates.get(t.id));
  assert.deepEqual(
    fixed.map((t) => [
      t.bitget.statement.positionId,
      t.profit,
      t.fees,
      t.exitNotes,
      t.bitget.takeProfit,
    ]),
    [
      ['2301012', -287.1, 30, '复盘0', 27672.93],
      ['2303375', 210.4, 30, '复盘1', undefined],
      ['2303394', 130.4, 30, '复盘2', 27660.81],
    ],
  );
  assert.equal(stats(fixed).sum.toFixed(2), '53.70');
  assert.equal(stats(fixed).estimates, 0);
  assert.equal(tradeTimes(fixed[2]).entry.known, false);
  assert.equal(reconcile(fixed, linkedCsv).updates.size, 0);
  const plan = buildBitgetSyncPlan(fixed, { mode: 'full' });
  const again = await simulate(concurrentOrders, [], [], plan.params);
  assert.deepEqual(
    again.items.map((t) => t.entryOrderIds[0]),
    ['2301012', '2303375', '2303394'],
  );
  assert.deepEqual(mergeBitget(fixed, again.items).next, fixed);
});
test('同向仓位按先开先平也自动查开仓时间并显示持仓时长', () => {
  const t = {
    ...dayTrade,
    entryDate: '2026-12-22',
    exitDate: '2026-12-22',
    bitget: { ...dayTrade.bitget, ambiguous: true },
    tags: ['bitget-entry-100', 'bitget-exit-2320799'],
  };
  const clock = +new Date('2026-12-23T00:24:00');
  const cache = { NAS100: { 2320799: +new Date('2026-12-22T23:18:12') } };
  assert.deepEqual(
    orderTimeTargets([t, t], {}, clock).map((x) => x.id),
    ['2320799', '100'],
  );
  assert.deepEqual(
    orderTimeTargets([t], cache, clock).map((x) => x.id),
    ['100'],
  );
  cache.NAS100[100] = +new Date('2026-12-22T23:10:02');
  assert.deepEqual(orderTimeTargets([t], cache, clock), []);
  assert.equal(tradeTimes(t, cache).elapsed, '约8分10秒');
  assert.equal(
    tradeTimes({ ...t, bitget: dayTrade.bitget }, cache).elapsed,
    '约8分10秒',
  );
  const direct = {
    ...t,
    entryDate: '2026-12-22T23:10:00',
    exitDate: '2026-12-22T23:18:12',
    bitget: {
      ambiguous: true,
      entrySource: 'execution',
      exitSource: 'execution',
    },
  };
  assert.equal(tradeTimes(direct, cache).entry.short, '约23:10:00');
  assert.equal(tradeTimes(direct, cache).exit.short, '23:18:12');
  assert.equal(tradeTimes(direct, cache).elapsed, '约8分12秒');
});

test('两笔同向仓位反序平仓，普通流水不全时自动补齐、去重、保留原复盘', async () => {
  const orders = [
    order(100),
    order(101, 'buy', 111),
    order(2320698, 'sell', 120),
    order(2320799, 'sell', 119),
  ];
  const rows = [
    { ...entry, orderId: '100', ts: now - 240000 },
    { ...entry, id: '2', orderId: '101', openPrice: 111, ts: now - 180000 },
    {
      ...exit,
      id: '3',
      orderId: '2320698',
      openPrice: 111,
      closePrice: 120,
      cashFlow: 9,
      balanceChange: 7,
      ts: now - 120000,
    },
    { ...exit, id: '4', orderId: '2320799' },
  ];
  const previous = mergeBitget([], (await simulate(orders)).items).next;
  assert.ok(previous.every(inferredEntry));
  previous[0].exitNotes = '保留复盘';
  for (const regular of [[], [rows[0], rows[1]]]) {
    let queries = 0;
    const response = await simulate(orders, (q) => {
      if (q.type !== 'TRADE') return regular;
      queries++;
      return rows;
    });
    assert.equal(queries, 1);
    const merged = mergeBitget(previous, response.items);
    assert.equal(merged.created, 0);
    assert.equal(merged.next[0].exitNotes, '保留复盘');
    assert.ok(merged.next.every(hasTradeProfit));
    assert.deepEqual(
      response.items.map((t) => [
        t.exitOrderId,
        t.entryOrderIds[0],
        t.profit,
        t.entryTime,
        t.exitTime,
      ]),
      [
        ['2320799', '100', 15, rows[0].ts, rows[3].ts],
        ['2320698', '101', 6, rows[1].ts, rows[2].ts],
      ],
    );
    assert.equal(stats(merged.next).sum, 21);
    assert.deepEqual(
      mergeBitget(merged.next, response.items).next,
      merged.next,
    );
  }
});
test('平仓流水可通过唯一成交均价找开仓；相同成交价或仅委托价不强制配对', async () => {
  const orders = [
    { ...order(1), avgPrice: '101' },
    { ...order(2, 'buy', 101), execPrice: '111' },
    order(3, 'sell', 115),
    order(4, 'sell', 119),
  ];
  const flow = [{ ...exit, orderId: '4' }];
  const { items } = await simulate(orders, flow);
  assert.deepEqual(
    items.map((t) => t.entryOrderIds[0]),
    ['1', '2'],
  );
  assert.ok(items.every((t) => !t.ambiguous));
  for (const execPrice of ['101', undefined]) {
    const other = await simulate(
      orders.map((o, i) => (i === 1 ? { ...o, execPrice } : o)),
      flow,
    );
    assert.ok(other.items.every((t) => t.ambiguous));
  }
});
test('同价并行仓位按流水和先开先平计算，开仓费用不同时也计入统计', async () => {
  const orders = [
    opened,
    order(2),
    order(3, 'sell', 119),
    order(4, 'sell', 95),
  ];
  const rows = [
    entry,
    { ...entry, id: '2', orderId: '2' },
    { ...exit, id: '3', orderId: '3' },
    {
      ...exit,
      id: '4',
      orderId: '4',
      closePrice: 95,
      cashFlow: -6,
      swap: 0,
      balanceChange: -6,
    },
  ];
  const { items } = await simulate(orders, rows);
  const saved = mergeBitget([], items).next;
  assert.ok(saved.every(inferredEntry));
  assert.ok(saved.every(hasTradeProfit));
  assert.deepEqual(
    saved.map((t) => t.profit),
    [-7, 15],
  );
  assert.equal(stats(saved).sum, 8);
  assert.equal(stats(saved).omitted, 0);
  assert.equal(stats(saved).estimates, 0);
  const again = await simulate(
    orders,
    [],
    [],
    buildBitgetSyncPlan(saved, { mode: 'full' }).params,
  );
  assert.deepEqual(mergeBitget(saved, again.items).next, saved);
  for (const [partial, expected] of [
    [rows.filter((r) => r.orderId !== '2'), [-6, 15]],
    [
      rows.map((r) => (r.orderId === '2' ? { ...r, balanceChange: -2 } : r)),
      [-8, 15],
    ],
  ]) {
    const { items } = await simulate(orders, partial);
    const uncertain = mergeBitget([], items).next;
    assert.ok(uncertain.every(inferredEntry));
    assert.ok(uncertain.every((t) => !t.bitget.netVerified));
    assert.ok(uncertain.every(hasTradeProfit));
    assert.deepEqual(
      uncertain.map((t) => t.profit),
      expected,
    );
    assert.deepEqual(
      uncertain.map((t) => t.bitget.settlement.closingChange),
      [-6, 16],
    );
    assert.equal(stats(uncertain).omitted, 0);
    assert.equal(stats(uncertain).sum, expected[0] + expected[1]);
  }
});
test('平仓指定仓位优先，预留手数，先开的可以先平也可以最后平', async () => {
  const original = { ...spec };
  Object.assign(spec, { commissionRate: '3', commissionType: '0' });
  try {
    const rows = concurrentOrders.map((o, i) =>
      i === 5
        ? { ...o, positionId: '2301012' }
        : i === 4
          ? { ...o, positionId: '2303375' }
          : o,
    );
    const { items } = await simulate(rows);
    assert.deepEqual(
      items.map((t) => [t.exitOrderId, t.entryOrderIds[0], t.profit]),
      [
        ['2304879', '2301012', -287.1],
        ['2304863', '2303375', 210.4],
        ['2304659', '2303394', 130.4],
      ],
    );
    assert.ok(items.every((t) => !t.ambiguous));
    const fifo = (await simulate([...concurrentOrders].reverse())).items;
    assert.deepEqual(
      fifo.map((t) => [t.exitOrderId, t.entryOrderIds[0], t.profit]),
      [
        ['2304879', '2303394', 262.9],
        ['2304863', '2303375', 210.4],
        ['2304659', '2301012', -419.6],
      ],
    );
    const aggregate = stats(mergeBitget([], fifo).next);
    assert.equal(aggregate.count, 3);
    assert.equal(aggregate.sum, stats(mergeBitget([], items).next).sum);
    const forward = await simulate([
      order(1, 'sell'),
      order(2, 'sell'),
      { ...order(3, 'buy'), positionId: '1' },
      order(4, 'buy'),
    ]);
    assert.deepEqual(
      forward.items.map((t) => t.entryOrderIds[0]),
      ['2', '1'],
    );
    assert.ok(forward.items.every((t) => t.direction === 'short'));
  } finally {
    Object.assign(spec, original);
  }
});
test('持仓快照保留实际开仓价，分次同步可确认先平仓的仓位', async () => {
  const orders = [
    order(1),
    order(2, 'buy', 110),
    order(3, 'sell', 119),
    order(4, 'sell', 118),
  ];
  const snapshots = [
    { symbol, positionId: '1', side: 'buy', qty: '1', openPrice: '101' },
    { symbol, positionId: '2', side: 'buy', qty: '1', openPrice: '111' },
  ];
  let records = [];
  for (const [count, held] of [
    [2, snapshots],
    [3, snapshots.slice(0, 1)],
    [4, []],
    [4, []],
  ]) {
    const { params } = buildBitgetSyncPlan(records, { mode: 'incremental' });
    const { items } = await simulate(orders.slice(0, count), [], held, params);
    records = mergeBitget(records, items).next;
    assert.equal(records.length, 2);
  }
  assert.deepEqual(
    ordered(records).map((t) => [t.entryPrice, t.exitPrice]),
    [
      [101, 118],
      [111, 119],
    ],
  );
  assert.ok(records.every((t) => !t.bitget.ambiguous));
});
test('后续平仓流水唯一匹配开仓成交价，先前的估算平仓不能占用该仓位', async () => {
  const { items } = await simulate(
    [
      order(1),
      order(2, 'buy', 110),
      order(3, 'sell', 115),
      order(4, 'sell', 120),
    ],
    [
      entry,
      { ...entry, id: '12', orderId: '2', openPrice: 111 },
      { ...exit, id: '14', orderId: '4' },
    ],
  );
  assert.deepEqual(
    items.map((t) => t.entryOrderIds[0]),
    ['1', '2'],
  );
  assert.equal(items[0].profit, 15);
  assert.equal(items[1].entryPrice, 111);
});
