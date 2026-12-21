import { useState, useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronRight,
  ChevronDown,
  NotebookPen,
} from 'lucide-react';
import { useSync, useTimeLookup } from '@/lib/SyncProvider';
import { tradeTimes } from '@/lib/tradeTimes';
import { useTradeSourceView, type TradeSourceView } from '@/lib/tradeSource';
import {
  at,
  bitgetOrderId,
  estimated,
  closed,
  local,
  money,
  pending,
  percent,
  sources,
  tone,
  stats,
  type Trade,
} from '@/lib/journal';

export function Source() {
  const { sourceView, setSourceView } = useTradeSourceView();
  return (
    <label className="source">
      {sources[sourceView]}
      <ChevronDown size={15} />
      <select
        aria-label="交易来源"
        value={sourceView}
        onChange={(e) => setSourceView(e.target.value as TradeSourceView)}
      >
        {Object.entries(sources).map(([v, k]) => (
          <option key={v} value={v}>
            {k}
          </option>
        ))}
      </select>
    </label>
  );
}
export function Tabs({
  items,
  value,
  change,
  label,
}: {
  items: string[];
  value: number;
  change: (n: number) => void;
  label: string;
}) {
  return (
    <div className="segments" role="group" aria-label={label}>
      {items.map((s, i) => (
        <button
          type="button"
          key={s}
          onClick={() => change(i)}
          aria-pressed={i === value}
        >
          {s}
        </button>
      ))}
    </div>
  );
}
export function Empty({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="blank">
      <NotebookPen size={26} strokeWidth={1.6} />
      <strong>{title}</strong>
      {children}
    </div>
  );
}
export function Metrics({ s }: { s: ReturnType<typeof stats> }) {
  return (
    <div className="metrics">
      {[
        ['胜率', s.rate],
        ['盈亏比', s.factor],
        ['已平仓', s.count + ' 笔'],
      ].map(([k, v]) => (
        <div key={k}>
          <small>{k}</small>
          <b>{v}</b>
        </div>
      ))}
    </div>
  );
}
export function TradeRow({
  t,
  review = false,
  grouped = false,
  showTimes = false,
  checking = false,
}: {
  t: Trade;
  review?: boolean;
  grouped?: boolean;
  showTimes?: boolean;
  checking?: boolean;
}) {
  const long = t.direction === 'long';
  const { orderTimes } = useSync();
  const { entry, exit, elapsed } = tradeTimes(t, orderTimes || {});
  const done = closed(t);
  const orderId = bitgetOrderId(t, done ? 'exit' : 'entry');
  const showId = grouped && !!orderId;
  const stamp = done ? exit : entry;
  const date = local(at(t), 'MM/dd');
  const caption = showId
    ? (done ? '平仓号 ' : '开仓号 ') + orderId
    : (showTimes || !stamp.known ? date : date + ' ' + stamp.short) ||
      '时间未知';
  const overnight = done && entry.day && exit.day && entry.day !== exit.day;
  return (
    <Link
      className={showTimes ? 'tradeRow withTimes' : 'tradeRow'}
      data-time-id={showTimes && t.source === 'bitget' ? t.id : undefined}
      to={
        '/trades/' + encodeURIComponent(t.id) + (review ? '/edit?review=1' : '')
      }
    >
      <span className={'direction ' + (long ? 'up' : 'down')}>
        {long ? <ArrowUpRight /> : <ArrowDownRight />}
        {long ? '多' : '空'}
      </span>
      <div className="grow">
        <strong>{t.symbol}</strong>
        <small>
          {caption}
          {!showId && ' · ' + (t.strategy || sources[t.source || 'manual'])}
        </small>
      </div>
      <div className="end">
        {closed(t) ? (
          <>
            <b className={tone(t.profit)}>
              {estimated(t) ? '≈ ' : ''}
              {money(t.profit)}
            </b>
            <small>
              {pending(t) ? '待复盘 · ' : ''}
              {percent(t.profitPercent)}
            </small>
          </>
        ) : (
          <span className="holding">持仓中</span>
        )}
      </div>
      <ChevronRight className="muted" size={16} />
      {showTimes && (
        <div className="tradeTimes">
          <div>
            <small>入场{overnight && ' ' + local(entry.day, 'MM/dd')}</small>
            <span>
              {entry.known ? entry.short : checking ? '补查中…' : '—'}
            </span>
          </div>
          <div>
            <small>平仓</small>
            <span>
              {!done
                ? '持仓中'
                : exit.known
                  ? exit.short
                  : checking
                    ? '补查中…'
                    : '—'}
            </span>
          </div>
          <div>
            <small>持仓时长</small>
            <span>{elapsed}</span>
          </div>
        </div>
      )}
    </Link>
  );
}
export function TradeTimeDetails({ t }: { t: Trade }) {
  const { orderTimes } = useSync();
  const checking = useTimeLookup([t]);
  const done = closed(t);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (done) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [done]);
  const { entry, exit, elapsed, note } = tradeTimes(t, orderTimes || {}, now);
  return (
    <div>
      <div className="stat">
        <small>入场时间</small>
        <b>{entry.full}</b>
      </div>
      <div className="stat">
        <small>平仓时间</small>
        <b>{done ? exit.full : '持仓中'}</b>
      </div>
      <div className="stat">
        <small>持仓时长</small>
        <b>{elapsed}</b>
      </div>
      {checking ? (
        <small role="status">正在补查 Bitget 委托时间…</small>
      ) : (
        (!entry.known || (done && !exit.known)) && (
          <small>缺少具体时刻，暂时无法计算持仓时长。</small>
        )
      )}
      {note && <p className="hint">{note}</p>}
    </div>
  );
}

export function Missing() {
  return (
    <Empty title="找不到这笔交易">
      <Link className="textBtn" to="/trades" replace>
        返回交易记录
      </Link>
    </Empty>
  );
}
