export const intervals = {
  '1m': 1,
  '5m': 5,
  '15m': 15,
  '1h': 60,
  '4h': 240,
  '1d': 1440,
} as const;
export type Interval = keyof typeof intervals;
export type QuoteSide = 'buy' | 'sell';
export type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
};
export type ChartQuery = {
  symbol: string;
  interval: Exclude<Interval, '5m'>;
  side: QuoteSide;
  startTime: number;
  endTime: number;
};
export const minute = 60000;
const width = (interval: Interval) => intervals[interval] * minute;
const pageSpan = (interval: Interval) =>
  (interval === '1d' ? 90 : 80) * width(interval);
export function autoInterval(span: number) {
  if (!Number.isFinite(span) || span < 0) return;
  return (
    (Object.keys(intervals) as Interval[]).find((i) => span <= pageSpan(i)) ??
    '1d'
  );
}

// 单屏容量只决定默认周期和分段，不能用来禁用手动选中的周期。
// 分段边界按 K 线对齐，入场前和离场后的行情只在首尾段读取。
export function chartWindow(
  interval: Interval,
  entry: number,
  end: number,
  page = 0,
) {
  const span = end - entry;
  if (!Number.isFinite(span) || span < 0) throw Error('时间范围无效');
  const step = width(interval);
  const first = Math.floor(entry / step) * step;
  const last = Math.floor(end / step) * step;
  const count = Math.max(1, Math.ceil(span / pageSpan(interval)));
  const index = Math.max(0, Math.min(page, count - 1));
  const boundary = (i: number) =>
    first + Math.floor((((last - first) / step) * i) / count) * step;
  const start =
    index === 0 ? first - (step === minute ? 60 : 36) * step : boundary(index);
  const until = index === count - 1 ? last + 21 * step : boundary(index + 1);
  return { start, until, count, index };
}

// 保留入场前一小时，分段时多取边界，避免接口排除起点。每次少于 100 根。
export async function loadCandles(
  read: (query: ChartQuery) => Promise<unknown>,
  market: Pick<ChartQuery, 'symbol' | 'side'> & { interval: Interval },
  entry: number,
  exit: number,
  now = Date.now(),
  page = 0,
) {
  const step = width(market.interval);
  if (entry > now) throw Error('时间范围无效');
  const { start, until } = chartWindow(market.interval, entry, exit, page);
  const end = Math.min(now, until - 1);
  const bars = new Map<number, Candle>();
  const source = market.interval === '5m' ? '1m' : market.interval;
  const chunk = 89 * width(source);
  for (let from = start; from <= end; from += chunk) {
    const rows = await read({
      ...market,
      interval: source,
      startTime: from - 1,
      endTime: Math.min(end, from + chunk - 1),
    });
    if (!Array.isArray(rows)) throw Error('行情格式异常');
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 5) continue;
      const [time, open, high, low, close] = row.slice(0, 5).map(Number);
      if (
        !Number.isSafeInteger(time) ||
        time < start ||
        time > end ||
        ![open, high, low, close].every((v) => Number.isFinite(v) && v > 0) ||
        low > Math.min(open, close) ||
        high < Math.max(open, close)
      )
        continue;
      bars.set(time, { time, open, high, low, close });
    }
  }
  if (market.interval !== '5m')
    return [...bars.values()].sort((a, b) => a.time - b.time);

  // CFD 没有原生 5m。先跨页去重，再按 :00、:05 等固定边界合并。
  // 历史缺一分钟就留空，正在形成的柱只要求截至当前分钟的报价。
  const result: Candle[] = [];
  for (let time = start; time <= end; time += step) {
    const first = bars.get(time);
    if (!first) continue;
    const bar = { ...first };
    let next = time + minute;
    const until = Math.min(time + step, end + 1);
    for (; next < until; next += minute) {
      const part = bars.get(next);
      if (!part) break;
      bar.high = Math.max(bar.high, part.high);
      bar.low = Math.min(bar.low, part.low);
      bar.close = part.close;
    }
    if (next >= until) result.push(bar);
  }
  return result;
}

export function locate(bars: Candle[], time: number, step: number) {
  return bars.findIndex((b) => b.time <= time && time < b.time + step);
}

export function reviewStats(
  bars: Candle[],
  interval: Interval,
  entry: number,
  end: number,
  price: number,
  short: boolean,
) {
  const step = width(interval);
  const first = locate(bars, entry, step),
    last = locate(bars, end, step);
  const complete = (from: number, to: number) =>
    from >= 0 &&
    to >= from &&
    bars
      .slice(from, to + 1)
      .every((bar, i) => bar.time === bars[from].time + i * step);
  const extremes = (from: number, to: number) => {
    const slice = bars.slice(from, to + 1);
    return {
      high: Math.max(...slice.map((b) => b.high)),
      low: Math.min(...slice.map((b) => b.low)),
    };
  };
  // 两端 K 线可能含持仓之外的报价，只作为区间估计。缺口不补价。
  let excursion: { mfe: number; mae: number } | undefined;
  if (complete(first, last)) {
    const { high, low } = extremes(first, last);
    const up = Math.max(0, high - price),
      down = Math.max(0, price - low);
    excursion = short ? { mfe: down, mae: up } : { mfe: up, mae: down };
  }
  let before: { change: number; position?: number } | undefined;
  const count = 60 / intervals[interval];
  if (Number.isInteger(count) && complete(first - count, first)) {
    const { high, low } = extremes(first - count, first - 1);
    before = {
      change: bars[first - 1].close - bars[first - count].open,
      position:
        high > low
          ? Math.round(((price - low) / (high - low)) * 100)
          : undefined,
    };
  }
  return { first, last, excursion, before };
}
