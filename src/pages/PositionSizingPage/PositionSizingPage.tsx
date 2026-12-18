import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangleIcon,
  CalculatorIcon,
  LoaderCircleIcon,
  RefreshCwIcon,
  TrendingDownIcon,
  TrendingUpIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { fetchBitgetCfdFundDetail, fetchBitgetCfdInstruments, type IBitgetCfdInstrument } from '@/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type InstrumentSymbol = 'NAS100' | 'XAUUSD';

interface IInstrumentSpec {
  symbol: InstrumentSymbol;
  name: string;
  contractSize: number;
  minVolume: number;
  stepVolume: number;
  maxVolume: number;
  leverage: number;
  commissionType: '0' | '1';
  commissionRate: number;
  tickSize: number;
  digits: number;
  unitName: string;
  placeholders: {
    entry: string;
    stopLoss: string;
    takeProfit: string;
  };
}

interface IPriceDraft {
  entry: string;
  stopLoss: string;
  takeProfit: string;
}

interface IPositionSizingPrefs {
  instrument: InstrumentSymbol;
  balance: string;
  riskPercent: string;
  drafts: Record<InstrumentSymbol, IPriceDraft>;
}

interface ISizingReadyResult {
  status: 'ready';
  direction: 'long' | 'short';
  balance: number;
  riskPercent: number;
  entry: number;
  stopLoss: number;
  stopDistance: number;
  stopTicks: number;
  riskBudget: number;
  riskPerLot: number;
  rawLots: number;
  lots: number;
  stepDecimals: number;
  belowMin: boolean;
  clampedMax: boolean;
  minLotRisk: number;
  minLotRiskPercent: number;
  actualRisk: number;
  actualRiskPercent: number;
  fee: number;
  totalRiskWithFee: number;
  totalRiskWithFeePercent: number;
  notional: number;
  margin: number;
  marginPercent: number;
  takeProfit: number | null;
  tpError: string | null;
  reward: number | null;
  rewardPercent: number | null;
  rewardRiskRatio: number | null;
  warnings: string[];
}

type SizingAnalysis =
  | { status: 'incomplete'; missingLabels: string[] }
  | { status: 'invalid'; errors: string[] }
  | ISizingReadyResult;

const PREFS_KEY = '__position_sizing_prefs_v1';

const RISK_PRESETS = ['0.5', '1', '2', '3'];
const INSTRUMENT_ORDER: InstrumentSymbol[] = ['NAS100', 'XAUUSD'];

const DEFAULT_SPECS: Record<InstrumentSymbol, IInstrumentSpec> = {
  NAS100: {
    symbol: 'NAS100',
    name: '纳斯达克 100',
    contractSize: 1,
    minVolume: 0.1,
    stepVolume: 0.1,
    maxVolume: 500,
    leverage: 500,
    commissionType: '0',
    commissionRate: 3,
    tickSize: 0.01,
    digits: 2,
    unitName: '指数点',
    placeholders: {
      entry: '例如 27180.00',
      stopLoss: '例如 27100.00',
      takeProfit: '可选，例如 27350.00',
    },
  },
  XAUUSD: {
    symbol: 'XAUUSD',
    name: '现货黄金',
    contractSize: 100,
    minVolume: 0.01,
    stepVolume: 0.01,
    maxVolume: 100,
    leverage: 800,
    commissionType: '0',
    commissionRate: 6,
    tickSize: 0.01,
    digits: 2,
    unitName: '盎司',
    placeholders: {
      entry: '例如 4300.00',
      stopLoss: '例如 4285.00',
      takeProfit: '可选，例如 4330.00',
    },
  },
};

const getStepDecimals = (step: number) => {
  const text = step.toString();
  const dotIndex = text.indexOf('.');
  return dotIndex === -1 ? 0 : text.length - dotIndex - 1;
};

const parseNumberInput = (value: string) => {
  if (value.trim() === '') return NaN;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : NaN;
};

const toPositiveNumber = (value: string | undefined, fallback: number) => {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const toNonNegativeNumber = (value: string | undefined, fallback: number) => {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

const mergeSpec = (base: IInstrumentSpec, raw: IBitgetCfdInstrument): IInstrumentSpec => {
  const digitsValue = toPositiveNumber(raw.digits, base.digits);
  return {
    ...base,
    contractSize: toPositiveNumber(raw.contractSize, base.contractSize),
    minVolume: toPositiveNumber(raw.minVolume, base.minVolume),
    stepVolume: toPositiveNumber(raw.stepVolume, base.stepVolume),
    maxVolume: toPositiveNumber(raw.maxVolume, base.maxVolume),
    leverage: toPositiveNumber(raw.leverage, base.leverage),
    commissionType: raw.commissionType === '1' ? '1' : '0',
    commissionRate: toNonNegativeNumber(raw.commissionRate, base.commissionRate),
    tickSize: toPositiveNumber(raw.tickSize, base.tickSize),
    digits: Math.min(8, Math.max(0, Math.round(digitsValue))),
  };
};

const createEmptyDrafts = (): Record<InstrumentSymbol, IPriceDraft> => ({
  NAS100: { entry: '', stopLoss: '', takeProfit: '' },
  XAUUSD: { entry: '', stopLoss: '', takeProfit: '' },
});

const loadPrefs = (): IPositionSizingPrefs => {
  const fallback: IPositionSizingPrefs = {
    instrument: 'NAS100',
    balance: '',
    riskPercent: '1',
    drafts: createEmptyDrafts(),
  };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<IPositionSizingPrefs> | null;
    if (!parsed || typeof parsed !== 'object') return fallback;
    const cleanDraft = (draft: Partial<IPriceDraft> | undefined): IPriceDraft => ({
      entry: typeof draft?.entry === 'string' ? draft.entry : '',
      stopLoss: typeof draft?.stopLoss === 'string' ? draft.stopLoss : '',
      takeProfit: typeof draft?.takeProfit === 'string' ? draft.takeProfit : '',
    });
    return {
      instrument: parsed.instrument === 'XAUUSD' ? 'XAUUSD' : 'NAS100',
      balance: typeof parsed.balance === 'string' ? parsed.balance : '',
      riskPercent:
        typeof parsed.riskPercent === 'string' && parsed.riskPercent.trim() !== ''
          ? parsed.riskPercent
          : '1',
      drafts: {
        NAS100: cleanDraft(parsed.drafts?.NAS100),
        XAUUSD: cleanDraft(parsed.drafts?.XAUUSD),
      },
    };
  } catch {
    return fallback;
  }
};

const formatMoney = (value: number) => {
  const sign = value < 0 ? '-' : '';
  return `${sign}$${Math.abs(value).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

const formatPercent = (value: number) => `${value.toFixed(2)}%`;

const formatPrice = (value: number, digits: number) =>
  value.toLocaleString('zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

const formatCompact = (value: number, maxDigits = 2) =>
  value.toLocaleString('zh-CN', {
    maximumFractionDigits: maxDigits,
  });

const formatRawLots = (value: number) => {
  if (!Number.isFinite(value)) return '-';
  return value
    .toFixed(4)
    .replace(/0+$/, '')
    .replace(/\.$/, '');
};

const describeSpec = (spec: IInstrumentSpec) => {
  if (spec.symbol === 'NAS100') {
    const pointValue = formatCompact(spec.contractSize);
    const mnqHint = Math.abs(spec.contractSize - 1) < 1e-8 ? '（10 手 ≈ 5 手 MNQ）' : '';
    return `1 手 = ${formatCompact(spec.contractSize)} 指数点；指数每波动 1.00 点 = $${pointValue}/手${mnqHint}`;
  }
  const tickValue = spec.contractSize * spec.tickSize;
  return `1 手 = ${formatCompact(spec.contractSize)} 盎司；金价每波动 $1.00 = $${formatCompact(
    spec.contractSize,
  )}/手（0.01 波动 = $${formatCompact(tickValue)}/手）`;
};

const describeCommission = (spec: IInstrumentSpec) =>
  spec.commissionType === '1'
    ? `${formatCompact(spec.commissionRate)}%（按名义价值）`
    : `$${formatCompact(spec.commissionRate)}/手`;

const SizingResultRow: React.FC<{
  label: string;
  hint?: string;
  value: React.ReactNode;
  valueClassName?: string;
}> = ({ label, hint, value, valueClassName = '' }) => (
  <div className="flex items-start justify-between gap-3 border-b border-border py-2.5 last:border-b-0">
    <div className="min-w-0">
      <p className="text-sm text-foreground">{label}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
    <div className={`mono-number shrink-0 text-right text-sm font-medium text-foreground ${valueClassName}`}>
      {value}
    </div>
  </div>
);

const PositionSizingPage: React.FC = () => {
  const [initialPrefs] = useState(loadPrefs);
  const [instrument, setInstrument] = useState<InstrumentSymbol>(initialPrefs.instrument);
  const [balanceInput, setBalanceInput] = useState(initialPrefs.balance);
  const balanceTouchedRef = useRef(initialPrefs.balance.trim() !== '');
  const [riskInput, setRiskInput] = useState(initialPrefs.riskPercent);
  const [drafts, setDrafts] = useState<Record<InstrumentSymbol, IPriceDraft>>(initialPrefs.drafts);

  const [specs, setSpecs] = useState<Record<InstrumentSymbol, IInstrumentSpec>>(DEFAULT_SPECS);
  const [specSource, setSpecSource] = useState<'loading' | 'bitget' | 'fallback'>('loading');
  const [balanceSource, setBalanceSource] = useState<'loading' | 'bitget' | 'manual' | 'unavailable'>(
    initialPrefs.balance.trim() !== '' ? 'manual' : 'loading',
  );
  const [balanceLoading, setBalanceLoading] = useState(false);

  const spec = specs[instrument];
  const draft = drafts[instrument];

  useEffect(() => {
    const prefs: IPositionSizingPrefs = {
      instrument,
      balance: balanceTouchedRef.current ? balanceInput : '',
      riskPercent: riskInput,
      drafts,
    };
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // 忽略本地存储不可用的情况
    }
  }, [instrument, balanceInput, riskInput, drafts]);

  useEffect(() => {
    let cancelled = false;
    const loadSpecs = async () => {
      const results = await Promise.allSettled(
        INSTRUMENT_ORDER.map((symbol) => fetchBitgetCfdInstruments(symbol)),
      );
      if (cancelled) return;
      const next: Record<InstrumentSymbol, IInstrumentSpec> = { ...DEFAULT_SPECS };
      let appliedCount = 0;
      results.forEach((result, index) => {
        if (result.status !== 'fulfilled') return;
        const symbol = INSTRUMENT_ORDER[index];
        const items = result.value.items || [];
        const matched =
          items.find((item) => (item.symbol || '').toUpperCase() === symbol) ?? items[0];
        if (!matched) return;
        next[symbol] = mergeSpec(DEFAULT_SPECS[symbol], matched);
        appliedCount += 1;
      });
      setSpecs(next);
      setSpecSource(appliedCount > 0 ? 'bitget' : 'fallback');
    };
    void loadSpecs();
    return () => {
      cancelled = true;
    };
  }, []);

  const applyBitgetBalance = useCallback(async (options: { force?: boolean } = {}) => {
    setBalanceLoading(true);
    try {
      const detail = await fetchBitgetCfdFundDetail();
      const candidates = [detail.equity, detail.balance]
        .map((value) => parseNumberInput(value ?? ''))
        .filter((value) => Number.isFinite(value) && value > 0);
      const balanceValue = candidates[0];
      if (balanceValue === undefined) {
        throw new Error('未获取到有效的账户余额');
      }
      if (options.force || !balanceTouchedRef.current) {
        const nextBalance = String(Number(balanceValue.toFixed(2)));
        balanceTouchedRef.current = false;
        setBalanceInput(nextBalance);
        setBalanceSource('bitget');
        if (options.force) {
          toast.success(`已读取 Bitget 账户余额 ${formatMoney(balanceValue)}`);
        }
      }
    } catch {
      if (!options.force) {
        setBalanceSource((prev) => (prev === 'loading' ? 'unavailable' : prev));
      } else {
        toast.error('读取 Bitget 余额失败，请确认本地服务与网络代理正常');
      }
    } finally {
      setBalanceLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!balanceTouchedRef.current) {
      void applyBitgetBalance();
    }
  }, [applyBitgetBalance]);

  const handleBalanceChange = (value: string) => {
    balanceTouchedRef.current = true;
    setBalanceSource('manual');
    setBalanceInput(value);
  };

  const handleRefreshBalance = () => {
    if (balanceLoading) return;
    void applyBitgetBalance({ force: true });
  };

  const handleRiskPreset = (value: string) => {
    setRiskInput(value);
  };

  const updateDraft = (field: keyof IPriceDraft, value: string) => {
    setDrafts((prev) => ({
      ...prev,
      [instrument]: {
        ...prev[instrument],
        [field]: value,
      },
    }));
  };

  const analysis = useMemo<SizingAnalysis>(() => {
    const missingLabels: string[] = [];
    if (balanceInput.trim() === '') missingLabels.push('账户余额');
    if (riskInput.trim() === '') missingLabels.push('风险比例');
    if (draft.entry.trim() === '') missingLabels.push('入场价格');
    if (draft.stopLoss.trim() === '') missingLabels.push('止损价格');
    if (missingLabels.length > 0) {
      return { status: 'incomplete', missingLabels };
    }

    const balance = parseNumberInput(balanceInput);
    const riskPercent = parseNumberInput(riskInput);
    const entry = parseNumberInput(draft.entry);
    const stopLoss = parseNumberInput(draft.stopLoss);
    const errors: string[] = [];

    if (!Number.isFinite(balance) || balance <= 0) errors.push('账户余额需为大于 0 的数字');
    if (!Number.isFinite(riskPercent) || riskPercent <= 0) {
      errors.push('风险比例需为大于 0 的数字');
    } else if (riskPercent > 100) {
      errors.push('风险比例不能超过 100%');
    }
    if (!Number.isFinite(entry) || entry <= 0) errors.push('入场价格需为大于 0 的数字');
    if (!Number.isFinite(stopLoss) || stopLoss <= 0) errors.push('止损价格需为大于 0 的数字');
    if (Number.isFinite(entry) && Number.isFinite(stopLoss) && entry === stopLoss) {
      errors.push('止损价不能与入场价相同');
    }
    if (errors.length > 0) {
      return { status: 'invalid', errors };
    }

    const direction: 'long' | 'short' = stopLoss < entry ? 'long' : 'short';
    const stopDistance = Math.abs(entry - stopLoss);
    const stopTicks = stopDistance / spec.tickSize;
    const riskBudget = balance * (riskPercent / 100);
    const riskPerLot = stopDistance * spec.contractSize;
    const rawLots = riskBudget / riskPerLot;
    const stepDecimals = getStepDecimals(spec.stepVolume);
    const flooredLots = Number(
      (Math.floor(rawLots / spec.stepVolume + 1e-9) * spec.stepVolume).toFixed(stepDecimals),
    );
    const belowMin = rawLots + 1e-9 < spec.minVolume || flooredLots < spec.minVolume;
    const clampedMax = !belowMin && rawLots > spec.maxVolume;
    const lots = belowMin ? 0 : Math.min(flooredLots, spec.maxVolume);

    const minLotRisk = spec.minVolume * riskPerLot;
    const minLotRiskPercent = (minLotRisk / balance) * 100;
    const actualRisk = lots * riskPerLot;
    const actualRiskPercent = (actualRisk / balance) * 100;
    const fee =
      spec.commissionType === '1'
        ? (lots * spec.contractSize * entry * spec.commissionRate) / 100
        : lots * spec.commissionRate;
    const totalRiskWithFee = actualRisk + fee;
    const totalRiskWithFeePercent = (totalRiskWithFee / balance) * 100;
    const notional = lots * spec.contractSize * entry;
    const margin = notional / spec.leverage;
    const marginPercent = (margin / balance) * 100;

    const warnings: string[] = [];
    if (riskPercent > 2) {
      const extra = riskPercent > 5 ? '，连续亏损时回撤会迅速扩大' : '';
      warnings.push(
        `单笔风险 ${formatCompact(riskPercent)}% 高于常见的 0.5%–2% 区间${extra}`,
      );
    }
    if (clampedMax) {
      warnings.push(`计算手数超过单笔最大 ${formatCompact(spec.maxVolume)} 手，已按上限截断`);
    }
    if (!belowMin && margin > balance) {
      warnings.push('所需保证金超过账户余额，当前参数下实际无法开出该仓位');
    }

    let takeProfit: number | null = null;
    let tpError: string | null = null;
    const takeProfitText = draft.takeProfit.trim();
    if (takeProfitText !== '') {
      const parsedTp = parseNumberInput(takeProfitText);
      if (!Number.isFinite(parsedTp) || parsedTp <= 0) {
        tpError = '止盈价格需为大于 0 的数字';
      } else if (direction === 'long' && parsedTp <= entry) {
        tpError = '做多时止盈价应高于入场价';
      } else if (direction === 'short' && parsedTp >= entry) {
        tpError = '做空时止盈价应低于入场价';
      } else {
        takeProfit = parsedTp;
      }
    }

    const reward =
      takeProfit !== null && lots > 0
        ? lots * Math.abs(takeProfit - entry) * spec.contractSize
        : null;
    const rewardPercent = reward !== null ? (reward / balance) * 100 : null;
    const rewardRiskRatio = reward !== null && actualRisk > 0 ? reward / actualRisk : null;

    return {
      status: 'ready',
      direction,
      balance,
      riskPercent,
      entry,
      stopLoss,
      stopDistance,
      stopTicks,
      riskBudget,
      riskPerLot,
      rawLots,
      lots,
      stepDecimals,
      belowMin,
      clampedMax,
      minLotRisk,
      minLotRiskPercent,
      actualRisk,
      actualRiskPercent,
      fee,
      totalRiskWithFee,
      totalRiskWithFeePercent,
      notional,
      margin,
      marginPercent,
      takeProfit,
      tpError,
      reward,
      rewardPercent,
      rewardRiskRatio,
      warnings,
    };
  }, [balanceInput, riskInput, draft, spec]);

  const directionPreview = useMemo<'long' | 'short' | null>(() => {
    const entry = parseNumberInput(draft.entry);
    const stopLoss = parseNumberInput(draft.stopLoss);
    if (!Number.isFinite(entry) || !Number.isFinite(stopLoss) || entry <= 0 || stopLoss <= 0) {
      return null;
    }
    if (entry === stopLoss) return null;
    return stopLoss < entry ? 'long' : 'short';
  }, [draft.entry, draft.stopLoss]);

  const directionBadge =
    directionPreview === 'long' ? (
      <Badge
        variant="outline"
        className="gap-1 rounded-full border-green-200 bg-green-100 text-green-800"
      >
        <TrendingUpIcon className="size-3.5" />
        做多
      </Badge>
    ) : directionPreview === 'short' ? (
      <Badge
        variant="outline"
        className="gap-1 rounded-full border-red-200 bg-red-100 text-red-800"
      >
        <TrendingDownIcon className="size-3.5" />
        做空
      </Badge>
    ) : (
      <Badge variant="outline" className="rounded-full border-border bg-muted text-muted-foreground">
        方向自动判断
      </Badge>
    );

  const balanceSourceText =
    balanceSource === 'loading'
      ? '正在读取 Bitget 模拟盘余额…'
      : balanceSource === 'bitget'
        ? '已从 Bitget 模拟盘同步净值'
        : balanceSource === 'unavailable'
          ? '未能读取 Bitget 余额，可手动输入'
          : '手动输入';

  const specSourceText =
    specSource === 'loading'
      ? '正在读取 Bitget 合约规格…'
      : specSource === 'bitget'
        ? '合约规格来自 Bitget 模拟盘'
        : 'Bitget 规格读取失败，使用内置默认规格';

  const stopDistanceValue = formatPrice(
    analysis.status === 'ready' ? analysis.stopDistance : 0,
    spec.digits,
  );

  const renderResultContent = () => {
    if (analysis.status === 'incomplete') {
      return (
        <div className="rounded-sm border border-dashed border-border bg-muted/40 p-6 text-center">
          <CalculatorIcon className="mx-auto mb-2 size-6 text-muted-foreground/70" />
          <p className="text-sm text-muted-foreground">填写完整参数后自动计算</p>
          {analysis.missingLabels.length > 0 && (
            <p className="mt-1 text-xs text-muted-foreground">
              还需填写：{analysis.missingLabels.join('、')}
            </p>
          )}
        </div>
      );
    }

    if (analysis.status === 'invalid') {
      return (
        <div className="rounded-sm border border-amber-200 bg-amber-50 p-4">
          <div className="flex items-start gap-2">
            <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-amber-900">请检查输入</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-amber-900">
                {analysis.errors.map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      );
    }

    const stopDistanceText =
      instrument === 'NAS100'
        ? `${stopDistanceValue} 点`
        : `$${stopDistanceValue}`;

    return (
      <div>
        <div className="flex items-start justify-between gap-3">
          <p className="text-sm text-muted-foreground">建议仓位</p>
          {analysis.direction === 'long' ? (
            <Badge
              variant="outline"
              className="gap-1 rounded-full border-green-200 bg-green-100 text-green-800"
            >
              <TrendingUpIcon className="size-3.5" />
              做多
            </Badge>
          ) : (
            <Badge
              variant="outline"
              className="gap-1 rounded-full border-red-200 bg-red-100 text-red-800"
            >
              <TrendingDownIcon className="size-3.5" />
              做空
            </Badge>
          )}
        </div>

        {analysis.belowMin ? (
          <>
            <div className="mt-2 flex flex-wrap items-baseline gap-2">
              <span className="mono-number text-4xl font-bold text-muted-foreground">—</span>
              <Badge
                variant="outline"
                className="rounded-full border-amber-200 bg-amber-100 text-amber-800"
              >
                不足最小手数
              </Badge>
            </div>
            <div className="mt-4 rounded-sm border border-amber-200 bg-amber-50 p-4">
              <div className="flex items-start gap-2">
                <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-amber-600" />
                <div className="space-y-1 text-sm text-amber-900">
                  <p className="font-medium">
                    按当前风险预算无法开出最小 {formatCompact(spec.minVolume)} 手
                  </p>
                  <p className="text-xs leading-relaxed">
                    风险预算为 {formatMoney(analysis.riskBudget)}，而最小{' '}
                    {formatCompact(spec.minVolume)} 手触发止损约亏损{' '}
                    {formatMoney(analysis.minLotRisk)}（占账户{' '}
                    {formatPercent(analysis.minLotRiskPercent)}）。
                  </p>
                  <p className="text-xs leading-relaxed text-amber-800">
                    可尝试缩小止损距离、提高风险比例或增加账户余额。
                  </p>
                </div>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="mono-number text-4xl font-bold text-foreground">
                {analysis.lots.toFixed(analysis.stepDecimals)}
              </span>
              <span className="text-base font-medium text-muted-foreground">手</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              {analysis.clampedMax
                ? `理论手数 ${formatRawLots(analysis.rawLots)} 手，已按单笔最大 ${formatCompact(
                    spec.maxVolume,
                  )} 手上限截断。`
                : `理论手数 ${formatRawLots(analysis.rawLots)} 手，按 ${
                    spec.stepVolume
                  } 手步长向下取整，实际风险不超过预算。`}
            </p>
          </>
        )}

        <div className="mt-4 border-t border-border pt-1">
          <SizingResultRow
            label="风险预算"
            hint={`账户余额 × ${formatCompact(analysis.riskPercent)}%`}
            value={formatMoney(analysis.riskBudget)}
          />
          {analysis.belowMin ? (
            <>
              <SizingResultRow
                label="最小手数风险"
                hint={`${formatCompact(spec.minVolume)} 手 × 每手风险 · 占账户 ${formatPercent(
                  analysis.minLotRiskPercent,
                )}`}
                value={formatMoney(analysis.minLotRisk)}
                valueClassName="text-red-600"
              />
              <SizingResultRow
                label="止损距离"
                hint={`报价最小变动 ${spec.tickSize}，共 ${formatCompact(
                  analysis.stopTicks,
                )} 个最小变动`}
                value={stopDistanceText}
              />
              <SizingResultRow
                label="每手风险"
                hint={`1 手触发止损的亏损`}
                value={formatMoney(analysis.riskPerLot)}
              />
              <SizingResultRow
                label="最小手数保证金"
                hint={`杠杆 1:${formatCompact(spec.leverage)} · 按最小 ${formatCompact(
                  spec.minVolume,
                )} 手估算`}
                value={formatMoney((spec.minVolume * spec.contractSize * analysis.entry) / spec.leverage)}
              />
            </>
          ) : (
            <>
              <SizingResultRow
                label="止损亏损"
                hint={`触发止损时 · 占账户 ${formatPercent(analysis.actualRiskPercent)}`}
                value={formatMoney(analysis.actualRisk)}
                valueClassName="text-red-600"
              />
              <SizingResultRow
                label="参考手续费"
                hint={`按 ${describeCommission(spec)} 估算，未含点差与隔夜利息`}
                value={formatMoney(analysis.fee)}
              />
              <SizingResultRow
                label="含手续费总风险"
                hint={`占账户 ${formatPercent(analysis.totalRiskWithFeePercent)}`}
                value={formatMoney(analysis.totalRiskWithFee)}
              />
              <SizingResultRow
                label="止损距离"
                hint={`报价最小变动 ${spec.tickSize}，共 ${formatCompact(
                  analysis.stopTicks,
                )} 个最小变动`}
                value={stopDistanceText}
              />
              <SizingResultRow
                label="每手风险"
                hint="1 手触发止损的亏损"
                value={formatMoney(analysis.riskPerLot)}
              />
              <SizingResultRow
                label="仓位名义价值"
                hint={`${formatCompact(analysis.lots)} 手 × ${formatCompact(
                  spec.contractSize,
                )} ${spec.unitName} × 入场价`}
                value={formatMoney(analysis.notional)}
              />
              <SizingResultRow
                label="所需保证金"
                hint={`杠杆 1:${formatCompact(spec.leverage)} · 占账户 ${formatPercent(
                  analysis.marginPercent,
                )}`}
                value={formatMoney(analysis.margin)}
              />
              {analysis.reward !== null &&
                analysis.rewardPercent !== null &&
                analysis.rewardRiskRatio !== null && (
                  <>
                    <SizingResultRow
                      label="预期盈利"
                      hint={`止盈价 ${formatPrice(
                        analysis.takeProfit as number,
                        spec.digits,
                      )} · 占账户 +${formatPercent(analysis.rewardPercent)}`}
                      value={`+${formatMoney(analysis.reward)}`}
                      valueClassName="text-green-600"
                    />
                    <SizingResultRow
                      label="风险回报比"
                      hint="潜在盈利 ÷ 潜在亏损"
                      value={`1 : ${analysis.rewardRiskRatio.toFixed(2)}`}
                    />
                  </>
                )}
            </>
          )}
        </div>

        {!analysis.belowMin && analysis.warnings.length > 0 && (
          <div className="mt-4 space-y-2">
            {analysis.warnings.map((warning) => (
              <div
                key={warning}
                className="flex items-start gap-2 rounded-sm border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900"
              >
                <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
                <span>{warning}</span>
              </div>
            ))}
          </div>
        )}
      </div>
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

      <section className="mx-auto w-full max-w-7xl space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-foreground">仓位计算</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              按固定风险比例计算 NAS100 与黄金（XAUUSD）的建议手数、止损风险与保证金
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-7">
            <Card className="rounded-sm shadow-sm">
              <CardHeader className="border-b border-border">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold">
                    <span className="h-4 w-1 rounded-full bg-primary" />
                    交易品种
                  </CardTitle>
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    {specSource === 'loading' && (
                      <LoaderCircleIcon className="size-3.5 animate-spin" />
                    )}
                    {specSourceText}
                  </span>
                </div>
              </CardHeader>
              <CardContent className="space-y-4 p-5">
                <div className="grid grid-cols-2 gap-3" role="group" aria-label="交易品种">
                  {INSTRUMENT_ORDER.map((symbol) => {
                    const itemSpec = specs[symbol];
                    const active = instrument === symbol;
                    return (
                      <button
                        key={symbol}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setInstrument(symbol)}
                        className={`flex flex-col items-start gap-0.5 rounded-sm border px-4 py-3 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary ${
                          active
                            ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                            : 'border-border bg-card text-foreground hover:bg-accent'
                        }`}
                      >
                        <span className="mono-number text-sm font-semibold">{itemSpec.symbol}</span>
                        <span
                          className={`text-xs ${
                            active ? 'text-primary-foreground/80' : 'text-muted-foreground'
                          }`}
                        >
                          {itemSpec.name}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <p className="text-sm text-muted-foreground">{describeSpec(spec)}</p>

                <div className="grid grid-cols-2 gap-3 rounded-sm border border-border bg-muted/50 p-3 sm:grid-cols-4">
                  {[
                    { label: '合约规模', value: `${formatCompact(spec.contractSize)} ${spec.unitName}/手` },
                    {
                      label: '最小手数 / 步长',
                      value: `${formatCompact(spec.minVolume)} / ${formatCompact(spec.stepVolume)} 手`,
                    },
                    { label: '杠杆', value: `1:${formatCompact(spec.leverage)}` },
                    { label: '参考手续费', value: describeCommission(spec) },
                  ].map((item) => (
                    <div key={item.label} className="min-w-0">
                      <p className="text-xs text-muted-foreground">{item.label}</p>
                      <p className="mono-number mt-0.5 truncate text-sm font-medium text-foreground">
                        {item.value}
                      </p>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card className="rounded-sm shadow-sm">
              <CardHeader className="border-b border-border">
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <span className="h-4 w-1 rounded-full bg-primary" />
                  账户与风险
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-5 p-5">
                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="ps-balance">账户余额（USD）</Label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={handleRefreshBalance}
                        disabled={balanceLoading}
                        className="h-6 gap-1 px-2 text-xs text-muted-foreground"
                        title="从 Bitget 模拟盘读取当前净值/余额"
                      >
                        {balanceLoading ? (
                          <LoaderCircleIcon className="size-3.5 animate-spin" />
                        ) : (
                          <RefreshCwIcon className="size-3.5" />
                        )}
                        读取 Bitget 余额
                      </Button>
                    </div>
                    <Input
                      id="ps-balance"
                      type="number"
                      min="0"
                      step="any"
                      inputMode="decimal"
                      placeholder="输入账户余额，如 1000.00"
                      value={balanceInput}
                      onChange={(event) => handleBalanceChange(event.target.value)}
                      className="mono-number"
                    />
                    <p className="text-xs text-muted-foreground">{balanceSourceText}</p>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="ps-risk">单笔风险比例（%）</Label>
                    <div className="relative">
                      <Input
                        id="ps-risk"
                        type="number"
                        min="0"
                        max="100"
                        step="any"
                        inputMode="decimal"
                        placeholder="如 1"
                        value={riskInput}
                        onChange={(event) => setRiskInput(event.target.value)}
                        className="mono-number pr-8"
                      />
                      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                        %
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-muted-foreground">常用：</span>
                      {RISK_PRESETS.map((preset) => {
                        const active = riskInput !== '' && Number(riskInput) === Number(preset);
                        return (
                          <button
                            key={preset}
                            type="button"
                            aria-pressed={active}
                            onClick={() => handleRiskPreset(preset)}
                            className={`mono-number rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary ${
                              active
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground'
                            }`}
                          >
                            {preset}%
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      专业交易者通常将单笔风险控制在 0.5%–2%
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="rounded-sm shadow-sm">
              <CardHeader className="border-b border-border">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold">
                    <span className="h-4 w-1 rounded-full bg-primary" />
                    入场与止损
                  </CardTitle>
                  {directionBadge}
                </div>
              </CardHeader>
              <CardContent className="space-y-5 p-5">
                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="ps-entry">入场价格（{spec.symbol}）</Label>
                    <Input
                      id="ps-entry"
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      placeholder={spec.placeholders.entry}
                      value={draft.entry}
                      onChange={(event) => updateDraft('entry', event.target.value)}
                      className="mono-number"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="ps-stop">止损价格（{spec.symbol}）</Label>
                    <Input
                      id="ps-stop"
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      placeholder={spec.placeholders.stopLoss}
                      value={draft.stopLoss}
                      onChange={(event) => updateDraft('stopLoss', event.target.value)}
                      className="mono-number"
                    />
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      止损低于入场价按做多计算，高于入场价按做空计算
                    </p>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="ps-tp">止盈价格（可选）</Label>
                  <Input
                    id="ps-tp"
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    placeholder={spec.placeholders.takeProfit}
                    value={draft.takeProfit}
                    onChange={(event) => updateDraft('takeProfit', event.target.value)}
                    className="mono-number"
                  />
                  {analysis.status === 'ready' && analysis.tpError ? (
                    <p className="text-xs text-amber-700">{analysis.tpError}</p>
                  ) : (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      填写后可计算预期盈利与风险回报比
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="space-y-6 lg:col-span-5">
            <Card className="rounded-sm border-t-2 border-t-primary shadow-sm">
              <CardHeader className="border-b border-border">
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <span className="h-4 w-1 rounded-full bg-primary" />
                  计算结果
                </CardTitle>
              </CardHeader>
              <CardContent className="p-5">{renderResultContent()}</CardContent>
            </Card>

            <Card className="rounded-sm shadow-sm">
              <CardHeader className="border-b border-border">
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <span className="h-4 w-1 rounded-full bg-primary" />
                  计算方法
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 p-5 text-sm">
                <div className="space-y-1.5 rounded-sm border border-border bg-muted/50 p-3 text-xs leading-relaxed text-foreground">
                  <p>风险金额 = 账户余额 × 风险比例</p>
                  <p>建议手数 = 风险金额 ÷（|入场价 − 止损价| × 合约规模）</p>
                  <p>实际风险 = 手数 × |入场价 − 止损价| × 合约规模</p>
                  <p>所需保证金 = 手数 × 合约规模 × 入场价 ÷ 杠杆</p>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  手数按品种的最小手数步长向下取整（NAS100 为 0.1 手、XAUUSD 为
                  0.01 手），确保实际风险不超过设定预算；若理论手数低于最小手数，会提示当前预算无法开仓。
                </p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  黄金报价最小变动为 0.01
                  美元，不同平台对“点/pip”的定义并不统一（有的把 0.01 称为点，有的把 0.10 称为
                  pip）。本页统一按入场价与止损价的真实价差计算，避免点值口径混淆。
                </p>
              </CardContent>
            </Card>
          </div>
        </div>

        <Card className="rounded-sm shadow-sm">
          <CardHeader className="border-b border-border">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <span className="h-4 w-1 rounded-full bg-primary" />
                合约规格
              </CardTitle>
              <span className="text-xs text-muted-foreground">{specSourceText}</span>
            </div>
          </CardHeader>
          <CardContent className="p-5">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px] text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase tracking-wider text-muted-foreground">
                    <th className="py-2 pr-4 text-left font-medium">项目</th>
                    {INSTRUMENT_ORDER.map((symbol) => (
                      <th
                        key={symbol}
                        className={`px-3 py-2 text-right font-medium ${
                          instrument === symbol ? 'text-foreground' : ''
                        }`}
                      >
                        {symbol}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[
                    {
                      label: '合约规模（每手）',
                      render: (s: IInstrumentSpec) =>
                        `${formatCompact(s.contractSize)} ${s.unitName}`,
                    },
                    {
                      label: '最小交易手数',
                      render: (s: IInstrumentSpec) => `${formatCompact(s.minVolume)} 手`,
                    },
                    {
                      label: '手数步长',
                      render: (s: IInstrumentSpec) => `${formatCompact(s.stepVolume)} 手`,
                    },
                    {
                      label: '单笔最大手数',
                      render: (s: IInstrumentSpec) => `${formatCompact(s.maxVolume)} 手`,
                    },
                    {
                      label: '杠杆',
                      render: (s: IInstrumentSpec) => `1:${formatCompact(s.leverage)}`,
                    },
                    {
                      label: '参考手续费',
                      render: (s: IInstrumentSpec) => describeCommission(s),
                    },
                    {
                      label: '最小报价变动',
                      render: (s: IInstrumentSpec) => formatCompact(s.tickSize, 4),
                    },
                  ].map((row) => (
                    <tr key={row.label} className="border-b border-border last:border-b-0">
                      <td className="py-2.5 pr-4 text-muted-foreground">{row.label}</td>
                      {INSTRUMENT_ORDER.map((symbol) => {
                        const itemSpec = specs[symbol];
                        return (
                          <td
                            key={symbol}
                            className={`mono-number px-3 py-2.5 text-right ${
                              instrument === symbol
                                ? 'font-medium text-foreground'
                                : 'text-muted-foreground'
                            }`}
                          >
                            {row.render(itemSpec)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
              不同平台的合约规格可能不同（黄金 100 盎司/手、纳指 $1/点/手为常见标准），请以实际交易平台的合约说明为准。
            </p>
          </CardContent>
        </Card>

        <p className="text-xs leading-relaxed text-muted-foreground">
          计算结果仅供仓位与风险管理参考，不构成投资建议；未计入点差、滑点与隔夜利息，实际成交请以交易平台页面为准。
        </p>
      </section>
    </>
  );
};

export default PositionSizingPage;
