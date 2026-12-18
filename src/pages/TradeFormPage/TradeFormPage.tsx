import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { format } from 'date-fns';
import { zhCN } from 'date-fns/locale';
import {
  ArrowLeftIcon,
  SaveIcon,
  CalculatorIcon,
  TrendingUpIcon,
  TrendingDownIcon,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';

import { cn } from '@/lib/utils';
import { loadTradeRecords, saveTradeRecords } from '@/lib/tradeStore';
import { useTradeSourceView } from '@/lib/tradeSource';

const strategyOptions = ['突破', '回调', '趋势跟踪', '反转', '震荡', '网格交易', '定投', '套利'];
const emotionOptions = ['平静', '兴奋', '恐惧', '贪婪', '犹豫', '后悔', '自信', '焦虑'];

const tradeFormSchema = z.object({
  symbol: z.string().min(1, '请输入交易标的'),
  direction: z.enum(['long', 'short']),
  quantity: z.number().positive('数量必须大于0'),
  entryPrice: z.number().positive('入场价格必须大于0'),
  exitPrice: z.number().optional().nullable(),
  entryDate: z.date(),
  exitDate: z.date().optional().nullable(),
  strategy: z.string().optional(),
  setupNotes: z.string().optional(),
  exitNotes: z.string().optional(),
  emotions: z.string().optional(),
  tags: z.array(z.string()).default([]),
});

type TradeFormData = z.infer<typeof tradeFormSchema>;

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

const parseDateOrNow = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? new Date() : date;
};

const parseOptionalDate = (value: string) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const formatTradeDateTime = (value: string) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return format(date, 'yyyy-MM-dd HH:mm', { locale: zhCN });
};

const TradeFormPage: React.FC = () => {
  const navigate = useNavigate();
  const { sourceView, setSourceView } = useTradeSourceView();
  const { id } = useParams<{ id: string }>();
  const isEdit = Boolean(id);
  const [editingTrade, setEditingTrade] = useState<ITradeRecord | null>(null);

  const form = useForm<TradeFormData>({
    resolver: zodResolver(tradeFormSchema),
    defaultValues: {
      symbol: '',
      direction: 'long',
      quantity: 0,
      entryPrice: 0,
      exitPrice: null,
      entryDate: new Date(),
      exitDate: null,
      strategy: '',
      setupNotes: '',
      exitNotes: '',
      emotions: '',
      tags: [],
    },
  });

  const watchedValues = useWatch({ control: form.control });
  const { direction, quantity, entryPrice, exitPrice, tags } = watchedValues;

  const isBitgetSource = Boolean(
    editingTrade &&
      (editingTrade.source === 'bitget' || editingTrade.tags?.includes('bitget')),
  );
  const isSyncedReplayEdit = Boolean(
    isEdit &&
      editingTrade &&
      (editingTrade.source === 'gate' ||
        editingTrade.source === 'bitget' ||
        editingTrade.tags?.includes('gate') ||
        editingTrade.tags?.includes('bitget')),
  );
  const syncedSourceLabel = isBitgetSource ? 'Bitget' : 'Gate';

  const calculatedProfit = useMemo(() => {
    if (!entryPrice || !exitPrice || !quantity) return null;

    const entryTotal = entryPrice * quantity;
    const exitTotal = exitPrice * quantity;
    const rawProfit = direction === 'long' ? exitTotal - entryTotal : entryTotal - exitTotal;
    const profitPercent = (rawProfit / entryTotal) * 100;

    return {
      profit: rawProfit,
      profitPercent,
      isProfit: rawProfit > 0,
    };
  }, [direction, quantity, entryPrice, exitPrice]);

  const status = useMemo(() => {
    return exitPrice && exitPrice > 0 ? 'closed' : 'open';
  }, [exitPrice]);

  useEffect(() => {
    let mounted = true;
    if (!isEdit || !id) return () => undefined;

    void (async () => {
      const records = await loadTradeRecords<ITradeRecord>();
      if (!mounted) return;
      const trade = records.find((r) => r.id === id);
      setEditingTrade(trade || null);

      if (!trade) return;
      form.reset({
        symbol: trade.symbol,
        direction: trade.direction,
        quantity: trade.quantity,
        entryPrice: trade.entryPrice,
        exitPrice: trade.exitPrice || null,
        entryDate: parseDateOrNow(trade.entryDate),
        exitDate: parseOptionalDate(trade.exitDate),
        strategy: trade.strategy || '',
        setupNotes: trade.setupNotes || '',
        exitNotes: trade.exitNotes || '',
        emotions: trade.emotions || '',
        tags: trade.tags || [],
      });
    })();

    return () => {
      mounted = false;
    };
  }, [isEdit, id, form]);

  const handleSubmit = async (data: TradeFormData) => {
    const records = await loadTradeRecords<ITradeRecord>();

    const entryTotal = data.entryPrice * data.quantity;
    const exitTotal = data.exitPrice ? data.exitPrice * data.quantity : 0;
    const rawProfit = data.direction === 'long' ? exitTotal - entryTotal : entryTotal - exitTotal;
    const profitPercent = data.exitPrice ? (rawProfit / entryTotal) * 100 : 0;

    const newTrade: ITradeRecord = {
      id: isEdit && id ? id : `trade_${Date.now()}`,
      symbol: data.symbol.toUpperCase(),
      direction: data.direction,
      quantity: data.quantity,
      entryPrice: data.entryPrice,
      exitPrice: data.exitPrice || 0,
      entryDate: data.entryDate.toISOString(),
      exitDate: data.exitDate ? data.exitDate.toISOString() : '',
      profit: rawProfit,
      profitPercent,
      status: data.exitPrice ? 'closed' : 'open',
      strategy: data.strategy,
      setupNotes: data.setupNotes,
      exitNotes: data.exitNotes,
      emotions: data.emotions,
      tags: data.tags,
      source: data.tags?.includes('gate') ? 'gate' : 'manual',
      sourceOrderId: data.tags
        ?.find((tag) => tag.startsWith('gate-order-'))
        ?.replace('gate-order-', ''),
    };

    if (isEdit && id) {
      const index = records.findIndex((r) => r.id === id);
      if (index !== -1) {
        records[index] = newTrade;
      }
    } else {
      records.unshift(newTrade);
    }

    await saveTradeRecords(records);
    // 手动记录只在「全部」视图中展示，保存后切到全部避免刚保存的记录被来源筛选隐藏
    if (sourceView !== 'all') setSourceView('all');
    navigate('/trades');
  };

  const handleSyncedReplaySubmit = async () => {
    if (!isEdit || !id) return;

    const records = await loadTradeRecords<ITradeRecord>();
    const index = records.findIndex((r) => r.id === id);
    if (index === -1) return;

    const values = form.getValues();
    const current = records[index];

    records[index] = {
      ...current,
      strategy: values.strategy?.trim() || '',
      setupNotes: values.setupNotes?.trim() || '',
      exitNotes: values.exitNotes?.trim() || '',
      emotions: values.emotions?.trim() || '',
    };

    await saveTradeRecords(records);
    navigate('/trades');
  };

  const handleFormSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    if (isSyncedReplayEdit) {
      event.preventDefault();
      void handleSyncedReplaySubmit();
      return;
    }
    void form.handleSubmit(handleSubmit)(event);
  };

  const handleAddTag = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const input = e.target as HTMLInputElement;
      const value = input.value.trim();
      if (value && !tags?.includes(value)) {
        form.setValue('tags', [...(tags || []), value]);
        input.value = '';
      }
    }
  };

  const handleRemoveTag = (tagToRemove: string) => {
    form.setValue(
      'tags',
      tags?.filter((tag) => tag !== tagToRemove) || [],
    );
  };

  return (
    <>
      <style>{`
        .mono-number {
          font-family: 'JetBrains Mono', monospace;
          font-feature-settings: 'tnum';
        }
      `}</style>

      <section className="max-w-3xl mx-auto">
        <div className="flex items-center gap-4 mb-6">
          <Button variant="outline" size="sm" onClick={() => navigate('/trades')}>
            <ArrowLeftIcon className="mr-2 h-4 w-4" />
            返回
          </Button>
          <h1 className="text-xl font-bold">
            {isSyncedReplayEdit ? '编辑复盘' : isEdit ? '编辑交易' : '新增交易'}
          </h1>
        </div>

        <form onSubmit={handleFormSubmit} className="space-y-6">
          {isSyncedReplayEdit && editingTrade && (
            <Card>
              <CardHeader className="border-b border-border">
                <CardTitle className="text-base font-semibold flex items-center gap-2">
                  <span className="w-1 h-4 bg-primary rounded-full" />
                  交易数据（只读）
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6 space-y-4">
                <p className="text-sm text-muted-foreground">
                  该交易来自 {syncedSourceLabel} 自动同步。此页面仅支持填写复盘字段，订单数据不可编辑。
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">交易标的</p>
                    <p className="mono-number font-semibold text-base">{editingTrade.symbol || '-'}</p>
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">方向</p>
                    <Badge
                      variant="outline"
                      className={cn(
                        'rounded-full',
                        editingTrade.direction === 'long'
                          ? 'bg-green-50 text-green-700 border-green-200'
                          : 'bg-red-50 text-red-700 border-red-200',
                      )}
                    >
                      {editingTrade.direction === 'long' ? '做多' : '做空'}
                    </Badge>
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">数量</p>
                    <p className="mono-number font-semibold">{editingTrade.quantity}</p>
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">状态</p>
                    <Badge variant="secondary" className="rounded-full">
                      {editingTrade.status === 'closed' ? '已平仓' : '持仓中'}
                    </Badge>
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">入场价格</p>
                    <p className="mono-number font-semibold">{editingTrade.entryPrice}</p>
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">出场价格</p>
                    <p className="mono-number font-semibold">
                      {editingTrade.status === 'closed' ? editingTrade.exitPrice : '-'}
                    </p>
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">盈亏金额</p>
                    <p
                      className={cn(
                        'mono-number font-semibold',
                        editingTrade.profit > 0
                          ? 'text-success'
                          : editingTrade.profit < 0
                            ? 'text-destructive'
                            : 'text-foreground',
                      )}
                    >
                      {editingTrade.profit > 0 ? '+' : ''}
                      {editingTrade.profit.toFixed(2)}
                    </p>
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">收益率</p>
                    <p
                      className={cn(
                        'mono-number font-semibold',
                        editingTrade.profitPercent > 0
                          ? 'text-success'
                          : editingTrade.profitPercent < 0
                            ? 'text-destructive'
                            : 'text-foreground',
                      )}
                    >
                      {editingTrade.profitPercent > 0 ? '+' : ''}
                      {editingTrade.profitPercent.toFixed(2)}%
                    </p>
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">入场时间</p>
                    <p className="mono-number">
                      {editingTrade.entryDate
                        ? formatTradeDateTime(editingTrade.entryDate)
                        : isBitgetSource
                          ? '未知（接口未返回时间）'
                          : '-'}
                    </p>
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">出场时间</p>
                    <p className="mono-number">
                      {editingTrade.exitDate
                        ? formatTradeDateTime(editingTrade.exitDate)
                        : isBitgetSource
                          ? '未知（接口未返回时间）'
                          : '-'}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {!isSyncedReplayEdit && (
            <Card>
              <CardHeader className="border-b border-border">
                <CardTitle className="text-base font-semibold flex items-center gap-2">
                  <span className="w-1 h-4 bg-primary rounded-full" />
                  基础信息
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="symbol">
                      交易标的 <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id="symbol"
                      placeholder="如: BTC, AAPL"
                      {...form.register('symbol')}
                      className="font-mono"
                    />
                    {form.formState.errors.symbol && (
                      <p className="text-xs text-destructive">
                        {form.formState.errors.symbol.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label>多空方向</Label>
                    <Select
                      value={form.watch('direction')}
                      onValueChange={(value: 'long' | 'short') => form.setValue('direction', value)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="long">
                          <span className="flex items-center gap-2">
                            <TrendingUpIcon className="h-4 w-4 text-success" />
                            做多 (Long)
                          </span>
                        </SelectItem>
                        <SelectItem value="short">
                          <span className="flex items-center gap-2">
                            <TrendingDownIcon className="h-4 w-4 text-destructive" />
                            做空 (Short)
                          </span>
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="quantity">
                      交易数量 <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id="quantity"
                      type="number"
                      step="any"
                      placeholder="0.00"
                      {...form.register('quantity', { valueAsNumber: true })}
                      className="mono-number"
                    />
                    {form.formState.errors.quantity && (
                      <p className="text-xs text-destructive">
                        {form.formState.errors.quantity.message}
                      </p>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>策略标签</Label>
                  <Select
                    value={form.watch('strategy')}
                    onValueChange={(value) => form.setValue('strategy', value)}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="选择交易策略" />
                    </SelectTrigger>
                    <SelectContent>
                      {strategyOptions.map((s) => (
                        <SelectItem key={s} value={s}>
                          {s}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </CardContent>
            </Card>
          )}

          {!isSyncedReplayEdit && (
            <Card>
              <CardHeader className="border-b border-border">
                <CardTitle className="text-base font-semibold flex items-center gap-2">
                  <span className="w-1 h-4 bg-chart-3 rounded-full" />
                  价格信息
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="entryPrice">
                      入场价格 <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id="entryPrice"
                      type="number"
                      step="any"
                      placeholder="0.00"
                      {...form.register('entryPrice', { valueAsNumber: true })}
                      className="mono-number"
                    />
                    {form.formState.errors.entryPrice && (
                      <p className="text-xs text-destructive">
                        {form.formState.errors.entryPrice.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="exitPrice">
                      出场价格
                      <span className="text-muted-foreground text-xs ml-1">(留空表示持仓中)</span>
                    </Label>
                    <Input
                      id="exitPrice"
                      type="number"
                      step="any"
                      placeholder="0.00"
                      {...form.register('exitPrice', {
                        valueAsNumber: true,
                        setValueAs: (v) => (v === '' ? null : Number(v)),
                      })}
                      className="mono-number"
                    />
                  </div>
                </div>

                {calculatedProfit && (
                  <div className="mt-4 p-4 bg-muted rounded-sm">
                    <div className="flex items-center gap-2 mb-2 text-sm text-muted-foreground">
                      <CalculatorIcon className="h-4 w-4" />
                      自动计算结果
                    </div>
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="text-sm text-muted-foreground">盈亏金额</span>
                        <p
                          className={cn(
                            'text-2xl font-semibold mono-number',
                            calculatedProfit.isProfit ? 'text-success' : 'text-destructive',
                          )}
                        >
                          {calculatedProfit.profit >= 0 ? '+' : ''}
                          {calculatedProfit.profit.toFixed(2)}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="text-sm text-muted-foreground">盈亏百分比</span>
                        <p
                          className={cn(
                            'text-2xl font-semibold mono-number',
                            calculatedProfit.isProfit ? 'text-success' : 'text-destructive',
                          )}
                        >
                          {calculatedProfit.profitPercent >= 0 ? '+' : ''}
                          {calculatedProfit.profitPercent.toFixed(2)}%
                        </p>
                      </div>
                    </div>
                    <div className="mt-2 text-xs text-muted-foreground">
                      状态: {status === 'closed' ? '已平仓' : '持仓中'}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {!isSyncedReplayEdit && (
            <Card>
              <CardHeader className="border-b border-border">
                <CardTitle className="text-base font-semibold flex items-center gap-2">
                  <span className="w-1 h-4 bg-chart-4 rounded-full" />
                  时间信息
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>
                      入场日期 <span className="text-destructive">*</span>
                    </Label>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          variant="outline"
                          className={cn(
                            'w-full justify-start text-left font-normal',
                            !form.watch('entryDate') && 'text-muted-foreground',
                          )}
                        >
                          {form.watch('entryDate') ? (
                            format(form.watch('entryDate'), 'yyyy-MM-dd', { locale: zhCN })
                          ) : (
                            <span>选择日期</span>
                          )}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-0" align="start">
                        <Calendar
                          mode="single"
                          selected={form.watch('entryDate')}
                          onSelect={(date) => date && form.setValue('entryDate', date)}
                          initialFocus
                        />
                      </PopoverContent>
                    </Popover>
                  </div>

                  <div className="space-y-2">
                    <Label>出场日期</Label>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          variant="outline"
                          className={cn(
                            'w-full justify-start text-left font-normal',
                            !form.watch('exitDate') && 'text-muted-foreground',
                          )}
                        >
                          {form.watch('exitDate') ? (
                            format(form.watch('exitDate'), 'yyyy-MM-dd', { locale: zhCN })
                          ) : (
                            <span>选择日期 (留空表示持仓中)</span>
                          )}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-0" align="start">
                        <Calendar
                          mode="single"
                          selected={form.watch('exitDate') || undefined}
                          onSelect={(date) => form.setValue('exitDate', date || null)}
                          initialFocus
                        />
                      </PopoverContent>
                    </Popover>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="border-b border-border">
              <CardTitle className="text-base font-semibold flex items-center gap-2">
                <span className="w-1 h-4 bg-chart-5 rounded-full" />
                复盘记录
              </CardTitle>
            </CardHeader>
            <CardContent className="p-6 space-y-4">
              {isSyncedReplayEdit && (
                <div className="space-y-2">
                  <Label>策略标签</Label>
                  <Select
                    value={form.watch('strategy')}
                    onValueChange={(value) => form.setValue('strategy', value)}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="选择交易策略" />
                    </SelectTrigger>
                    <SelectContent>
                      {strategyOptions.map((s) => (
                        <SelectItem key={s} value={s}>
                          {s}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="setupNotes">入场理由 / 设置</Label>
                <Textarea
                  id="setupNotes"
                  placeholder="记录入场时的市场分析、技术指标、交易逻辑..."
                  rows={3}
                  {...form.register('setupNotes')}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="exitNotes">出场理由 / 复盘</Label>
                <Textarea
                  id="exitNotes"
                  placeholder="记录出场原因、交易得失、改进方向..."
                  rows={3}
                  {...form.register('exitNotes')}
                />
              </div>

              <div className="space-y-2">
                <Label>情绪记录</Label>
                <Select
                  value={form.watch('emotions')}
                  onValueChange={(value) => form.setValue('emotions', value)}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="选择当时的情绪状态" />
                  </SelectTrigger>
                  <SelectContent>
                    {emotionOptions.map((e) => (
                      <SelectItem key={e} value={e}>
                        {e}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {!isSyncedReplayEdit && (
                <>
                  <Separator />

                  <div className="space-y-2">
                    <Label>自定义标签</Label>
                    <div className="flex flex-wrap gap-2 mb-2">
                      {tags?.map((tag) => (
                        <Badge
                          key={tag}
                          variant="secondary"
                          className="cursor-pointer"
                          onClick={() => handleRemoveTag(tag)}
                        >
                          {tag} ×
                        </Badge>
                      ))}
                    </div>
                    <Input placeholder="输入标签按回车添加" onKeyDown={handleAddTag} />
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          <div className="flex gap-4 pt-4">
            <Button type="submit" className="flex-1">
              <SaveIcon className="mr-2 h-4 w-4" />
              {isSyncedReplayEdit ? '保存复盘' : isEdit ? '保存修改' : '保存交易'}
            </Button>
            <Button type="button" variant="outline" onClick={() => navigate('/trades')}>
              取消
            </Button>
          </div>
        </form>
      </section>
    </>
  );
};

export default TradeFormPage;
