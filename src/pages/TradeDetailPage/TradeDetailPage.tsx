import React, { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { loadTradeRecords } from '@/lib/tradeStore';
import { ArrowLeftIcon, Edit3Icon, TrendingUpIcon, TrendingDownIcon, CalendarIcon, ClockIcon, HashIcon } from 'lucide-react';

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

const TradeDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [trade, setTrade] = useState<ITradeRecord | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      const records = await loadTradeRecords<ITradeRecord>();
      if (!mounted) return;
      const found = records.find((r) => r.id === id);
      setTrade(found || null);
      setLoading(false);
    })();

    return () => {
      mounted = false;
    };
  }, [id]);

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('zh-CN', {
      style: 'currency',
      currency: 'CNY',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  };

  const formatPercent = (value: number) => {
    return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
  };

  const formatDate = (dateStr: string) => {
    if (!dateStr) return '-';
    const date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) return dateStr;
    const datePart = date.toLocaleDateString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const hasTimePart = dateStr.includes('T');
    const hasNonMidnightTime =
      date.getHours() !== 0 || date.getMinutes() !== 0 || date.getSeconds() !== 0;
    if (!hasTimePart || !hasNonMidnightTime) return datePart;
    const pad = (num: number) => String(num).padStart(2, '0');
    return `${datePart} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  };

  const parseDateTimestamp = (value: string) => {
    if (!value) return null;
    const timestamp = new Date(value).getTime();
    return Number.isFinite(timestamp) ? timestamp : null;
  };

  const formatHoldingDuration = () => {
    if (!trade) return null;
    const startTimestamp = parseDateTimestamp(trade.entryDate);
    if (startTimestamp === null) return null;
    const endTimestamp =
      trade.status === 'closed' && trade.exitDate
        ? parseDateTimestamp(trade.exitDate)
        : Date.now();
    if (endTimestamp === null) return null;
    const totalSeconds = Math.max(0, Math.floor((endTimestamp - startTimestamp) / 1000));
    if (totalSeconds >= 86400) {
      const days = Math.floor(totalSeconds / 86400);
      const hours = Math.floor((totalSeconds % 86400) / 3600);
      return hours > 0 ? `${days} 天 ${hours} 小时` : `${days} 天`;
    }
    if (totalSeconds >= 3600) {
      const hours = Math.floor(totalSeconds / 3600);
      const minutes = Math.floor((totalSeconds % 3600) / 60);
      return `${hours} 小时 ${minutes} 分钟`;
    }
    if (totalSeconds >= 60) {
      const minutes = Math.floor(totalSeconds / 60);
      const seconds = totalSeconds % 60;
      return `${minutes} 分 ${seconds} 秒`;
    }
    return `${totalSeconds} 秒`;
  };

  if (loading) {
    return (
      <section className="w-full max-w-7xl mx-auto">
        <div className="flex items-center justify-center h-64">
          <span className="text-muted-foreground">加载中...</span>
        </div>
      </section>
    );
  }

  if (!trade) {
    return (
      <section className="w-full max-w-7xl mx-auto">
        <div className="flex flex-col items-center justify-center h-64 gap-4">
          <span className="text-muted-foreground">交易记录不存在</span>
          <Button onClick={() => navigate('/trades')} variant="outline">
            <ArrowLeftIcon className="mr-2 h-4 w-4" />
            返回交易记录
          </Button>
        </div>
      </section>
    );
  }

  const isProfit = trade.profit > 0;
  const isLoss = trade.profit < 0;
  const holdingDuration = formatHoldingDuration();
  const profitColor = isProfit ? 'text-green-600' : isLoss ? 'text-red-600' : 'text-foreground';
  const borderColor = isProfit ? 'border-t-green-500' : isLoss ? 'border-t-red-500' : 'border-t-gray-400';

  return (
    <>
      <style>{`
        .mono-number {
          font-family: 'JetBrains Mono', monospace;
          font-feature-settings: 'tnum';
        }
      `}</style>

      <section className="w-full max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate('/trades')}
            >
              <ArrowLeftIcon className="mr-2 h-4 w-4" />
              返回
            </Button>
            <div>
              <h1 className="text-2xl font-bold tracking-tight">交易详情</h1>
              <p className="text-sm text-muted-foreground">
                交易编号: <span className="mono-number">{trade.id}</span>
              </p>
            </div>
          </div>
          <Button onClick={() => navigate(`/trades/${trade.id}/edit`)}>
            <Edit3Icon className="mr-2 h-4 w-4" />
            编辑交易
          </Button>
        </div>

        {/* Profit Overview Card */}
        <Card className={`border-t-2 ${borderColor} rounded-sm shadow-sm`}>
          <CardContent className="p-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="text-center md:text-left">
                <p className="text-sm text-muted-foreground mb-1">交易标的</p>
                <div className="flex items-center gap-2 justify-center md:justify-start">
                  <span className="text-3xl font-bold mono-number">{trade.symbol}</span>
                  <Badge
                    variant={trade.direction === 'long' ? 'default' : 'destructive'}
                    className="rounded-full"
                  >
                    {trade.direction === 'long' ? '做多' : '做空'}
                  </Badge>
                </div>
              </div>

              <div className="text-center">
                <p className="text-sm text-muted-foreground mb-1">盈亏金额</p>
                <div className={`flex items-center gap-2 justify-center ${profitColor}`}>
                  {isProfit && <TrendingUpIcon className="h-6 w-6" />}
                  {isLoss && <TrendingDownIcon className="h-6 w-6" />}
                  <span className="text-4xl font-bold mono-number">
                    {formatCurrency(trade.profit)}
                  </span>
                </div>
              </div>

              <div className="text-center md:text-right">
                <p className="text-sm text-muted-foreground mb-1">盈亏比例</p>
                <span className={`text-3xl font-bold mono-number ${profitColor}`}>
                  {formatPercent(trade.profitPercent)}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Trade Details */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Entry/Exit Info */}
          <Card className="rounded-sm shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-semibold">交易信息</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="p-3 bg-muted/50 rounded-sm">
                  <p className="text-xs text-muted-foreground mb-1">入场价格</p>
                  <p className="text-lg font-semibold mono-number">{trade.entryPrice.toFixed(4)}</p>
                </div>
                <div className="p-3 bg-muted/50 rounded-sm">
                  <p className="text-xs text-muted-foreground mb-1">出场价格</p>
                  <p className="text-lg font-semibold mono-number">
                    {trade.status === 'closed' ? trade.exitPrice.toFixed(4) : '-'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="p-3 bg-muted/50 rounded-sm">
                  <p className="text-xs text-muted-foreground mb-1">交易数量</p>
                  <p className="text-lg font-semibold mono-number">{trade.quantity}</p>
                </div>
                <div className="p-3 bg-muted/50 rounded-sm">
                  <p className="text-xs text-muted-foreground mb-1">持仓状态</p>
                  <Badge
                    variant={trade.status === 'open' ? 'secondary' : 'outline'}
                    className="rounded-full"
                  >
                    {trade.status === 'open' ? '持仓中' : '已平仓'}
                  </Badge>
                </div>
              </div>

              <Separator />

              <div className="space-y-3">
                <div className="flex items-center gap-2 text-sm">
                  <CalendarIcon className="h-4 w-4 text-muted-foreground" />
                  <span className="text-muted-foreground">入场日期:</span>
                  <span className="mono-number">{formatDate(trade.entryDate)}</span>
                </div>
                {trade.status === 'closed' && trade.exitDate && (
                  <div className="flex items-center gap-2 text-sm">
                    <CalendarIcon className="h-4 w-4 text-muted-foreground" />
                    <span className="text-muted-foreground">出场日期:</span>
                    <span className="mono-number">{formatDate(trade.exitDate)}</span>
                  </div>
                )}
                <div className="flex items-center gap-2 text-sm">
                  <ClockIcon className="h-4 w-4 text-muted-foreground" />
                  <span className="text-muted-foreground">持仓周期:</span>
                  <span className="mono-number">
                    {holdingDuration === null ? '-' : holdingDuration}
                  </span>
                </div>
              </div>

              {trade.strategy && (
                <>
                  <Separator />
                  <div className="flex items-center gap-2">
                    <HashIcon className="h-4 w-4 text-muted-foreground" />
                    <span className="text-sm text-muted-foreground">交易策略:</span>
                    <Badge variant="secondary" className="rounded-full text-xs">
                      {trade.strategy}
                    </Badge>
                  </div>
                </>
              )}

              {trade.tags && trade.tags.length > 0 && (
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm text-muted-foreground">标签:</span>
                  {trade.tags.map((tag, idx) => (
                    <Badge key={idx} variant="outline" className="rounded-full text-xs">
                      {tag}
                    </Badge>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Review Notes */}
          <Card className="rounded-sm shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-semibold">复盘笔记</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="p-4 bg-muted/30 rounded-sm">
                <p className="text-xs font-medium text-muted-foreground mb-2 uppercase tracking-wider">
                  入场理由
                </p>
                <p className="text-sm leading-relaxed">
                  {trade.setupNotes || '未记录入场理由'}
                </p>
              </div>

              {trade.status === 'closed' && (
                <div className="p-4 bg-muted/30 rounded-sm">
                  <p className="text-xs font-medium text-muted-foreground mb-2 uppercase tracking-wider">
                    出场理由
                  </p>
                  <p className="text-sm leading-relaxed">
                    {trade.exitNotes || '未记录出场理由'}
                  </p>
                </div>
              )}

              <div className="p-4 bg-muted/30 rounded-sm">
                <p className="text-xs font-medium text-muted-foreground mb-2 uppercase tracking-wider">
                  情绪记录
                </p>
                <p className="text-sm leading-relaxed">
                  {trade.emotions || '未记录情绪'}
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      </section>
    </>
  );
};

export default TradeDetailPage;
