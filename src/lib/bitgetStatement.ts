import { bitgetOrderId, day, estimated, local, type Trade } from './journal';

export const header =
  '品种,仓位ID,方向,手数,下单时间,平仓时间,开仓价格,平仓价格,总盈亏,手续费,掉期,净盈亏';
export const linkedHeader = header + ',平仓单号';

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
  const linked = first === linkedHeader;
  if ((!linked && first !== header) || !lines.length)
    throw Error('请使用指定表头的 UTF-8 核对表');
  const byPosition = new Map<string, Trade[]>();
  const byExit = new Map<string, Trade[]>();
  for (const t of records) {
    for (const side of ['entry', 'exit'] as const) {
      const map = side === 'entry' ? byPosition : byExit;
      for (const id of bitgetOrderId(t, side).split('+')) {
        if (!id) continue;
        const key = t.symbol + '_' + id;
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(t);
      }
    }
  }
  const updates = new Map<string, Trade>();
  const seen = new Set<string>();
  const seenExits = new Set<string>();
  const usedEntries = new Set<string>();
  const skipped: string[] = [];
  for (const [index, line] of lines.entries()) {
    const [symbol, positionId, side, qty, orderTime, closeTime, ...amounts] =
      line.split(',').map((x) => x.trim());
    const exitId = linked ? amounts.pop() : '';
    const key = symbol + '_' + positionId;
    const fail = (reason: string) => {
      throw Error('第 ' + (index + 2) + ' 行' + reason);
    };
    if (
      !/^\d+$/.test(positionId) ||
      (linked && !/^\d+$/.test(exitId)) ||
      !symbol ||
      !['做多', '做空'].includes(side) ||
      amounts.length !== 6 ||
      ![qty, ...amounts].every((x) => /^[+-]?\d{1,12}(?:\.\d{1,10})?$/.test(x))
    )
      fail('格式有误');
    if (seen.has(key)) fail('仓位 ID 重复');
    seen.add(key);
    const exitKey = symbol + '_' + exitId;
    if (linked && seenExits.has(exitKey)) fail('平仓单号重复');
    seenExits.add(exitKey);
    const orderDate = linked && !orderTime ? '' : timestamp(orderTime),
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
    const open = matches[0];
    const exits = linked ? byExit.get(exitKey) || [] : matches;
    const t = exits[0];
    if (
      matches.length !== 1 ||
      exits.length !== 1 ||
      bitgetOrderId(open, 'entry') !== positionId ||
      !/^\d+$/.test(bitgetOrderId(t, 'entry')) ||
      !estimated(open) ||
      !estimated(t) ||
      open.bitget?.settlement?.allocated ||
      t.bitget?.settlement?.allocated ||
      (!linked && t.bitget?.ambiguous) ||
      (open !== t &&
        (open.bitget?.positionMatched ||
          t.bitget?.positionMatched ||
          open.bitget?.settlement ||
          t.bitget?.settlement)) ||
      open.quantity !== +qty ||
      open.direction !== t.direction ||
      t.quantity !== +qty ||
      t.direction !== (side === '做多' ? 'long' : 'short') ||
      (linked &&
        ['execution', 'ledger'].includes(t.bitget?.exitSource) &&
        Math.floor(Date.parse(t.exitDate) / 1000) !==
          Math.floor(Date.parse(exitDate) / 1000)) ||
      (linked && local(open.entryDate) > local(exitDate)) ||
      day(t) !== local(exitDate)
    ) {
      skipped.push(positionId);
      continue;
    }
    usedEntries.add(open.id);
    const notional = entryPrice * t.quantity * (t.multiplier || 1);
    updates.set(t.id, {
      ...t,
      tags: t.tags.map((tag) =>
        tag.startsWith('bitget-entry-') ? 'bitget-entry-' + positionId : tag,
      ),
      entryDate: open.entryDate,
      entryPrice,
      exitPrice,
      exitDate,
      profit,
      fees: -fee,
      profitPercent: (profit / notional) * 100,
      bitget: {
        gross,
        takeProfit: open.bitget?.takeProfit,
        stopLoss: open.bitget?.stopLoss,
        entrySource: open.bitget?.entrySource,
        exitSource: 'statement',
        statement: { positionId, swap, orderDate },
      },
    });
  }
  // 换配必须成组完成，不能让某个开仓号同时出现在已更新和未更新记录中。
  for (const id of usedEntries) {
    if (!updates.has(id))
      throw Error('仓位与平仓单未能成组匹配，请补齐涉及的全部订单后再核对');
  }
  return { updates, skipped };
}
