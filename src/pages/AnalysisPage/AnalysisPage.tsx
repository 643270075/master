import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { loadTradeRecords } from '@/lib/tradeStore';
import { matchesSourceView, useTradeSourceView } from '@/lib/tradeSource';
import { TrendingUpIcon, TrendingDownIcon, TrophyIcon, AlertTriangleIcon, TargetIcon, BarChart3Icon } from 'lucide-react';
import ReactECharts from 'echarts-for-react';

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

const STATS_KEY = '__global_trading_stats';

const mockTrades: ITradeRecord[] = [
  { id: '1', symbol: 'BTC', direction: 'long', entryPrice: 42000, exitPrice: 45000, quantity: 0.5, entryDate: '2024-01-15', exitDate: '2024-01-20', profit: 1500, profitPercent: 7.14, status: 'closed', strategy: '趋势跟踪', setupNotes: '突破前期高点', exitNotes: '达到目标位', emotions: '自信' },
  { id: '2', symbol: 'ETH', direction: 'short', entryPrice: 2800, exitPrice: 2600, quantity: 2, entryDate: '2024-01-18', exitDate: '2024-01-22', profit: 400, profitPercent: 7.14, status: 'closed', strategy: '回调做空', setupNotes: '日线级别回调', exitNotes: '支撑位反弹', emotions: '冷静' },
  { id: '3', symbol: 'AAPL', direction: 'long', entryPrice: 185, exitPrice: 178, quantity: 10, entryDate: '2024-01-20', exitDate: '2024-01-25', profit: -70, profitPercent: -3.78, status: 'closed', strategy: '突破', setupNotes: '财报前布局', exitNotes: '财报不及预期止损', emotions: '后悔' },
  { id: '4', symbol: 'TSLA', direction: 'long', entryPrice: 220, exitPrice: 245, quantity: 5, entryDate: '2024-01-22', exitDate: '2024-01-28', profit: 125, profitPercent: 11.36, status: 'closed', strategy: '趋势跟踪', setupNotes: '电动车销量超预期', exitNotes: '达到目标位', emotions: '兴奋' },
  { id: '5', symbol: 'NVDA', direction: 'short', entryPrice: 550, exitPrice: 580, quantity: 3, entryDate: '2024-01-25', exitDate: '2024-01-30', profit: -90, profitPercent: -5.45, status: 'closed', strategy: '超买回调', setupNotes: 'RSI超买', exitNotes: '止损', emotions: '沮丧' },
  { id: '6', symbol: 'BTC', direction: 'long', entryPrice: 43500, exitPrice: 46800, quantity: 0.3, entryDate: '2024-02-01', exitDate: '2024-02-05', profit: 990, profitPercent: 7.59, status: 'closed', strategy: '趋势跟踪', setupNotes: 'ETF获批利好', exitNotes: '分批止盈', emotions: '自信' },
  { id: '7', symbol: 'ETH', direction: 'long', entryPrice: 2350, exitPrice: 2280, quantity: 4, entryDate: '2024-02-03', exitDate: '2024-02-08', profit: -280, profitPercent: -2.98, status: 'closed', strategy: '支撑位做多', setupNotes: '测试200日均线', exitNotes: '跌破支撑止损', emotions: '失望' },
  { id: '8', symbol: 'MSFT', direction: 'long', entryPrice: 410, exitPrice: 425, quantity: 4, entryDate: '2024-02-05', exitDate: '2024-02-12', profit: 60, profitPercent: 3.66, status: 'closed', strategy: '趋势跟踪', setupNotes: 'AI业务增长', exitNotes: '达到目标位', emotions: '满意' },
];

const calculateStats = (trades: ITradeRecord[]): ITradingStats => {
  const closedTrades = trades.filter(t => t.status === 'closed');
  if (closedTrades.length === 0) {
    return {
      totalTrades: 0,
      winningTrades: 0,
      losingTrades: 0,
      winRate: 0,
      profitFactor: 0,
      averageWin: 0,
      averageLoss: 0,
      totalProfit: 0,
      maxDrawdown: 0,
      riskRewardRatio: 0,
      consecutiveWins: 0,
      consecutiveLosses: 0,
      bestTrade: null,
      worstTrade: null,
    };
  }

  const winningTrades = closedTrades.filter(t => t.profit > 0);
  const losingTrades = closedTrades.filter(t => t.profit < 0);
  
  const totalProfit = closedTrades.reduce((sum, t) => sum + t.profit, 0);
  const totalWinAmount = winningTrades.reduce((sum, t) => sum + t.profit, 0);
  const totalLossAmount = Math.abs(losingTrades.reduce((sum, t) => sum + t.profit, 0));
  
  const averageWin = winningTrades.length > 0 ? totalWinAmount / winningTrades.length : 0;
  const averageLoss = losingTrades.length > 0 ? totalLossAmount / losingTrades.length : 0;
  
  let maxDrawdown = 0;
  let peak = 0;
  let runningTotal = 0;
  closedTrades.forEach(t => {
    runningTotal += t.profit;
    if (runningTotal > peak) peak = runningTotal;
    const drawdown = peak - runningTotal;
    if (drawdown > maxDrawdown) maxDrawdown = drawdown;
  });

  let consecutiveWins = 0;
  let consecutiveLosses = 0;
  let currentStreak = 0;
  let currentType: 'win' | 'loss' | null = null;
  
  closedTrades.forEach(t => {
    const type = t.profit > 0 ? 'win' : 'loss';
    if (type === currentType) {
      currentStreak++;
    } else {
      currentType = type;
      currentStreak = 1;
    }
    if (type === 'win' && currentStreak > consecutiveWins) {
      consecutiveWins = currentStreak;
    } else if (type === 'loss' && currentStreak > consecutiveLosses) {
      consecutiveLosses = currentStreak;
    }
  });

  const sortedByProfit = [...closedTrades].sort((a, b) => b.profit - a.profit);

  return {
    totalTrades: closedTrades.length,
    winningTrades: winningTrades.length,
    losingTrades: losingTrades.length,
    winRate: (winningTrades.length / closedTrades.length) * 100,
    profitFactor: totalLossAmount > 0 ? totalWinAmount / totalLossAmount : totalWinAmount,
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

const AnalysisPage: React.FC = () => {
  const navigate = useNavigate();
  const { sourceView } = useTradeSourceView();
  const [trades, setTrades] = useState<ITradeRecord[]>([]);
  const [stats, setStats] = useState<ITradingStats | null>(null);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      const loaded = await loadTradeRecords<ITradeRecord>();
      if (!mounted) return;
      setTrades(loaded.filter((trade) => matchesSourceView(trade, sourceView)));
    })();

    return () => {
      mounted = false;
    };
  }, [sourceView]);

  useEffect(() => {
    const calculatedStats = calculateStats(trades);
    setStats(calculatedStats);
    sessionStorage.setItem(STATS_KEY, JSON.stringify(calculatedStats));
  }, [trades]);

  const strategyAnalysis = useMemo(() => {
    const strategyMap = new Map<string, { wins: number; losses: number; totalProfit: number; trades: number }>();
    
    trades.filter(t => t.status === 'closed').forEach(trade => {
      const strategy = trade.strategy || '未分类';
      const existing = strategyMap.get(strategy) || { wins: 0, losses: 0, totalProfit: 0, trades: 0 };
      
      existing.trades++;
      existing.totalProfit += trade.profit;
      if (trade.profit > 0) existing.wins++;
      else existing.losses++;
      
      strategyMap.set(strategy, existing);
    });

    return Array.from(strategyMap.entries()).map(([name, data]) => ({
      name,
      winRate: data.trades > 0 ? (data.wins / data.trades) * 100 : 0,
      profit: data.totalProfit,
      trades: data.trades,
    }));
  }, [trades]);

  const monthlyAnalysis = useMemo(() => {
    const monthMap = new Map<string, { profit: number; trades: number }>();
    
    trades.filter(t => t.status === 'closed').forEach(trade => {
      const month = trade.exitDate ? trade.exitDate.substring(0, 7) : '时间未知';
      const existing = monthMap.get(month) || { profit: 0, trades: 0 };
      existing.profit += trade.profit;
      existing.trades++;
      monthMap.set(month, existing);
    });

    return Array.from(monthMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, data]) => ({
        month,
        profit: data.profit,
        trades: data.trades,
      }));
  }, [trades]);

  const profitDistribution = useMemo(() => {
    const ranges = [
      { label: '< -5%', min: -Infinity, max: -5 },
      { label: '-5% ~ 0%', min: -5, max: 0 },
      { label: '0% ~ 5%', min: 0, max: 5 },
      { label: '5% ~ 10%', min: 5, max: 10 },
      { label: '> 10%', min: 10, max: Infinity },
    ];
    
    const distribution = ranges.map(range => ({
      ...range,
      count: trades.filter(t => 
        t.status === 'closed' && 
        t.profitPercent > range.min && 
        t.profitPercent <= range.max
      ).length,
    }));
    
    return distribution;
  }, [trades]);

  const winRateOption = {
    title: { text: '胜率趋势', left: 'center', textStyle: { fontSize: 14, fontWeight: 'normal' } },
    tooltip: { trigger: 'axis' },
    xAxis: {
      type: 'category',
      data: monthlyAnalysis.map(m => m.month),
      axisLine: { lineStyle: { color: '#e5e7eb' } },
      axisLabel: { color: '#6b7280' },
    },
    yAxis: {
      type: 'value',
      name: '胜率(%)',
      max: 100,
      axisLine: { show: false },
      splitLine: { lineStyle: { color: '#f3f4f6' } },
      axisLabel: { color: '#6b7280', formatter: '{value}%' },
    },
    series: [{
      data: monthlyAnalysis.map(() => stats?.winRate || 0),
      type: 'line',
      smooth: true,
      lineStyle: { color: '#3b82f6', width: 2 },
      itemStyle: { color: '#3b82f6' },
      areaStyle: {
        color: {
          type: 'linear',
          x: 0, y: 0, x2: 0, y2: 1,
          colorStops: [
            { offset: 0, color: 'rgba(59, 130, 246, 0.3)' },
            { offset: 1, color: 'rgba(59, 130, 246, 0.05)' },
          ],
        },
      },
    }],
    grid: { left: '3%', right: '4%', bottom: '3%', top: '15%', containLabel: true },
  };

  const strategyOption = {
    title: { text: '策略表现', left: 'center', textStyle: { fontSize: 14, fontWeight: 'normal' } },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    legend: { data: ['盈亏', '交易次数'], bottom: 0 },
    xAxis: {
      type: 'category',
      data: strategyAnalysis.map(s => s.name),
      axisLine: { lineStyle: { color: '#e5e7eb' } },
      axisLabel: { color: '#6b7280', rotate: 15 },
    },
    yAxis: [
      {
        type: 'value',
        name: '盈亏',
        position: 'left',
        axisLine: { show: false },
        splitLine: { lineStyle: { color: '#f3f4f6' } },
        axisLabel: { color: '#6b7280' },
      },
      {
        type: 'value',
        name: '次数',
        position: 'right',
        axisLine: { show: false },
        splitLine: { show: false },
        axisLabel: { color: '#6b7280' },
      },
    ],
    series: [
      {
        name: '盈亏',
        type: 'bar',
        data: strategyAnalysis.map(s => ({
          value: s.profit,
          itemStyle: { color: s.profit >= 0 ? '#22c55e' : '#ef4444' },
        })),
        barWidth: '40%',
      },
      {
        name: '交易次数',
        type: 'line',
        yAxisIndex: 1,
        data: strategyAnalysis.map(s => s.trades),
        lineStyle: { color: '#3b82f6', width: 2 },
        itemStyle: { color: '#3b82f6' },
      },
    ],
    grid: { left: '3%', right: '4%', bottom: '15%', top: '15%', containLabel: true },
  };

  const monthlyOption = {
    title: { text: '月度盈亏', left: 'center', textStyle: { fontSize: 14, fontWeight: 'normal' } },
    tooltip: { trigger: 'axis' },
    xAxis: {
      type: 'category',
      data: monthlyAnalysis.map(m => m.month),
      axisLine: { lineStyle: { color: '#e5e7eb' } },
      axisLabel: { color: '#6b7280' },
    },
    yAxis: {
      type: 'value',
      axisLine: { show: false },
      splitLine: { lineStyle: { color: '#f3f4f6' } },
      axisLabel: { color: '#6b7280' },
    },
    series: [{
      data: monthlyAnalysis.map(m => ({
        value: m.profit,
        itemStyle: { color: m.profit >= 0 ? '#22c55e' : '#ef4444' },
      })),
      type: 'bar',
      barWidth: '50%',
    }],
    grid: { left: '3%', right: '4%', bottom: '3%', top: '15%', containLabel: true },
  };

  const distributionOption = {
    title: { text: '盈亏分布', left: 'center', textStyle: { fontSize: 14, fontWeight: 'normal' } },
    tooltip: { trigger: 'item', formatter: '{b}: {c}笔 ({d}%)' },
    series: [{
      type: 'pie',
      radius: ['40%', '70%'],
      avoidLabelOverlap: false,
      itemStyle: {
        borderRadius: 4,
        borderColor: '#fff',
        borderWidth: 2,
      },
      label: { show: true, formatter: '{b}\n{c}笔' },
      data: profitDistribution.map((d, i) => ({
        value: d.count,
        name: d.label,
        itemStyle: {
          color: ['#ef4444', '#f97316', '#eab308', '#84cc16', '#22c55e'][i],
        },
      })),
    }],
    grid: { left: '3%', right: '4%', bottom: '3%', top: '15%', containLabel: true },
  };

  if (!stats) {
    return (
      <section className="w-full">
        <div className="flex items-center justify-center h-64">
          <span className="text-muted-foreground">加载中...</span>
        </div>
      </section>
    );
  }

  return (
    <section className="w-full space-y-6">
      <style>{`
        .mono-number {
          font-family: 'JetBrains Mono', monospace;
          font-feature-settings: 'tnum';
        }
      `}</style>

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">复盘分析</h1>
          <p className="text-sm text-muted-foreground mt-1">深度分析交易数据，发现模式和改进点</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-t-2 border-t-green-500">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">最佳单笔</p>
                <p className="text-xl font-semibold text-green-600 mono-number mt-1">
                  +{stats.bestTrade?.profit.toLocaleString() || 0}
                </p>
              </div>
              <TrophyIcon className="size-8 text-green-500/20" />
            </div>
            <p className="text-xs text-muted-foreground mt-2">
              {stats.bestTrade?.symbol || '-'} | {stats.bestTrade?.profitPercent.toFixed(2) || 0}%
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-2 border-t-red-500">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">最差单笔</p>
                <p className="text-xl font-semibold text-red-600 mono-number mt-1">
                  {stats.worstTrade?.profit.toLocaleString() || 0}
                </p>
              </div>
              <AlertTriangleIcon className="size-8 text-red-500/20" />
            </div>
            <p className="text-xs text-muted-foreground mt-2">
              {stats.worstTrade?.symbol || '-'} | {stats.worstTrade?.profitPercent.toFixed(2) || 0}%
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-2 border-t-amber-500">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">最大回撤</p>
                <p className="text-xl font-semibold text-amber-600 mono-number mt-1">
                  -{stats.maxDrawdown.toLocaleString()}
                </p>
              </div>
              <TrendingDownIcon className="size-8 text-amber-500/20" />
            </div>
            <p className="text-xs text-muted-foreground mt-2">资金曲线最大亏损</p>
          </CardContent>
        </Card>

        <Card className="border-t-2 border-t-blue-500">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">风险回报比</p>
                <p className="text-xl font-semibold text-blue-600 mono-number mt-1">
                  {stats.riskRewardRatio.toFixed(2)}
                </p>
              </div>
              <TargetIcon className="size-8 text-blue-500/20" />
            </div>
            <p className="text-xs text-muted-foreground mt-2">平均盈利/平均亏损</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-medium flex items-center gap-2">
              <BarChart3Icon className="size-4 text-muted-foreground" />
              胜率趋势
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ReactECharts option={winRateOption} style={{ height: '280px' }} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-medium flex items-center gap-2">
              <BarChart3Icon className="size-4 text-muted-foreground" />
              策略表现
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ReactECharts option={strategyOption} style={{ height: '280px' }} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-medium flex items-center gap-2">
              <TrendingUpIcon className="size-4 text-muted-foreground" />
              月度盈亏
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ReactECharts option={monthlyOption} style={{ height: '280px' }} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-medium flex items-center gap-2">
              <BarChart3Icon className="size-4 text-muted-foreground" />
              盈亏分布
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ReactECharts option={distributionOption} style={{ height: '280px' }} />
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-medium">策略胜率对比</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {strategyAnalysis.map((strategy) => (
                <div key={strategy.name} className="flex items-center justify-between p-3 bg-muted/50 rounded-sm">
                  <div className="flex items-center gap-3">
                    <Badge variant="outline" className="font-mono">{strategy.name}</Badge>
                    <span className="text-sm text-muted-foreground">{strategy.trades}笔</span>
                  </div>
                  <div className="flex items-center gap-4">
                    <span className={`mono-number font-medium ${strategy.profit >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                      {strategy.profit >= 0 ? '+' : ''}{strategy.profit.toLocaleString()}
                    </span>
                    <div className="w-24 h-2 bg-muted rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${strategy.winRate >= 50 ? 'bg-green-500' : 'bg-red-500'}`}
                        style={{ width: `${strategy.winRate}%` }}
                      />
                    </div>
                    <span className="text-sm mono-number w-12 text-right">{strategy.winRate.toFixed(0)}%</span>
                  </div>
                </div>
              ))}
              {strategyAnalysis.length === 0 && (
                <div className="text-center py-8 text-muted-foreground">暂无策略数据</div>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base font-medium">连续交易记录</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-4">
              <div className="p-4 bg-green-50 border border-green-200 rounded-sm">
                <div className="flex items-center gap-2 mb-2">
                  <TrendingUpIcon className="size-5 text-green-600" />
                  <span className="text-sm font-medium text-green-800">最大连续盈利</span>
                </div>
                <p className="text-3xl font-bold text-green-600 mono-number">{stats.consecutiveWins}</p>
                <p className="text-xs text-green-700 mt-1">笔连胜</p>
              </div>

              <div className="p-4 bg-red-50 border border-red-200 rounded-sm">
                <div className="flex items-center gap-2 mb-2">
                  <TrendingDownIcon className="size-5 text-red-600" />
                  <span className="text-sm font-medium text-red-800">最大连续亏损</span>
                </div>
                <p className="text-3xl font-bold text-red-600 mono-number">{stats.consecutiveLosses}</p>
                <p className="text-xs text-red-700 mt-1">笔连败</p>
              </div>

              <div className="p-4 bg-blue-50 border border-blue-200 rounded-sm">
                <div className="flex items-center gap-2 mb-2">
                  <TargetIcon className="size-5 text-blue-600" />
                  <span className="text-sm font-medium text-blue-800">平均盈利</span>
                </div>
                <p className="text-2xl font-bold text-blue-600 mono-number">+{stats.averageWin.toFixed(0)}</p>
                <p className="text-xs text-blue-700 mt-1">每单平均</p>
              </div>

              <div className="p-4 bg-orange-50 border border-orange-200 rounded-sm">
                <div className="flex items-center gap-2 mb-2">
                  <AlertTriangleIcon className="size-5 text-orange-600" />
                  <span className="text-sm font-medium text-orange-800">平均亏损</span>
                </div>
                <p className="text-2xl font-bold text-orange-600 mono-number">{stats.averageLoss.toFixed(0)}</p>
                <p className="text-xs text-orange-700 mt-1">每单平均</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </section>
  );
};

export default AnalysisPage;
