import { bitgetOrderId, type Trade } from './journal';

export function syncTradeKey(trade: Trade) {
  const order = trade.sourceOrderId || trade.id;
  if (trade.source === 'gate') {
    return JSON.stringify(['gate', order.replace(/^gate_/, '')]);
  }
  if (trade.source !== 'bitget') return;
  const symbol = trade.symbol.toUpperCase();
  const raw = order.replace(/^bitget_/, '');
  if (trade.status === 'closed') {
    const exit = bitgetOrderId(trade, 'exit') || raw.match(/_(\d+)_\d+$/)?.[1];
    if (exit) return JSON.stringify(['bitget', symbol, 'close', exit]);
  } else {
    const entry =
      bitgetOrderId(trade, 'entry').split('+')[0] ||
      raw.match(/_pos_(\d+)$/)?.[1] ||
      raw.match(/_(\d+)_open$/)?.[1];
    if (entry) return JSON.stringify(['bitget', symbol, 'open', entry]);
  }
  return JSON.stringify(['bitget', symbol, trade.status, raw]);
}

export function excludeTrades(
  current: Trade[],
  selected: Trade[],
  excluded: ReadonlySet<string>,
) {
  const ids = new Set(selected.map((t) => t.id));
  const keys = new Set(selected.map(syncTradeKey).filter(Boolean));
  for (const t of current) {
    const key = ids.has(t.id) && syncTradeKey(t);
    if (key) keys.add(key);
  }
  return {
    items: current.filter((t) => !ids.has(t.id) && !keys.has(syncTradeKey(t))),
    excluded: new Set([...excluded, ...keys]),
  };
}
