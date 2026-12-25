import { useEffect, useRef, useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import MarketAlertPanel from '@/components/MarketAlertPanel';
import { fetchBitgetCfdInstruments } from '@/api';
import { bitgetClient } from '@/lib/bitgetClient';
import { loadBitgetCredentials } from '@/lib/credentials';
import { specs, validSpec, type Spec } from '@/lib/sizing';
import {
  calculateVolatilitySize,
  marketWindowEnd,
  QUARTER_HOUR,
  readVolatilityPlan,
  recentVolatility,
  VOLATILITY_PLAN_KEY,
  type VolatilityPlan,
} from '@/lib/volatility';
import './PositionSizingPage/sizing.css';
import './volatility.css';

const symbol = 'NAS100';
const num = (value: number, precision = 2) =>
  value.toLocaleString('en-US', { maximumFractionDigits: precision });
const dollars = (value: number) => '$' + num(value);
const time = (value: number) =>
  new Date(value).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
  });
type Quote = NonNullable<ReturnType<typeof recentVolatility>>;
type QuoteStatus = 'loading' | 'ready' | 'missing' | 'credentials' | 'error';

function readPlan() {
  try {
    return readVolatilityPlan(localStorage.getItem(VOLATILITY_PLAN_KEY));
  } catch {
    return readVolatilityPlan(null);
  }
}

function localSpec(): Spec | null {
  try {
    const value = JSON.parse(
      localStorage.getItem('__position_sizing_prefs_v2.spec') || '{}',
    )?.NAS100;
    return value && validSpec(value) ? value : null;
  } catch {
    return null;
  }
}

function Field({
  label,
  value,
  onChange,
  hint,
  integer = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  integer?: boolean;
}) {
  return (
    <label>
      {label}
      <input
        type="text"
        inputMode={integer ? 'numeric' : 'decimal'}
        value={value}
        onChange={(event) =>
          onChange(event.target.value.trim().replace(/。/g, '.'))
        }
        placeholder={hint}
        maxLength={20}
        autoComplete="off"
      />
    </label>
  );
}

export default function VolatilityPage() {
  const [plan, setPlan] = useState(readPlan);
  const [status, setStatus] = useState<QuoteStatus>('loading');
  const [quote, setQuote] = useState<Quote>(null);
  const [customSpec] = useState(localSpec);
  const [liveSpec, setLiveSpec] = useState<Spec>(null);
  const refresh = useRef<() => void>(null);

  useEffect(() => {
    let active = true;
    let pending: AbortController | null = null;
    let lastAttempt = 0;
    let specRequested = false;
    const fetchQuote = async (force = false) => {
      if (
        document.hidden ||
        pending ||
        (!force && Date.now() - lastAttempt < 60_000)
      )
        return;
      pending = new AbortController();
      const { signal } = pending;
      lastAttempt = Date.now();
      const end = marketWindowEnd(lastAttempt);
      setQuote((previous) => (previous?.end === end ? previous : null));
      setStatus('loading');
      try {
        const creds = await loadBitgetCredentials();
        if (!active) return;
        if (!creds) {
          setQuote(null);
          setStatus('credentials');
          return;
        }
        if (!customSpec && !specRequested) {
          specRequested = true;
          void fetchBitgetCfdInstruments(symbol)
            .then(({ items }) => {
              const row = items.find(
                (item) => item.symbol?.toUpperCase() === symbol,
              );
              if (
                !active ||
                !row ||
                !/^USDx?$/i.test(row.profitCurrency || 'USD')
              )
                return;
              const spec = {
                unit: '手',
                pointValue: row.contractSize,
                min: row.minVolume,
                step: row.stepVolume,
                max: row.maxVolume,
                tick: row.tickSize,
              };
              if (validSpec(spec)) setLiveSpec(spec);
            })
            .catch(() => {
              specRequested = false;
            });
        }
        const rows = await bitgetClient.getCandles(
          {
            symbol,
            side: 'buy',
            interval: '15m',
            startTime: end - 4 * QUARTER_HOUR - 1,
            endTime: end - 1,
          },
          signal,
        );
        if (!active) return;
        const latest =
          marketWindowEnd(Date.now()) === end
            ? recentVolatility(rows, end)
            : null;
        setQuote(latest);
        setStatus(latest ? 'ready' : 'missing');
      } catch {
        if (active) {
          setQuote(null);
          setStatus('error');
        }
      } finally {
        pending = null;
      }
    };
    refresh.current = () => void fetchQuote(true);
    const auto = () => void fetchQuote();
    auto();
    const timer = window.setInterval(auto, 60_000);
    document.addEventListener('visibilitychange', auto);
    window.addEventListener('journal-resume', auto);
    return () => {
      active = false;
      pending?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', auto);
      window.removeEventListener('journal-resume', auto);
    };
  }, [customSpec]);

  const spec = customSpec ?? liveSpec ?? specs.NAS100;
  const specSource = customSpec
    ? '自定义规格'
    : liveSpec
      ? 'Bitget 规格'
      : '内置参考规格';
  const validQuote = quote?.end === marketWindowEnd(Date.now()) ? quote : null;
  const { result, error } = calculateVolatilitySize(
    plan,
    spec,
    validQuote?.range,
  );
  const field = (key: keyof VolatilityPlan) => ({
    value: plan[key],
    onChange: (value: string) => {
      const next = { ...plan, [key]: value };
      setPlan(next);
      try {
        localStorage.setItem(VOLATILITY_PLAN_KEY, JSON.stringify(next));
      } catch {}
    },
  });

  return (
    <div className="volatility sizing editor stack">
      <MarketAlertPanel />
      <section className="panel stack">
        <div className="line">
          <h2>
            <Activity aria-hidden="true" /> NAS100 行情
          </h2>
          <button
            className="textBtn"
            type="button"
            disabled={status === 'loading'}
            onClick={() => refresh.current?.()}
          >
            <RefreshCw aria-hidden="true" /> 刷新行情
          </button>
        </div>
        {validQuote ? (
          <div className="volQuote" aria-live="polite">
            <div>
              <small>最近 60 分钟高低差</small>
              <div className="sizeNumber">
                {num(validQuote.range)} <span>点</span>
              </div>
            </div>
            <small>每 15 分钟平均振幅 {num(validQuote.average)} 点</small>
            <small>
              {time(validQuote.start)} – {time(validQuote.end)} · 4 根已收盘 K
              线
            </small>
          </div>
        ) : (
          <p className="hint" role="status">
            {
              {
                ready: '行情已跨入下个时段，等待刷新。',
                loading: '正在读取 Bitget 行情…',
                credentials:
                  '连接 Bitget 后可读取行情，也可以手填止损距离试算。',
                missing: '最近一小时行情不完整，可能处于休市或刚开盘。',
                error: '暂时无法读取 Bitget 行情，请刷新重试。',
              }[status]
            }
          </p>
        )}
        {status === 'credentials' && (
          <Link className="secondaryBtn" to="/settings">
            前往设置
          </Link>
        )}
      </section>

      <section className="panel stack" aria-label="仓位试算结果">
        <h2>仓位参考</h2>
        {result ? (
          <>
            <div>
              <div className="sizeNumber">
                {result.quantityText} <span>手</span>
              </div>
              <small>
                本笔目标 {dollars(result.target)} · 按手数步长向下取整
              </small>
            </div>
            <div className="sizeSplit">
              <div>
                <small>{result.manual ? '计划止损' : '参考止损'}</small>
                <b>{num(result.stop)} 点</b>
              </div>
              <div>
                <small>计划止盈</small>
                <b>{num(result.takeProfit)} 点</b>
              </div>
              <div>
                <small>触及止损</small>
                <b className="loss">
                  {result.loss > 0 ? '−' : ''}
                  {dollars(result.loss)}
                </b>
              </div>
            </div>
            <div className="line volGain">
              <small>触及止盈的预计净收益</small>
              <b className={result.gain > 0 ? 'gain' : ''}>
                {result.gain > 0 ? '+' : ''}
                {dollars(result.gain)}
              </b>
            </div>
            {result.typicalLoss !== null && (
              <p
                className={
                  result.typicalLoss > +plan.riskLimit
                    ? 'volWarning'
                    : 'volComparison'
                }
              >
                按平时的 {plan.typicalLots} 手，同样止损距离预计亏{' '}
                {dollars(result.typicalLoss)}
                {result.typicalLoss > +plan.riskLimit
                  ? '，超过你的单笔上限。'
                  : '。'}
              </p>
            )}
            {!result.quantity ? (
              <p className="hint">预算不足以开最小手数。</p>
            ) : (
              result.gain + 0.005 < result.target && (
                <p className="hint">
                  按当前风险和手数限制，单笔预计收益低于设定目标。
                </p>
              )
            )}
          </>
        ) : (
          <p className="hint">{error}</p>
        )}
      </section>

      <section className="panel stack volFields">
        <h2>我的交易计划</h2>
        <div className="pair">
          <Field
            label="每日净盈利目标（USD）"
            hint="例如 100"
            {...field('dailyTarget')}
          />
          <Field label="计划分几笔完成" integer {...field('plannedTrades')} />
        </div>
        <div className="pair">
          <Field
            label="单笔最大亏损（USD）"
            hint="填写可承受金额"
            {...field('riskLimit')}
          />
          <Field label="净盈利 / 净亏损倍数" {...field('ratio')} />
        </div>
        <div className="pair">
          <Field label="区间参考比例（%）" {...field('fraction')} />
          <Field
            label="计划止损（点，选填）"
            hint="覆盖行情参考"
            {...field('stop')}
          />
        </div>
        <small>
          默认用最近一小时高低差的 25%
          作参考。已有交易计划时，可以直接填实际止损距离。
        </small>
        <div className="pair">
          <Field label="平时下单手数" {...field('typicalLots')} />
          <Field label="每手往返费用（USD）" {...field('fee')} />
        </div>
        <small>
          {specSource} · 每手每点 {dollars(+spec.pointValue)} · 步长 {spec.step}{' '}
          手
        </small>
        <small>
          当前行情来自 Bitget
          NAS100。不同平台的行情和合约规格可能不同，试算未计入滑点。
        </small>
        <Link className="textBtn" to="/position-sizing">
          打开仓位计算与合约规格
        </Link>
      </section>
    </div>
  );
}
