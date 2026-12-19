import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, Settings } from 'lucide-react';
import { toast } from 'sonner';
import { loadBitgetCredentials, loadGateCredentials } from '@/lib/credentials';
import { useJournal } from '@/lib/JournalProvider';
import { useTradeSourceView, resolveRecordSource } from '@/lib/tradeSource';
import { labels, type Trade as ITradeRecord } from '@/lib/journal';
import { Tabs } from '@/components/JournalUI';
import {
  fetchTodayGateTradfiOrders,
  fetchBitgetCfdTrades,
  type IGateTradfiOrderItem,
  type IBitgetCfdSyncTradeItem,
  type IFetchBitgetCfdTradesParams,
} from '@/api';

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
const BITGET_MAX_LOOKBACK_DAYS = 90;
const BITGET_OPEN_ENTRY_MARGIN_MS = 2 * 60 * 1000;

const getBitgetOpenEntryOrderId = (record: ITradeRecord): string | null => {
  if (record.status !== 'open') return null;
  const entryTag = record.tags?.find((tag) => tag.startsWith('bitget-entry-'));
  const fromTag = entryTag
    ? entryTag.slice('bitget-entry-'.length).split('+')[0]
    : '';
  if (fromTag) return fromTag;
  const sourceOrderId = record.sourceOrderId || '';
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

const BITGET_REBUILD_MARGIN_MS = 24 * 60 * 60 * 1000;

// 同步窗口必须早于已有记录的最早入场时间：否则窗口起点会截断开仓委托，
// 窗口内的平仓委托会被误判为开仓并与后续委托错误配对
const buildBitgetSyncPlan = (
  records: ITradeRecord[],
  options: { mode: 'incremental' | 'date' | 'full'; pickedStart?: number },
): IBitgetSyncPlan => {
  const now = Date.now();
  const oldestAllowed =
    now - BITGET_MAX_LOOKBACK_DAYS * BITGET_DAY_MS + 60 * 1000;
  const bitgetRecords = records.filter(
    (record) => resolveRecordSource(record) === 'bitget',
  );
  const symbols = Array.from(
    new Set(
      bitgetRecords
        .map((record) => record.symbol.toUpperCase())
        .filter(Boolean),
    ),
  );

  let earliestEntry = Number.POSITIVE_INFINITY;
  bitgetRecords.forEach((record) => {
    const entryTs = parseTradeTimestamp(record.entryDate);
    if (entryTs > 0) earliestEntry = Math.min(earliestEntry, entryTs);
    if (record.status === 'open' && entryTs > 0) {
      earliestEntry = Math.min(
        earliestEntry,
        entryTs - BITGET_OPEN_ENTRY_MARGIN_MS,
      );
    }
  });

  let startTime: number;
  if (options.mode === 'full') {
    startTime = now - 30 * BITGET_DAY_MS;
  } else if (options.mode === 'date') {
    startTime = options.pickedStart ?? now - 30 * BITGET_DAY_MS;
  } else {
    startTime = Number.isFinite(earliestEntry)
      ? earliestEntry - BITGET_REBUILD_MARGIN_MS
      : now - 30 * BITGET_DAY_MS;
  }

  if (Number.isFinite(earliestEntry)) {
    startTime = Math.min(startTime, earliestEntry - BITGET_REBUILD_MARGIN_MS);
  }
  startTime = Math.max(startTime, oldestAllowed);
  if (startTime >= now) startTime = now - 60 * 1000;

  return {
    params:
      options.mode === 'incremental' && symbols.length > 0
        ? { startTime, symbols: symbols.join(','), days: 30 }
        : { startTime, days: 30 },
    startTime,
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

const hasManualFields = (record: ITradeRecord) => {
  return Boolean(
    labels(record).length ||
    record.strategy?.trim() ||
    record.setupNotes?.trim() ||
    record.exitNotes?.trim() ||
    record.emotions?.trim(),
  );
};

const isInUnixDayRange = (dateText: string, from: number, to: number) => {
  if (!dateText) return false;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(dateText)
    ? `${dateText}T00:00:00`
    : dateText;
  const timestamp = Math.floor(new Date(normalized).getTime() / 1000);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return false;
  return timestamp >= from && timestamp <= to;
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
  entryDate:
    typeof trade.entryTime === 'number' && Number.isFinite(trade.entryTime)
      ? new Date(trade.entryTime).toISOString()
      : '',
  exitDate:
    trade.status === 'closed' &&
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

const getErrorMessage = (error: unknown, fallback: string) => {
  const maybe = error as {
    message?: string;
    response?: { data?: { message?: string } | string };
  };

  if (typeof maybe?.response?.data === 'string' && maybe.response.data) {
    return maybe.response.data;
  }
  if (
    maybe?.response?.data &&
    typeof maybe.response.data === 'object' &&
    typeof maybe.response.data.message === 'string'
  ) {
    return maybe.response.data.message;
  }
  if (typeof maybe?.message === 'string' && maybe.message) {
    return maybe.message;
  }
  return fallback;
};

export default function SyncPage() {
  const { all: trades, commit, date } = useJournal();
  const { sourceView, setSourceView } = useTradeSourceView();
  const [tab, setTab] = useState(sourceView === 'gate' ? 1 : 0);
  const [syncingTodayOrders, setSyncingTodayOrders] = useState(false);
  const [syncingBitget, setSyncingBitget] = useState(false);
  const [syncFromDate, setSyncFromDate] = useState('');
  const [mode, setMode] = useState(0);
  const [info, setInfo] = useState(['检查中', '检查中']);
  const [finished, finish] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    Promise.all([loadBitgetCredentials(), loadGateCredentials()])
      .then(([b, g]) =>
        setInfo([
          b ? (b.demo ? '模拟盘' : '实盘') : '未配置',
          g ? '已配置' : '未配置',
        ]),
      )
      .catch(() => setInfo(['读取失败', '读取失败']));
    return () => {
      active.current = false;
    };
  }, []);
  const busy = syncingBitget || syncingTodayOrders;
  const saveTrades = async (next: ITradeRecord[]) => {
    if (!active.current) return false;
    if (!(await commit(next))) return false;
    setSourceView(tab ? 'gate' : 'bitget');
    finish(true);
    return true;
  };
  const handleSyncTodayGateOrders = async () => {
    setSyncingTodayOrders(true);
    try {
      const data = await fetchTodayGateTradfiOrders({ limit: 100 });
      if (!active.current) return;
      const imported = data.items.map(mapGateOrderToTradeRecord);
      if (imported.length === 0) {
        toast.warning(data.diagnostics?.message || '今日暂无成交');
        return;
      }
      const nextTrades = trades.filter((record) => {
        if (record.source !== 'gate') return true;
        if (hasManualFields(record)) return true;
        return !isInUnixDayRange(
          record.entryDate,
          data.range.from,
          data.range.to,
        );
      });
      let createdCount = 0;
      let updatedCount = 0;

      imported.forEach((item) => {
        const index = nextTrades.findIndex(
          (record) =>
            record.source === 'gate' &&
            record.sourceOrderId === item.sourceOrderId,
        );

        if (index >= 0) {
          const existing = nextTrades[index];
          nextTrades[index] = {
            ...item,
            id: existing.id,
            strategy: existing.strategy,
            setupNotes: existing.setupNotes,
            exitNotes: existing.exitNotes,
            emotions: existing.emotions,
            tags: mergeGateTags(existing.tags, item.tags),
          };
          updatedCount += 1;
        } else {
          nextTrades.unshift(item);
          createdCount += 1;
        }
      });

      const removed = trades.filter(
        (r) => !nextTrades.some((n) => n.id === r.id),
      ).length;
      if (
        removed &&
        !confirm('同步将替换 ' + removed + ' 笔今日旧记录，继续吗？')
      )
        return;
      if (!(await saveTrades(nextTrades))) return;
      toast.success(
        `同步完成：新增 ${createdCount} 笔，更新 ${updatedCount} 笔今日 TradFi 订单`,
      );
    } catch (error) {
      if (!active.current) return;
      toast.error(getErrorMessage(error, '同步今日 TradFi 订单失败'));
    } finally {
      setSyncingTodayOrders(false);
    }
  };

  const handleSyncBitgetOrders = async (
    requestedMode: 'incremental' | 'date' | 'full',
  ) => {
    if (syncingBitget) return;
    const mode = requestedMode;
    const now = Date.now();
    let pickedStart: number | undefined;

    if (mode === 'date') {
      if (!syncFromDate) {
        toast.warning('请先选择起始日期');
        return;
      }
      const parsedStart = new Date(`${syncFromDate}T00:00:00`).getTime();
      if (!Number.isFinite(parsedStart)) {
        toast.warning('起始日期无效');
        return;
      }
      if (parsedStart >= now) {
        toast.warning('起始日期必须早于当前时间');
        return;
      }
      if (now - parsedStart > BITGET_MAX_LOOKBACK_DAYS * BITGET_DAY_MS) {
        toast.warning(
          `Bitget 历史委托最多可回溯 ${BITGET_MAX_LOOKBACK_DAYS} 天`,
        );
        return;
      }
      pickedStart = parsedStart;
    }

    const plan = buildBitgetSyncPlan(trades, { mode, pickedStart });
    const rangeFrom = plan.startTime;
    const params = plan.params;

    setSyncingBitget(true);
    try {
      const data = await fetchBitgetCfdTrades(params);
      if (!active.current) return;
      if (data.diagnostics?.errors?.length && !data.items.length)
        throw new Error(data.diagnostics.errors[0].message);
      if (mode === 'incremental' && data.items.length === 0) {
        toast.success('增量同步完成：没有新的 Bitget 成交');
        return;
      }

      const rawItems = data.items;
      const imported = rawItems.map(mapBitgetTradeToRecord);
      if (imported.length === 0) {
        toast.warning(data.diagnostics?.message || '未发现 Bitget 成交记录');
        return;
      }

      const rangeFromResolved = data.range?.from ?? rangeFrom;
      const recordLatestTimestamp = (record: ITradeRecord) =>
        Math.max(
          parseTradeTimestamp(record.entryDate),
          parseTradeTimestamp(record.exitDate),
        );
      // 同步窗口内的旧记录全部以本次完整配对结果为准；窗口之外的旧记录（超出 90 天回溯上限）保留
      const oldBitgetRecords = trades.filter(
        (record) => resolveRecordSource(record) === 'bitget',
      );
      const oldInWindow = oldBitgetRecords.filter((record) => {
        if (
          !data.diagnostics.symbolsWithOrders.includes(
            record.symbol.toUpperCase(),
          )
        )
          return false;
        const latest = recordLatestTimestamp(record);
        return latest <= 0 || latest >= rangeFromResolved;
      });
      const oldInWindowByOrderId = new Map<string, ITradeRecord>();
      oldInWindow.forEach((record) => {
        if (record.sourceOrderId)
          oldInWindowByOrderId.set(record.sourceOrderId, record);
      });

      // 本次结果中已平仓交易所引用的入场委托号
      const closingEntryOrderIds = new Set<string>();
      rawItems.forEach((item) => {
        if (item.exitOrderId) {
          item.entryOrderIds.forEach((orderId) =>
            closingEntryOrderIds.add(String(orderId)),
          );
        }
      });
      // 旧的「持仓中」记录若对应本次已平仓结果，会被替换为已平仓记录，并迁移复盘笔记
      const replacingOpenByEntryId = new Map<string, ITradeRecord>();
      oldInWindow.forEach((record) => {
        const entryOrderId = getBitgetOpenEntryOrderId(record);
        if (entryOrderId && closingEntryOrderIds.has(entryOrderId)) {
          replacingOpenByEntryId.set(entryOrderId, record);
        }
      });

      const oldInWindowIds = new Set(oldInWindow.map((record) => record.id));
      const baseTrades = trades.filter((record) => {
        if (resolveRecordSource(record) !== 'bitget') return true;
        return !oldInWindowIds.has(record.id);
      });

      const nextTrades = [...baseTrades];
      const created: ITradeRecord[] = [];
      const matchedOldIds = new Set<string>();
      let updatedCount = 0;

      imported.forEach((item, itemIndex) => {
        const existing = oldInWindowByOrderId.get(item.sourceOrderId);
        if (existing) {
          matchedOldIds.add(existing.id);
          nextTrades.push({
            ...item,
            id: existing.id,
            entryDate: item.entryDate || existing.entryDate || '',
            exitDate: item.exitDate || existing.exitDate || '',
            strategy: existing.strategy,
            setupNotes: existing.setupNotes,
            exitNotes: existing.exitNotes,
            emotions: existing.emotions,
            tags: mergeBitgetTags(existing.tags, item.tags),
          });
          updatedCount += 1;
          return;
        }

        let recordToCreate = item;
        const raw = rawItems[itemIndex];
        if (raw?.exitOrderId) {
          const oldOpen = raw.entryOrderIds
            .map((orderId) => replacingOpenByEntryId.get(String(orderId)))
            .find((record): record is ITradeRecord => Boolean(record));
          if (oldOpen) {
            matchedOldIds.add(oldOpen.id);
            recordToCreate = {
              ...item,
              strategy: oldOpen.strategy || '',
              setupNotes: oldOpen.setupNotes || '',
              exitNotes: oldOpen.exitNotes || '',
              emotions: oldOpen.emotions || '',
              tags: mergeBitgetTags(oldOpen.tags, item.tags),
            };
          }
        }
        created.push(recordToCreate);
      });

      const unmatched = oldInWindow.filter((r) => !matchedOldIds.has(r.id));
      if (unmatched.some(hasManualFields)) {
        toast.error(
          '同步结果无法匹配部分旧笔记，已停止写入。请核对账户与日期。',
        );
        return;
      }
      const removedCount = unmatched.length;
      if (
        removedCount &&
        !confirm('重新配对会移除 ' + removedCount + ' 笔未匹配旧记录，继续吗？')
      )
        return;
      if (!(await saveTrades([...created, ...nextTrades]))) return;
      if (data.diagnostics.errors.length)
        toast.warning(
          data.diagnostics.errors.length +
            ' 个品种同步失败，已保留对应的本地记录',
        );
      const warningText =
        data.diagnostics?.warnings?.length > 0
          ? `（${data.diagnostics.warnings[0]}）`
          : data.diagnostics?.missingTimeCount
            ? `（${data.diagnostics.missingTimeCount} 笔交易时间暂未取到）`
            : '';
      const modeLabel =
        mode === 'incremental'
          ? '已有品种同步'
          : mode === 'date'
            ? `按日期校准同步（${syncFromDate} 起）`
            : '全品种同步';
      const removedText =
        removedCount > 0 ? `，移除 ${removedCount} 笔失效记录` : '';
      toast.success(
        `${modeLabel}完成：新增 ${created.length} 笔，更新 ${updatedCount} 笔${removedText} Bitget 交易${warningText}`,
      );
    } catch (error) {
      if (!active.current) return;
      toast.error(getErrorMessage(error, '同步 Bitget 交易失败'));
    } finally {
      setSyncingBitget(false);
    }
  };

  return (
    <div className="stack editor">
      <section className="panel stack">
        <Tabs
          items={['Bitget', 'Gate']}
          value={tab}
          change={(i) => {
            if (!busy) {
              setTab(i);
              finish(false);
            }
          }}
          label="选择交易所"
        />
        <div className="line">
          <h2>{tab ? 'Gate TradFi' : 'Bitget CFD'}</h2>
          <small>{info[tab]}</small>
        </div>
        {tab ? (
          <p className="hint">同步今天的 TradFi 交易和持仓。</p>
        ) : (
          <>
            <label>
              同步范围
              <select
                value={mode}
                disabled={busy}
                onChange={(e) => setMode(+e.target.value)}
              >
                <option value="0">已有品种和当前持仓</option>
                <option value="1">全部品种 · 近 30 天</option>
                <option value="2">全部品种 · 指定开始日期</option>
              </select>
            </label>
            {mode === 2 && (
              <label>
                开始日期
                <input
                  type="date"
                  max={date}
                  value={syncFromDate}
                  onChange={(e) => setSyncFromDate(e.target.value)}
                />
              </label>
            )}
            <small>
              首次同步默认检查全部品种。为配对开平仓，系统可能向前补查历史订单，最多回溯
              90 天。
            </small>
          </>
        )}
        <p className="hint">
          同步会更新成交数据，保留匹配交易的复盘内容。请确认使用原来的账户，同步期间请留在此页。
        </p>
        <button
          className="primaryBtn"
          disabled={busy || !['已配置', '模拟盘', '实盘'].includes(info[tab])}
          onClick={() => {
            finish(false);
            if (tab) void handleSyncTodayGateOrders();
            else
              void handleSyncBitgetOrders(
                mode === 2 ? 'date' : mode === 1 ? 'full' : 'incremental',
              );
          }}
        >
          <RefreshCw className={busy ? 'animate-spin' : ''} />
          {busy ? '正在同步…' : '开始同步'}
        </button>
        {finished && (
          <Link className="secondaryBtn" to="/trades" replace>
            查看同步记录
          </Link>
        )}
        {!busy && (
          <Link className="textBtn" to="/settings">
            <Settings />
            设置交易所凭证
          </Link>
        )}
      </section>
    </div>
  );
}
