import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronRight,
  ChevronDown,
  NotebookPen,
} from 'lucide-react';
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
}: {
  t: Trade;
  review?: boolean;
  grouped?: boolean;
}) {
  const long = t.direction === 'long';
  const source = closed(t) ? t.bitget?.exitSource : t.bitget?.entrySource;
  const orderId = bitgetOrderId(t, closed(t) ? 'exit' : 'entry');
  const exact =
    at(t)?.length > 10 &&
    (t.source !== 'bitget' ||
      source === 'execution' ||
      source === 'ledger' ||
      source === 'statement');
  const when = exact
    ? local(at(t), grouped ? 'HH:mm:ss' : 'MM/dd HH:mm')
    : local(at(t), 'MM/dd');
  const showId = grouped && !exact && !!orderId;
  const caption = showId
    ? (closed(t) ? '平仓号 ' : '开仓号 ') + orderId
    : when || '时间未知';
  return (
    <Link
      className="tradeRow"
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
    </Link>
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
