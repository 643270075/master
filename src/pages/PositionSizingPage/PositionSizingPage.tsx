import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Tabs } from '@/components/JournalUI';
import { toast } from 'sonner';
import {
  fetchBitgetCfdFundDetail,
  fetchBitgetCfdInstruments,
  type IBitgetCfdInstrument,
} from '@/api';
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

const mergeSpec = (
  base: IInstrumentSpec,
  raw: IBitgetCfdInstrument,
): IInstrumentSpec => {
  const digitsValue = toPositiveNumber(raw.digits, base.digits);
  return {
    ...base,
    contractSize: toPositiveNumber(raw.contractSize, base.contractSize),
    minVolume: toPositiveNumber(raw.minVolume, base.minVolume),
    stepVolume: toPositiveNumber(raw.stepVolume, base.stepVolume),
    maxVolume: toPositiveNumber(raw.maxVolume, base.maxVolume),
    leverage: toPositiveNumber(raw.leverage, base.leverage),
    commissionType: raw.commissionType === '1' ? '1' : '0',
    commissionRate: toNonNegativeNumber(
      raw.commissionRate,
      base.commissionRate,
    ),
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
    const cleanDraft = (
      draft: Partial<IPriceDraft> | undefined,
    ): IPriceDraft => ({
      entry: typeof draft?.entry === 'string' ? draft.entry : '',
      stopLoss: typeof draft?.stopLoss === 'string' ? draft.stopLoss : '',
      takeProfit: typeof draft?.takeProfit === 'string' ? draft.takeProfit : '',
    });
    return {
      instrument: parsed.instrument === 'XAUUSD' ? 'XAUUSD' : 'NAS100',
      balance: typeof parsed.balance === 'string' ? parsed.balance : '',
      riskPercent:
        typeof parsed.riskPercent === 'string' &&
        parsed.riskPercent.trim() !== ''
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
  return value.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
};

const describeSpec = (spec: IInstrumentSpec) => {
  if (spec.symbol === 'NAS100') {
    const pointValue = formatCompact(spec.contractSize);
    const mnqHint =
      Math.abs(spec.contractSize - 1) < 1e-8 ? '（10 手 ≈ 5 手 MNQ）' : '';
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

const PositionSizingPage: React.FC = () => {
  const [initialPrefs] = useState(loadPrefs);
  const [instrument, setInstrument] = useState<InstrumentSymbol>(
    initialPrefs.instrument,
  );
  const [balanceInput, setBalanceInput] = useState(initialPrefs.balance);
  const balanceTouchedRef = useRef(initialPrefs.balance.trim() !== '');
  const [riskInput, setRiskInput] = useState(initialPrefs.riskPercent);
  const [drafts, setDrafts] = useState<Record<InstrumentSymbol, IPriceDraft>>(
    initialPrefs.drafts,
  );

  const [specs, setSpecs] =
    useState<Record<InstrumentSymbol, IInstrumentSpec>>(DEFAULT_SPECS);
  const [loadedSymbols, setLoadedSymbols] = useState<InstrumentSymbol[]>(null);
  const specSource = !loadedSymbols
    ? 'loading'
    : loadedSymbols.includes(instrument)
      ? 'bitget'
      : 'fallback';
  const [balanceSource, setBalanceSource] = useState<
    'loading' | 'bitget' | 'manual' | 'unavailable'
  >(initialPrefs.balance.trim() !== '' ? 'manual' : 'loading');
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
      const next: Record<InstrumentSymbol, IInstrumentSpec> = {
        ...DEFAULT_SPECS,
      };
      const loaded: InstrumentSymbol[] = [];
      results.forEach((result, index) => {
        if (result.status !== 'fulfilled') return;
        const symbol = INSTRUMENT_ORDER[index];
        const items = result.value.items || [];
        const matched = items.find(
          (item) => (item.symbol || '').toUpperCase() === symbol,
        );
        if (!matched) return;
        next[symbol] = mergeSpec(DEFAULT_SPECS[symbol], matched);
        loaded.push(symbol);
      });
      setSpecs(next);
      setLoadedSymbols(loaded);
    };
    void loadSpecs();
    return () => {
      cancelled = true;
    };
  }, []);

  const applyBitgetBalance = useCallback(
    async (options: { force?: boolean } = {}) => {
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
            toast.success(
              `已读取 Bitget 账户余额 ${formatMoney(balanceValue)}`,
            );
          }
        }
      } catch {
        if (!options.force) {
          setBalanceSource((prev) =>
            prev === 'loading' ? 'unavailable' : prev,
          );
        } else {
          toast.error('读取 Bitget 余额失败，请确认凭证和网络连接正常');
        }
      } finally {
        setBalanceLoading(false);
      }
    },
    [],
  );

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

    if (!Number.isFinite(balance) || balance <= 0)
      errors.push('账户余额需为大于 0 的数字');
    if (!Number.isFinite(riskPercent) || riskPercent <= 0) {
      errors.push('风险比例需为大于 0 的数字');
    } else if (riskPercent > 100) {
      errors.push('风险比例不能超过 100%');
    }
    if (!Number.isFinite(entry) || entry <= 0)
      errors.push('入场价格需为大于 0 的数字');
    if (!Number.isFinite(stopLoss) || stopLoss <= 0)
      errors.push('止损价格需为大于 0 的数字');
    if (
      Number.isFinite(entry) &&
      Number.isFinite(stopLoss) &&
      entry === stopLoss
    ) {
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
      (Math.floor(rawLots / spec.stepVolume + 1e-9) * spec.stepVolume).toFixed(
        stepDecimals,
      ),
    );
    const belowMin =
      rawLots + 1e-9 < spec.minVolume || flooredLots < spec.minVolume;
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
    if (clampedMax) {
      warnings.push(
        `计算手数超过单笔最大 ${formatCompact(spec.maxVolume)} 手，已按上限截断`,
      );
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
    const rewardRiskRatio =
      reward !== null && actualRisk > 0 ? reward / actualRisk : null;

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

  const a = analysis;
  const price = (k: keyof IPriceDraft, title: string) => (
    <label>
      {title}
      <input
        type="number"
        step="any"
        inputMode="decimal"
        value={draft[k]}
        placeholder="0.00"
        onChange={(e) => updateDraft(k, e.target.value)}
      />
    </label>
  );
  return (
    <div className="stack editor">
      <section className="panel stack">
        <Tabs
          label="交易品种"
          items={INSTRUMENT_ORDER.map((k) => k)}
          value={INSTRUMENT_ORDER.indexOf(instrument)}
          change={(i) => setInstrument(INSTRUMENT_ORDER[i])}
        />
        <small>
          {specSource === 'loading'
            ? '读取规格中'
            : specSource === 'bitget'
              ? 'Bitget 规格'
              : '内置参考规格'}{' '}
          · 每手 {formatCompact(spec.contractSize)} {spec.unitName} · 步长{' '}
          {spec.stepVolume} 手
        </small>
        <div className="pair">
          <label>
            余额（USD）
            <input
              type="number"
              step="any"
              inputMode="decimal"
              value={balanceInput}
              onChange={(e) => handleBalanceChange(e.target.value)}
            />
          </label>
          <label>
            风险比例（%）
            <input
              type="number"
              step="any"
              inputMode="decimal"
              value={riskInput}
              onChange={(e) => setRiskInput(e.target.value)}
            />
          </label>
        </div>
        <div className="chips">
          <button
            className="textBtn"
            disabled={balanceLoading}
            onClick={handleRefreshBalance}
          >
            {balanceLoading ? '读取中…' : '读取余额'}
          </button>
          {RISK_PRESETS.map((k) => (
            <button
              key={k}
              aria-pressed={riskInput === k}
              onClick={() => handleRiskPreset(k)}
            >
              {k}%
            </button>
          ))}
        </div>
        <small>
          {balanceSource === 'bitget'
            ? '余额来源为 Bitget'
            : balanceSource === 'unavailable'
              ? '暂未读取到余额，请手动输入'
              : '余额可手动调整'}
        </small>
        <div className="pair">
          {price('entry', '入场价格')}
          {price('stopLoss', '止损价格')}
        </div>
        {price('takeProfit', '止盈价格（可选）')}
      </section>
      <section className="panel stack" aria-live="polite">
        {a.status === 'incomplete' ? (
          <p>还需填写 {a.missingLabels.join('、')}</p>
        ) : a.status === 'invalid' ? (
          <p className="loss">{a.errors.join('，')}</p>
        ) : (
          <>
            <div className="line">
              <h2>{a.direction === 'long' ? '做多' : '做空'} · 参考手数</h2>
              <b>{formatCompact(a.lots)} 手</b>
            </div>
            {a.belowMin && (
              <p>
                不足最小手数，最小仓位的止损风险为 {formatMoney(a.minLotRisk)}。
              </p>
            )}
            <div>
              {[
                ['风险预算', formatMoney(a.riskBudget)],
                ['止损距离', formatCompact(a.stopDistance)],
                ['止损风险', formatMoney(a.actualRisk)],
                ['参考手续费', formatMoney(a.fee)],
                ['含费用风险', formatMoney(a.totalRiskWithFee)],
                ['所需保证金', formatMoney(a.margin)],
                ['止盈收益', a.reward === null ? '—' : formatMoney(a.reward)],
                [
                  '收益风险比',
                  a.rewardRiskRatio === null
                    ? '—'
                    : a.rewardRiskRatio.toFixed(2),
                ],
              ].map(([k, v]) => (
                <div key={k} className="stat">
                  <small>{k}</small>
                  <b>{v}</b>
                </div>
              ))}
            </div>
            {a.tpError && <p className="loss">{a.tpError}</p>}
            {a.warnings.map((x) => (
              <p key={x}>{x}</p>
            ))}
          </>
        )}
        <details>
          <summary>计算方法与合约规格</summary>
          <p>{describeSpec(spec)}</p>
          <p>
            手数按余额乘以风险比例，再除以止损价差和合约规模，按步长向下取整。手数范围{' '}
            {spec.minVolume} 至 {spec.maxVolume}，杠杆 1:{spec.leverage}，手续费{' '}
            {describeCommission(spec)}。
          </p>
          <small>手数未扣除费用。实际保证金、滑点和隔夜利息以平台为准。</small>
        </details>
      </section>
    </div>
  );
};
export default PositionSizingPage;
