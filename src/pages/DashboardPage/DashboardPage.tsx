import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ChevronRight,
  ChevronLeft,
  ArrowUpRight,
  NotebookPen,
  Layers3,
  Plus,
  RefreshCw,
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
import { stats, closed, day, pending, tone, money, group } from '@/lib/journal';
import { TradeRow, Metrics, Empty } from '@/components/JournalUI';

function Curve({ points }: { points: [string, number][] }) {
  const [index, select] = useState<number | null>(null);
  const vals = points.map((p) => p[1]),
    hi = Math.max(0, ...vals),
    lo = Math.min(0, ...vals);
  const x = (i: number) => 4 + (312 * i) / (vals.length - 1);
  const y = (n: number) => (hi === lo ? 48 : 88 - ((n - lo) * 80) / (hi - lo));
  const path = vals
    .map((n, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(n))
    .join(' ');
  const focus =
    index === null ? vals.length - 1 : Math.min(vals.length - 1, index);
  function track(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    select(
      Math.round(
        Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) *
          (vals.length - 1),
      ),
    );
  }
  return (
    <div
      className="curve"
      onPointerDown={track}
      onPointerMove={(e) => {
        if (e.buttons) track(e);
      }}
      onPointerLeave={() => select(null)}
      onPointerCancel={() => select(null)}
    >
      <svg
        viewBox="0 0 320 96"
        preserveAspectRatio="none"
        role="img"
        aria-label="累计已实现盈亏"
      >
        <defs>
          <clipPath id="positive">
            <rect width="320" height={y(0)} />
          </clipPath>
          <clipPath id="negative">
            <rect y={y(0)} width="320" height="96" />
          </clipPath>
        </defs>
        {[8, 48, 88].map((n) => (
          <path
            key={n}
            d={'M0 ' + n + 'h320'}
            stroke="var(--border)"
            strokeDasharray="3 4"
          />
        ))}
        <path d={'M0 ' + y(0) + 'h320'} stroke="#a3aebd" />
        {['positive', 'negative'].map((k, i) => (
          <g
            key={k}
            clipPath={'url(#' + k + ')'}
            color={i ? 'var(--destructive)' : 'var(--success)'}
          >
            <path
              d={path + 'L316 ' + y(0) + 'L4 ' + y(0) + 'Z'}
              fill="currentColor"
              opacity=".10"
            />
            <path
              d={path}
              stroke="currentColor"
              fill="none"
              strokeWidth="2.4"
              strokeLinejoin="round"
            />
          </g>
        ))}
        {index !== null && (
          <path
            d={'M' + x(focus) + ' 0v96'}
            stroke="#8794a8"
            strokeDasharray="3 3"
          />
        )}
        <circle
          cx={x(focus)}
          cy={y(vals[focus])}
          r="3.5"
          stroke="white"
          fill={vals[focus] < 0 ? 'var(--destructive)' : 'var(--success)'}
        />
      </svg>
      <div className="line">
        <small>{points[0][0]}</small>
        <small>
          {index === null
            ? '累计盈亏'
            : points[focus][0] + '  ' + money(vals[focus])}
        </small>
        <small>{points[points.length - 1][0]}</small>
      </div>
    </div>
  );
}

function Welcome() {
  return (
    <section className="panel welcome">
      <svg viewBox="0 0 180 134" aria-hidden="true">
        <path
          d="M10 108H170M18 88H160M36 17V118M145 14V118"
          stroke="#dce4ef"
          strokeDasharray="3 4"
        />
        <g transform="rotate(-9 92 64)">
          <rect x="51" y="13" width="82" height="105" rx="5" fill="#143b91" />
          <rect
            x="47"
            y="9"
            width="82"
            height="105"
            rx="5"
            fill="white"
            stroke="#2563eb"
            strokeWidth="2"
          />
          <path d="M58 10V113" stroke="#2563eb" />
          <path
            d="M70 29H112M70 37H95M70 97H112"
            stroke="#b7c8e8"
            strokeWidth="4"
          />
          <path
            d="M69 84L80 68L90 76L111 51"
            fill="none"
            stroke="#2563eb"
            strokeWidth="4"
          />
          <path
            d="M100 51H112V63"
            fill="none"
            stroke="#2563eb"
            strokeWidth="4"
          />
        </g>
        <path d="M117 103l28-55 10 5-28 55-12 9z" fill="#2563eb" />
        <path d="M117 103l10 5-12 9z" fill="#102045" />
      </svg>
      <h2>从第一笔交易开始</h2>
      <p>记下进出场和交易理由，平仓后回看表现。</p>
      <div className="pair">
        <Link className="primaryBtn" to="/trades/new">
          <Plus />
          手动记一笔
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
    setQuery(
      (params) => {
        if (n) params.set('month', String(n));
        else params.delete('month');
        return params;
      },
      { replace: true },
    );
  const month = addMonths(startOfMonth(parseISO(date)), offset);
  const monthKey = format(month, 'yyyy-MM');
  const monthRows = rows.filter(
    (t) => closed(t) && day(t).startsWith(monthKey) && day(t) <= date,
  );
  const days = new Map(
    group(monthRows, day).map(([k, list]) => [k, stats(list)]),
  );
  const weeks = eachWeekOfInterval(
    { start: month, end: endOfMonth(month) },
    { weekStartsOn: 1 },
  );
  const allWeekends = query.get('weekends') === 'all';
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
    const amount = calendarAmount(sum);
    const weekend = d.getDay() === 6 || d.getDay() === 0;
    return (
      <Link
        key={key}
        aria-label={
          key + '，' + (daily ? daily.count + ' 笔，' + money(sum) : '无平仓')
        }
        aria-current={key === date ? 'date' : undefined}
        className={
          'cell ' + (daily ? tone(sum) || 'flat' : key > date ? 'future' : '')
        }
        to={'/review?date=' + key}
      >
        <time dateTime={key}>
          {weekend && <span>{d.getDay() === 6 ? '周六' : '周日'}</span>}
          {label}
        </time>
        {daily && (
          <span className="dayResult">
            <span className={amount.length > 7 ? 'longAmount' : undefined}>
              {amount}
            </span>
            <small>{daily.count} 笔</small>
          </span>
        )}
      </Link>
    );
  }
  return (
    <>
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
          {all.length > 0 && (
            <div className="pair shortcuts">
              <Link to="/trades?status=open">
                <Layers3 />
                持仓中<b>{rows.filter((t) => !closed(t)).length}</b>
                <ChevronRight />
              </Link>
              <Link to="/review?tab=pending">
                <NotebookPen />
                待复盘<b>{rows.filter(pending).length}</b>
                <ChevronRight />
              </Link>
            </div>
          )}
          <section
            className={
              'panel summary ' +
              (s.sum > 0 ? 'positive' : s.sum < 0 ? 'negative' : '')
            }
          >
            <div className="line">
              <small>已实现盈亏 · USD</small>
              <MonthNav month={month} offset={offset} change={setOffset} />
            </div>
            <div className={'amount ' + tone(s.sum)}>{money(s.sum)}</div>
            {s.count ? (
              <Curve key={offset} points={points} />
            ) : (
              <p className="hint">该月还没有平仓记录</p>
            )}
            <Metrics s={s} />
          </section>
          <section className="panel heat" aria-label="交易日历">
            <div className="line">
              <h2>交易日历</h2>
              <MonthNav month={month} offset={offset} change={setOffset} />
            </div>
            <div className="line calendarSummary">
              <span>已实现盈亏 · USD</span>
              <span>
                {s.wins} 胜 · {s.losses} 负 · {s.count - s.wins - s.losses} 平
              </span>
            </div>
            <div className="calendar">
              <div className="weekdays">
                {'一二三四五'.split('').map((v) => (
                  <span key={v}>周{v}</span>
                ))}
              </div>
              {weeks.map((monday) => {
                const week = Array.from({ length: 7 }, (_, i) =>
                  addDays(monday, i),
                );
                const weekdays = week.slice(0, 5);
                const weekend = week
                  .slice(5)
                  .filter((d) => isSameMonth(d, month));
                const showWeekend =
                  allWeekends ||
                  weekend.some((d) => {
                    const key = format(d, 'yyyy-MM-dd');
                    return days.has(key) || key === date;
                  });
                return (
                  <div key={monday.getTime()}>
                    {weekdays.some((d) => isSameMonth(d, month)) && (
                      <div className="weekdays">{weekdays.map(renderDay)}</div>
                    )}
                    {showWeekend && weekend.length > 0 && (
                      <div className="weekend">{weekend.map(renderDay)}</div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="line foot">
              <button
                className="textBtn"
                aria-pressed={allWeekends}
                onClick={() =>
                  setQuery(
                    (params) => {
                      if (allWeekends) params.delete('weekends');
                      else params.set('weekends', 'all');
                      return params;
                    },
                    { replace: true },
                  )
                }
              >
                {allWeekends ? '收起空闲周末' : '显示全部周末'}
              </button>
              <Link
                className="textBtn"
                to={
                  '/trades?from=' +
                  format(month, 'yyyy-MM-dd') +
                  '&to=' +
                  format(until, 'yyyy-MM-dd') +
                  '&status=closed'
                }
              >
                月明细
                <ChevronRight />
              </Link>
            </div>
          </section>
        </div>
        <section className="panel">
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
