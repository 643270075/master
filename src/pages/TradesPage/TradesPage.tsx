import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { DataTable as Table, type IDataTableProps as TableProps } from '@/components/ui/data-table';
import {
  fetchTodayGateTradfiOrders,
  fetchBitgetCfdTrades,
  type IGateTradfiOrderItem,
  type IBitgetCfdSyncTradeItem,
  type IFetchBitgetCfdTradesParams,
} from '@/api';
import { loadTradeRecords, saveTradeRecords } from '@/lib/tradeStore';
import { format } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  PlusIcon,
  SearchIcon,
  TrendingUpIcon,
  TrendingDownIcon,
  MinusIcon,
  RefreshCwIcon,
  LoaderCircleIcon,
  Trash2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  ArrowRightIcon,
  CalendarIcon,
  ClockIcon,
  InboxIcon,
  MoreHorizontalIcon,
  SlidersHorizontalIcon,
  XIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import {
  matchesSourceView,
  resolveRecordSource,
  useTradeSourceView,
} from '@/lib/tradeSource';

interface ITradeRecord {
  id: string;
  symbol: string;
  direction: 'long' | 'short';
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  entryDate: string;
  exitDate: string;
  profit: number;
  profitPercent: number;
  status: 'open' | 'closed';
  strategy?: string;
  setupNotes?: string;
  exitNotes?: string;
  emotions?: string;
  tags?: string[];
  source?: 'manual' | 'gate' | 'bitget';
  sourceOrderId?: string;
}

interface ITradesPageProps {}

const parseSymbolFromContract = (contract: string) => {
  const normalized = contract.trim().toUpperCase().replace('-', '_').replace('/', '_');
  return normalized.split('_')[0] || normalized;
};

const toIsoDateTime = (unixSeconds?: number) => {
  if (!unixSeconds || unixSeconds <= 0) return '';
  return new Date(unixSeconds * 1000).toISOString();
};

const parseTradeTimestamp = (value: string) => {
  if (!value) return 0;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value;
  const ts = new Date(normalized).getTime();
  return Number.isFinite(ts) ? ts : 0;
};

// 与看板日历保持一致：按平仓日期（本地时区）归集到 YYYY-MM-DD
const getTradeDateKey = (value: string) => {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return format(date, 'yyyy-MM-dd');
};

const formatTradeDateTime = (value: string) => {
  const ts = parseTradeTimestamp(value);
  if (!ts) return value || '--';
  return format(new Date(ts), 'yyyy-MM-dd HH:mm:ss');
};

const BITGET_DAY_MS = 24 * 60 * 60 * 1000;
const BITGET_MAX_LOOKBACK_DAYS = 90;
const BITGET_OPEN_ENTRY_MARGIN_MS = 2 * 60 * 1000;

const getBitgetOpenEntryOrderId = (record: ITradeRecord): string | null => {
  if (record.status !== 'open') return null;
  const entryTag = record.tags?.find((tag) => tag.startsWith('bitget-entry-'));
  const fromTag = entryTag ? entryTag.slice('bitget-entry-'.length).split('+')[0] : '';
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
  const oldestAllowed = now - BITGET_MAX_LOOKBACK_DAYS * BITGET_DAY_MS + 60 * 1000;
  const bitgetRecords = records.filter((record) => resolveRecordSource(record) === 'bitget');
  const symbols = Array.from(
    new Set(bitgetRecords.map((record) => record.symbol.toUpperCase()).filter(Boolean)),
  );

  let earliestEntry = Number.POSITIVE_INFINITY;
  bitgetRecords.forEach((record) => {
    const entryTs = parseTradeTimestamp(record.entryDate);
    if (entryTs > 0) earliestEntry = Math.min(earliestEntry, entryTs);
    if (record.status === 'open' && entryTs > 0) {
      earliestEntry = Math.min(earliestEntry, entryTs - BITGET_OPEN_ENTRY_MARGIN_MS);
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
    params: symbols.length > 0 ? { startTime, symbols: symbols.join(','), days: 30 } : { startTime, days: 30 },
    startTime,
  };
};

const isTradfiOrderClosed = (order: IGateTradfiOrderItem) => {
  if (typeof order.isClosed === 'boolean') return order.isClosed;
  const optType = order.orderOptType ?? 0;
  const isFullyFilled = order.remainingAmount <= 0;
  const hasFinishTime = typeof order.finishTime === 'number' && order.finishTime > 0;
  if (hasFinishTime && isFullyFilled) return true;
  if (optType >= 3) return true;
  if (typeof order.closePnl === 'number' && Number.isFinite(order.closePnl)) return true;
  return false;
};

const hasManualFields = (record: ITradeRecord) => {
  return Boolean(
    record.strategy?.trim() ||
    record.setupNotes?.trim() ||
    record.exitNotes?.trim() ||
    record.emotions?.trim(),
  );
};

const isInUnixDayRange = (dateText: string, from: number, to: number) => {
  if (!dateText) return false;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(dateText) ? `${dateText}T00:00:00` : dateText;
  const timestamp = Math.floor(new Date(normalized).getTime() / 1000);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return false;
  return timestamp >= from && timestamp <= to;
};

const mergeGateTags = (existingTags: string[] = [], incomingTags: string[] = []) => {
  const filteredExisting = existingTags.filter(
    (tag) =>
      !tag.startsWith('gate-status-') &&
      !tag.startsWith('gate-state-') &&
      !tag.startsWith('gate-order-opt-') &&
      !tag.startsWith('gate-source-'),
  );
  return Array.from(new Set([...filteredExisting, ...incomingTags]));
};

const mapGateOrderToTradeRecord = (order: IGateTradfiOrderItem): ITradeRecord => {
  const isClosed = isTradfiOrderClosed(order);
  const entryPrice = order.entryPrice ?? order.price;
  const exitPrice = order.exitPrice ?? (isClosed ? order.price : 0);
  const profit = isClosed && typeof order.closePnl === 'number' ? order.closePnl : 0;
  const profitPercentFromGate = order.profitPercent;
  const notional = Math.abs(entryPrice * order.amount);
  const profitPercent = isClosed
    ? (typeof profitPercentFromGate === 'number' && Number.isFinite(profitPercentFromGate)
      ? profitPercentFromGate
      : (notional > 0 ? (profit / notional) * 100 : 0))
    : 0;

  return {
    id: `gate_${order.id}`,
    symbol: parseSymbolFromContract(order.contract),
    direction: order.side === 'buy' ? 'long' : 'short',
    entryPrice,
    exitPrice,
    quantity: order.amount,
    entryDate: toIsoDateTime(order.createTime),
    exitDate: isClosed ? toIsoDateTime(order.finishTime || order.createTime) : '',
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

const mergeBitgetTags = (existingTags: string[] = [], incomingTags: string[] = []) => {
  const filteredExisting = existingTags.filter((tag) => !tag.startsWith('bitget-'));
  return Array.from(new Set([...filteredExisting, ...incomingTags]));
};

const mapBitgetTradeToRecord = (trade: IBitgetCfdSyncTradeItem): ITradeRecord => ({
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
    trade.status === 'closed' && typeof trade.exitTime === 'number' && Number.isFinite(trade.exitTime)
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
    ...(trade.entryOrderIds.length > 0 ? [`bitget-entry-${trade.entryOrderIds.join('+')}`] : []),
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

const MOBILE_PAGE_SIZE = 12;

interface IMobileTradeGroup {
  key: string;
  label: string;
  weekday: string;
  trades: ITradeRecord[];
  profit: number;
  closedCount: number;
}

const formatShortTradeTime = (value: string) => {
  const ts = parseTradeTimestamp(value);
  if (!ts) return '';
  return format(new Date(ts), 'MM-dd HH:mm');
};

const formatCardPrice = (value: number) =>
  `$${Number(value || 0).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const formatSignedUsd = (value: number) =>
  `${value > 0 ? '+' : value < 0 ? '-' : ''}$${Math.abs(Number(value || 0)).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const formatSignedPercent = (value: number) =>
  `${value > 0 ? '+' : ''}${Number(value || 0).toFixed(2)}%`;

const getProfitToneClass = (value: number) =>
  value > 0 ? 'text-green-600' : value < 0 ? 'text-red-600' : 'text-foreground';

const groupTradesForMobile = (trades: ITradeRecord[]): IMobileTradeGroup[] => {
  const groups: IMobileTradeGroup[] = [];
  const map = new Map<string, IMobileTradeGroup>();
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  trades.forEach((trade) => {
    const dateValue = trade.exitDate || trade.entryDate;
    const key = getTradeDateKey(dateValue) || 'unknown';
    let group = map.get(key);
    if (!group) {
      let label = '时间未知';
      let weekday = '';
      if (key !== 'unknown') {
        const date = new Date(`${key}T00:00:00`);
        label = `${date.getMonth() + 1}月${date.getDate()}日`;
        weekday = weekdays[date.getDay()] || '';
      }
      group = { key, label, weekday, trades: [], profit: 0, closedCount: 0 };
      map.set(key, group);
      groups.push(group);
    }
    group.trades.push(trade);
    if (trade.status === 'closed') {
      group.profit += Number(trade.profit || 0);
      group.closedCount += 1;
    }
  });

  return groups.sort((a, b) => {
    if (a.key === 'unknown') return 1;
    if (b.key === 'unknown') return -1;
    return b.key.localeCompare(a.key);
  });
};

const TradesPage: React.FC<ITradesPageProps> = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { sourceView } = useTradeSourceView();
  const [trades, setTrades] = useState<ITradeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncingTodayOrders, setSyncingTodayOrders] = useState(false);
  const [syncingBitget, setSyncingBitget] = useState(false);
  const [syncFromDate, setSyncFromDate] = useState('');
  const [clearTarget, setClearTarget] = useState<'bitget' | 'gate' | 'all' | null>(null);
  const [clearMenuOpen, setClearMenuOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  // 筛选状态
  const [searchSymbol, setSearchSymbol] = useState('');
  const [filterDirection, setFilterDirection] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterStrategy, setFilterStrategy] = useState<string>('all');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [showDateSync, setShowDateSync] = useState(false);
  const [mobileVisibleCount, setMobileVisibleCount] = useState(MOBILE_PAGE_SIZE);

  // 来自看板日历双击的日期筛选（?date=YYYY-MM-DD）
  const rawDateParam = searchParams.get('date') || '';
  const dateFilter = useMemo(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDateParam)) return '';
    const parsed = new Date(`${rawDateParam}T00:00:00`);
    if (Number.isNaN(parsed.getTime()) || format(parsed, 'yyyy-MM-dd') !== rawDateParam) {
      return '';
    }
    return rawDateParam;
  }, [rawDateParam]);

  const clearDateFilter = () => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('date');
        return next;
      },
      { replace: true },
    );
  };

  useEffect(() => {
    let mounted = true;
    void (async () => {
      const loaded = await loadTradeRecords<ITradeRecord>();
      if (!mounted) return;
      setTrades(loaded);
      setLoading(false);
    })();

    return () => {
      mounted = false;
    };
  }, []);

  const saveTrades = async (newTrades: ITradeRecord[]) => {
    setTrades(newTrades);
    await saveTradeRecords(newTrades);
  };

  const handleSyncTodayGateOrders = async () => {
    setSyncingTodayOrders(true);
    try {
      const data = await fetchTodayGateTradfiOrders({ limit: 100 });
      const imported = data.items.map(mapGateOrderToTradeRecord);
      if (imported.length === 0 && data.diagnostics?.message) {
        toast.warning(data.diagnostics.message);
      }
      const nextTrades = trades.filter((record) => {
        if (record.source !== 'gate') return true;
        if (hasManualFields(record)) return true;
        const isNewPositionStyle = (record.tags || []).some((tag) =>
          tag === 'gate-source-position_history' || tag === 'gate-source-position_open',
        );
        if (!isNewPositionStyle) return false;
        if (!isInUnixDayRange(record.entryDate, data.range.from, data.range.to)) return true;
        return false;
      });
      let createdCount = 0;
      let updatedCount = 0;

      imported.forEach((item) => {
        const index = nextTrades.findIndex((record) => record.sourceOrderId === item.sourceOrderId);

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

      await saveTrades(nextTrades);
      toast.success(`同步完成：新增 ${createdCount} 笔，更新 ${updatedCount} 笔今日 TradFi 订单`);
    } catch (error) {
      toast.error(getErrorMessage(error, '同步今日 TradFi 订单失败'));
    } finally {
      setSyncingTodayOrders(false);
    }
  };

  const handleSyncBitgetOrders = async (requestedMode: 'incremental' | 'date' | 'full') => {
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
        toast.warning(`Bitget 历史委托最多可回溯 ${BITGET_MAX_LOOKBACK_DAYS} 天`);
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
        Math.max(parseTradeTimestamp(record.entryDate), parseTradeTimestamp(record.exitDate));
      // 同步窗口内的旧记录全部以本次完整配对结果为准；窗口之外的旧记录（超出 90 天回溯上限）保留
      const oldBitgetRecords = trades.filter(
        (record) => resolveRecordSource(record) === 'bitget',
      );
      const oldInWindow = oldBitgetRecords.filter((record) => {
        const latest = recordLatestTimestamp(record);
        return latest <= 0 || latest >= rangeFromResolved;
      });
      const oldInWindowByOrderId = new Map<string, ITradeRecord>();
      oldInWindow.forEach((record) => {
        if (record.sourceOrderId) oldInWindowByOrderId.set(record.sourceOrderId, record);
      });

      // 本次结果中已平仓交易所引用的入场委托号
      const closingEntryOrderIds = new Set<string>();
      rawItems.forEach((item) => {
        if (item.exitOrderId) {
          item.entryOrderIds.forEach((orderId) => closingEntryOrderIds.add(String(orderId)));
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

      const removedCount = oldInWindow.filter((record) => !matchedOldIds.has(record.id)).length;
      await saveTrades([...created, ...nextTrades]);
      const warningText =
        data.diagnostics?.warnings?.length > 0
          ? `（${data.diagnostics.warnings[0]}）`
          : data.diagnostics?.missingTimeCount
            ? `（${data.diagnostics.missingTimeCount} 笔交易时间暂未取到）`
            : '';
      const modeLabel =
        mode === 'incremental'
          ? '全量校准同步'
          : mode === 'date'
            ? `按日期校准同步（${syncFromDate} 起）`
            : '全量同步（近 30 天）';
      const removedText = removedCount > 0 ? `，移除 ${removedCount} 笔失效记录` : '';
      toast.success(
        `${modeLabel}完成：新增 ${created.length} 笔，更新 ${updatedCount} 笔${removedText} Bitget 交易${warningText}`,
      );
    } catch (error) {
      toast.error(getErrorMessage(error, '同步 Bitget 交易失败'));
    } finally {
      setSyncingBitget(false);
    }
  };

  const handleClearConfirm = async () => {
    if (!clearTarget) return;
    setClearing(true);
    try {
      const remaining =
        clearTarget === 'all'
          ? []
          : trades.filter((record) => resolveRecordSource(record) !== clearTarget);
      const removedCount = trades.length - remaining.length;
      await saveTrades(remaining);
      const label =
        clearTarget === 'bitget' ? 'Bitget' : clearTarget === 'gate' ? 'Gate' : '全部';
      toast.success(`已清空${label}记录 ${removedCount} 条`);
      setClearTarget(null);
    } catch (error) {
      toast.error(getErrorMessage(error, '清空交易记录失败'));
    } finally {
      setClearing(false);
    }
  };

  // 当前来源视图下的交易
  const sourceScopedTrades = useMemo(
    () => trades.filter((trade) => matchesSourceView(trade, sourceView)),
    [trades, sourceView],
  );

  const bitgetRecordCount = useMemo(
    () => trades.filter((trade) => resolveRecordSource(trade) === 'bitget').length,
    [trades],
  );
  const gateRecordCount = useMemo(
    () => trades.filter((trade) => resolveRecordSource(trade) === 'gate').length,
    [trades],
  );

  // 获取所有策略标签
  const strategies = useMemo(() => {
    const strategySet = new Set<string>();
    sourceScopedTrades.forEach((trade) => {
      if (trade.strategy) {
        strategySet.add(trade.strategy);
      }
    });
    return Array.from(strategySet);
  }, [sourceScopedTrades]);

  // 筛选后的交易列表
  const filteredTrades = useMemo(() => {
    const matched = sourceScopedTrades.filter((trade) => {
      if (dateFilter) {
        if (trade.status !== 'closed') return false;
        if (getTradeDateKey(trade.exitDate || trade.entryDate) !== dateFilter) return false;
      }
      if (searchSymbol && !trade.symbol.toLowerCase().includes(searchSymbol.toLowerCase())) {
        return false;
      }
      if (filterDirection !== 'all' && trade.direction !== filterDirection) {
        return false;
      }
      if (filterStatus !== 'all' && trade.status !== filterStatus) {
        return false;
      }
      if (filterStrategy !== 'all' && trade.strategy !== filterStrategy) {
        return false;
      }
      return true;
    });
    return [...matched].sort((a, b) => {
      const diff = parseTradeTimestamp(b.entryDate) - parseTradeTimestamp(a.entryDate);
      if (diff !== 0) return diff;
      return parseTradeTimestamp(b.exitDate) - parseTradeTimestamp(a.exitDate);
    });
  }, [
    sourceScopedTrades,
    dateFilter,
    searchSymbol,
    filterDirection,
    filterStatus,
    filterStrategy,
  ]);

  useEffect(() => {
    setMobileVisibleCount(MOBILE_PAGE_SIZE);
  }, [searchSymbol, filterDirection, filterStatus, filterStrategy, dateFilter, sourceView]);

  const activeFilterCount =
    (filterDirection !== 'all' ? 1 : 0) +
    (filterStatus !== 'all' ? 1 : 0) +
    (filterStrategy !== 'all' ? 1 : 0) +
    (dateFilter ? 1 : 0);

  const resetAllFilters = () => {
    setSearchSymbol('');
    setFilterDirection('all');
    setFilterStatus('all');
    setFilterStrategy('all');
    if (dateFilter) clearDateFilter();
  };

  const mobileTrades = useMemo(
    () => filteredTrades.slice(0, mobileVisibleCount),
    [filteredTrades, mobileVisibleCount],
  );
  const mobileGroups = useMemo(() => groupTradesForMobile(mobileTrades), [mobileTrades]);

  const todayDateValue = format(new Date(), 'yyyy-MM-dd');
  const minSyncDateValue = format(
    new Date(Date.now() - (BITGET_MAX_LOOKBACK_DAYS - 1) * BITGET_DAY_MS),
    'yyyy-MM-dd',
  );
  const clearTargetLabel =
    clearTarget === 'bitget' ? 'Bitget' : clearTarget === 'gate' ? 'Gate' : '全部';
  const clearTargetCount =
    clearTarget === 'bitget'
      ? bitgetRecordCount
      : clearTarget === 'gate'
        ? gateRecordCount
        : trades.length;

  // 表格列定义
  const columns: TableProps<ITradeRecord>['columns'] = [
    {
      title: '标的',
      dataIndex: 'symbol',
      key: 'symbol',
      fixed: 'left',
      width: 100,
      render: (symbol: string) => (
        <span className="font-mono font-semibold text-foreground">{symbol}</span>
      ),
    },
    {
      title: '方向',
      dataIndex: 'direction',
      key: 'direction',
      width: 90,
      render: (direction: 'long' | 'short') => (
        <Badge
          variant="outline"
          className={`font-mono text-xs ${
            direction === 'long'
              ? 'bg-green-50 text-green-700 border-green-200'
              : 'bg-red-50 text-red-700 border-red-200'
          }`}
        >
          {direction === 'long' ? (
            <TrendingUpIcon className="mr-1 h-3 w-3" />
          ) : (
            <TrendingDownIcon className="mr-1 h-3 w-3" />
          )}
          {direction === 'long' ? '做多' : '做空'}
        </Badge>
      ),
    },
    {
      title: '入场价',
      dataIndex: 'entryPrice',
      key: 'entryPrice',
      width: 120,
      render: (price: number) => (
        <span className="font-mono text-foreground">
          ${Number(price || 0).toLocaleString()}
        </span>
      ),
    },
    {
      title: '出场价',
      dataIndex: 'exitPrice',
      key: 'exitPrice',
      width: 120,
      render: (price: number, record: ITradeRecord) => (
        <span className="font-mono text-muted-foreground">
          {record.status === 'open' ? '-' : `$${Number(price || 0).toLocaleString()}`}
        </span>
      ),
    },
    {
      title: '数量(手)',
      dataIndex: 'quantity',
      key: 'quantity',
      width: 100,
      render: (qty: number) => <span className="font-mono text-foreground">{Number(qty || 0)}</span>,
    },
    {
      title: '盈亏',
      dataIndex: 'profit',
      key: 'profit',
      width: 140,
      render: (profit: number, record: ITradeRecord) => {
        if (record.status === 'open') {
          return (
            <span className="font-mono text-muted-foreground flex items-center">
              <MinusIcon className="h-3 w-3 mr-1" />
              --
            </span>
          );
        }
        const isProfit = profit >= 0;
        return (
          <span
            className={`font-mono font-semibold flex items-center ${
              isProfit ? 'text-green-600' : 'text-red-600'
            }`}
          >
            {isProfit ? '+' : ''}${profit.toLocaleString()}
          </span>
        );
      },
    },
    {
      title: '盈亏%',
      dataIndex: 'profitPercent',
      key: 'profitPercent',
      width: 100,
      render: (percent: number, record: ITradeRecord) => {
        if (record.status === 'open') {
          return <span className="font-mono text-muted-foreground">--</span>;
        }
        const isProfit = percent >= 0;
        return (
          <span
            className={`font-mono font-semibold ${
              isProfit ? 'text-green-600' : 'text-red-600'
            }`}
          >
            {isProfit ? '+' : ''}{percent.toFixed(2)}%
          </span>
        );
      },
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (status: 'open' | 'closed') => (
        <Badge
          variant="outline"
          className={`font-mono text-xs ${
            status === 'open'
              ? 'bg-amber-50 text-amber-700 border-amber-200'
              : 'bg-gray-50 text-gray-700 border-gray-200'
          }`}
        >
          {status === 'open' ? '持仓中' : '已平仓'}
        </Badge>
      ),
    },
    // {
    //   title: '来源',
    //   dataIndex: 'source',
    //   key: 'source',
    //   width: 90,
    //   render: (source: ITradeRecord['source']) => (
    //     source === 'gate' ? (
    //       <Badge variant="secondary" className="font-mono text-xs">
    //         Gate
    //       </Badge>
    //     ) : (
    //       <Badge variant="outline" className="font-mono text-xs text-muted-foreground">
    //         手动
    //       </Badge>
    //     )
    //   ),
    // },
    // {
    //   title: '策略',
    //   dataIndex: 'strategy',
    //   key: 'strategy',
    //   width: 120,
    //   render: (strategy: string) =>
    //     strategy ? (
    //       <Badge variant="secondary" className="font-mono text-xs">
    //         {strategy}
    //       </Badge>
    //     ) : (
    //       <span className="text-muted-foreground">--</span>
    //     ),
    // },
    {
      title: '入场日期',
      dataIndex: 'entryDate',
      key: 'entryDate',
      width: 130,
      render: (date: string, record: ITradeRecord) => (
        <span className="font-mono text-muted-foreground text-sm whitespace-nowrap">
          {date ? formatTradeDateTime(date) : record.source === 'bitget' ? '时间未知' : '--'}
        </span>
      ),
    },
  ];

  return (
    <>
      <style>{`
        .trades-page {
          animation: fadeIn 0.3s ease-out;
        }
        @keyframes fadeIn {
          from {
            opacity: 0;
            transform: translateY(10px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
        .mono-number {
          font-family: 'JetBrains Mono', monospace;
          font-feature-settings: 'tnum';
        }
      `}</style>

      <section className="w-full trades-page">
        {/* 页面标题 */}
        <div className="mb-4 flex items-start justify-between gap-3 sm:mb-6">
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-foreground sm:text-2xl">交易记录</h1>
            <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
              {sourceView === 'all' ? '全部来源' : sourceView === 'bitget' ? 'Bitget 模拟盘' : 'Gate'}
              {dateFilter ? ` · 平仓日期 ${dateFilter}` : ''} · 共 {filteredTrades.length} 笔交易
            </p>
          </div>
          <Button onClick={() => navigate('/trades/new')} className="shrink-0 gap-1.5">
            <PlusIcon className="size-4" />
            新增交易
          </Button>
        </div>

        {/* 同步与操作 */}
        <Card className="mb-4 rounded-sm border-border shadow-sm sm:mb-6">
          <CardContent className="space-y-3 p-3 sm:p-4">
            <div className="flex flex-wrap items-center gap-2">
              {sourceView !== 'bitget' && (
                <Button
                  variant="outline"
                  className="min-w-0 flex-1 gap-2 sm:flex-none"
                  onClick={handleSyncTodayGateOrders}
                  disabled={syncingTodayOrders}
                >
                  {syncingTodayOrders ? (
                    <LoaderCircleIcon className="size-4 animate-spin" />
                  ) : (
                    <RefreshCwIcon className="size-4" />
                  )}
                  同步今日 TradFi 订单
                </Button>
              )}
              {sourceView !== 'gate' && (
                <Button
                  className="min-w-0 flex-1 gap-2 sm:flex-none"
                  onClick={() => handleSyncBitgetOrders(syncFromDate ? 'date' : 'incremental')}
                  disabled={syncingBitget}
                  title={
                    syncFromDate
                      ? '扫描全部品种从所选日期 00:00 至今的成交委托并按 FIFO 完整重建配对'
                      : '从最早记录前 1 天起完整重建全部 Bitget 成交配对（避免窗口截断导致误配对）'
                  }
                >
                  {syncingBitget ? (
                    <LoaderCircleIcon className="size-4 animate-spin" />
                  ) : (
                    <RefreshCwIcon className="size-4" />
                  )}
                  <span className="truncate">
                    {syncFromDate ? `从 ${syncFromDate} 同步` : syncingBitget ? '正在同步…' : '同步 Bitget'}
                  </span>
                </Button>
              )}
              {sourceView !== 'gate' && (
                <Button
                  type="button"
                  variant={showDateSync || syncFromDate ? 'secondary' : 'outline'}
                  size="icon"
                  onClick={() => setShowDateSync((prev) => !prev)}
                  title="按日期同步"
                  aria-label="按日期同步"
                  className="shrink-0"
                >
                  <CalendarIcon className="size-4" />
                </Button>
              )}
              <DropdownMenu open={clearMenuOpen} onOpenChange={setClearMenuOpen}>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    className="ml-auto shrink-0"
                    aria-label="更多操作"
                    title="更多操作"
                  >
                    <MoreHorizontalIcon className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  {sourceView !== 'gate' && (
                    <DropdownMenuItem
                      disabled={syncingBitget}
                      onSelect={() => handleSyncBitgetOrders('full')}
                    >
                      <RefreshCwIcon className="mr-2 size-4" />
                      全量同步（近 30 天）
                    </DropdownMenuItem>
                  )}
                  {sourceView !== 'gate' && <DropdownMenuSeparator />}
                  <DropdownMenuItem
                    disabled={bitgetRecordCount === 0}
                    onSelect={() => {
                      setClearMenuOpen(false);
                      setClearTarget('bitget');
                    }}
                  >
                    <Trash2Icon className="mr-2 size-4" />
                    清空 Bitget 记录（{bitgetRecordCount}）
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={gateRecordCount === 0}
                    onSelect={() => {
                      setClearMenuOpen(false);
                      setClearTarget('gate');
                    }}
                  >
                    <Trash2Icon className="mr-2 size-4" />
                    清空 Gate 记录（{gateRecordCount}）
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    disabled={trades.length === 0}
                    className="text-red-600 focus:text-red-600"
                    onSelect={() => {
                      setClearMenuOpen(false);
                      setClearTarget('all');
                    }}
                  >
                    <Trash2Icon className="mr-2 size-4" />
                    清空全部记录（{trades.length}）
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            {(showDateSync || syncFromDate) && sourceView !== 'gate' && (
              <div className="flex flex-wrap items-center gap-2 rounded-sm border border-border bg-muted/50 p-2">
                <Input
                  type="date"
                  value={syncFromDate}
                  min={minSyncDateValue}
                  max={todayDateValue}
                  onChange={(e) => setSyncFromDate(e.target.value)}
                  className="mono-number h-9 min-w-0 flex-1 text-xs sm:max-w-[190px]"
                  aria-label="Bitget 同步起始日期"
                />
                <Button
                  variant="outline"
                  size="sm"
                  className="h-9 gap-1.5"
                  onClick={() => handleSyncBitgetOrders('date')}
                  disabled={!syncFromDate || syncingBitget}
                >
                  从该日同步
                </Button>
                {syncFromDate && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-9 gap-1 px-2 text-muted-foreground"
                    onClick={() => setSyncFromDate('')}
                  >
                    <XIcon className="size-3.5" />
                    清除
                  </Button>
                )}
                <p className="w-full text-[11px] leading-relaxed text-muted-foreground">
                  从所选日期 00:00 起同步至今，并重建该窗口内的成交配对（最多回溯 90 天）
                </p>
              </div>
            )}

            {syncingBitget && (
              <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
                <LoaderCircleIcon className="mt-0.5 size-3.5 shrink-0 animate-spin" />
                正在拉取 Bitget 成交并补全成交时间；首次同步可能需要 1–3 分钟，请保持屏幕开启
              </p>
            )}
          </CardContent>
        </Card>

        {/* 筛选器 */}
        <Card className="mb-4 rounded-sm border-border shadow-sm sm:mb-6">
          <CardContent className="space-y-3 p-3 sm:p-4">
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <SearchIcon className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="搜索标的代码..."
                  value={searchSymbol}
                  onChange={(e) => setSearchSymbol(e.target.value)}
                  className="pl-9"
                />
              </div>
              <Button
                type="button"
                variant="outline"
                className="shrink-0 gap-1.5 md:hidden"
                onClick={() => setFiltersOpen((prev) => !prev)}
              >
                <SlidersHorizontalIcon className="size-4" />
                筛选
                {activeFilterCount > 0 && (
                  <span className="inline-flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground">
                    {activeFilterCount}
                  </span>
                )}
              </Button>
            </div>

            {dateFilter && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                  平仓日期
                  <span className="mono-number">{dateFilter}</span>
                  <button
                    type="button"
                    onClick={clearDateFilter}
                    className="rounded-full p-0.5 transition-colors hover:bg-primary/20"
                    title="清除日期筛选"
                    aria-label="清除日期筛选"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </span>
              </div>
            )}

            <div
              className={cn(
                'gap-2',
                filtersOpen ? 'grid grid-cols-2' : 'hidden',
                'md:flex md:flex-wrap md:items-center md:gap-4',
              )}
            >
              <Select value={filterDirection} onValueChange={setFilterDirection}>
                <SelectTrigger className="w-full md:w-[140px]">
                  <SelectValue placeholder="方向" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部方向</SelectItem>
                  <SelectItem value="long">做多</SelectItem>
                  <SelectItem value="short">做空</SelectItem>
                </SelectContent>
              </Select>
              <Select value={filterStatus} onValueChange={setFilterStatus}>
                <SelectTrigger className="w-full md:w-[140px]">
                  <SelectValue placeholder="状态" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部状态</SelectItem>
                  <SelectItem value="open">持仓中</SelectItem>
                  <SelectItem value="closed">已平仓</SelectItem>
                </SelectContent>
              </Select>
              <Select value={filterStrategy} onValueChange={setFilterStrategy}>
                <SelectTrigger className="w-full md:w-[160px]">
                  <SelectValue placeholder="策略" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部策略</SelectItem>
                  {strategies.map((strategy) => (
                    <SelectItem key={strategy} value={strategy}>
                      {strategy}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                className="col-span-2 md:col-span-1"
                onClick={resetAllFilters}
              >
                重置筛选
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* 手机端卡片列表 */}
        <div className="space-y-4 md:hidden">
          {loading ? (
            <div className="space-y-2.5">
              {[0, 1, 2, 3].map((item) => (
                <div
                  key={item}
                  className="h-[104px] animate-pulse rounded-sm border border-border bg-card shadow-sm"
                />
              ))}
            </div>
          ) : filteredTrades.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-sm border border-dashed border-border bg-card px-6 py-12 text-center shadow-sm">
              <InboxIcon className="mb-2 size-9 text-muted-foreground/50" />
              <p className="text-sm font-semibold text-foreground">没有符合条件的交易记录</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {trades.length === 0
                  ? '点击上方「同步 Bitget」拉取成交记录，或手动新增一笔交易'
                  : '可以调整搜索关键词或筛选条件'}
              </p>
              {(activeFilterCount > 0 || searchSymbol.trim() !== '') && (
                <Button variant="outline" size="sm" className="mt-4" onClick={resetAllFilters}>
                  重置筛选
                </Button>
              )}
            </div>
          ) : (
            <>
              {mobileGroups.map((group) => (
                <div key={group.key} className="space-y-2">
                  <div className="flex items-center justify-between gap-2 px-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">{group.label}</span>
                      {group.weekday && (
                        <span className="text-xs text-muted-foreground">{group.weekday}</span>
                      )}
                      <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                        {group.trades.length} 笔
                      </span>
                    </div>
                    {group.closedCount > 0 && (
                      <span
                        className={`mono-number shrink-0 text-sm font-semibold ${getProfitToneClass(
                          group.profit,
                        )}`}
                      >
                        {formatSignedUsd(group.profit)}
                      </span>
                    )}
                  </div>
                  <div className="space-y-2">
                    {group.trades.map((record) => {
                      const isLong = record.direction === 'long';
                      const isClosed = record.status === 'closed';
                      const tone = getProfitToneClass(record.profit);
                      const entryTime = record.entryDate
                        ? formatShortTradeTime(record.entryDate)
                        : '';
                      const exitTime = record.exitDate ? formatShortTradeTime(record.exitDate) : '';
                      return (
                        <button
                          key={record.id}
                          type="button"
                          onClick={() => navigate(`/trades/${record.id}`)}
                          className="w-full rounded-sm border border-border bg-card p-3.5 text-left shadow-sm transition-colors duration-150 hover:bg-accent active:bg-accent"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="mono-number text-base font-semibold text-foreground">
                                  {record.symbol}
                                </span>
                                <span
                                  className={`inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                                    isLong
                                      ? 'border-green-200 bg-green-50 text-green-700'
                                      : 'border-red-200 bg-red-50 text-red-700'
                                  }`}
                                >
                                  {isLong ? (
                                    <TrendingUpIcon className="size-3" />
                                  ) : (
                                    <TrendingDownIcon className="size-3" />
                                  )}
                                  {isLong ? '做多' : '做空'}
                                </span>
                                {isClosed && (
                                  <span className="rounded-full border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] text-gray-600">
                                    已平仓
                                  </span>
                                )}
                              </div>
                              <div className="mono-number mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                                <span className="text-foreground">
                                  {formatCardPrice(record.entryPrice)}
                                </span>
                                <ArrowRightIcon className="size-3 shrink-0" />
                                <span className="text-foreground">
                                  {isClosed ? formatCardPrice(record.exitPrice) : '—'}
                                </span>
                                <span className="text-border">|</span>
                                <span>{record.quantity} 手</span>
                              </div>
                            </div>
                            <div className="shrink-0 text-right">
                              {isClosed ? (
                                <>
                                  <p className={`mono-number text-base font-bold leading-tight ${tone}`}>
                                    {formatSignedUsd(record.profit)}
                                  </p>
                                  <p className={`mono-number mt-1 text-xs font-medium ${tone}`}>
                                    {formatSignedPercent(record.profitPercent)}
                                  </p>
                                </>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800">
                                  <span className="size-1.5 rounded-full bg-amber-500" />
                                  持仓中
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2 text-[11px] text-muted-foreground">
                            <span className="inline-flex items-center gap-1">
                              <ClockIcon className="size-3 shrink-0" />
                              {entryTime ? `入场 ${entryTime}` : '时间未知'}
                            </span>
                            {isClosed && (
                              <span>{exitTime ? `出场 ${exitTime}` : '出场时间未知'}</span>
                            )}
                            {record.strategy && (
                              <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-foreground">
                                {record.strategy}
                              </span>
                            )}
                            <ChevronRightIcon className="ml-auto size-3.5 shrink-0 text-muted-foreground/60" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}

              {filteredTrades.length > mobileVisibleCount && (
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => setMobileVisibleCount((count) => count + 20)}
                >
                  加载更多（还有 {filteredTrades.length - mobileVisibleCount} 笔）
                </Button>
              )}
              <p className="pb-1 text-center text-[11px] text-muted-foreground">
                已显示 {Math.min(mobileVisibleCount, filteredTrades.length)} / 共 {filteredTrades.length} 笔
              </p>
            </>
          )}
        </div>

        {/* 桌面端交易表格 */}
        <Card className="hidden border-border shadow-sm md:block">
          <CardHeader className="border-b border-border pb-4">
            <CardTitle className="text-base font-semibold">交易列表</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table
              columns={columns}
              dataSource={filteredTrades}
              rowKey="id"
              loading={loading}
              onRow={(record) => ({
                onClick: () => navigate(`/trades/${record.id}`),
                style: { cursor: 'pointer' },
              })}
              scroll={{ x: 1200 }}
              pagination={{
                pageSize: 10,
                showSizeChanger: true,
                showTotal: (total) => `共 ${total} 条`,
              }}
            />
          </CardContent>
        </Card>
      </section>

      <AlertDialog
        open={clearTarget !== null}
        onOpenChange={(open) => {
          if (!open && !clearing) setClearTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认清空{clearTargetLabel}记录？</AlertDialogTitle>
            <AlertDialogDescription>
              将删除 {clearTargetCount} 条{clearTargetLabel}交易记录
              （包含你为这些记录填写的复盘笔记），删除后不可恢复。
              {clearTarget !== 'all' ? '其他来源的记录不受影响。' : '所有来源的记录（含手动记录）都会被删除。'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={clearing}>取消</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 text-white hover:bg-red-700"
              disabled={clearing}
              onClick={(event) => {
                event.preventDefault();
                void handleClearConfirm();
              }}
            >
              {clearing ? '清空中...' : '确认清空'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export default TradesPage;
