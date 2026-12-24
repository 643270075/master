import type {
  IBitgetCfdHistoryOrder as Order,
  IBitgetCfdPosition as Position,
} from './bitgetClient';

export type ReadPage = <T>(
  path: string,
  query: Record<string, string | number>,
) => Promise<T>;
export interface LedgerRow {
  id: string;
  positionId?: string;
  symbol: string;
  orderId: string;
  qty: number;
  ts: number;
  openPrice: number;
  closePrice: number;
  cashFlow: number;
  balanceChange: number;
  fee: number;
  swap: number;
}

export interface PositionHistory {
  byExit: Map<
    string,
    { entry: string; qty: number; direction: 'long' | 'short' }
  >;
  openPrices: Map<string, { price: number; direction: 'long' | 'short' }>;
}

export const DAY = 86400000;
const LIMIT = 50;
const history = '/api/v3/cfd/trade/history-order';
const ledger = '/api/v3/cfd/account/financial-records';
export function idOf(v: unknown) {
  if (typeof v === 'number' && !Number.isSafeInteger(v))
    throw Error('订单或流水编号精度不足');
  return String(v ?? '').trim();
}
export const compareIds = (a: string, b: string) =>
  a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);

export function* windows(from: number, to: number) {
  for (let end = to; end >= from; ) {
    const start = Math.max(from, end - 30 * DAY);
    yield { startTime: start, endTime: end };
    end = start - 1;
  }
}

// 首页可能超过 limit。历史委托用末条 orderId，数组形式的流水用末条流水 id。
async function pages<T>(
  read: ReadPage,
  path: string,
  params: Record<string, string | number>,
  key: (item: T) => string,
) {
  const found = new Map<string, T>();
  let cursor: string | undefined;
  const seen = new Set<string>();
  for (let page = 0; page < 100; page++) {
    const data = await read<T[] | { list: T[]; cursor?: string }>(path, {
      ...params,
      limit: LIMIT,
      cursor,
    });
    const rows = Array.isArray(data) ? data : data?.list;
    if (!Array.isArray(rows)) throw Error('Bitget 分页数据格式异常');
    const before = found.size;
    for (const row of rows) {
      const id = key(row);
      if (!id) throw Error('缺少分页编号，已停止读取');
      if (!found.has(id)) found.set(id, row);
    }
    const next = Array.isArray(data) ? '' : idOf(data.cursor);
    if (!rows.length || (rows.length < LIMIT && !next))
      return [...found.values()];
    cursor =
      path === history
        ? key(rows[rows.length - 1])
        : next || key(rows[rows.length - 1]);
    if (seen.has(cursor) || found.size === before)
      throw Error('Bitget 重复返回同一页，已停止读取');
    seen.add(cursor);
  }
  throw Error('订单页数过多，请缩短同步日期范围');
}
export async function fetchOrders(
  read: ReadPage,
  symbol: string,
  from: number,
  to: number,
) {
  const orders = new Map<string, Order>();
  for (const window of windows(from, to)) {
    const rows = await pages<Order>(
      read,
      history,
      { symbol, ...window },
      (row) => idOf(row.orderId),
    );
    for (const row of rows) {
      if (row.symbol?.toUpperCase() !== symbol.toUpperCase())
        throw Error('委托品种与查询不符');
      const orderId = idOf(row.orderId);
      if (!orders.has(orderId)) orders.set(orderId, { ...row, orderId });
    }
  }
  return [...orders.values()];
}

export const filledQty = (o: Order) =>
  +o.cumExecQty > 0 ? +o.cumExecQty : +o.qty;
const isFilled = (o: Order) => o.status === 'filled' || +o.cumExecQty > 0;

// 同步起点可能正好切在一次开平仓之间。先扣除仍在持仓中的数量，
// 再从最近的历史向前补到净头寸为零。不能用一笔孤立的平仓开始 FIFO。
export async function completeHistory(
  read: ReadPage,
  symbol: string,
  orders: Order[],
  positions: Position[],
  start: number,
  earliest: number,
  onBackfill: () => void,
) {
  const held = new Map(
    positions
      .filter(
        (p) => p.symbol.toUpperCase() === symbol.toUpperCase() && +p.qty > 0,
      )
      .map((p) => [idOf(p.positionId), p]),
  );
  const filled = orders.filter(isFilled);
  const seen = new Set(filled.map((o) => o.orderId));
  function units(qty: number) {
    const n = Math.round(qty * 1e8);
    if (!Number.isSafeInteger(n) || n <= 0) throw Error('成交或持仓数量无效');
    return BigInt(n);
  }
  function signed(o: Order) {
    const position = held.get(o.orderId);
    const qty = units(filledQty(o));
    const left = position ? units(+position.qty) : 0n;
    if (position && (position.side !== o.side || left > qty))
      throw Error('持仓与开仓委托不符，暂不配对');
    return (qty - left) * (o.side === 'buy' ? 1n : -1n);
  }
  let net = filled.reduce((n, o) => n + signed(o), 0n);
  if (net === 0n) return { filled, from: start };
  onBackfill();
  let end = start - 1;
  const extra: Order[] = [];
  for (let i = 0; end >= earliest; i++) {
    const from = Math.max(earliest, end - [1, 7, 30][Math.min(i, 2)] * DAY + 1);
    const older = (await fetchOrders(read, symbol, from, end)).filter(isFilled);
    if (older.length && older.every((o) => seen.has(o.orderId))) break;
    // 只取为恢复起点所需的连续历史，避免扩大用户选择的统计区间。
    const times = new Map(
      older.map((o) => [o.orderId, directTime(o, [])?.time]),
    );
    const precise = older.every((o) => times.get(o.orderId));
    older.sort(
      (a, b) =>
        (precise ? times.get(b.orderId) - times.get(a.orderId) : 0) ||
        compareIds(b.orderId, a.orderId),
    );
    for (const o of older) {
      if (seen.has(o.orderId)) continue;
      seen.add(o.orderId);
      extra.push(o);
      net += signed(o);
      if (net === 0n) return { filled: [...extra.reverse(), ...filled], from };
    }
    end = from - 1;
  }
  throw Error('开平仓手数与当前持仓不符，补查后仍不完整，已跳过该品种');
}

export async function fetchLedger(
  read: ReadPage,
  from: number,
  to: number,
  tradesOnly = false,
) {
  const result = new Map<string, LedgerRow[]>();
  const seen = new Set<string>();
  for (const window of windows(from, to)) {
    const rows = await pages<LedgerRow>(
      read,
      ledger,
      tradesOnly ? { ...window, type: 'TRADE' } : window,
      (row) => idOf(row.id),
    );
    for (const row of rows) {
      const id = idOf(row.id),
        orderId = idOf(row.orderId);
      const symbol = row.symbol?.toUpperCase();
      if (
        seen.has(id) ||
        !symbol ||
        !orderId ||
        orderId === '0' ||
        !(+row.qty > 0) ||
        !(+row.openPrice > 0 || +row.closePrice > 0)
      )
        continue;
      seen.add(id);
      if (!result.has(symbol)) result.set(symbol, []);
      result.get(symbol).push({ ...row, id, orderId, ts: +row.ts });
    }
  }
  return result;
}

export type TimeSource =
  | 'execution'
  | 'ledger'
  | 'day'
  | 'approximate'
  | 'statement';
export type OrderTime = { time: number; source: TimeSource };
export type TimeMap = Map<string, OrderTime>;
const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0);

// 委托不一定携带成交时刻。只有区间查询能明确定位到同一单号时才保存估算。
export function orderTimeLookup(read: ReadPage, now = Date.now()) {
  const windows = new Map<string, Set<string>>();
  async function contains(
    symbol: string,
    id: string,
    from: number,
    to: number,
  ) {
    const key = [symbol, from, to].join('/');
    let found = windows.get(key);
    if (!found) {
      const rows = await fetchOrders(read, symbol, from, to);
      found = new Set(rows.filter(isFilled).map((r) => r.orderId));
      windows.set(key, found);
    }
    return found.has(id);
  }
  return async (symbol: string, id: string, day: number) => {
    const tomorrow = new Date(day);
    tomorrow.setDate(tomorrow.getDate() + 1);
    let from = day;
    let to = Math.min(+tomorrow - 1, now);
    if (from < now - 90 * DAY + 60000 || to < from) return;
    let first = true;
    while (to - from >= 1000) {
      // 分界落在整秒上，避免区间横跨两秒时把时间取到上一秒。
      const mid = from + Math.ceil(Math.floor((to - from) / 1000) / 2) * 1000;
      const newer = await contains(symbol, id, mid, to);
      if (first && newer === (await contains(symbol, id, from, mid - 1)))
        return;
      first = false;
      if (newer) from = mid;
      else to = mid - 1;
    }
    if (await contains(symbol, id, from, to)) return from;
  };
}

export function directTime(
  order: Order,
  rows: LedgerRow[],
): OrderTime | undefined {
  const valid = (n: number) =>
    Number.isSafeInteger(n) && n >= 1e12 && n <= Date.now() + 60000;
  for (const value of [order.fillTime, order.execTime, order.tradeTime]) {
    if (valid(+value)) return { time: +value, source: 'execution' };
  }
  if (rows.length === 1 && valid(rows[0].ts))
    return { time: rows[0].ts, source: 'ledger' };
}

// 主同步只分到本地自然日。
// 同一天的委托共享查询。新委托优先查今天，已有日期直接复用。
export async function resolveDays(
  read: ReadPage,
  symbol: string,
  from: number,
  to: number,
  ids: string[],
  times: TimeMap,
) {
  async function visit(
    start: number,
    end: number,
    pending: string[],
    today = false,
  ): Promise<void> {
    if (!pending.length) return;
    const first = midnight(start),
      last = midnight(end);
    if (first === last) {
      for (const id of pending) times.set(id, { time: first, source: 'day' });
      return;
    }
    const tomorrow = new Date(first);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const split = today
      ? last
      : Math.max(+tomorrow, midnight((first + last) / 2));
    const newer = await fetchOrders(read, symbol, split, end);
    const set = new Set(newer.map((o) => o.orderId));
    await visit(
      split,
      end,
      pending.filter((id) => set.has(id)),
    );
    await visit(
      start,
      split - 1,
      pending.filter((id) => !set.has(id)),
    );
  }
  await visit(
    from,
    to,
    ids.filter((id) => !times.has(id)),
    true,
  );
}

export const finite = (v: unknown) =>
  v != null && String(v).trim() !== '' && Number.isFinite(Number(v));
const closeEnough = (a: number, b: number) => Math.abs(a - b) < 1e-8;
export function openingCosts(row: LedgerRow | undefined) {
  if (
    !row ||
    !(+row.qty > 0) ||
    !finite(row.balanceChange) ||
    !finite(row.cashFlow) ||
    +row.cashFlow !== 0
  )
    return;
  return {
    change: +row.balanceChange / +row.qty,
    swap: finite(row.swap) ? +row.swap / +row.qty : undefined,
  };
}
export function matchLedger(rows: LedgerRow[], qty: number, closing: boolean) {
  if (
    !rows.length ||
    !rows.every(
      (r) =>
        finite(r.closePrice) &&
        (closing ? +r.closePrice > 0 : +r.closePrice === 0),
    )
  )
    return;
  const total = rows.reduce((n, r) => n + +r.qty, 0);
  if (!closeEnough(total, qty)) return;
  if (rows.length === 1) return rows[0];
  // 一张委托分次成交。仅同一方向且成交数量完整时汇总，避免拿部分流水冒充整单。
  const sum = (k: 'cashFlow' | 'balanceChange' | 'swap' | 'fee') =>
    rows.every((r) => finite(r[k]))
      ? +rows.reduce((n, r) => n + +r[k], 0).toFixed(10)
      : NaN;
  const avg = (k: 'openPrice' | 'closePrice') =>
    rows.every((r) => +r[k] > 0)
      ? +(rows.reduce((n, r) => n + r[k] * r.qty, 0) / total).toFixed(10)
      : 0;
  return {
    ...rows[0],
    positionId: rows.every(
      (r) => idOf(r.positionId) === idOf(rows[0].positionId),
    )
      ? rows[0].positionId
      : undefined,
    qty: total,
    ts: Math.max(...rows.map((r) => r.ts)),
    openPrice: avg('openPrice'),
    closePrice: avg('closePrice'),
    balanceChange: sum('balanceChange'),
    cashFlow: sum('cashFlow'),
    swap: sum('swap'),
    fee: sum('fee'),
  };
}

// 流水的 fee 可能以正数展示。余额变化已经计入费用，绝不重复扣减。
export function settlement(
  close: LedgerRow | undefined,
  parts: { open: LedgerRow | undefined; qty: number }[],
  qty: number,
  uniformCosts?: ReturnType<typeof openingCosts>,
) {
  if (!close || !finite(close.balanceChange)) return;
  const ratio = qty / +close.qty;
  let entryChange = (uniformCosts?.change ?? 0) * qty,
    entrySwap = (uniformCosts?.swap ?? 0) * qty,
    entryMatched = !!uniformCosts || parts.length > 0;
  for (const { open, qty: used } of parts) {
    const cost = openingCosts(open);
    if (!cost) {
      entryMatched = false;
      continue;
    }
    entryChange += cost.change * used;
    entrySwap += (cost.swap ?? 0) * used;
  }
  entryChange = +entryChange.toFixed(10);
  const closingChange = +(+close.balanceChange * ratio).toFixed(10);
  const profit = +(closingChange + entryChange).toFixed(10);
  const gross = finite(close.cashFlow)
    ? +(+close.cashFlow * ratio).toFixed(10)
    : undefined;
  const swap = finite(close.swap)
    ? +(+close.swap * ratio + entrySwap).toFixed(10)
    : undefined;
  const fee =
    gross != null && swap != null
      ? +(gross + swap - profit).toFixed(10)
      : undefined;
  return {
    profit,
    gross,
    swap,
    fee,
    allocated: ratio < 1 - 1e-8,
    entryMatched,
    entryChange,
    closingChange,
  };
}
