import { bitgetOrderId, day, estimated, local, type Trade } from './journal';

export const header =
  '品种,仓位ID,方向,手数,下单时间,平仓时间,开仓价格,平仓价格,总盈亏,手续费,掉期,净盈亏';

function timestamp(value: string) {
  const iso = value.replace(' ', 'T');
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(iso) ||
    local(iso, 'yyyy-MM-dd HH:mm:ss') !== value
  )
    throw Error('时间请使用本机时区的 yyyy-MM-dd HH:mm:ss');
  return new Date(iso).toISOString();
}

// 仅更新本机已同步且唯一匹配的整笔仓位，不用盈亏相近或列表位置推测身份。
export function reconcile(records: Trade[], csv: string) {
  const [first, ...lines] = csv.trim().split(/\r?\n/);
  if (first !== header || !lines.length)
    throw Error('请使用指定表头的 UTF-8 核对表');
  const byPosition = new Map<string, Trade[]>();
  for (const t of records) {
    const id = bitgetOrderId(t, 'entry');
    if (!id) continue;
    const key = t.symbol + '_' + id;
    if (!byPosition.has(key)) byPosition.set(key, []);
    byPosition.get(key).push(t);
  }
  const updates = new Map<string, Trade>();
  const seen = new Set<string>();
  const skipped: string[] = [];
  for (const [index, line] of lines.entries()) {
    const [symbol, positionId, side, qty, orderTime, closeTime, ...amounts] =
      line.split(',').map((x) => x.trim());
    const key = symbol + '_' + positionId;
    const fail = (reason: string) => {
      throw Error('第 ' + (index + 2) + ' 行' + reason);
    };
    if (
      !/^\d+$/.test(positionId) ||
      !symbol ||
      !['做多', '做空'].includes(side) ||
      amounts.length !== 6 ||
      ![qty, ...amounts].every((x) => /^[+-]?\d{1,12}(?:\.\d{1,10})?$/.test(x))
    )
      fail('格式有误');
    if (seen.has(key)) fail('仓位 ID 重复');
    seen.add(key);
    const orderDate = timestamp(orderTime),
      exitDate = timestamp(closeTime);
    const [entryPrice, exitPrice, gross, fee, swap, profit] =
      amounts.map(Number);
    if (
      orderDate > exitDate ||
      +qty <= 0 ||
      entryPrice <= 0 ||
      exitPrice <= 0 ||
      Math.abs(gross + fee + swap - profit) > 0.000001
    )
      fail('请检查时间、价格、数量或净盈亏');
    const matches = byPosition.get(key) || [];
    const t = matches[0];
    if (
      matches.length !== 1 ||
      !estimated(t) ||
      t.bitget?.settlement?.allocated ||
      t.quantity !== +qty ||
      t.direction !== (side === '做多' ? 'long' : 'short') ||
      day(t) !== local(exitDate)
    ) {
      skipped.push(positionId);
      continue;
    }
    const notional = entryPrice * t.quantity * (t.multiplier || 1);
    updates.set(t.id, {
      ...t,
      entryPrice,
      exitPrice,
      exitDate,
      profit,
      fees: -fee,
      profitPercent: (profit / notional) * 100,
      bitget: {
        gross,
        takeProfit: t.bitget?.takeProfit,
        stopLoss: t.bitget?.stopLoss,
        entrySource: t.bitget?.entrySource,
        exitSource: 'statement',
        statement: { positionId, swap, orderDate },
      },
    });
  }
  return { updates, skipped };
}
