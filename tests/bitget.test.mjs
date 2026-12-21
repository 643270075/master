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
const { fetchOrders, fetchLedger, resolveDays, DAY } =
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

const { ordered, stats, estimated } = await import('../src/lib/journal.ts');
const { header, reconcile } = await import('../src/lib/bitgetStatement.ts');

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

const { tradeTimes, missingOrders } = await import('../src/lib/tradeTimes.ts');
const { orderTimeLookup } = await import('../src/lib/bitgetHistory.ts');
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
  assert.deepEqual(missingOrders(dayTrade, cached), []);
  assert.deepEqual(
    missingOrders(dayTrade, {}).map((o) => o.orderId),
    ['1', '2'],
  );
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
  assert.deepEqual(missingOrders(checked, {}), []);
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

test('按需补查共享区间，校验最终秒，拒绝忽略时间筛选或缺失的订单', async () => {
  const start = atLocal('00:00:00');
  const findTime = (fn) =>
    orderTimeLookup(async (_, q) => ({ list: fn(q) }), start + DAY);
  const orders = [
    { ...opened, time: atLocal('10:14:10.255') },
    { ...closed, time: atLocal('10:14:56.999') },
  ];
  const [a, b] = missingOrders(dayTrade, {});
  let calls = 0;
  const find = findTime((q) => {
    calls++;
    return orders.filter((o) => o.time >= q.startTime && o.time <= q.endTime);
  });
  assert.equal(await find(a), atLocal('10:14:10'));
  assert.equal(await find(b), atLocal('10:14:56'));
  assert.ok(calls < 30);
  const count = calls;
  assert.equal(await find(a), atLocal('10:14:10'));
  assert.equal(calls, count);
  assert.equal(await findTime(() => orders)(a), undefined);
  assert.equal(await findTime(() => [])(b), undefined);
  assert.equal(
    await findTime((q) =>
      q.endTime - q.startTime >= 1000 &&
      q.startTime <= orders[0].time &&
      orders[0].time <= q.endTime
        ? [opened]
        : [],
    )(a),
    undefined,
  );
});

test('取消补查后不再请求，不阻塞主同步', async () => {
  const controller = new AbortController();
  const client = new BitgetClient(async () => ({ demo: true }));
  let calls = 0;
  client.request = async () => {
    calls++;
    controller.abort();
    return { list: [opened] };
  };
  const find = await client.createOrderTimeLookup(controller.signal);
  await assert.rejects(
    find({ symbol, orderId: '1', start: now - DAY }),
    /补查已结束/,
  );
  assert.equal(calls, 1);
});

const { autoInterval, loadCandles, reviewStats, minute } =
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
  assert.equal(autoInterval(3 * 3600000), '15m');
  assert.equal(autoInterval(NaN), undefined);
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
