export const intervals = {
  '1m': 1,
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
  interval: Interval;
  side: QuoteSide;
  startTime: number;
  endTime: number;
};
export const minute = 60000;
const width = (interval: Interval) => intervals[interval] * minute;
export function fits(interval: Interval, span: number) {
  return span >= 0 && span <= (interval === '1d' ? 90 : 80) * width(interval);
}
export function autoInterval(span: number) {
  return (Object.keys(intervals) as Interval[]).find((i) => fits(i, span));
}

// 保留入场前一小时，分段时多取边界，避免接口排除起点。每次少于 100 根。
export async function loadCandles(
  read: (query: ChartQuery) => Promise<unknown>,
  market: Pick<ChartQuery, 'symbol' | 'interval' | 'side'>,
  entry: number,
  exit: number,
  now = Date.now(),
) {
  const step = width(market.interval);
  if (!fits(market.interval, exit - entry) || entry > now)
    throw Error('时间范围无效');
  const start =
    Math.floor(entry / step) * step - (step === minute ? 60 : 36) * step;
  const end = Math.min(now, Math.floor(exit / step) * step + 21 * step - 1);
  const bars = new Map<number, Candle>();
  const chunk = 89 * step;
  for (let from = start; from <= end; from += chunk) {
    const rows = await read({
      ...market,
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
  return [...bars.values()].sort((a, b) => a.time - b.time);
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
