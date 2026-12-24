import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { format, parseISO } from 'date-fns';
import { toast } from 'sonner';
import { Check, NotebookPen } from 'lucide-react';
import { useTradeSourceView } from '@/lib/tradeSource';
import { useJournal } from '@/lib/JournalProvider';
import {
  local,
  money,
  tone,
  hasTradeProfit,
  percent,
  calculate,
  systemTag,
  labels,
  type Trade,
} from '@/lib/journal';
import { Tabs, Missing, TradeTimeDetails } from '@/components/JournalUI';

const stamp = "yyyy-MM-dd'T'HH:mm";
const now = () => format(new Date(), stamp);
const positive = (v: string) =>
  /^\d*\.?\d+$/.test(v) && Number.isFinite(+v) && +v > 0;
const splitTags = (v: string) =>
  v
    .trim()
    .split(/[,，、\s]+/)
    .filter(Boolean);
export default function TradeFormPage() {
  const { id } = useParams(),
    [params] = useSearchParams(),
    nav = useNavigate();
  const { all, busy, commit } = useJournal();
  const { sourceView } = useTradeSourceView();
  const t = all.find((x) => x.id === id);
  const review = !!id && params.has('review'),
    closing = !!id && params.has('close');
  const synced = !!t && t.source !== 'manual',
    locked = synced || review;
  const draftKey = id
    ? 'journal.draft.' +
      id +
      (review ? '.review' : closing ? '.close' : '.edit')
    : 'journal.new.v2';
  const revision = synced
    ? JSON.stringify([
        t.strategy,
        t.setupNotes,
        t.exitNotes,
        t.emotions,
        labels(t),
      ])
    : JSON.stringify(t) || '';
  const defaults = {
    symbol: t?.symbol || '',
    short: t?.direction === 'short',
    done: closing || t?.status === 'closed',
    quantity: String(t?.quantity || ''),
    entry: String(t?.entryPrice || ''),
    exit: String(t?.exitPrice || ''),
    start: local(t?.entryDate, stamp) || now(),
    end: local(t?.exitDate, stamp) || now(),
    fees: String(t?.fees || ''),
    multiplier: String(t?.multiplier || 1),
    strategy: t?.strategy || '',
    setup: t?.setupNotes || '',
    notes: t?.exitNotes || '',
    emotion: t?.emotions || '',
    tags: t ? labels(t).join(' ') : '',
  };
  const [form, set] = useState<typeof defaults>(() => {
    try {
      const draft = JSON.parse(sessionStorage.getItem(draftKey) || 'null');
      if (
        draft &&
        (draft.revision === revision ||
          (synced && draft.revision === JSON.stringify(t)))
      )
        return { ...defaults, ...draft.fields };
    } catch {}
    return defaults;
  });
  if (id && !t) return <Missing />;
  function change(patch: Partial<typeof defaults>) {
    const next = { ...form, ...patch };
    set(next);
    try {
      sessionStorage.setItem(
        draftKey,
        JSON.stringify({ revision, fields: next }),
      );
    } catch {}
  }
  const bind = (k: keyof typeof defaults) => ({
    value: String(form[k]),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      change({ [k]: e.target.value }),
  });
  const decimal = (
    k: keyof typeof defaults,
    title: string,
    placeholder = '0.00',
  ) => (
    <label>
      {title}
      <input {...bind(k)} inputMode="decimal" placeholder={placeholder} />
    </label>
  );
  const chips = (
    items: string[],
    k: 'strategy' | 'symbol' | 'emotion' | 'tags',
  ) => (
    <div className="chips">
      {items.map((v) => {
        const list = splitTags(form.tags);
        const on = k === 'tags' ? list.includes(v) : form[k] === v;
        return (
          <button
            type="button"
            key={v}
            aria-pressed={on}
            onClick={() =>
              change({
                [k]:
                  k === 'tags'
                    ? (on ? list.filter((x) => x !== v) : [...list, v]).join(
                        ' ',
                      )
                    : on
                      ? ''
                      : v,
              })
            }
          >
            {v}
          </button>
        );
      })}
    </div>
  );
  const { short, entry, exit, quantity, multiplier, fees, start, end } = form;
  const done = synced ? t.status === 'closed' : form.done;
  const ok =
    positive(entry) &&
    positive(quantity) &&
    positive(multiplier) &&
    (!fees || positive(fees) || /^0+(\.0+)?$/.test(fees)) &&
    (!done || positive(exit));
  const calc = locked
    ? t
    : calculate(
        short ? 'short' : 'long',
        +entry,
        done ? +exit : 0,
        +quantity,
        +multiplier,
        +fees,
      );
  const valid =
    ok &&
    Number.isFinite(calc.profit) &&
    Number.isFinite(calc.profitPercent) &&
    Number.isFinite(+entry * +quantity * +multiplier);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!locked) {
      if (!form.symbol.trim()) return toast.error('请填写交易标的');
      if (!valid)
        return toast.error('价格、数量和合约乘数须大于零，费用不能为负');
      if (
        !start ||
        !Number.isFinite(+parseISO(start)) ||
        (done && (!end || !Number.isFinite(+parseISO(end))))
      )
        return toast.error('请补全交易时间');
      if (done && parseISO(end) < parseISO(start))
        return toast.error('出场时间不能早于入场时间');
      if (+parseISO(done ? end : start) > Date.now())
        return toast.error('交易时间不能晚于现在');
    }
    if (review && !form.notes.trim())
      return toast.error('请写下出场理由或反思');
    const tags =
      form.tags === defaults.tags && t ? labels(t) : splitTags(form.tags);
    if (synced && tags.some(systemTag))
      return toast.error('请避开交易所的系统标签');
    const time = (v: string, original: string) =>
      original && local(original, stamp) === v
        ? original
        : parseISO(v).toISOString();
    const record: Trade = {
      ...t,
      ...(!locked
        ? {
            id: id || 'trade_' + Date.now(),
            source: 'manual' as const,
            symbol: form.symbol.trim().toUpperCase(),
            direction: short ? ('short' as const) : ('long' as const),
            quantity: +quantity,
            multiplier: +multiplier,
            fees: +fees,
            entryPrice: +entry,
            exitPrice: done ? +exit : 0,
            entryDate: time(start, t?.entryDate),
            exitDate: done ? time(end, t?.exitDate) : '',
            status: done ? ('closed' as const) : ('open' as const),
            profit: calc.profit,
            profitPercent: calc.profitPercent,
          }
        : {}),
      strategy: form.strategy.trim(),
      setupNotes: form.setup.trim(),
      emotions: form.emotion.trim(),
      exitNotes: form.notes.trim(),
      tags: [
        ...new Set([...(synced ? t.tags.filter(systemTag) : []), ...tags]),
      ],
    };
    if (
      !(await commit(
        id ? all.map((x) => (x.id === id ? record : x)) : [record, ...all],
      ))
    )
      return;
    try {
      sessionStorage.removeItem(draftKey);
    } catch {}
    toast.success(
      !id && sourceView !== 'manual' && sourceView !== 'all'
        ? '已保存，可切换到「手动记录」查看'
        : review
          ? '复盘已保存'
          : done
            ? '已保存交易'
            : '已记录持仓',
    );
    if (id && history.state?.idx > 0) nav(-1);
    else nav('/trades', { replace: true });
  }
  const symbols = [
    ...new Set([...all.map((x) => x.symbol), 'NAS100', 'XAUUSD', 'BTCUSDT']),
  ].slice(0, 4);
  return (
    <form className="stack editor withActions" onSubmit={save}>
      {locked ? (
        <section className="panel stack">
          <div className="line">
            <h2>
              {t.symbol} · {short ? '做空' : '做多'}
            </h2>
            <b className={tone(hasTradeProfit(t) ? t.profit : 0)}>
              {done
                ? hasTradeProfit(t)
                  ? money(t.profit)
                  : '净盈亏未确认'
                : '持仓中'}
            </b>
          </div>
          <button
            type="button"
            className="textBtn"
            onClick={() => {
              if (confirm('放弃本次修改，恢复上次保存的笔记？'))
                change(defaults);
            }}
          >
            恢复原笔记
          </button>
          <TradeTimeDetails t={t} />
          <small>{synced ? '成交数据由交易所同步' : '仅更新复盘信息'}</small>
        </section>
      ) : (
        <>
          <section className="panel stack">
            <div className="line">
              <h2>交易信息</h2>
              <button
                type="button"
                className="textBtn"
                onClick={() => {
                  if (confirm('清空本次填写的内容？')) {
                    set(defaults);
                    try {
                      sessionStorage.removeItem(draftKey);
                    } catch {}
                  }
                }}
              >
                清空草稿
              </button>
            </div>
            {!closing && (
              <Tabs
                label="交易状态"
                items={['持仓中', '已平仓']}
                value={+done}
                change={(i) =>
                  change({
                    done: !!i,
                    end: !t?.exitDate && !form.exit ? now() : end,
                  })
                }
              />
            )}
            {!closing ? (
              <>
                <label>
                  交易标的
                  <input
                    autoCapitalize="characters"
                    autoComplete="off"
                    placeholder="输入代码，如 AAPL"
                    maxLength={40}
                    {...bind('symbol')}
                  />
                </label>
                {chips(symbols, 'symbol')}
                <div className="directionTabs">
                  <Tabs
                    label="交易方向"
                    items={['↗ 做多', '↘ 做空']}
                    value={+short}
                    change={(v) => change({ short: !!v })}
                  />
                </div>
                <div className="pair">
                  {decimal('entry', '入场价格')}
                  {decimal('quantity', '数量 / 手数', '数量')}
                </div>
                <label>
                  入场时间
                  <input type="datetime-local" {...bind('start')} />
                </label>
              </>
            ) : (
              <strong>
                {t.symbol} · {short ? '做空' : '做多'} · {quantity} × {entry}
              </strong>
            )}
            {done && (
              <>
                {decimal('exit', '出场价格')}
                <label>
                  出场时间
                  <input type="datetime-local" {...bind('end')} />
                </label>
              </>
            )}
            <details open={+multiplier !== 1 || !!fees}>
              <summary>合约乘数与费用</summary>
              <div className="pair">
                {decimal('multiplier', '合约乘数', '1')}
                {decimal('fees', '总费用（USD）')}
              </div>
              <small>
                股数或币数用 1。按手录入时，请填平台对应的每手合约规模。
              </small>
            </details>
          </section>
        </>
      )}
      <section className="panel stack">
        <h2>
          <NotebookPen />
          {done ? '交易复盘' : '交易计划'}
        </h2>
        {done && (
          <label>
            出场与反思{!review && '（可稍后补）'}
            <textarea
              rows={3}
              placeholder="为什么离场？下次想保留或改变什么？"
              {...bind('notes')}
            />
          </label>
        )}
        <label>
          策略
          <input placeholder="选择或输入策略" {...bind('strategy')} />
        </label>
        {chips(
          [
            ...new Set([
              ...all.map((x) => x.strategy).filter(Boolean),
              '突破',
              '回调',
              '趋势跟踪',
            ]),
          ].slice(0, 5),
          'strategy',
        )}
        <label>
          入场理由
          <textarea
            rows={2}
            placeholder="触发条件、止损位置和目标"
            {...bind('setup')}
          />
        </label>
        <label>
          交易情绪
          <input placeholder="选择或自由填写" {...bind('emotion')} />
        </label>
        {chips(['平静', '犹豫', '焦虑', '冲动', '兴奋'], 'emotion')}
        <label>
          行为标签
          <input placeholder="多个标签用空格或逗号分隔" {...bind('tags')} />
        </label>
        {chips(
          ['按计划', '追涨杀跌', '提前离场', '移动止损', '过度交易'],
          'tags',
        )}
      </section>
      <div className="actions">
        <div>
          <small>{done ? '净盈亏 · USD' : '持仓中'}</small>
          <b className={done && (locked || valid) ? tone(calc.profit) : ''}>
            {!done ? '未实现' : !locked && !valid ? '—' : money(calc.profit)}
          </b>
          {done && (locked || valid) && (
            <small>{percent(calc.profitPercent)}</small>
          )}
        </div>
        <button type="submit" className="primaryBtn" disabled={busy}>
          <Check />
          {busy
            ? '保存中'
            : review
              ? '保存复盘'
              : closing
                ? '确认平仓'
                : id
                  ? '保存修改'
                  : done
                    ? '保存交易'
                    : '保存持仓'}
        </button>
      </div>
    </form>
  );
}
