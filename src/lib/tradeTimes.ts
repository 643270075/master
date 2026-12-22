import { parseISO, format } from 'date-fns';
import {
  bitgetOrderId,
  closed,
  hasTradeProfit,
  ordered,
  type Trade,
} from './journal';

// 沿用旧版按品种、委托号保存的估算时间，独立于配对、统计和成交数据。
export type OrderTimes = Record<string, Record<string, number>>;
type Side = 'entry' | 'exit';

export function orderTimeTargets(
  trades: Trade[],
  cache: OrderTimes,
  now = Date.now(),
) {
  const found = new Map<
    string,
    { key: string; symbol: string; id: string; date: number }
  >();
  for (const t of ordered(trades)) {
    if (t.source !== 'bitget') continue;
    const symbol = t.symbol.toUpperCase();
    for (const side of ['exit', 'entry'] as const) {
      if (
        (side === 'exit' && !closed(t)) ||
        (side === 'entry' && closed(t) && !hasTradeProfit(t))
      )
        continue;
      const m = moment(t, side, cache);
      if (!m.day || m.known) continue;
      const id = bitgetOrderId(t, side).split('+')[0];
      const date = +parseISO(m.day);
      if (!id || date < now - 90 * 86400000 + 60000 || date > now) continue;
      const key = [symbol, id, m.day].join('/');
      if (!found.has(key)) found.set(key, { key, symbol, id, date });
    }
  }
  return [...found.values()];
}

function moment(t: Trade, side: Side, cache: OrderTimes) {
  const entry = side === 'entry';
  if (entry && closed(t) && !hasTradeProfit(t))
    return {
      time: NaN,
      origin: '',
      approximate: false,
      known: false,
      day: '',
      short: '—',
      full: '—',
    };
  const raw = entry ? t.entryDate : t.exitDate;
  const source = entry ? t.bitget?.entrySource : t.bitget?.exitSource;
  const date = parseISO(raw || '');
  const day = Number.isFinite(+date) ? format(date, 'yyyy-MM-dd') : '';
  const timed = day && raw.length > 10 && source !== 'day';
  const bitget = t.source === 'bitget';
  const confirmed =
    !bitget ||
    source === 'execution' ||
    source === 'statement' ||
    source === 'ledger';
  let time = timed ? +date : NaN;
  let origin = timed && source === 'ledger' ? '流水' : '';
  const approximate = bitget && !(timed && confirmed);
  if (approximate) {
    const order = entry && t.bitget?.statement?.orderDate;
    const id = bitgetOrderId(t, side).split('+')[0];
    const cached = cache[t.symbol.toUpperCase()]?.[id];
    if (order && Number.isFinite(+parseISO(order))) {
      time = +parseISO(order);
      origin = '下单';
    } else if (
      !timed &&
      Number.isSafeInteger(cached) &&
      cached >= 1e12 &&
      cached < 1e13 &&
      format(cached, 'yyyy-MM-dd') === day
    ) {
      time = cached;
    }
  }
  const known = Number.isFinite(time);
  const prefix = approximate ? '约' : '';
  return {
    time,
    origin,
    approximate,
    known,
    day: known ? format(time, 'yyyy-MM-dd') : day,
    short: known ? prefix + format(time, 'HH:mm:ss') : '—',
    full: known
      ? prefix +
        format(time, 'yyyy-MM-dd HH:mm:ss') +
        (origin === '流水' ? ' · 流水' : '')
      : day
        ? day + ' · 仅日期'
        : '暂无时间',
  };
}

function duration(ms: number) {
  if (ms < 1000) return '不足1秒';
  const seconds = Math.floor(ms / 1000);
  return [
    [Math.floor(seconds / 86400), '天'],
    [Math.floor(seconds / 3600) % 24, '时'],
    [Math.floor(seconds / 60) % 60, '分'],
    [seconds % 60, '秒'],
  ]
    .filter(([n]) => n)
    .map(([n, u]) => String(n) + u)
    .join('');
}

export function tradeTimes(t: Trade, cache: OrderTimes = {}, now = Date.now()) {
  const entry = moment(t, 'entry', cache);
  const exit = moment(t, 'exit', cache);
  const done = closed(t);
  const span = (done ? exit.time : now) - entry.time;
  const estimate = entry.approximate || (done && exit.approximate);
  // 旧缓存的同一区间中点不能证明两次委托相差不足一秒。
  const elapsed =
    span < 0 || !Number.isFinite(span)
      ? '—'
      : estimate && span < 1000
        ? '同一时段'
        : (estimate ? '约' : '') + duration(span);
  const note =
    span < 0
      ? '时间顺序异常，暂不计算持仓时长。'
      : entry.origin === '下单'
        ? '入场时间和持仓时长按核对表的下单时间估算，挂单等待时间也算在内。'
        : (entry.known && entry.approximate) ||
            (done && exit.known && exit.approximate)
          ? '标“约”的时间来自历史委托区间，可能与实际成交时间有偏差。'
          : '';
  return { entry, exit, elapsed, note };
}
