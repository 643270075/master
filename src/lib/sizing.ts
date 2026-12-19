export interface Spec {
  unit: string;
  pointValue: string;
  min: string;
  step: string;
  max?: string;
  tick: string;
  leverage?: string;
}
export const specs: Record<string, Spec> = {
  XAUUSD: {
    unit: '手',
    pointValue: '100',
    min: '0.01',
    step: '0.01',
    max: '100',
    tick: '0.01',
    leverage: '800',
  },
  NAS100: {
    unit: '手',
    pointValue: '1',
    min: '0.1',
    step: '0.1',
    max: '500',
    tick: '0.01',
    leverage: '500',
  },
  BTC: {
    unit: 'BTC',
    pointValue: '1',
    min: '0.00001',
    step: '0.00001',
    tick: '0.01',
  },
  ETH: {
    unit: 'ETH',
    pointValue: '1',
    min: '0.0001',
    step: '0.0001',
    tick: '0.01',
  },
};

export interface Draft {
  entry: string;
  stopLoss: string;
  takeProfit: string;
  distance: string;
  ratio: string;
  fee: string;
  mode: 'distance' | 'price';
}
export interface Plan {
  instrument: string;
  balance: string;
  riskPercent: string;
  fixed: string;
  byCash: boolean;
  count: string;
  winRate: string;
  drafts: Record<string, Draft>;
}
const emptyDraft: Draft = {
  entry: '',
  stopLoss: '',
  takeProfit: '',
  distance: '',
  ratio: '2',
  fee: '0',
  mode: 'distance',
};

export function loadPlan(raw: string | null): Plan {
  let obj: Partial<Plan> = {};
  try {
    obj = JSON.parse(raw || '{}') || {};
  } catch {
    /* use empty fields */
  }
  const text = (v: unknown, fallback = '') =>
    typeof v === 'string' ? v : fallback;
  const drafts: Record<string, Draft> = {};
  for (const key of Object.keys(specs)) {
    const d = obj.drafts?.[key];
    drafts[key] = {
      ...emptyDraft,
      entry: text(d?.entry),
      stopLoss: text(d?.stopLoss),
      takeProfit: text(d?.takeProfit),
      distance: text(d?.distance),
      ratio: text(d?.ratio, '2'),
      fee: text(d?.fee, '0'),
      mode:
        d?.mode === 'price' || (!d?.mode && !!(d?.entry || d?.stopLoss))
          ? 'price'
          : 'distance',
    };
  }
  return {
    instrument: Object.keys(specs).includes(obj.instrument)
      ? obj.instrument
      : 'XAUUSD',
    balance: text(obj.balance),
    riskPercent: text(obj.riskPercent, '1'),
    fixed: text(obj.fixed),
    byCash: obj.byCash === true,
    count: text(obj.count, '30'),
    winRate: text(obj.winRate, '50'),
    drafts,
  };
}
export function examplePlan() {
  const plan = loadPlan(null);
  plan.balance = '5000';
  plan.drafts.XAUUSD.distance = '5';
  return plan;
}

// 固定 8 位小数。步长和预算用整数比较，避免浮点误差把临界手数多算一档。
const scale = 100000000n;
function units(s: string) {
  const [whole, fraction = ''] = s.split('.');
  return BigInt(whole || '0') * scale + BigInt(fraction.padEnd(8, '0'));
}
const quantityString = (v: bigint) =>
  (v / scale).toString() +
  ('.' + (v % scale).toString().padStart(8, '0')).replace(/\.?0+$/, '');
const decimal = (v: bigint) => Number(v) / Number(scale);
export function valid(s: string, allowZero = false) {
  return (
    typeof s === 'string' &&
    /^(?:\d{1,10}(?:\.\d{0,8})?|\.\d{1,8})$/.test(s) &&
    (allowZero || Number(s) > 0)
  );
}
export function validSpec(s: Spec) {
  return (
    [s.pointValue, s.min, s.step, s.tick].every((v) => valid(v)) &&
    (!s.max || (valid(s.max) && units(s.max) >= units(s.min))) &&
    (!s.leverage || valid(s.leverage))
  );
}

export function sizePlan(plan: Plan, spec: Spec) {
  const d = plan.drafts[plan.instrument];
  const price = d.mode === 'price';
  const explicitTarget = price && !!d.takeProfit;
  const fields: [string, string][] = [];
  if (!plan.byCash || plan.balance) fields.push(['账户资金', plan.balance]);
  fields.push(
    plan.byCash ? ['固定风险', plan.fixed] : ['风险比例', plan.riskPercent],
  );
  if (price) fields.push(['入场价', d.entry], ['止损价', d.stopLoss]);
  else fields.push(['止损距离', d.distance]);
  fields.push(
    explicitTarget ? ['止盈价', d.takeProfit] : ['目标盈亏比', d.ratio],
  );
  const missing = fields.filter(([, v]) => !v).map(([label]) => label);
  const bad = fields.find(([, v]) => v && !valid(v));
  if (bad) return { error: bad[0] + '须为正数，最多 8 位小数' };
  if (!valid(d.fee, true)) return { error: '请填每单位往返费用，不计费时填 0' };
  if (!validSpec(spec)) return { error: '合约规格无效，请核对平台参数' };
  if (missing.length) return { error: '请填写' + missing.join('、') };
  if (!plan.byCash && Number(plan.riskPercent) > 100)
    return { error: '风险比例不能超过 100%' };
  const balance = units(plan.balance || '0');
  const budget = plan.byCash
    ? units(plan.fixed)
    : (balance * units(plan.riskPercent)) / (100n * scale);
  if (balance && budget > balance) return { error: '单笔风险超过账户资金' };
  if (!budget) return { error: '风险金额过小' };
  const tick = units(spec.tick);
  const entry = price ? units(d.entry) : 0n;
  const stop = price ? units(d.stopLoss) : 0n;
  const direction = entry > stop ? 1n : -1n;
  const distance = price ? (entry - stop) * direction : units(d.distance);
  if (!distance) return { error: '入场价和止损价不能相同' };
  if (
    entry % tick ||
    stop % tick ||
    distance % tick ||
    (explicitTarget && units(d.takeProfit) % tick)
  )
    return { error: '价格和距离须为最小跳动 ' + spec.tick + ' 的整数倍' };
  const targetDistance = explicitTarget
    ? (units(d.takeProfit) - entry) * direction
    : ((distance * units(d.ratio)) / (scale * tick)) * tick;
  if (targetDistance <= 0n)
    return {
      error: explicitTarget
        ? '止盈价和止损价应在入场价两侧'
        : '止盈距离不足一个最小跳动',
    };
  const target = entry + direction * targetDistance;
  if (price && target <= 0n)
    return { error: '算出的止盈价不大于 0，请减小目标倍数' };
  const multiplier = units(spec.pointValue);
  const minimum = units(spec.min),
    step = units(spec.step);
  const cost = units(d.fee) * scale;
  const riskPerUnit = distance * multiplier + cost;
  const raw = (budget * scale * scale) / riskPerUnit;
  const max = spec.max ? units(spec.max) : raw;
  const capped = raw > max;
  const limit = capped ? max : raw;
  const qty =
    limit < minimum ? 0n : minimum + ((limit - minimum) / step) * step;
  const amount = (v: bigint) => Number(v + 'e-24');
  const loss = amount(qty * riskPerUnit);
  const gain = amount(qty * (targetDistance * multiplier - cost));
  const quantity = decimal(qty);
  const exposure = price ? amount(qty * entry * multiplier) : null;
  const margin =
    price && spec.leverage ? exposure / Number(spec.leverage) : null;
  return {
    result: {
      budget: decimal(budget),
      quantity,
      quantityText: quantityString(qty),
      loss,
      gain,
      fee: amount(qty * cost),
      minRisk: amount(minimum * riskPerUnit),
      distance: decimal(distance),
      targetDistance: decimal(targetDistance),
      target: price ? decimal(target) : null,
      direction: price ? (direction > 0n ? '做多' : '做空') : '',
      margin,
      exposure,
      capped,
      ratio: loss ? gain / loss : null,
      breakEven: gain > 0 ? (100 * loss) / (loss + gain) : null,
      rounded:
        !explicitTarget && distance * units(d.ratio) !== targetDistance * scale,
    },
  };
}
export function simulate(
  loss: number,
  gain: number,
  count: string,
  rate: string,
) {
  if (
    !Number.isFinite(loss) ||
    !Number.isFinite(gain) ||
    loss <= 0 ||
    gain <= 0 ||
    !/^\d{1,6}$/.test(count) ||
    !Number(count) ||
    !valid(rate, true) ||
    Number(rate) > 100
  )
    return null;
  const wins = (Number(count) * Number(rate)) / 100;
  const losses = Number(count) - wins;
  const profit = wins * gain;
  const risk = losses * loss;
  const net = profit - risk;
  return { wins, losses, profit, risk, net, average: net / Number(count) };
}
