import { Curve } from '@/components/Curve';
import WakeReminder from '@/components/WakeReminder';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ChevronRight,
  ChevronLeft,
  ArrowUpRight,
  NotebookPen,
  Layers3,
  RotateCcw,
  RefreshCw,
  CalendarDays,
  ChartNoAxesCombined,
  Activity,
} from 'lucide-react';
import {
  addMonths,
  format,
  parseISO,
  addDays,
  eachWeekOfInterval,
  isSameMonth,
  startOfMonth,
  eachDayOfInterval,
  endOfMonth,
} from 'date-fns';
import { useJournal } from '@/lib/JournalProvider';
import { useTradeSourceView } from '@/lib/tradeSource';
import {
  stats,
  closed,
  day,
  calendarDay,
  pending,
  tone,
  money,
  profitTotal,
  group,
} from '@/lib/journal';
import { TradeRow, Metrics, Empty } from '@/components/JournalUI';

function Welcome() {
  return (
    <section className="panel welcome">
      <svg viewBox="0 0 180 134" aria-hidden="true">
        <path
          d="M10 108H170M18 88H160M36 17V118M145 14V118"
          stroke="var(--border)"
          strokeDasharray="3 4"
        />
        <g transform="rotate(-9 92 64)">
          <rect
            x="51"
            y="13"
            width="82"
            height="105"
            rx="5"
            fill="var(--pale)"
          />
          <rect
            x="47"
            y="9"
            width="82"
            height="105"
            rx="5"
            fill="var(--card)"
            stroke="var(--primary)"
            strokeWidth="2"
          />
          <path d="M58 10V113" stroke="var(--primary)" />
          <path
            d="M70 29H112M70 37H95M70 97H112"
            stroke="#a9c8cc"
            strokeWidth="4"
          />
          <path
            d="M69 84L80 68L90 76L111 51"
            fill="none"
            stroke="var(--primary)"
            strokeWidth="4"
          />
          <path
            d="M100 51H112V63"
            fill="none"
            stroke="var(--primary)"
            strokeWidth="4"
          />
        </g>
        <path d="M117 103l28-55 10 5-28 55-12 9z" fill="var(--primary)" />
        <path d="M117 103l10 5-12 9z" fill="var(--ink)" />
      </svg>
      <h2>开始交易复盘</h2>
      <p>同步交易记录，或单独记录 NQ 回放训练的盈亏。</p>
      <div className="pair">
        <Link className="primaryBtn" to="/replay">
          <RotateCcw />
          回放训练
        </Link>
        <Link className="secondaryBtn" to="/sync">
          <RefreshCw />
          同步交易
        </Link>
      </div>
    </section>
  );
}
function calendarAmount(n: number) {
  const sign = n > 0 ? '+' : n < 0 ? '−' : '';
  const value = Math.abs(n);
  if (value > 0 && value < 0.0001) return n > 0 ? '微盈' : '微亏';
  if (value >= 10000) {
    return (
      sign +
      value.toLocaleString('en-US', {
        notation: 'compact',
        maximumSignificantDigits: 4,
      })
    );
  }
  return (
    sign +
    value.toLocaleString('en-US', {
      useGrouping: false,
      minimumFractionDigits: 2,
      maximumFractionDigits: value < 0.01 ? 4 : 2,
    })
  );
}

function MonthNav({
  month,
  offset,
  change,
}: {
  month: Date;
  offset: number;
  change: (next: number) => void;
}) {
  return (
    <div className="monthNav">
      <button
        aria-label="上个月"
        disabled={offset <= -2400}
        onClick={() => change(offset - 1)}
      >
        <ChevronLeft />
      </button>
      <button onClick={() => change(0)} aria-label="返回本月">
        {format(month, 'yyyy年M月')}
      </button>
      <button
        aria-label="下个月"
        disabled={!offset}
        onClick={() => change(offset + 1)}
      >
        <ChevronRight />
      </button>
    </div>
  );
}

export default function DashboardPage() {
  const { all, rows, date } = useJournal();
  const { setSourceView } = useTradeSourceView();
  const [query, setQuery] = useSearchParams();
  const raw = Number(query.get('month'));
  const offset = Number.isInteger(raw) && raw <= 0 && raw >= -2400 ? raw : 0;
  const setOffset = (n: number) =>
    setQuery(n ? { month: String(n) } : {}, { replace: true });
  const month = addMonths(startOfMonth(parseISO(date)), offset);
  const monthKey = format(month, 'yyyy-MM');
  const monthRows = rows.filter(
    (t) => closed(t) && calendarDay(t).startsWith(monthKey) && day(t) <= date,
  );
  const days = new Map(
    group(monthRows, calendarDay).map(([k, list]) => [k, stats(list)]),
  );
  const weeks = eachWeekOfInterval(
    { start: month, end: endOfMonth(month) },
    { weekStartsOn: 1 },
  );
  const until = offset === 0 ? parseISO(date) : endOfMonth(month);
  const s = stats(monthRows);
  let cumulative = 0;
  const points: [string, number][] = [['月初', 0]];
  for (const d of eachDayOfInterval({ start: month, end: until })) {
    cumulative += days.get(format(d, 'yyyy-MM-dd'))?.sum ?? 0;
    points.push([format(d, 'M/d'), cumulative]);
  }
  function renderDay(d: Date) {
    const key = format(d, 'yyyy-MM-dd');
    const label = format(d, 'dd');
    if (!isSameMonth(d, month)) {
      return (
        <span key={key} className="cell outside" aria-hidden="true">
          {label}
        </span>
      );
    }
    const daily = days.get(key);
    const sum = daily?.sum ?? 0;
    const amount = daily?.count ? calendarAmount(sum) : '—';
    return (
      <Link
        key={key}
        aria-label={
          key +
          '，' +
          (daily ? daily.closedCount + ' 笔，' + profitTotal(daily) : '无平仓')
        }
        aria-current={key === date ? 'date' : undefined}
        className={
          'cell ' + (daily ? tone(sum) || 'flat' : key > date ? 'future' : '')
        }
        to={'/review?date=' + key + '&calendar=1'}
      >
        <time dateTime={key}>{label}</time>
        {daily && (
          <span className="dayResult">
            <span className={amount.length > 7 ? 'longAmount' : undefined}>
              {amount}
            </span>
            <small>{daily.closedCount} 笔</small>
          </span>
        )}
      </Link>
    );
  }
  return (
    <>
      <WakeReminder />
      {!all.length ? (
        <Welcome />
      ) : !rows.length ? (
        <Empty title="此来源暂无交易">
          <button className="textBtn" onClick={() => setSourceView('all')}>
            查看全部来源
          </button>
        </Empty>
      ) : null}
      <div className="dashboard">
        <div className="stack">
          <section className="panel summary">
            <div className="line summaryHeader">
              <h2>
                <ChartNoAxesCombined aria-hidden="true" />
                月度表现
              </h2>
              <MonthNav month={month} offset={offset} change={setOffset} />
            </div>
            <div className="summaryTotal">
              <small>
                {s.omitted > 0 ? '已统计盈亏 · USD' : '已实现盈亏 · USD'}
                {s.omitted > 0 && ` · ${s.count} / ${s.closedCount} 笔`}
              </small>
              <div className={'amount ' + tone(s.sum)}>{profitTotal(s)}</div>
            </div>
            {s.count ? (
              <Curve key={offset} points={points} />
            ) : (
              <p className="hint">
                {s.closedCount ? '本月暂无可统计的盈亏' : '该月还没有平仓记录'}
              </p>
            )}
            <Metrics s={s} />
          </section>
          <Link to="/volatility" className="secondaryBtn">
            <Activity aria-hidden="true" /> NAS100 行情与仓位
            <ChevronRight aria-hidden="true" />
          </Link>
          {all.length > 0 && (
            <div className="pair shortcuts">
              <Link className="positionsShortcut" to="/trades?status=open">
                <span className="shortcutIcon">
                  <Layers3 />
                </span>
                <span>持仓中</span>
                <b>{rows.filter((t) => !closed(t)).length}</b>
                <ChevronRight />
              </Link>
              <Link className="reviewShortcut" to="/review?tab=pending">
                <span className="shortcutIcon">
                  <NotebookPen />
                </span>
                <span>待复盘</span>
                <b>{rows.filter(pending).length}</b>
                <ChevronRight />
              </Link>
            </div>
          )}
          <section className="panel heat" aria-label="交易日历">
            <div className="line">
              <h2>
                <CalendarDays aria-hidden="true" />
                交易日历
              </h2>
              <MonthNav month={month} offset={offset} change={setOffset} />
            </div>
            <div className="line calendarSummary">
              <span>
                {s.omitted > 0
                  ? '已统计盈亏 · USD'
                  : s.estimates
                    ? '含估算 · USD'
                    : '已实现盈亏 · USD'}
              </span>
              <span className="dayCounts">
                <span className="gain">{s.wins} 胜</span>
                {' · '}
                <span className="loss">{s.losses} 负</span>
                {' · '}
                {s.count - s.wins - s.losses} 平
              </span>
            </div>
            <div className="calendar">
              <div className="weekdays weekdayLabels">
                {'一二三四五'.split('').map((v) => (
                  <span key={v}>周{v}</span>
                ))}
              </div>
              {weeks.map((monday) => {
                const weekdays = Array.from({ length: 5 }, (_, i) =>
                  addDays(monday, i),
                );
                if (!weekdays.some((d) => isSameMonth(d, month))) return null;
                return (
                  <div key={monday.getTime()} className="weekdays">
                    {weekdays.map(renderDay)}
                  </div>
                );
              })}
            </div>
            <div className="line foot">
              <small>周末同步单计入周五</small>
              <Link
                className="textBtn"
                to={
                  '/trades?from=' +
                  format(month, 'yyyy-MM-dd') +
                  '&to=' +
                  format(until, 'yyyy-MM-dd') +
                  '&status=closed&calendar=1'
                }
              >
                月明细
                <ChevronRight />
              </Link>
            </div>
          </section>
        </div>
        <section className="panel tradeGroup">
          <div className="line">
            <h2>近期交易</h2>
            <Link className="textBtn" to="/trades">
              查看全部
              <ArrowUpRight />
            </Link>
          </div>
          {rows.length ? (
            rows.slice(0, 5).map((t) => <TradeRow key={t.id} t={t} />)
          ) : (
            <Empty title="还没有交易" />
          )}
        </section>
      </div>
    </>
  );
}
