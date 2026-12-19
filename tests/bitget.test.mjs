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
    if (path.endsWith('financial-records')) return ledger;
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
    4,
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
test('同一平仓拆为多笔，不重复计入整笔流水', async () => {
  const { items } = await simulate(
    [opened, order(2), order(3, 'sell', 110, 2)],
    [{ ...exit, orderId: '3', qty: 2 }],
  );
  assert.equal(items.length, 2);
  assert.equal(
    items.reduce((p, t) => p + t.profit, 0),
    16,
  );
  assert.ok(items.every((t) => t.settlement.allocated && t.profit === 8));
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
  Object.assign(spec, loggedSpec);
  const result = await simulate(orders);
  console.log({
    orders: items.length,
    totalRequests: result.requests,
    pairs: result.items.length,
  });
  assert.equal(result.diagnostics.totalOrders, items.length);
  assert.equal(result.items.length, 7);
  const example = result.items.find((t) => t.entryPrice === 27178.88);
  assert.equal(example.gross, 227.8);
  assert.equal(example.profit, 197.8);
  assert.ok(
    result.items.every(
      (t) => t.exitSource === 'day' && Number.isFinite(t.profit),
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
