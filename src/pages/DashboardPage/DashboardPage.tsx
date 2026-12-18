import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { loadTradeRecords } from '@/lib/tradeStore';
import { matchesSourceView, useTradeSourceView } from '@/lib/tradeSource';
import {
  PlusIcon,
  ArrowRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from 'lucide-react';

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

interface ITradingStats {
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  profitFactor: number;
  averageWin: number;
  averageLoss: number;
  totalProfit: number;
  maxDrawdown: number;
  riskRewardRatio: number;
  consecutiveWins: number;
  consecutiveLosses: number;
  bestTrade: ITradeRecord | null;
  worstTrade: ITradeRecord | null;
}

interface IDayAggregate {
  profit: number;
  trades: number;
  wins: number;
  losses: number;
}

interface ICalendarDay {
  dateKey: string;
  dayNumber: number;
  inMonth: boolean;
  isToday: boolean;
  profit: number;
  trades: number;
  wins: number;
  losses: number;
}

interface ICalendarWeek {
  index: number;
  days: ICalendarDay[];
  profit: number;
  trades: number;
  wins: number;
  losses: number;
}

const STATS_KEY = '__global_trading_stats';

const pad2 = (value: number) => String(value).padStart(2, '0');

const formatLocalDateKey = (date: Date) => {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
};

const getTradeDateKey = (value: string) => {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return formatLocalDateKey(date);
};

const formatNumber = (num: number, decimals: number = 2) => {
  return num.toLocaleString('zh-CN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
};

const formatSignedCurrency = (value: number) => {
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}$${formatNumber(Math.abs(value))}`;
};

const formatTradeDate = (value: string) => {
  if (!value) return '时间未知';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const datePart = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  if (!value.includes('T')) return datePart;
  const hasNonMidnightTime =
    date.getHours() !== 0 || date.getMinutes() !== 0 || date.getSeconds() !== 0;
  if (!hasNonMidnightTime) return datePart;
  return `${datePart} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
};

const getProfitTextClass = (value: number) => {
  if (value > 0) return 'text-green-700';
  if (value < 0) return 'text-red-700';
  return 'text-muted-foreground';
};

const getCalendarCellStyle = (profit: number, maxAbsProfit: number): React.CSSProperties => {
  if (profit === 0 || maxAbsProfit <= 0) return {};
  const ratio = Math.min(1, Math.abs(profit) / maxAbsProfit);
  const alpha = 0.06 + 0.2 * Math.sqrt(ratio);
  return profit > 0
    ? { backgroundColor: `rgba(34, 197, 94, ${alpha})` }
    : { backgroundColor: `rgba(239, 68, 68, ${alpha})` };
};

const calculateStats = (trades: ITradeRecord[]): ITradingStats => {
  const closedTrades = trades.filter((t) => t.status === 'closed');
  const winningTrades = closedTrades.filter((t) => t.profit > 0);
  const losingTrades = closedTrades.filter((t) => t.profit < 0);

  const totalProfit = closedTrades.reduce((sum, t) => sum + t.profit, 0);
  const totalWinAmount = winningTrades.reduce((sum, t) => sum + t.profit, 0);
  const totalLossAmount = Math.abs(losingTrades.reduce((sum, t) => sum + t.profit, 0));

  const averageWin = winningTrades.length > 0 ? totalWinAmount / winningTrades.length : 0;
  const averageLoss = losingTrades.length > 0 ? totalLossAmount / losingTrades.length : 0;

  let maxDrawdown = 0;
  let peak = 0;
  let runningTotal = 0;
  closedTrades.forEach((t) => {
    runningTotal += t.profit;
    if (runningTotal > peak) peak = runningTotal;
    const drawdown = peak - runningTotal;
    if (drawdown > maxDrawdown) maxDrawdown = drawdown;
  });

  let consecutiveWins = 0;
  let consecutiveLosses = 0;
  let currentStreak = 0;
  let currentType: 'win' | 'loss' | null = null;

  closedTrades.forEach((t) => {
    const type = t.profit > 0 ? 'win' : 'loss';
    if (type === currentType) {
      currentStreak++;
    } else {
      currentType = type;
      currentStreak = 1;
    }
    if (type === 'win' && currentStreak > consecutiveWins) consecutiveWins = currentStreak;
    if (type === 'loss' && currentStreak > consecutiveLosses) consecutiveLosses = currentStreak;
  });

  const sortedByProfit = [...closedTrades].sort((a, b) => b.profit - a.profit);

  return {
    totalTrades: closedTrades.length,
    winningTrades: winningTrades.length,
    losingTrades: losingTrades.length,
    winRate: closedTrades.length > 0 ? (winningTrades.length / closedTrades.length) * 100 : 0,
    profitFactor:
      totalLossAmount > 0 ? totalWinAmount / totalLossAmount : totalWinAmount > 0 ? Infinity : 0,
    averageWin,
    averageLoss,
    totalProfit,
    maxDrawdown,
    riskRewardRatio: averageLoss > 0 ? averageWin / averageLoss : 0,
    consecutiveWins,
    consecutiveLosses,
    bestTrade: sortedByProfit[0] || null,
    worstTrade: sortedByProfit[sortedByProfit.length - 1] || null,
  };
};

const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const DAYS_PER_WEEK = 7;
const CALENDAR_GRID_COLUMNS = 'grid-cols-[repeat(7,minmax(0,1fr))_108px]';

const KpiCard: React.FC<{
  label: string;
  value: string;
  hint: string;
  valueClassName?: string;
  accentClassName: string;
}> = ({ label, value, hint, valueClassName = 'text-foreground', accentClassName }) => (
  <Card className={`border-border shadow-sm border-t-2 ${accentClassName}`}>
    <CardContent className="p-3.5 sm:p-5">
      <p className="text-xs text-muted-foreground sm:text-sm">{label}</p>
      <p
        className={`mt-1.5 mono-number text-lg font-semibold leading-none tracking-tight sm:mt-2 sm:text-2xl ${valueClassName}`}
      >
        {value}
      </p>
      <p className="mt-2 truncate text-[11px] text-muted-foreground sm:mt-3 sm:text-xs">{hint}</p>
    </CardContent>
  </Card>
);

const DashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const { sourceView } = useTradeSourceView();
  const [trades, setTrades] = useState<ITradeRecord[]>([]);
  const [stats, setStats] = useState<ITradingStats | null>(null);
  const [mounted, setMounted] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  const todayKey = useMemo(() => formatLocalDateKey(new Date()), []);
  const currentMonthStart = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  }, []);

  useEffect(() => {
    let active = true;
    setMounted(true);

    void (async () => {
      const loaded = await loadTradeRecords<ITradeRecord>();
      if (!active) return;
      const scoped = loaded.filter((trade) => matchesSourceView(trade, sourceView));
      setTrades(scoped);
      const calculatedStats = calculateStats(scoped);
      setStats(calculatedStats);
      sessionStorage.setItem(STATS_KEY, JSON.stringify(calculatedStats));
    })();

    return () => {
      active = false;
    };
  }, [sourceView]);

  const recentTrades = useMemo(() => {
    const getTimestamp = (trade: ITradeRecord) => {
      const value = trade.exitDate || trade.entryDate;
      if (!value) return 0;
      const timestamp = new Date(value).getTime();
      return Number.isFinite(timestamp) ? timestamp : 0;
    };
    return [...trades].sort((a, b) => getTimestamp(b) - getTimestamp(a)).slice(0, 5);
  }, [trades]);

  const dailyStats = useMemo(() => {
    const map = new Map<string, IDayAggregate>();
    trades.forEach((trade) => {
      if (trade.status !== 'closed') return;
      const dateKey = getTradeDateKey(trade.exitDate || trade.entryDate);
      if (!dateKey) return;
      const current = map.get(dateKey) || { profit: 0, trades: 0, wins: 0, losses: 0 };
      current.profit += trade.profit;
      current.trades += 1;
      if (trade.profit > 0) current.wins += 1;
      else if (trade.profit < 0) current.losses += 1;
      map.set(dateKey, current);
    });
    return map;
  }, [trades]);

  const calendarWeeks = useMemo<ICalendarWeek[]>(() => {
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth();
    const firstDay = new Date(year, month, 1);
    const leading = (firstDay.getDay() + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cellCount = Math.ceil((leading + daysInMonth) / DAYS_PER_WEEK) * DAYS_PER_WEEK;
    const weeks: ICalendarWeek[] = [];

    for (let w = 0; w < cellCount / DAYS_PER_WEEK; w += 1) {
      const days: ICalendarDay[] = [];
      let profit = 0;
      let tradeCount = 0;
      let wins = 0;
      let losses = 0;

      for (let d = 0; d < DAYS_PER_WEEK; d += 1) {
        const cellDate = new Date(year, month, 1 - leading + w * 7 + d);
        const inMonth = cellDate.getMonth() === month && cellDate.getFullYear() === year;
        const dateKey = formatLocalDateKey(cellDate);
        const aggregate = inMonth ? dailyStats.get(dateKey) : undefined;
        days.push({
          dateKey,
          dayNumber: cellDate.getDate(),
          inMonth,
          isToday: dateKey === todayKey,
          profit: aggregate?.profit || 0,
          trades: aggregate?.trades || 0,
          wins: aggregate?.wins || 0,
          losses: aggregate?.losses || 0,
        });
        if (inMonth && aggregate) {
          profit += aggregate.profit;
          tradeCount += aggregate.trades;
          wins += aggregate.wins;
          losses += aggregate.losses;
        }
      }

      weeks.push({ index: w + 1, days, profit, trades: tradeCount, wins, losses });
    }

    return weeks;
  }, [calendarMonth, dailyStats, todayKey]);

  const monthSummary = useMemo(() => {
    let profit = 0;
    let tradesCount = 0;
    let wins = 0;
    let losses = 0;
    calendarWeeks.forEach((week) => {
      profit += week.profit;
      tradesCount += week.trades;
      wins += week.wins;
      losses += week.losses;
    });
    return {
      profit,
      trades: tradesCount,
      wins,
      losses,
      winRate: tradesCount > 0 ? (wins / tradesCount) * 100 : 0,
    };
  }, [calendarWeeks]);

  const maxAbsDailyProfit = useMemo(() => {
    let max = 0;
    calendarWeeks.forEach((week) => {
      week.days.forEach((day) => {
        if (day.inMonth) max = Math.max(max, Math.abs(day.profit));
      });
    });
    return max;
  }, [calendarWeeks]);

  const isCurrentMonth = calendarMonth.getTime() === currentMonthStart.getTime();

  const goToPreviousMonth = () => {
    setCalendarMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
  };

  const goToNextMonth = () => {
    setCalendarMonth((prev) => {
      const next = new Date(prev.getFullYear(), prev.getMonth() + 1, 1);
      return next > currentMonthStart ? prev : next;
    });
  };

  const goToCurrentMonth = () => {
    setCalendarMonth(new Date(currentMonthStart.getFullYear(), currentMonthStart.getMonth(), 1));
  };

  if (!mounted || !stats) {
    return (
      <div className="w-full space-y-6">
        <div className="h-8 w-48 bg-muted animate-pulse rounded-sm" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-24 bg-muted animate-pulse rounded-sm sm:h-28" />
          ))}
        </div>
        <div className="h-[420px] bg-muted animate-pulse rounded-sm" />
      </div>
    );
  }

  const totalProfitTone =
    stats.totalProfit > 0
      ? { accent: 'border-t-green-500', value: 'text-green-600' }
      : stats.totalProfit < 0
        ? { accent: 'border-t-red-500', value: 'text-red-600' }
        : { accent: 'border-t-gray-400', value: 'text-foreground' };

  return (
    <>
      <style>{`
        .mono-number {
          font-family: 'JetBrains Mono', monospace;
          font-feature-settings: 'tnum';
        }
        .dashboard-fade {
          animation: fadeIn 0.35s ease-out;
        }
        @keyframes fadeIn {
          from {
            opacity: 0;
            transform: translateY(6px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
      `}</style>

      <div className="w-full space-y-6 dashboard-fade">
        {/* Header */}
        <section className="w-full flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-foreground sm:text-2xl">交易看板</h1>
            <p className="mt-1 text-xs text-muted-foreground sm:text-sm">实时监控您的交易表现与核心指标</p>
          </div>
          <Button onClick={() => navigate('/trades/new')} className="gap-2">
            <PlusIcon className="size-4" />
            新增交易
          </Button>
        </section>

        {/* KPI Cards */}
        <section className="w-full grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <KpiCard
            label="总盈亏"
            value={formatSignedCurrency(stats.totalProfit)}
            hint={`${stats.winningTrades} 笔盈利 / ${stats.losingTrades} 笔亏损`}
            valueClassName={totalProfitTone.value}
            accentClassName={totalProfitTone.accent}
          />
          <KpiCard
            label="胜率"
            value={`${formatNumber(stats.winRate, 1)}%`}
            hint={`${stats.winningTrades} 胜 / ${stats.losingTrades} 负`}
            accentClassName="border-t-gray-400"
          />
          <KpiCard
            label="盈亏比"
            value={stats.profitFactor === Infinity ? '∞' : formatNumber(stats.profitFactor, 2)}
            hint={`风险回报比 ${formatNumber(stats.riskRewardRatio, 2)}`}
            accentClassName="border-t-gray-400"
          />
          <KpiCard
            label="总交易数"
            value={`${stats.totalTrades}`}
            hint={`最大回撤 $${formatNumber(stats.maxDrawdown)}`}
            accentClassName="border-t-gray-400"
          />
        </section>

        {/* P&L Calendar */}
        <section className="w-full">
          <Card className="border-border shadow-sm overflow-hidden">
            <CardHeader className="border-b border-border px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <CardTitle className="text-base font-semibold">盈亏日历</CardTitle>
                  <span
                    className={`inline-flex items-center rounded-full px-2.5 py-0.5 mono-number text-xs font-semibold ${
                      monthSummary.profit > 0
                        ? 'bg-green-100 text-green-800'
                        : monthSummary.profit < 0
                          ? 'bg-red-100 text-red-800'
                          : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {formatSignedCurrency(monthSummary.profit)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="icon"
                    className="size-8"
                    onClick={goToPreviousMonth}
                    aria-label="上个月"
                    title="上个月"
                  >
                    <ChevronLeftIcon className="size-4" />
                  </Button>
                  <span className="mono-number min-w-[104px] text-center text-sm font-semibold text-foreground">
                    {calendarMonth.getFullYear()}年{calendarMonth.getMonth() + 1}月
                  </span>
                  <Button
                    variant="outline"
                    size="icon"
                    className="size-8"
                    onClick={goToNextMonth}
                    disabled={isCurrentMonth}
                    aria-label="下个月"
                    title={isCurrentMonth ? '已是当前月份' : '下个月'}
                  >
                    <ChevronRightIcon className="size-4" />
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="ml-1.5 h-8 text-xs"
                    onClick={goToCurrentMonth}
                    disabled={isCurrentMonth}
                  >
                    本月
                  </Button>
                </div>
              </div>
            </CardHeader>

            <CardContent className="p-0">
              {/* Month summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 border-b border-border bg-muted/40">
                <div className="px-5 py-3.5 border-r border-border">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    月份
                  </p>
                  <p className="mt-1 text-base font-semibold text-foreground">
                    {calendarMonth.getFullYear()}年{calendarMonth.getMonth() + 1}月
                  </p>
                </div>
                <div className="px-5 py-3.5 sm:border-r sm:border-border">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    本月盈亏
                  </p>
                  <p
                    className={`mt-1 mono-number text-base font-semibold ${getProfitTextClass(monthSummary.profit)}`}
                  >
                    {formatSignedCurrency(monthSummary.profit)}
                  </p>
                </div>
                <div className="px-5 py-3.5 border-t border-r border-border sm:border-t-0">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    交易笔数
                  </p>
                  <p className="mt-1 mono-number text-base font-semibold text-foreground">
                    {monthSummary.trades}
                  </p>
                </div>
                <div className="px-5 py-3.5 border-t border-border sm:border-t-0">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    月胜率
                  </p>
                  <p className="mt-1 mono-number text-base font-semibold text-foreground">
                    {monthSummary.trades > 0 ? `${formatNumber(monthSummary.winRate, 1)}%` : '--'}
                  </p>
                </div>
              </div>

              {/* Calendar grid */}
              <div className="overflow-x-auto">
                <div className="min-w-[860px]">
                  <div
                    className={`grid ${CALENDAR_GRID_COLUMNS} border-b border-border bg-muted/60`}
                  >
                    {WEEKDAY_LABELS.map((label) => (
                      <div
                        key={label}
                        className="px-2 py-2 text-center text-xs font-medium text-muted-foreground"
                      >
                        {label}
                      </div>
                    ))}
                    <div className="border-l border-border px-2 py-2 text-center text-xs font-medium text-muted-foreground">
                      周盈亏
                    </div>
                  </div>

                  {calendarWeeks.map((week) => (
                    <div
                      key={week.index}
                      className={`grid ${CALENDAR_GRID_COLUMNS} border-b border-border last:border-b-0`}
                    >
                      {week.days.map((day) => {
                        const hasTrades = day.inMonth && day.trades > 0;
                        const cellStyle = hasTrades
                          ? getCalendarCellStyle(day.profit, maxAbsDailyProfit)
                          : undefined;
                        const cellTitle =
                          day.inMonth && day.trades > 0
                            ? `${day.dateKey}：${formatSignedCurrency(day.profit)} · ${day.trades} 笔（${day.wins} 胜 ${day.losses} 负）· 双击查看当日交易`
                            : day.dateKey;
                        return (
                          <div
                            key={day.dateKey}
                            style={cellStyle}
                            title={cellTitle}
                            onDoubleClick={
                              hasTrades
                                ? () => navigate(`/trades?date=${day.dateKey}`)
                                : undefined
                            }
                            className={`relative min-h-[92px] border-r border-border px-2 py-1.5 transition-colors duration-150 select-none ${
                              day.inMonth ? 'bg-card' : 'bg-muted/30'
                            } ${hasTrades ? 'cursor-pointer hover:brightness-[0.97]' : ''}`}
                          >
                            <div className="flex items-start justify-between">
                              <span
                                className={`mono-number inline-flex size-6 items-center justify-center rounded-full text-xs ${
                                  day.isToday
                                    ? 'bg-primary font-semibold text-primary-foreground'
                                    : day.inMonth
                                      ? 'font-medium text-foreground'
                                      : 'text-muted-foreground/50'
                                }`}
                              >
                                {day.dayNumber}
                              </span>
                            </div>
                            {hasTrades && (
                              <div className="mt-1">
                                <p
                                  className={`mono-number text-sm font-semibold leading-tight ${getProfitTextClass(day.profit)}`}
                                >
                                  {formatSignedCurrency(day.profit)}
                                </p>
                                <p className="mt-1 text-[11px] leading-none text-muted-foreground">
                                  {day.trades} 笔
                                  {(day.wins > 0 || day.losses > 0) &&
                                    ` · ${day.wins}胜 ${day.losses}负`}
                                </p>
                              </div>
                            )}
                          </div>
                        );
                      })}

                      {/* Week summary */}
                      <div className="flex flex-col justify-center bg-muted/20 px-2.5 py-1.5">
                        <p className="text-[11px] text-muted-foreground">第 {week.index} 周</p>
                        {week.trades > 0 ? (
                          <>
                            <p
                              className={`mono-number mt-0.5 text-sm font-semibold leading-tight ${getProfitTextClass(week.profit)}`}
                            >
                              {formatSignedCurrency(week.profit)}
                            </p>
                            <p className="mt-1 text-[11px] leading-none text-muted-foreground">
                              {week.wins}胜 {week.losses}负
                            </p>
                          </>
                        ) : (
                          <p className="mono-number mt-0.5 text-sm leading-tight text-muted-foreground/50">
                            —
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Legend */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3 text-xs text-muted-foreground">
                <div className="flex flex-wrap items-center gap-4">
                  <span className="flex items-center gap-1.5">
                    <span className="size-2 rounded-full bg-green-500" />
                    盈利
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="size-2 rounded-full bg-red-500" />
                    亏损
                  </span>
                  <span className="text-muted-foreground/80">颜色越深表示当日盈亏幅度越大</span>
                </div>
                <span className="text-muted-foreground/80">按平仓日期（本地时间）统计 · 双击有交易的日期查看当日明细</span>
              </div>
            </CardContent>
          </Card>
        </section>

        {/* Recent Trades & Key Stats */}
        <section className="w-full grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card className="lg:col-span-2 border-border shadow-sm">
            <CardHeader className="border-b border-border px-5 py-4">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base font-semibold">近期交易</CardTitle>
                <Button
                  variant="ghost"
                  size="sm"
                  className="gap-1 h-8 text-xs"
                  onClick={() => navigate('/trades')}
                >
                  查看全部
                  <ArrowRightIcon className="size-3.5" />
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="divide-y divide-border">
                {recentTrades.map((trade) => (
                  <div
                    key={trade.id}
                    className="flex items-center justify-between gap-3 px-5 py-3.5 hover:bg-accent transition-colors duration-150 cursor-pointer"
                    onClick={() => navigate(`/trades/${trade.id}`)}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`size-8 shrink-0 rounded-sm flex items-center justify-center text-xs font-medium border ${
                          trade.direction === 'long'
                            ? 'bg-green-50 text-green-700 border-green-200'
                            : 'bg-red-50 text-red-700 border-red-200'
                        }`}
                      >
                        {trade.direction === 'long' ? '多' : '空'}
                      </div>
                      <div className="min-w-0">
                        <p className="font-mono font-semibold text-sm text-foreground truncate">
                          {trade.symbol}
                        </p>
                        <p className="mono-number text-xs text-muted-foreground mt-0.5 truncate">
                          {formatTradeDate(trade.exitDate || trade.entryDate)}
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p
                        className={`mono-number font-semibold text-sm ${
                          trade.profit >= 0 ? 'text-green-600' : 'text-red-600'
                        }`}
                      >
                        {formatSignedCurrency(trade.profit)}
                      </p>
                      <p
                        className={`mono-number text-xs mt-0.5 ${
                          trade.profitPercent >= 0 ? 'text-green-600' : 'text-red-600'
                        }`}
                      >
                        {trade.profitPercent >= 0 ? '+' : ''}
                        {formatNumber(trade.profitPercent, 2)}%
                      </p>
                    </div>
                  </div>
                ))}
                {recentTrades.length === 0 && (
                  <div className="p-10 text-center text-muted-foreground text-sm">暂无交易记录</div>
                )}
              </div>
            </CardContent>
          </Card>

          <Card className="border-border shadow-sm">
            <CardHeader className="border-b border-border px-5 py-4">
              <CardTitle className="text-base font-semibold">关键指标</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <dl className="divide-y divide-border">
                <div className="flex items-center justify-between gap-3 px-5 py-3">
                  <dt className="text-sm text-muted-foreground">平均盈利</dt>
                  <dd className="mono-number text-sm font-semibold text-green-600">
                    +${formatNumber(stats.averageWin)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 px-5 py-3">
                  <dt className="text-sm text-muted-foreground">平均亏损</dt>
                  <dd className="mono-number text-sm font-semibold text-red-600">
                    -${formatNumber(stats.averageLoss)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 px-5 py-3">
                  <dt className="text-sm text-muted-foreground">最大回撤</dt>
                  <dd className="mono-number text-sm font-semibold text-red-600">
                    -${formatNumber(stats.maxDrawdown)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 px-5 py-3">
                  <dt className="text-sm text-muted-foreground">最大连续盈利</dt>
                  <dd className="mono-number text-sm font-semibold text-green-600">
                    {stats.consecutiveWins} 笔
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 px-5 py-3">
                  <dt className="text-sm text-muted-foreground">最大连续亏损</dt>
                  <dd className="mono-number text-sm font-semibold text-red-600">
                    {stats.consecutiveLosses} 笔
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 px-5 py-3">
                  <dt className="text-sm text-muted-foreground">最佳单笔</dt>
                  <dd className="text-right">
                    {stats.bestTrade ? (
                      <>
                        <p className="mono-number text-sm font-semibold text-green-600">
                          {formatSignedCurrency(stats.bestTrade.profit)}
                        </p>
                        <p className="text-[11px] text-muted-foreground mt-0.5">
                          {stats.bestTrade.symbol} · {formatNumber(stats.bestTrade.profitPercent, 2)}%
                        </p>
                      </>
                    ) : (
                      <span className="mono-number text-sm text-muted-foreground">--</span>
                    )}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 px-5 py-3">
                  <dt className="text-sm text-muted-foreground">最差单笔</dt>
                  <dd className="text-right">
                    {stats.worstTrade ? (
                      <>
                        <p
                          className={`mono-number text-sm font-semibold ${
                            stats.worstTrade.profit >= 0 ? 'text-green-600' : 'text-red-600'
                          }`}
                        >
                          {formatSignedCurrency(stats.worstTrade.profit)}
                        </p>
                        <p className="text-[11px] text-muted-foreground mt-0.5">
                          {stats.worstTrade.symbol} · {formatNumber(stats.worstTrade.profitPercent, 2)}%
                        </p>
                      </>
                    ) : (
                      <span className="mono-number text-sm text-muted-foreground">--</span>
                    )}
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>
        </section>
      </div>
    </>
  );
};

export default DashboardPage;
