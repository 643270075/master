import type { IBitgetCfdHistoryOrder as Order } from './bitgetClient';

export type ReadPage = <T>(
  path: string,
  query: Record<string, string | number>,
) => Promise<T>;
export interface LedgerRow {
  id: string;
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

// 只分到本地自然日，不再用一分钟区间的中点模拟成交时刻。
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
  open: LedgerRow | undefined,
  qty: number,
) {
  if (!close || !finite(close.balanceChange)) return;
  const ratio = qty / +close.qty;
  const part =
    open &&
    finite(open.balanceChange) &&
    finite(open.cashFlow) &&
    +open.cashFlow === 0
      ? qty / +open.qty
      : 0;
  const entryChange = part ? +open.balanceChange * part : 0;
  const closingChange = +(+close.balanceChange * ratio).toFixed(10);
  const profit = +(closingChange + entryChange).toFixed(10);
  const gross = finite(close.cashFlow)
    ? +(+close.cashFlow * ratio).toFixed(10)
    : undefined;
  const swap = finite(close.swap)
    ? +(+close.swap * ratio + (part ? (+open.swap || 0) * part : 0)).toFixed(10)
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
    entryMatched: part > 0,
    entryChange,
    closingChange,
  };
}
