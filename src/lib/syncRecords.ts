import {
  local,
  labels,
  estimated,
  bitgetOrderId,
  type Trade as ITradeRecord,
} from './journal';
import type { PositionHistory, TimeMap } from './bitgetHistory';
import { syncTradeKey } from './tradeExclusions';
import type { IGateTradfiOrderItem } from './gateClient';
import type {
  IBitgetCfdSyncTrade as IBitgetCfdSyncTradeItem,
  ISyncBitgetTradesParams as IFetchBitgetCfdTradesParams,
} from './bitgetClient';

const parseSymbolFromContract = (contract: string) => {
  const normalized = contract
    .trim()
    .toUpperCase()
    .replace('-', '_')
    .replace('/', '_');
  return normalized.split('_')[0] || normalized;
};

const toIsoDateTime = (unixSeconds?: number) => {
  if (!unixSeconds || unixSeconds <= 0) return '';
  return new Date(unixSeconds * 1000).toISOString();
};

const parseTradeTimestamp = (value: string) => {
  if (!value) return 0;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? `${value}T00:00:00`
    : value;
  const ts = new Date(normalized).getTime();
  return Number.isFinite(ts) ? ts : 0;
};

const BITGET_DAY_MS = 24 * 60 * 60 * 1000;

function withBetterBitgetTimes(
  record: ITradeRecord,
  candidate: ITradeRecord | undefined,
) {
  if (!candidate || record.symbol !== candidate.symbol) return record;
  const score = (t: ITradeRecord, side: 'entry' | 'exit') => {
    const raw = t[side + 'Date'];
    if (!parseTradeTimestamp(raw)) return 0;
    const src = t.bitget?.[side + 'Source'];
    if (raw.length === 10 || src === 'day') return 1;
    return src === 'statement'
      ? 5
      : src === 'execution'
        ? 4
        : src === 'ledger'
          ? 3
          : 2;
  };
  let next = record;
  for (const side of ['entry', 'exit'] as const) {
    const orderKey = (t: ITradeRecord) =>
      bitgetOrderId(t, side) ||
      (side === 'entry' ? getBitgetOpenEntryOrderId(t) : null);
    const id = orderKey(record);
    if (!id || id !== orderKey(candidate)) continue;
    if (score(candidate, side) <= score(record, side)) continue;
    next = {
      ...next,
      [side + 'Date']: candidate[side + 'Date'],
      bitget: {
        ...next.bitget,
        [side + 'Source']:
          candidate.bitget?.[side + 'Source'] ??
          (candidate[side + 'Date'].length === 10 ? 'day' : 'approximate'),
      },
    };
  }
  return next;
}

const getBitgetOpenEntryOrderId = (record: ITradeRecord): string | null => {
  if (record.status !== 'open') return null;
  const entryTag = record.tags?.find((tag) => tag.startsWith('bitget-entry-'));
  const fromTag = entryTag
    ? entryTag.slice('bitget-entry-'.length).split('+')[0]
    : '';
  if (fromTag) return fromTag;
  const sourceOrderId = record.sourceOrderId || '';
  if (sourceOrderId.includes('_pos_'))
    return sourceOrderId.split('_pos_').pop();
  if (sourceOrderId.endsWith('_open')) {
    const parts = sourceOrderId.split('_');
    if (parts.length >= 2) return parts[parts.length - 2] || null;
  }
  return null;
};

interface IBitgetSyncPlan {
  params: IFetchBitgetCfdTradesParams;
  startTime: number;
}

export const buildBitgetSyncPlan = (
  records: ITradeRecord[],
  options: {
    mode: 'incremental' | 'date' | 'full' | 'symbols';
    pickedStart?: number;
    symbols?: string;
  },
): IBitgetSyncPlan => {
  const now = Date.now();
  const previous = records.filter((t) => t.source === 'bitget');
  const knownTimes = new Map<string, TimeMap>();
  const positions = new Map<string, PositionHistory>();
  const latest = new Map<string, number>();
  const seenExits = new Set<string>();
  let repairFrom = now;
  for (const t of previous) {
    const symbol = t.symbol.toUpperCase();
    if (!knownTimes.has(symbol)) knownTimes.set(symbol, new Map());
    const exit = bitgetOrderId(t, 'exit');
    const entry = getBitgetOpenEntryOrderId(t) || bitgetOrderId(t, 'entry');
    if (entry && !entry.includes('+')) {
      if (!positions.has(symbol))
        positions.set(symbol, { byExit: new Map(), openPrices: new Map() });
      const history = positions.get(symbol);
      const price =
        t.status === 'open' ? t.entryPrice : t.bitget?.positionOpenPrice;
      if (price > 0)
        history.openPrices.set(entry, { price, direction: t.direction });
      // 旧估算记录中的 FIFO 对应关系不能作为下一轮的证据。
      if (
        exit &&
        (t.bitget?.statement?.positionId === entry || t.bitget?.positionMatched)
      )
        history.byExit.set(exit, {
          entry,
          qty: t.quantity,
          direction: t.direction,
        });
    }
    if (exit && t.status === 'closed') {
      const key = symbol + '_' + exit;
      const time = parseTradeTimestamp(t.exitDate);
      if (seenExits.has(key) && time > now - 89 * BITGET_DAY_MS)
        repairFrom = Math.min(repairFrom, time);
      seenExits.add(key);
    }
    for (const side of ['entry', 'exit'] as const) {
      const prefix = 'bitget-' + side + '-';
      const id = t.tags
        ?.find((v) => v.startsWith(prefix))
        ?.slice(prefix.length);
      const time = parseTradeTimestamp(t[side + 'Date']);
      if (!time) continue;
      latest.set(symbol, Math.max(latest.get(symbol) || 0, time));
      // 合并平仓的入场时间只对应第一笔，不能复用到后续加仓。
      if (id)
        knownTimes.get(symbol).set(id.split('+')[0], {
          time,
          source:
            t[side + 'Date'].length === 10
              ? 'day'
              : t.bitget?.[side + 'Source'] || 'approximate',
        });
    }
  }
  let startTime = options.pickedStart ?? now - 30 * BITGET_DAY_MS;
  const incremental = options.mode === 'incremental' && knownTimes.size > 0;
  if (incremental) {
    // 每个已有品种都留出一天重叠。跨越起点的仓位需要包含原开仓单。
    startTime = Math.min(
      ...[...knownTimes.keys()].map((s) =>
        latest.has(s) ? latest.get(s) - BITGET_DAY_MS : startTime,
      ),
    );
    startTime = Math.min(startTime, repairFrom);
    // 近期估算单也重新查流水，覆盖周末及跨日开平仓。
    for (const t of previous) {
      const exit = parseTradeTimestamp(t.exitDate);
      if (estimated(t) && exit >= now - 7 * BITGET_DAY_MS)
        startTime = Math.min(startTime, exit);
    }
    const end = (t: ITradeRecord) =>
      t.status === 'open' ? now : parseTradeTimestamp(t.exitDate);
    for (const t of [...previous].sort((a, b) => end(b) - end(a))) {
      const entry = parseTradeTimestamp(t.entryDate);
      if (t.status === 'open' || parseTradeTimestamp(t.exitDate) >= startTime) {
        startTime = Math.min(startTime, entry || now - 30 * BITGET_DAY_MS);
      }
    }
    startTime = new Date(startTime).setHours(0, 0, 0, 0);
  }
  startTime = Math.max(startTime, now - 90 * BITGET_DAY_MS + 60000);
  return {
    startTime,
    params: {
      startTime,
      knownTimes,
      positions,
      symbols: incremental ? [...knownTimes.keys()].join(',') : options.symbols,
      onlyRequested: options.mode === 'symbols',
    },
  };
};

const isTradfiOrderClosed = (order: IGateTradfiOrderItem) => {
  if (typeof order.isClosed === 'boolean') return order.isClosed;
  const optType = order.orderOptType ?? 0;
  const isFullyFilled = order.remainingAmount <= 0;
  const hasFinishTime =
    typeof order.finishTime === 'number' && order.finishTime > 0;
  if (hasFinishTime && isFullyFilled) return true;
  if (optType >= 3) return true;
  if (typeof order.closePnl === 'number' && Number.isFinite(order.closePnl))
    return true;
  return false;
};

const mergeGateTags = (
  existingTags: string[] = [],
  incomingTags: string[] = [],
) => {
  const filteredExisting = existingTags.filter(
    (tag) =>
      !tag.startsWith('gate-status-') &&
      !tag.startsWith('gate-state-') &&
      !tag.startsWith('gate-order-opt-') &&
      !tag.startsWith('gate-source-'),
  );
  return Array.from(new Set([...filteredExisting, ...incomingTags]));
};

const mapGateOrderToTradeRecord = (
  order: IGateTradfiOrderItem,
): ITradeRecord => {
  const isClosed = isTradfiOrderClosed(order);
  const entryPrice = order.entryPrice ?? order.price;
  const exitPrice = order.exitPrice ?? (isClosed ? order.price : 0);
  const profit =
    isClosed && typeof order.closePnl === 'number' ? order.closePnl : 0;
  const profitPercentFromGate = order.profitPercent;
  const notional = Math.abs(entryPrice * order.amount);
  const profitPercent = isClosed
    ? typeof profitPercentFromGate === 'number' &&
      Number.isFinite(profitPercentFromGate)
      ? profitPercentFromGate
      : notional > 0
        ? (profit / notional) * 100
        : 0
    : 0;

  return {
    id: `gate_${order.id}`,
    symbol: parseSymbolFromContract(order.contract),
    direction: order.side === 'buy' ? 'long' : 'short',
    entryPrice,
    exitPrice,
    quantity: order.amount,
    entryDate: toIsoDateTime(order.createTime),
    exitDate: isClosed
      ? toIsoDateTime(order.finishTime || order.createTime)
      : '',
    profit,
    profitPercent,
    status: isClosed ? 'closed' : 'open',
    strategy: '',
    setupNotes: '',
    exitNotes: '',
    emotions: '',
    tags: [
      'gate',
      'tradfi',
      `gate-order-${order.id}`,
      `gate-status-${order.status}`,
      `gate-state-${order.state ?? 'unknown'}`,
      `gate-order-opt-${order.orderOptType ?? 'unknown'}`,
      `gate-source-${order.sourceType ?? 'unknown'}`,
    ],
    source: 'gate',
    sourceOrderId: order.id,
  };
};

const mergeBitgetTags = (
  existingTags: string[] = [],
  incomingTags: string[] = [],
) => {
  const filteredExisting = existingTags.filter(
    (tag) => !tag.startsWith('bitget-'),
  );
  return Array.from(new Set([...filteredExisting, ...incomingTags]));
};

const mapBitgetTradeToRecord = (
  trade: IBitgetCfdSyncTradeItem,
): ITradeRecord => ({
  id: `bitget_${trade.sourceOrderId}`,
  symbol: trade.symbol,
  direction: trade.direction,
  entryPrice: trade.entryPrice,
  exitPrice: trade.exitPrice,
  quantity: trade.quantity,
  multiplier: trade.contractSize,
  fees: trade.fee,
  bitget: {
    ambiguous: trade.ambiguous,
    netVerified: trade.netVerified,
    positionMatched: trade.positionMatched,
    positionOpenPrice: trade.positionOpenPrice,
    takeProfit: trade.takeProfit,
    stopLoss: trade.stopLoss,
    gross: trade.gross,
    entrySource: trade.entrySource,
    exitSource: trade.exitSource,
    settlement: trade.settlement,
  },
  entryDate:
    trade.entrySource === 'day'
      ? local(new Date(trade.entryTime).toISOString())
      : typeof trade.entryTime === 'number' && Number.isFinite(trade.entryTime)
        ? new Date(trade.entryTime).toISOString()
        : '',
  exitDate:
    trade.exitSource === 'day'
      ? local(new Date(trade.exitTime).toISOString())
      : trade.status === 'closed' &&
          typeof trade.exitTime === 'number' &&
          Number.isFinite(trade.exitTime)
        ? new Date(trade.exitTime).toISOString()
        : '',
  profit: trade.profit,
  profitPercent: trade.profitPercent,
  status: trade.status,
  strategy: '',
  setupNotes: '',
  exitNotes: '',
  emotions: '',
  tags: [
    'bitget',
    'bitget-cfd',
    `bitget-order-${trade.sourceOrderId}`,
    `bitget-status-${trade.status}`,
    ...(trade.entryOrderIds.length > 0
      ? [`bitget-entry-${trade.entryOrderIds.join('+')}`]
      : []),
    ...(trade.exitOrderId ? [`bitget-exit-${trade.exitOrderId}`] : []),
  ],
  source: 'bitget',
  sourceOrderId: trade.sourceOrderId,
});

export type SyncOptions = Parameters<typeof buildBitgetSyncPlan>[1];

export function mergeGate(
  trades: ITradeRecord[],
  orders: IGateTradfiOrderItem[],
  excluded?: ReadonlySet<string>,
) {
  const previous = new Map(
    trades.filter((t) => t.source === 'gate').map((t) => [t.sourceOrderId, t]),
  );
  const retained = new Map(trades.map((t) => [t.id, t]));
  let created = 0,
    updated = 0;
  for (const raw of orders) {
    if (!raw.id || raw.id === 'undefined' || !raw.contract)
      throw Error('Gate 订单缺少编号或品种，已暂停写入');
    const item = mapGateOrderToTradeRecord(raw);
    if (excluded?.has(syncTradeKey(item))) continue;
    const existing = previous.get(raw.id);
    if (existing) {
      if (existing.status === 'closed' && item.status === 'open') continue;
      const merged = {
        ...existing,
        ...item,
        id: existing.id,
        entryDate: item.entryDate || existing.entryDate,
        strategy: existing.strategy,
        setupNotes: existing.setupNotes,
        exitNotes: existing.exitNotes,
        emotions: existing.emotions,
        tags: mergeGateTags(existing.tags, item.tags),
      };
      if (JSON.stringify(existing) === JSON.stringify(merged)) continue;
      retained.set(existing.id, merged);
      updated++;
    } else {
      retained.set(item.id, item);
      created++;
    }
  }
  return { next: [...retained.values()], created, updated, protectedCount: 0 };
}

export function mergeBitget(
  trades: ITradeRecord[],
  items: IBitgetCfdSyncTradeItem[],
  excluded?: ReadonlySet<string>,
) {
  if (excluded?.size)
    items = items.filter(
      (raw) => !excluded.has(syncTradeKey(mapBitgetTradeToRecord(raw))),
    );
  const previous = trades.filter((r) => r.source === 'bitget');
  const byId = new Map(previous.map((t) => [t.sourceOrderId, t]));
  const entryKey = (symbol: string, id: string) =>
    symbol.toUpperCase() + '_' + id;
  const opens = new Map(
    previous
      .filter((t) => getBitgetOpenEntryOrderId(t))
      .map((t) => [entryKey(t.symbol, getBitgetOpenEntryOrderId(t)), t]),
  );
  const retained = new Map(trades.map((t) => [t.id, t]));
  // 旧版按平仓单号加分笔序号存储。只替换本轮重新配对覆盖到的记录，
  // 不能因增量范围、接口失败或别的品种没有返回而清除历史。
  const exits = new Map<string, IBitgetCfdSyncTradeItem>();
  const entries = new Map<string, IBitgetCfdSyncTradeItem[]>();
  for (const t of items) {
    if (t.status !== 'closed') continue;
    const key = entryKey(t.symbol, t.exitOrderId);
    if (exits.has(key)) throw Error('同一平仓单重复返回，已暂停写入');
    exits.set(key, t);
    for (const id of t.entryOrderIds) {
      const k = entryKey(t.symbol, id);
      if (!entries.has(k)) entries.set(k, []);
      entries.get(k).push(t);
    }
  }
  const obsolete = new Map<string, ITradeRecord[]>();
  for (const t of previous) {
    if (t.status !== 'closed') continue;
    const exit = bitgetOrderId(t, 'exit');
    if (!exit) continue;
    const key = entryKey(t.symbol, exit);
    let replacement = exits.get(key);
    if (!replacement) {
      // 窗口首单曾被错当作开仓。新配对中旧开、平两个编号的角色均已翻转。
      const priorEntry = bitgetOrderId(t, 'entry');
      const corrected = entries.get(key);
      if (!corrected?.length || !exits.has(entryKey(t.symbol, priorEntry)))
        continue;
      replacement = corrected[0];
    }
    if (
      replacement.sourceOrderId === t.sourceOrderId &&
      byId.get(t.sourceOrderId) === t
    )
      continue;
    if (
      t.bitget?.statement ||
      (t.bitget?.settlement &&
        (!t.bitget.settlement.allocated || !replacement.settlement))
    )
      throw Error('新的配对与已核对的平仓单冲突，保留本机记录');
    if (!obsolete.has(replacement.sourceOrderId))
      obsolete.set(replacement.sourceOrderId, []);
    obsolete.get(replacement.sourceOrderId).push(t);
  }
  const current = new Set(
    items
      .filter((t) => t.status === 'open')
      .map((t) =>
        entryKey(
          t.symbol,
          t.entryOrderIds[0] || t.sourceOrderId.split('_pos_').pop(),
        ),
      ),
  );
  let created = 0,
    updated = 0,
    protectedCount = 0;
  for (const raw of items) {
    const item = mapBitgetTradeToRecord(raw);
    const keys = (
      raw.entryOrderIds.length
        ? raw.entryOrderIds
        : [item.sourceOrderId.split('_pos_')[1]]
    ).map((id) => entryKey(item.symbol, id));
    const oldOpen = opens.get(keys[0]);
    const existing =
      byId.get(item.sourceOrderId) ||
      (item.status === 'open' ? oldOpen : undefined);
    const extras = obsolete.get(item.sourceOrderId) || [];
    if (existing?.bitget?.statement) {
      // 只为已核对的同一开仓单补充缺少的止盈止损，核对表里的成交与金额不变。
      const meta = existing.bitget;
      let next = withBetterBitgetTimes(existing, item);
      if (
        bitgetOrderId(item, 'entry') === meta.statement.positionId &&
        ((!meta.takeProfit && raw.takeProfit) ||
          (!meta.stopLoss && raw.stopLoss))
      ) {
        next = {
          ...next,
          bitget: {
            ...next.bitget,
            takeProfit: meta.takeProfit ?? raw.takeProfit,
            stopLoss: meta.stopLoss ?? raw.stopLoss,
          },
        };
      }
      if (next !== existing) {
        retained.set(existing.id, next);
        updated++;
      }
      protectedCount++;
      continue;
    }
    if (
      existing?.bitget?.settlement &&
      (!item.bitget.settlement ||
        (existing.bitget.settlement.entryMatched &&
          (!existing.bitget.ambiguous || existing.bitget.netVerified) &&
          !item.bitget.settlement.entryMatched))
    ) {
      const next = withBetterBitgetTimes(existing, item);
      if (next !== existing) {
        retained.set(existing.id, next);
        updated++;
      }
      protectedCount++;
      continue;
    }
    const finishedOpens =
      item.status === 'closed'
        ? keys
            .filter((k) => !current.has(k))
            .map((k) => opens.get(k))
            .filter((t) => t && retained.get(t.id)?.status === 'open')
        : [];
    const carry = existing || finishedOpens[0];
    const notes = [
      existing,
      ...extras,
      ...finishedOpens,
      !existing && oldOpen,
    ].filter(Boolean);
    const combine = (
      field: 'strategy' | 'setupNotes' | 'exitNotes' | 'emotions',
    ) => [...new Set(notes.map((t) => t[field]).filter(Boolean))].join('\n');
    const next = withBetterBitgetTimes(
      {
        ...carry,
        ...item,
        id: carry?.id || item.id,
        strategy: combine('strategy'),
        setupNotes: combine('setupNotes'),
        exitNotes: combine('exitNotes'),
        emotions: combine('emotions'),
        tags: mergeBitgetTags(
          notes.flatMap((t) => t.tags || []),
          item.tags,
        ),
      },
      carry,
    );
    for (const old of [...extras, ...finishedOpens]) {
      if (old.id !== next.id && retained.delete(old.id)) updated++;
    }
    if (!existing || JSON.stringify(existing) !== JSON.stringify(next)) {
      retained.set(next.id, next);
      if (carry) updated++;
      else created++;
    }
  }

  return { next: [...retained.values()], created, updated, protectedCount };
}
