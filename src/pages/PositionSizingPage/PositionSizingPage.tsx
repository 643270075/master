import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  Copy,
  SlidersHorizontal,
  Calculator,
  ChevronRight,
  RotateCcw,
} from 'lucide-react';
import { toast } from 'sonner';
import { Tabs } from '@/components/JournalUI';
import { useJournal } from '@/lib/JournalProvider';
import { useTradeSourceView } from '@/lib/tradeSource';
import { sources, tone, money, hasTradeProfit } from '@/lib/journal';
import { fetchBitgetCfdFundDetail, fetchBitgetCfdInstruments } from '@/api';
import {
  specs,
  loadPlan,
  examplePlan,
  sizePlan,
  simulate,
  validSpec,
  valid,
  type Plan,
  type Draft,
  type Spec,
} from '@/lib/sizing';
import './sizing.css';

const key = '__position_sizing_prefs_v2';
const symbols = Object.keys(specs);
const fmt = (n: number, digits = 8) =>
  n.toLocaleString('en-US', { maximumFractionDigits: digits });
const usd = (n: number) => money(n).replace(/^\+/, '');
const pct = (n: number) => fmt(n, 2) + '%';
const names: Record<string, string> = {
  XAUUSD: '黄金',
  NAS100: '纳指',
  BTC: '比特币',
  ETH: '以太坊',
};

function read() {
  try {
    return loadPlan(
      localStorage.getItem(key) ??
        localStorage.getItem('__position_sizing_prefs_v1'),
    );
  } catch {
    return loadPlan(null);
  }
}

function Field({
  label,
  value,
  change,
  hint = '0',
  integer = false,
}: {
  label: string;
  value: string;
  change: (v: string) => void;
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
        autoComplete="off"
        placeholder={hint}
        onFocus={(e) => e.target.select()}
        onChange={(e) => change(e.target.value.trim().replace(/。/g, '.'))}
      />
    </label>
  );
}
function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <small>{label}</small>
      <b>{value}</b>
    </div>
  );
}

export default function PositionSizingPage() {
  const [stored, setStored] = useState(read);
  const [example, setExample] = useState<Plan | null>(null);
  const plan = example ?? stored;
  const { instrument, byCash, riskPercent, fixed, count, winRate } = plan;
  const draft = plan.drafts[instrument];
  const price = draft.mode === 'price';
  const [view, setView] = useState(0);
  const [live, setLive] = useState<Record<string, Spec>>({});
  const [loading, setLoading] = useState(false);
  const [funds, setFunds] = useState<{ value: string; label: string } | null>(
    null,
  );
  const [edited, setEdited] = useState(false);
  const [cached, setCached] = useState(true);
  const [custom, setCustom] = useState<Record<string, Spec>>(() => {
    try {
      const data = JSON.parse(localStorage.getItem(key + '.spec') || '{}');
      return Object.fromEntries(
        symbols
          .filter((k) => data[k] && validSpec(data[k]))
          .map((k) => [k, { ...data[k], unit: specs[k].unit }]),
      );
    } catch {
      return {};
    }
  });
  const spec = example
    ? specs[instrument]
    : (custom[instrument] ?? live[instrument] ?? specs[instrument]);
  const source = example
    ? '表格示例'
    : custom[instrument]
      ? '自定义规格'
      : live[instrument]
        ? 'Bitget 规格'
        : '内置参考规格';
  const cfd = instrument === 'XAUUSD' || instrument === 'NAS100';
  const [fetching, setFetching] = useState(false);
  const fromAccount = !example && cfd && funds;
  const balance = fromAccount ? funds.value : plan.balance;
  const revision = useRef(0);
  const { rows } = useJournal();
  const { sourceView } = useTradeSourceView();
  const history = useMemo(
    () =>
      rows.filter(
        (t) =>
          hasTradeProfit(t) &&
          t.symbol
            ?.toUpperCase()
            .replace(/[-_/]/g, '')
            .replace(/USDT?$/, '') === instrument.replace(/USD$/, ''),
      ),
    [rows, instrument],
  );
  const historicalRate =
    view && history.length
      ? (
          (100 * history.filter((t) => t.profit > 0).length) /
          history.length
        ).toFixed(2)
      : null;
  const update = (patch: Partial<Plan>) => {
    const next = { ...plan, ...patch };
    if (example) setExample(next);
    else setStored(next);
  };
  const changeDraft = (patch: Partial<Draft>) =>
    update({
      drafts: { ...plan.drafts, [instrument]: { ...draft, ...patch } },
    });
  const jump = (n: number) => {
    setView(n);
    window.scrollTo(0, 0);
  };
  const editBalance = (v: string) => {
    revision.current++;
    if (!example) {
      setEdited(true);
      setFunds(null);
      setLoading(false);
    }
    update({ balance: v });
  };
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(stored));
      localStorage.setItem(key + '.spec', JSON.stringify(custom));
      setCached(true);
    } catch {
      setCached(false);
    }
  }, [stored, custom]);
  useEffect(() => {
    if (!cfd || example || custom[instrument] || live[instrument]) {
      setFetching(false);
      return;
    }
    let active = true;
    setFetching(true);
    fetchBitgetCfdInstruments(instrument)
      .then(({ items }) => {
        const raw = items.find((r) => r.symbol?.toUpperCase() === instrument);
        if (
          !active ||
          !raw ||
          (raw.profitCurrency && raw.profitCurrency !== 'USD')
        )
          return;
        const next: Spec = {
          unit: '手',
          pointValue: raw.contractSize,
          min: raw.minVolume,
          step: raw.stepVolume,
          max: raw.maxVolume,
          tick: raw.tickSize,
          leverage: valid(raw.leverage) ? raw.leverage : undefined,
        };
        if (validSpec(next) && next.max)
          setLive((old) => ({ ...old, [instrument]: next }));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setFetching(false);
      });
    return () => {
      active = false;
    };
  }, [instrument, !!example, custom, live, cfd]);
  async function getBalance(manual: boolean) {
    const token = ++revision.current;
    setLoading(true);
    try {
      const account = await fetchBitgetCfdFundDetail();
      if (token !== revision.current) return;
      if (account.currency && account.currency !== 'USD') throw Error();
      const equity = account.equity?.trim();
      const raw = equity || account.balance?.trim();
      if (!raw || !/^\d+(?:\.\d+)?$/.test(raw)) throw Error();
      const [whole, fraction = ''] = raw.split('.');
      const value = whole + '.' + fraction.padEnd(2, '0').slice(0, 2);
      if (!valid(value)) throw Error();
      setFunds({ value, label: equity ? 'Bitget 净值' : 'Bitget 余额' });
    } catch {
      if (manual && token === revision.current)
        toast.error('未读到可用的美元资金，请手动填写');
    } finally {
      if (token === revision.current) setLoading(false);
    }
  }
  useEffect(() => {
    if (
      !stored.balance &&
      !stored.byCash &&
      !edited &&
      cfd &&
      !example &&
      !funds &&
      (sourceView === 'bitget' || sourceView === 'all')
    )
      void getBalance(false);
    return () => {
      revision.current++;
      setLoading(false);
    };
  }, [cfd, !!example, edited, stored.byCash, sourceView]);
  const { result: r, error } = sizePlan({ ...plan, balance }, spec);
  const usable = r && r.quantity > 0;
  const canSimulate = usable && r.gain > 0;
  const projection = canSimulate
    ? simulate(r.loss, r.gain, count, winRate)
    : null;
  const unit = spec.unit;
  const distanceUnit = instrument === 'NAS100' ? '点' : '美元';
  const fee = Number(draft.fee) > 0;
  const budget = byCash
    ? valid(fixed)
      ? Number(fixed)
      : 0
    : valid(balance) && valid(riskPercent) && Number(riskPercent) <= 100
      ? (Number(balance) * Number(riskPercent)) / 100
      : 0;
  const checking =
    !example && cfd && !custom[instrument] && !live[instrument] && fetching;
  const fallback =
    !example && cfd && !custom[instrument] && !live[instrument] && !fetching;
  const priceLabel = price && draft.takeProfit ? '按止盈价计算' : '目标盈亏比';
  const copyQuantity = async () => {
    if (!usable || checking) return;
    try {
      await navigator.clipboard.writeText(r.quantityText);
      toast.success('已复制数量');
    } catch {
      toast.error('请长按数量复制');
    }
  };
  return (
    <div className="stack editor sizing">
      <Link to="/volatility" className="secondaryBtn">
        <Activity aria-hidden="true" /> NAS100 行情与仓位
        <ChevronRight aria-hidden="true" />
      </Link>
      <Tabs
        label="计算类型"
        items={['单笔仓位', '多笔模拟']}
        value={view}
        change={jump}
      />
      {example && (
        <div className="line sample">
          <span>表格示例 · 不保存修改</span>
          <button
            className="textBtn"
            onClick={() => {
              setExample(null);
              jump(0);
            }}
          >
            退出示例
          </button>
        </div>
      )}
      {!cached && <p role="alert">无法保存参数，本次仍可计算。</p>}
      <section className="panel sizingResult" aria-live="polite">
        <div className="line">
          <small>
            {instrument} ·{' '}
            {view ? '模拟净盈亏' : (r?.direction || '') + '参考仓位'}
          </small>
          {!view && usable && !checking ? (
            <button className="textBtn" onClick={copyQuantity}>
              <Copy />
              复制数量
            </button>
          ) : !view && !example && !usable ? (
            <button
              className="textBtn"
              onClick={() => {
                setExample(examplePlan());
                jump(0);
              }}
            >
              <Calculator />
              表格示例
            </button>
          ) : (
            <small>{fee ? '含往返费' : '未计费用'}</small>
          )}
        </div>
        {!view ? (
          <>
            <div className="sizeNumber">
              {r ? r.quantityText : '—'} <span>{unit}</span>
            </div>
            <div
              className={
                'sizeSplit' +
                (r && Math.max(r.budget, Math.abs(r.gain)) >= 10000
                  ? ' largeAmounts'
                  : '')
              }
            >
              <div>
                <small>风险预算</small>
                <b>
                  {r
                    ? usd(r.budget)
                    : budget > 0 && Number.isFinite(budget)
                      ? usd(budget)
                      : '—'}
                </b>
              </div>
              <div>
                <small>止损估亏</small>
                <b className="loss">{usable ? money(-r.loss) : '—'}</b>
              </div>
              <div>
                <small>止盈估算</small>
                <b className={usable ? tone(r.gain) : ''}>
                  {usable ? money(r.gain) : '—'}
                </b>
              </div>
            </div>
          </>
        ) : projection ? (
          <>
            <div className={'sizeNumber ' + tone(projection.net)}>
              {money(projection.net)}
            </div>
            <div
              className={
                'sizeSplit' +
                (Math.max(projection.risk, projection.profit) >= 10000
                  ? ' largeAmounts'
                  : '')
              }
            >
              <div>
                <small>盈利合计</small>
                <b className={tone(projection.profit)}>
                  {money(projection.profit)}
                </b>
              </div>
              <div>
                <small>亏损合计</small>
                <b className="loss">{money(-projection.risk)}</b>
              </div>
              <div>
                <small>每笔期望</small>
                <b>{money(projection.average)}</b>
              </div>
            </div>
          </>
        ) : (
          <div className="sizeNumber">—</div>
        )}
        {checking && <small>正在核对 Bitget 规格，暂按内置规格估算</small>}
        {fallback && <small>未读到 Bitget 规格，使用内置参考值</small>}
        {error && <p>{error}</p>}
        {r && !usable && (
          <p>
            预算不足。最小 {spec.min} {unit} 的止损风险约 {usd(r.minRisk)}。
          </p>
        )}
        {r?.capped && (
          <p>
            已限制在单笔上限 {spec.max} {unit} 以内。
          </p>
        )}
        {usable &&
          r.margin != null &&
          balance &&
          r.margin > Number(balance) && (
            <p>预估保证金 {usd(r.margin)} 超过资金，无法按此数量开仓。</p>
          )}
        {usable && r.gain <= 0 && (
          <p>目标收益不足以覆盖费用，无法实现正收益。</p>
        )}
        {view === 1 && !canSimulate && (
          <button className="textBtn" onClick={() => jump(0)}>
            先完善单笔仓位
            <ChevronRight />
          </button>
        )}
      </section>
      {view === 0 ? (
        <>
          <section className="panel stack">
            <Tabs
              label="品种"
              items={symbols}
              value={symbols.indexOf(instrument)}
              change={(i) => update({ instrument: symbols[i] })}
            />
            <div className="line sizingMode">
              <h2>{names[instrument]}</h2>
              <button
                className="textBtn"
                onClick={() => update({ byCash: !byCash })}
              >
                改用{byCash ? '风险比例' : '固定金额'}
                <ChevronRight />
              </button>
            </div>
            <div className="pair">
              <Field
                label={byCash ? '账户资金（选填）' : '账户资金 ($)'}
                hint="输入资金"
                value={balance}
                change={editBalance}
              />
              {byCash ? (
                <Field
                  label="单笔风险 ($)"
                  value={fixed}
                  hint="每笔可亏金额"
                  change={(fixed) => update({ fixed })}
                />
              ) : (
                <Field
                  label="单笔风险 (%)"
                  value={riskPercent}
                  change={(riskPercent) => update({ riskPercent })}
                />
              )}
            </div>
            <div className="sizePresets">
              {cfd && !example && (
                <button
                  className="readFunds"
                  disabled={loading}
                  onClick={() => getBalance(true)}
                >
                  {loading ? '读取中' : fromAccount ? '刷新资金' : '读 Bitget'}
                </button>
              )}
              {(byCash
                ? ['25', '50', '100', '200']
                : ['0.5', '1', '1.5', '2']
              ).map((v) => (
                <button
                  key={v}
                  aria-pressed={v === (byCash ? fixed : riskPercent)}
                  onClick={() =>
                    update(byCash ? { fixed: v } : { riskPercent: v })
                  }
                >
                  {byCash ? '$' + v : v + '%'}
                </button>
              ))}
            </div>
            {fromAccount && (
              <div className="line">
                <small>资金取自 {funds.label} · 仅本次使用</small>
                <button
                  className="textBtn"
                  onClick={() => {
                    setFunds(null);
                    setEdited(true);
                    setLoading(false);
                    revision.current++;
                  }}
                >
                  改回手填
                </button>
              </div>
            )}
            <Tabs
              label="止损方式"
              items={['按止损距离', '按入场和止损价']}
              value={+price}
              change={(i) => changeDraft({ mode: i ? 'price' : 'distance' })}
            />
            {price && (
              <div className="pair">
                <Field
                  label="入场价"
                  value={draft.entry}
                  change={(entry) => changeDraft({ entry })}
                />
                <Field
                  label="止损价"
                  value={draft.stopLoss}
                  change={(stopLoss) => changeDraft({ stopLoss })}
                />
              </div>
            )}
            <div className="pair">
              {price ? (
                <Field
                  label="止盈价（选填）"
                  hint="留空按倍数"
                  value={draft.takeProfit}
                  change={(takeProfit) => changeDraft({ takeProfit })}
                />
              ) : (
                <Field
                  label={'止损距离（' + distanceUnit + '）'}
                  hint={instrument === 'XAUUSD' ? '如 5' : '输入价差'}
                  value={draft.distance}
                  change={(distance) => changeDraft({ distance })}
                />
              )}
              {price && draft.takeProfit ? (
                <div className="sizeDerived">
                  <small>{priceLabel}</small>
                  <b>
                    {r ? fmt(r.targetDistance / r.distance, 3) + ' R' : '—'}
                  </b>
                </div>
              ) : (
                <Field
                  label={priceLabel + ' (R)'}
                  value={draft.ratio}
                  change={(ratio) => changeDraft({ ratio })}
                />
              )}
            </div>
            {!(price && draft.takeProfit) && (
              <div className="sizePresets">
                {['1', '1.5', '2', '3'].map((v) => (
                  <button
                    key={v}
                    aria-pressed={draft.ratio === v}
                    onClick={() => changeDraft({ ratio: v })}
                  >
                    {v}R
                  </button>
                ))}
              </div>
            )}
            {usable && !checking && (
              <div className="line sizeQuick">
                <div>
                  <small>{r.direction}参考仓位</small>
                  <b>
                    {r.quantityText} {unit}
                  </b>
                </div>
                <button
                  className="textBtn"
                  aria-label="复制参考仓位"
                  onClick={copyQuantity}
                >
                  <Copy />
                  复制
                </button>
              </div>
            )}
            <small>
              {source} · 每{unit === '手' ? '手' : '枚'}每变动 1 {distanceUnit}{' '}
              盈亏 {usd(Number(spec.pointValue))} · {fee ? '含费用' : '未计费'}
            </small>
            {usable && (
              <div className="sizeDetail">
                <Row
                  label={price ? '止盈价' : '止盈距离'}
                  value={
                    price
                      ? fmt(r.target)
                      : fmt(r.targetDistance) + ' ' + distanceUnit
                  }
                />
                {price && (
                  <Row
                    label="止损距离"
                    value={fmt(r.distance) + ' ' + distanceUnit}
                  />
                )}
                <Row label="净盈亏比" value={fmt(r.ratio, 3) + ' R'} />
                {r.margin != null && (
                  <Row label="参考保证金" value={usd(r.margin)} />
                )}
                {r.exposure != null && (
                  <Row label="名义价值" value={usd(r.exposure)} />
                )}
                {fee && <Row label="往返费用" value={usd(r.fee)} />}
                {balance && (
                  <>
                    <Row
                      label="实际风险占比"
                      value={pct((r.loss / Number(balance)) * 100)}
                    />
                    <Row
                      label="止盈收益率"
                      value={pct((r.gain / Number(balance)) * 100)}
                    />
                  </>
                )}
                {r.rounded && <small>止盈距离已按最小跳动向下取整。</small>}
                {canSimulate && (
                  <button className="primaryBtn" onClick={() => jump(1)}>
                    用这组仓位模拟多笔盈亏
                    <ChevronRight />
                  </button>
                )}
              </div>
            )}
            <details key={instrument + String(!!example)}>
              <summary>
                <SlidersHorizontal /> 费用与合约规格
              </summary>
              <div className="stack">
                <Field
                  label={
                    '每' + (unit === '手' ? '手' : '枚') + '往返总费用 ($)'
                  }
                  value={draft.fee}
                  change={(fee) => changeDraft({ fee })}
                />
                <small>
                  填 0
                  与表格一致。费用按数量线性计算，已从风险预算中预留并从盈利中扣除。
                </small>
                <small>
                  最小 {spec.min} {unit} · 步长 {spec.step} · 最小跳动{' '}
                  {spec.tick}
                  {spec.max ? ' · 单笔上限 ' + spec.max + ' ' + unit : ''}
                  {spec.leverage ? ' · 杠杆 1:' + spec.leverage : ''}
                </small>
                {!example && !checking && (
                  <form
                    key={source}
                    className="stack"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const fields = new FormData(e.currentTarget);
                      const next = {
                        unit,
                        ...Object.fromEntries(
                          Array.from(fields.entries()).filter(
                            ([, v]) => v !== '',
                          ),
                        ),
                      } as Spec;
                      if (!validSpec(next))
                        return toast.error(
                          '请核对点值、最小数量、步长、跳动和上限',
                        );
                      setCustom({ ...custom, [instrument]: next });
                      toast.success('已使用自定义规格');
                    }}
                  >
                    <div className="pair">
                      {[
                        ['pointValue', '单位点值 ($)'],
                        ['tick', '最小跳动'],
                        ['min', '最小数量'],
                        ['step', '数量步长'],
                        ['max', '上限（选填）'],
                        ['leverage', '杠杆（选填）'],
                      ].map(([k, label]) => (
                        <label key={k}>
                          {label}
                          <input
                            inputMode="decimal"
                            name={k}
                            defaultValue={spec[k] || ''}
                          />
                        </label>
                      ))}
                    </div>
                    <button className="secondaryBtn">使用自定义规格</button>
                    {custom[instrument] && (
                      <button
                        type="button"
                        className="textBtn"
                        onClick={() => {
                          const next = { ...custom };
                          delete next[instrument];
                          setCustom(next);
                        }}
                      >
                        恢复默认规格
                      </button>
                    )}
                  </form>
                )}
                <small>
                  参考数量 = 风险预算 ÷（止损距离 × 单位点值 +
                  单位往返费），按步长向下取整。仅适用于美元线性盈亏。保证金按名义价值除以杠杆估算，未计滑点、隔夜费及其他持仓占用。请核对平台规格与可用资金。
                </small>
              </div>
            </details>
            <div className="line">
              {!example && usable && (
                <button
                  className="textBtn"
                  onClick={() => {
                    setExample(examplePlan());
                    jump(0);
                  }}
                >
                  <Calculator />
                  查看表格示例
                </button>
              )}
              <button
                className="textBtn"
                onClick={() =>
                  changeDraft({
                    distance: '',
                    entry: '',
                    stopLoss: '',
                    takeProfit: '',
                  })
                }
              >
                <RotateCcw />
                清空价格
              </button>
            </div>
          </section>
        </>
      ) : (
        <>
          <section className="panel stack">
            <div className="line">
              <h2>模拟条件</h2>
              <button className="textBtn" onClick={() => jump(0)}>
                修改仓位
                <ChevronRight />
              </button>
            </div>
            {usable && (
              <small>
                每笔 {r.quantityText} {unit} · 止盈 {money(r.gain)} · 止损{' '}
                {money(-r.loss)}
              </small>
            )}
            <div className="pair">
              <Field
                label="交易次数"
                value={count}
                change={(count) => update({ count })}
                integer
              />
              <Field
                label="假设胜率 (%)"
                value={winRate}
                change={(winRate) => update({ winRate })}
              />
            </div>
            {!example && historicalRate !== null && (
              <button
                className="textBtn"
                onClick={() => update({ winRate: historicalRate })}
              >
                使用{sources[sourceView]} · {instrument} 已平仓 {history.length}{' '}
                笔胜率 {historicalRate}%
              </button>
            )}
            {canSimulate && !projection && (
              <p>请输入 1 至 999999 的整数次数和 0 到 100 的胜率。</p>
            )}
            {projection && (
              <>
                <div>
                  <Row
                    label="预期盈利 / 亏损笔数"
                    value={
                      fmt(projection.wins, 3) +
                      ' / ' +
                      fmt(projection.losses, 3)
                    }
                  />
                  <Row
                    label="保本胜率"
                    value={r.breakEven === null ? '不可达' : pct(r.breakEven)}
                  />
                  {balance && (
                    <>
                      <Row
                        label="模拟收益率"
                        value={pct((projection.net / Number(balance)) * 100)}
                      />
                      <Row
                        label="模拟期末资金"
                        value={usd(Number(balance) + projection.net)}
                      />
                    </>
                  )}
                </div>
                <h2>不同胜率下的净盈亏</h2>
                <div>
                  {Array.from(new Set([30, 40, 50, 60, 70, Number(winRate)]))
                    .sort((a, b) => a - b)
                    .map((v) => {
                      const rate = v === Number(winRate) ? winRate : String(v);
                      const value = simulate(r.loss, r.gain, count, rate)?.net;
                      if (value == null) return null;
                      return (
                        <button
                          key={v}
                          className="scenario"
                          aria-pressed={v === Number(winRate)}
                          onClick={() => update({ winRate: rate })}
                        >
                          <span>{pct(v)}</span>
                          <span className="scenarioBar">
                            <i
                              className={tone(value)}
                              style={{
                                width:
                                  (Math.abs(value) /
                                    (Math.max(r.loss, Math.abs(r.gain)) *
                                      Number(count))) *
                                    50 +
                                  '%',
                                left: value >= 0 ? '50%' : undefined,
                                right: value < 0 ? '50%' : undefined,
                              }}
                            />
                          </span>
                          <b className={tone(value)}>{money(value)}</b>
                        </button>
                      );
                    })}
                </div>
              </>
            )}
            <small>
              按固定数量和固定止盈止损计算，不复利。小数笔数表示统计期望。每笔只假设止盈或止损，未模拟持平、提前离场、资金耗尽和强平。模拟结果不代表未来收益。
            </small>
          </section>
        </>
      )}
    </div>
  );
}
