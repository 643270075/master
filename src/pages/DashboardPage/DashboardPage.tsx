import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ChevronRight,
  ChevronLeft,
  CalendarDays,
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
  getDaysInMonth,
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
function compact(n: number) {
  if (!n) return '0';
  const v = Math.abs(n);
  return (
    (n > 0 ? '+' : '−') +
    (v >= 1000000
      ? Math.round(v / 1000000) + 'm'
      : v >= 1000
        ? Math.round(v / 1000) + 'k'
        : v < 1
          ? '<1'
          : Math.round(v))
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
    (t) => closed(t) && day(t).startsWith(monthKey) && day(t) <= date,
  );
  const days = new Map(group(monthRows, day));
  const start = (month.getDay() + 6) % 7;
  const until = offset === 0 ? parseISO(date) : endOfMonth(month);
  const s = stats(monthRows);
  let cumulative = 0;
  const points: [string, number][] = [['月初', 0]];
  for (const d of eachDayOfInterval({ start: month, end: until })) {
    cumulative += stats(days.get(format(d, 'yyyy-MM-dd')) || []).sum;
    points.push([format(d, 'M/d'), cumulative]);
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
              <div className="monthNav">
                <button
                  aria-label="上个月"
                  onClick={() => setOffset(offset - 1)}
                >
                  <ChevronLeft />
                </button>
                <button onClick={() => setOffset(0)} aria-label="返回本月">
                  {format(month, 'yyyy年M月')}
                </button>
                <button
                  aria-label="下个月"
                  disabled={!offset}
                  onClick={() => setOffset(offset + 1)}
                >
                  <ChevronRight />
                </button>
              </div>
            </div>
            <div className={'amount ' + tone(s.sum)}>{money(s.sum)}</div>
            {s.count ? (
              <Curve key={offset} points={points} />
            ) : (
              <p className="hint">该月还没有平仓记录</p>
            )}
            <Metrics s={s} />
          </section>
          <section className="panel heat">
            <div className="line">
              <h2>
                <CalendarDays />
                盈亏日历
              </h2>
              <small>
                {s.wins} 胜 · {s.losses} 负 · {s.count - s.wins - s.losses} 平
              </small>
            </div>
            <div className="calendar">
              {'一二三四五六日'.split('').map((v) => (
                <small key={v}>{v}</small>
              ))}
              {Array.from({ length: start }, (_, i) => (
                <span key={'gap' + i} />
              ))}
              {Array.from({ length: getDaysInMonth(month) }, (_, i) => {
                const k =
                  format(month, 'yyyy-MM-') + String(i + 1).padStart(2, '0');
                const list = days.get(k) || [],
                  n = stats(list).sum;
                return (
                  <Link
                    key={k}
                    aria-label={k + '，' + list.length + ' 笔，' + money(n)}
                    className={
                      'cell ' +
                      tone(n) +
                      (k === date ? ' current' : '') +
                      (k > date ? ' future' : '')
                    }
                    to={'/review?date=' + k}
                  >
                    {i + 1}
                    <small>{list.length ? compact(n) : ''}</small>
                  </Link>
                );
              })}
            </div>
            <div className="line foot">
              <small>点日期查看明细和日记</small>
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
