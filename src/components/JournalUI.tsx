import { useState, useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronRight,
  ChevronDown,
  NotebookPen,
} from 'lucide-react';
import { useSync } from '@/lib/SyncProvider';
import { tradeTimes } from '@/lib/tradeTimes';
import { useTradeSourceView, type TradeSourceView } from '@/lib/tradeSource';
import {
  at,
  bitgetOrderId,
  displayableProfit,
  inferredEntry,
  closed,
  local,
  money,
  number,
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
        ['已平仓', s.closedCount + ' 笔'],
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
}: {
  t: Trade;
  review?: boolean;
  grouped?: boolean;
  showTimes?: boolean;
}) {
  const long = t.direction === 'long';
  const { orderTimes } = useSync();
  const { entry, exit, elapsed } = tradeTimes(t, orderTimes || {});
  const done = closed(t);
  const orderId = bitgetOrderId(t, done ? 'exit' : 'entry');
  const showId = grouped && !!orderId;
  const showProfit = displayableProfit(t);
  const inferred = inferredEntry(t);
  const stamp = done ? exit : entry;
  const date = local(at(t), 'MM/dd');
  const caption = showId
    ? (done ? '平仓号 ' : '开仓号 ') + orderId
    : (showTimes || !stamp.known ? date : date + ' ' + stamp.short) ||
      '时间未知';
  const overnight = done && entry.day && exit.day && entry.day !== exit.day;
  const partialTimes =
    done && t.source === 'bitget' && (!entry.known || !exit.known);
  const showEntryPrice = partialTimes && !entry.known && t.entryPrice > 0;
  const showExitPrice = partialTimes && !exit.known && t.exitPrice > 0;
  const showQuantity = partialTimes && t.quantity > 0;
  return (
    <Link
      className={showTimes ? 'tradeRow withTimes' : 'tradeRow'}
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
            {showProfit ? (
              <b className={tone(t.profit)}>{money(t.profit)}</b>
            ) : (
              <b className="muted">—</b>
            )}
            <small>
              {[
                inferred && showProfit && '估算',
                pending(t) && '待复盘',
                !inferred &&
                  showProfit &&
                  Number.isFinite(t.profitPercent) &&
                  percent(t.profitPercent),
              ]
                .filter(Boolean)
                .join(' · ')}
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
            <small>
              {showEntryPrice
                ? inferred
                  ? '参考入场价'
                  : '入场价'
                : '入场' + (overnight ? ' ' + local(entry.day, 'MM/dd') : '')}
            </small>
            <span>{showEntryPrice ? number(t.entryPrice) : entry.short}</span>
          </div>
          <div>
            <small>{showExitPrice ? '平仓价' : '平仓'}</small>
            <span>
              {showExitPrice
                ? number(t.exitPrice)
                : done
                  ? exit.short
                  : '持仓中'}
            </span>
          </div>
          <div>
            <small>{showQuantity ? '数量' : '持仓时长'}</small>
            <span>{showQuantity ? number(t.quantity) : elapsed}</span>
          </div>
        </div>
      )}
    </Link>
  );
}
export function TradeTimeDetails({ t }: { t: Trade }) {
  const { orderTimes } = useSync();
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
