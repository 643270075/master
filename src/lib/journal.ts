import type { TimeSource, settlement } from './bitgetHistory';
import { format, parseISO, subDays, startOfMonth, startOfYear } from 'date-fns';
export interface Trade {
  id: string;
  symbol: string;
  direction: 'long' | 'short';
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  entryDate: string;
  exitDate: string;
  profit: number;
  profitPercent: number;
  status: 'open' | 'closed';
  strategy?: string;
  setupNotes?: string;
  exitNotes?: string;
  emotions?: string;
  tags?: string[];
  multiplier?: number;
  fees?: number;
  bitget?: {
    ambiguous?: boolean;
    netVerified?: boolean;
    positionOpenPrice?: number;
    positionMatched?: boolean;
    statement?: { positionId: string; swap: number; orderDate: string };
    takeProfit?: number;
    stopLoss?: number;
    gross?: number;
    entrySource?: TimeSource;
    exitSource?: TimeSource;
    settlement?: ReturnType<typeof settlement>;
  };
  source?: 'manual' | 'gate' | 'bitget';
  sourceOrderId?: string;
}

export const sources = {
  all: '全部来源',
  bitget: 'Bitget',
  gate: 'Gate',
  manual: '手动记录',
};
export const local = (v: string, pattern = 'yyyy-MM-dd') => {
  const d = parseISO(v || '');
  return Number.isFinite(+d) ? format(d, pattern) : '';
};
export const today = () => format(new Date(), 'yyyy-MM-dd');
export const at = (t: Trade) =>
  t.status === 'closed' ? t.exitDate || t.entryDate : t.entryDate;
export const day = (t: Trade) => local(at(t));
// 仅交易日历及其明细按周五归集，原始成交时间和日记日期保持不变。
export function calendarDay(t: Trade) {
  const d = parseISO(at(t) || '');
  if (!Number.isFinite(+d)) return '';
  if (t.status === 'closed' && (t.source === 'bitget' || t.source === 'gate')) {
    const weekday = d.getDay();
    if (weekday === 6 || weekday === 0)
      return format(subDays(d, weekday === 6 ? 1 : 2), 'yyyy-MM-dd');
  }
  return format(d, 'yyyy-MM-dd');
}
export function bitgetOrderId(t: Trade, side: 'entry' | 'exit') {
  if (t.source !== 'bitget') return '';
  const prefix = 'bitget-' + side + '-';
  const tag = t.tags?.find((v) => v.startsWith(prefix));
  if (tag) return tag.slice(prefix.length);
  if (side === 'exit' && t.status === 'closed')
    return t.sourceOrderId?.match(/_(\d+)_\d+$/)?.[1] || '';
  return '';
}
export const estimated = (t: Trade) =>
  t.source === 'bitget' &&
  t.status === 'closed' &&
  !t.bitget?.statement &&
  ((t.bitget?.ambiguous && !t.bitget.netVerified) ||
    !t.bitget?.settlement?.entryMatched ||
    t.bitget.settlement.allocated);

// 只有日期时，同日增量写入的先后不代表平仓顺序。编号保留为字符串以避免精度损失。
export function ordered(list: Trade[]) {
  return list
    .map((t) => {
      const value = at(t);
      const side = t.status === 'closed' ? 'exit' : 'entry';
      const source = t.bitget?.[side === 'exit' ? 'exitSource' : 'entrySource'];
      const date = parseISO(value || '');
      const time =
        source === 'approximate' || source === 'day'
          ? date.setHours(0, 0, 0, 0)
          : +date;
      const id = bitgetOrderId(t, side);
      return { t, time: time || 0, id: /^\d+$/.test(id) ? id : '' };
    })
    .sort(
      (a, b) =>
        b.time - a.time ||
        b.id.length - a.id.length ||
        (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
    )
    .map((row) => row.t);
}
export const closed = (t: Trade) => t.status === 'closed';
export const pending = (t: Trade) => closed(t) && !t.exitNotes?.trim();
export const inferredEntry = (t: Trade) =>
  closed(t) &&
  t.source === 'bitget' &&
  !!t.bitget?.ambiguous &&
  !t.bitget.statement;
export const hasBitgetCloseFill = (t: Trade) =>
  t.source === 'bitget' &&
  t.exitPrice > 0 &&
  (!!t.bitget?.settlement ||
    t.bitget?.exitSource === 'ledger' ||
    !!t.bitget?.statement);
export const hasTradeProfit = (t: Trade) =>
  closed(t) && Number.isFinite(t.profit);
export const systemTag = (s: string) => /^(bitget|gate)(-|$)|^tradfi$/.test(s);
export const labels = (t: Trade) =>
  t.tags?.filter((x) => t.source === 'manual' || !systemTag(x)) || [];
export const tone = (n: number) => (n > 0 ? 'gain' : n < 0 ? 'loss' : '');
export const number = (n: number) =>
  n.toLocaleString('en-US', { maximumFractionDigits: 10 });
export const money = (n: number) =>
  (n < 0 ? '−' : n > 0 ? '+' : '') +
  '$' +
  Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
export const percent = (n: number) => (n > 0 ? '+' : '') + n.toFixed(2) + '%';
export const periods = ['近7天', '本月', '今年', '全部'];
export function periodStart(index: number, date = new Date()) {
  const start = [subDays(date, 6), startOfMonth(date), startOfYear(date)][
    index
  ];
  return start ? format(start, 'yyyy-MM-dd') : '';
}
export function group(rows: Trade[], key: (t: Trade) => string) {
  const map = new Map<string, Trade[]>();
  for (const t of rows) {
    const k = key(t) || '未分类';
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(t);
  }
  return [...map.entries()];
}
export function calculate(
  direction: string,
  entry: number,
  exit: number,
  quantity: number,
  multiplier: number,
  fees: number,
) {
  if (!exit) return { profit: 0, profitPercent: 0 };
  const profit = Number(
    (
      (exit - entry) * (direction === 'long' ? 1 : -1) * quantity * multiplier -
      fees
    ).toFixed(10),
  );
  return {
    profit,
    profitPercent: (profit / (entry * quantity * multiplier)) * 100,
  };
}
export function stats(list: Trade[]) {
  const allClosed = list.filter(closed);
  const rows = ordered(allClosed.filter(hasTradeProfit)).reverse();
  let sum = 0,
    plus = 0,
    minus = 0,
    wins = 0,
    losses = 0,
    peak = 0,
    drawdown = 0,
    w = 0,
    l = 0,
    maxW = 0,
    maxL = 0;
  let best: Trade = null,
    worst: Trade = null;
  for (const t of rows) {
    const p = t.profit;
    if (!best || p > best.profit) best = t;
    if (!worst || p < worst.profit) worst = t;
    sum += p;
    peak = Math.max(peak, sum);
    drawdown = Math.max(drawdown, peak - sum);
    if (p > 0) {
      wins++;
      plus += p;
    } else if (p < 0) {
      losses++;
      minus -= p;
    }
    w = p > 0 ? w + 1 : 0;
    l = p < 0 ? l + 1 : 0;
    maxW = Math.max(maxW, w);
    maxL = Math.max(maxL, l);
  }
  const avgWin = wins ? plus / wins : 0,
    avgLoss = losses ? minus / losses : 0,
    count = rows.length;
  return {
    estimates: rows.filter(estimated).length,
    closedCount: allClosed.length,
    omitted: allClosed.length - count,
    sum: Number(sum.toFixed(10)),
    wins,
    losses,
    count,
    drawdown,
    maxW,
    maxL,
    best,
    worst,
    avgWin,
    avgLoss,
    rate: count ? ((100 * wins) / count).toFixed(1) + '%' : '—',
    factor: minus ? (plus / minus).toFixed(2) : plus ? '∞' : '—',
    reward: avgLoss && avgWin ? (avgWin / avgLoss).toFixed(2) : '—',
  };
}

export const profitTotal = (s: ReturnType<typeof stats>) =>
  !s.count && s.omitted ? '—' : money(s.sum);
