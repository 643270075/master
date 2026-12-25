import { loadPlan, sizePlan, valid, validSpec, type Spec } from './sizing.ts';

export const VOLATILITY_PLAN_KEY = 'journal.volatility-plan.v1';
export const QUARTER_HOUR = 15 * 60 * 1000;
export const marketWindowEnd = (now: number) =>
  Math.floor(now / QUARTER_HOUR) * QUARTER_HOUR;

export function recentVolatility(rows: unknown, end: number) {
  if (!Array.isArray(rows)) return null;
  const start = end - 4 * QUARTER_HOUR;
  const byTime = new Map<number, { high: number; low: number }>();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const [time, open, high, low, close] = row.slice(0, 5).map(Number);
    if (
      !Number.isSafeInteger(time) ||
      time < start ||
      time >= end ||
      (time - start) % QUARTER_HOUR !== 0 ||
      ![open, high, low, close].every(
        (value) => Number.isFinite(value) && value > 0,
      ) ||
      high < Math.max(open, close) ||
      low > Math.min(open, close)
    )
      continue;
    byTime.set(time, { high, low });
  }
  if (byTime.size !== 4) return null;
  const bars = [...byTime.values()];
  const spread =
    Math.max(...bars.map((bar) => bar.high)) -
    Math.min(...bars.map((bar) => bar.low));
  if (spread <= 0) return null;
  return {
    start,
    end,
    range: Number(spread.toFixed(8)),
    average:
      bars.reduce((sum, bar) => sum + bar.high - bar.low, 0) / bars.length,
  };
}

const defaults = {
  dailyTarget: '',
  plannedTrades: '1',
  riskLimit: '',
  ratio: '1',
  fraction: '25',
  stop: '',
  typicalLots: '10',
  fee: '0',
};
export type VolatilityPlan = typeof defaults;
export function readVolatilityPlan(raw: string | null): VolatilityPlan {
  const result = { ...defaults };
  try {
    const saved = JSON.parse(raw || '{}');
    for (const key of Object.keys(result) as (keyof VolatilityPlan)[]) {
      if (typeof saved?.[key] === 'string') result[key] = saved[key];
    }
  } catch {}
  return result;
}

const safeFloor = (x: number) => Math.floor(x + 1e-10);
const safeCeil = (x: number) => Math.ceil(x - 1e-10);
const decimal = (x: number) => x.toFixed(8).replace(/\.?0+$/, '');

export function calculateVolatilitySize(
  draft: VolatilityPlan,
  spec: Spec,
  range?: number,
) {
  if (!validSpec(spec)) return { error: '请核对合约规格。' };
  if (
    ![draft.dailyTarget, draft.riskLimit, draft.ratio].every((value) =>
      valid(value),
    )
  ) {
    return { error: '填写每日目标、单笔最大亏损和盈亏比，即可试算。' };
  }
  const count = Number(draft.plannedTrades);
  if (!/^\d{1,2}$/.test(draft.plannedTrades) || count < 1)
    return { error: '计划笔数请填写 1 至 99 的整数。' };
  if (
    !valid(draft.fee, true) ||
    (draft.typicalLots && !valid(draft.typicalLots))
  )
    return { error: '请检查每手往返费用和对照手数。' };
  const manual = !!draft.stop;
  if (manual && !valid(draft.stop)) return { error: '计划止损距离须大于 0。' };
  if (!manual && (!valid(draft.fraction) || +draft.fraction > 100))
    return { error: '区间参考比例须大于 0 且不超过 100%。' };
  if (!manual && !(range > 0 && Number.isFinite(range)))
    return { error: '等行情更新，或手动输入计划止损距离。' };

  const target = Number(draft.dailyTarget) / count;
  const riskBudget = Math.min(
    Number(draft.riskLimit),
    target / Number(draft.ratio),
  );
  const tick = Number(spec.tick);
  const pointValue = Number(spec.pointValue);
  const fee = Number(draft.fee);
  const rawStop = manual ? +draft.stop : (range * +draft.fraction) / 100;
  const stop = Number(decimal(Math.max(1, safeCeil(rawStop / tick)) * tick));
  const perLotRisk = stop * pointValue + fee;
  // 目标按扣费后的盈亏比计算，向上对齐止盈跳动。
  const rawTakeProfit = (perLotRisk * +draft.ratio + fee) / pointValue;
  const takeProfit = Number(
    decimal(Math.max(1, safeCeil(rawTakeProfit / tick)) * tick),
  );
  const fixed = decimal(safeFloor(riskBudget * 1e8) / 1e8);
  const plan = loadPlan(null);
  plan.instrument = 'NAS100';
  plan.byCash = true;
  plan.fixed = fixed;
  plan.drafts.NAS100.distance = decimal(stop);
  plan.drafts.NAS100.ratio = '1';
  plan.drafts.NAS100.fee = draft.fee;
  const { result } = sizePlan(plan, spec);
  if (!result) return { error: '参数超出可计算范围，请核对输入。' };
  const gain = result.quantity * (takeProfit * pointValue - fee);
  return {
    result: {
      ...result,
      gain,
      stop,
      takeProfit,
      target,
      manual,
      typicalLoss: draft.typicalLots
        ? Number(draft.typicalLots) * perLotRisk
        : null,
    },
  };
}
