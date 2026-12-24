import { useState, useEffect, type PointerEvent } from 'react';
import { format, parseISO, endOfDay } from 'date-fns';
import { ChartCandlestick, RefreshCw, ZoomIn, ZoomOut } from 'lucide-react';
import { BitgetClient } from '@/lib/bitgetClient';
import { closed, hasBitgetCloseFill, type Trade } from '@/lib/journal';
import { tradeTimes } from '@/lib/tradeTimes';
import { useSync } from '@/lib/SyncProvider';
import {
  autoInterval,
  chartWindow,
  intervals,
  loadCandles,
  locate,
  minute,
  reviewStats,
  type Candle,
  type Interval,
  type QuoteSide,
} from '@/lib/tradeChart';
import './tradeChart.css';

const blue = '#65c0ff',
  green = '#4fd5a0',
  red = '#ff7488',
  gold = '#ffd188';
const fmt = (v: number, digits = 2) =>
  v.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: digits,
  });
const signed = (v: number, digits: number) =>
  (v > 0 ? '+' : '') + fmt(v || 0, digits);
const periods = Object.keys(intervals) as Interval[];
type Level = { label: string; value: number; color: string };

function CandlePlot({
  bars,
  step,
  entry,
  end,
  first,
  last,
  t,
  levels,
  digits,
  paged,
  closeOnly,
  closePriceKnown,
}: {
  paged: boolean;
  closeOnly: boolean;
  closePriceKnown: boolean;
  bars: Candle[];
  step: number;
  entry: number;
  end: number;
  first: number;
  last: number;
  t: Trade;
  levels: Level[];
  digits: number;
}) {
  const [selected, select] = useState<number>(null);
  const [zoom, setZoom] = useState(false);
  const done = closed(t);
  const active =
    selected ?? (last >= 0 ? last : first >= 0 ? first : bars.length - 1);
  const from = zoom ? Math.max(first - 9, 0) : 0;
  const to = zoom ? Math.min(last + 10, bars.length) : bars.length;
  const shown = bars.slice(from, to);
  const prices = levels.map((l) => l.value);
  const hi = Math.max(...shown.map((b) => b.high), ...prices),
    lo = Math.min(...shown.map((b) => b.low), ...prices);
  const span = hi - lo || Math.max(0.01, hi * 0.001);
  const y = (v: number) => 32 + (166 * (hi - v)) / span;
  const left = 12,
    right = 282;
  const unit = (right - left) / shown.length;
  const x = (i: number) => left + (i - from + 0.5) * unit;
  const markX = (i: number, ms: number) =>
    x(i) + ((ms - bars[i].time) / step - 0.5) * unit;
  const a = first >= 0 ? markX(first, entry) : null;
  const b = last >= 0 ? markX(last, end) : null;
  const shadeStart = entry < shown[0].time ? left : a;
  const shadeEnd = end >= shown[shown.length - 1].time + step ? right : b;
  const bar = bars[active];
  const tick = (v: number) =>
    Number(
      v.toFixed(Math.min(6, Math.max(0, Math.ceil(-Math.log10(span / 10))))),
    ).toString();
  const move = (i: number) => select(Math.min(to - 1, Math.max(from, i)));
  function inspect(e: PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    move(
      from +
        Math.floor(
          (((e.clientX - rect.left) * 350) / rect.width - left) / unit,
        ),
    );
  }
  function marker(
    px: number,
    price: number,
    label: string,
    color: string,
    above: boolean,
    dx: number,
  ) {
    const py = y(price);
    const tx = Math.max(14, Math.min(right - 10, px + dx));
    const ty = py + (above ? -22 : 22);
    return (
      <g data-marker={label}>
        <path
          d={`M${px} ${py} L${tx} ${ty}`}
          stroke={color}
          strokeWidth="1.5"
        />
        <circle
          cx={px}
          cy={py}
          r="4.5"
          stroke="#101722"
          strokeWidth="1.5"
          fill={color}
        />
        <rect
          x={tx - 10}
          y={ty - 10}
          width="20"
          height="20"
          rx="4"
          fill={color}
        />
        <text
          x={tx}
          y={ty + 4.5}
          fill="#08121e"
          textAnchor="middle"
          fontSize="13"
          fontWeight="700"
        >
          {label}
        </text>
      </g>
    );
  }
  const increasing = done && t.exitPrice >= t.entryPrice;
  const closeTogether = a != null && b != null && Math.abs(b - a) < 22;
  return (
    <>
      <div className="quoteReadout">
        <div className="line">
          <b>{format(bar.time, 'MM/dd HH:mm')}</b>
          <span>开 {fmt(bar.open, digits)}</span>
          <span>高 {fmt(bar.high, digits)}</span>
        </div>
        <div className="line">
          <span className="quoteHint">滑动查看</span>
          <span>低 {fmt(bar.low, digits)}</span>
          <span style={{ color: bar.close >= bar.open ? green : red }}>
            收 {fmt(bar.close, digits)}
          </span>
        </div>
      </div>
      <svg
        viewBox="0 0 350 251"
        className="pricePlot"
        tabIndex={0}
        role="slider"
        aria-label="逐根查看行情"
        aria-valuemin={from}
        aria-valuemax={to - 1}
        aria-valuenow={active}
        aria-valuetext={
          format(bar.time, 'MM/dd HH:mm') + ' 收盘 ' + fmt(bar.close, digits)
        }
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            move(active + (e.key === 'ArrowLeft' ? -1 : 1));
          }
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          inspect(e);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) inspect(e);
        }}
      >
        {[0, 1, 2, 3, 4].map((i) => {
          const val = hi - (span * i) / 4,
            py = y(val);
          return (
            <g key={i}>
              <path d={`M${left} ${py} H${right}`} stroke="#263445" />
              <text
                x="345"
                y={py + 4}
                textAnchor="end"
                fill="#a5b6ca"
                fontSize="11"
              >
                {tick(val)}
              </text>
            </g>
          );
        })}
        {!closeOnly && shadeStart != null && shadeEnd != null && (
          <rect
            x={shadeStart}
            y="8"
            width={Math.max(3, shadeEnd - shadeStart)}
            height="216"
            fill={blue}
            opacity=".12"
          />
        )}
        {shown.map((v, i) => {
          const cx = x(i + from),
            color = v.close >= v.open ? green : red,
            w = Math.min(10, unit * 0.68);
          return (
            <g key={v.time} data-candle={v.time}>
              {i > 0 && v.time - shown[i - 1].time > step && (
                <path
                  d={`M${cx - unit / 2} 10 V223`}
                  stroke="#758496"
                  strokeDasharray="2 4"
                />
              )}
              <path d={`M${cx} ${y(v.high)} V${y(v.low)}`} stroke={color} />
              <rect
                x={cx - w / 2}
                width={w}
                y={y(Math.max(v.open, v.close))}
                height={Math.max(1, Math.abs(y(v.open) - y(v.close)))}
                fill={color}
              />
            </g>
          );
        })}
        {levels.map((l) => (
          <path
            key={l.label}
            d={`M${left} ${y(l.value)} H${right}`}
            stroke={l.color}
            strokeDasharray="5 4"
            strokeWidth="1.3"
          />
        ))}
        <path
          d={`M${x(active)} 9 V222`}
          stroke="#d6e2ee"
          opacity=".65"
          strokeDasharray="2 3"
        />
        {a != null &&
          marker(
            a,
            t.entryPrice,
            '入',
            blue,
            !increasing,
            closeTogether ? -14 : 0,
          )}
        {done &&
          b != null &&
          (!closeOnly || closePriceKnown ? (
            marker(
              b,
              t.exitPrice,
              '出',
              gold,
              increasing,
              closeTogether ? 14 : 0,
            )
          ) : (
            <g data-marker="平仓时刻">
              <path d={`M${b} 25 V222`} stroke={gold} strokeDasharray="4 4" />
              <text
                x={Math.min(right - 45, b + 3)}
                y={20}
                fill={gold}
                fontSize={11}
              >
                平仓时刻
              </text>
            </g>
          ))}
        {[0, 1].map((i) => (
          <text
            key={i}
            x={i ? 345 : left}
            y={244}
            fill="#a5b6ca"
            fontSize="12"
            textAnchor={i ? 'end' : 'start'}
          >
            {format(shown[i ? shown.length - 1 : 0].time, 'MM/dd HH:mm')}
          </text>
        ))}
      </svg>
      {!paged && (
        <div className="chartTools">
          {!closeOnly && (
            <button
              type="button"
              disabled={first < 0}
              onClick={() => move(first)}
            >
              定位入场
            </button>
          )}
          {done && (
            <button
              type="button"
              disabled={last < 0}
              onClick={() => move(last)}
            >
              定位平仓
            </button>
          )}
          {!closeOnly && (
            <button
              type="button"
              disabled={
                first < 0 ||
                last < first ||
                (!zoom && first <= 9 && last >= bars.length - 10)
              }
              aria-pressed={zoom}
              onClick={() => {
                select(null);
                setZoom(!zoom);
              }}
            >
              {zoom ? <ZoomOut /> : <ZoomIn />}
              {zoom ? '全景' : '放大'}
            </button>
          )}
        </div>
      )}
    </>
  );
}

export default function TradeChart({ t }: { t: Trade }) {
  const { orderTimes } = useSync();
  const done = closed(t);
  const market = t.source === 'bitget';
  const [now, refresh] = useState(Date.now);
  const { entry, exit, elapsed } = tradeTimes(t, orderTimes || {}, now);
  const closeOnly =
    market && done && (!entry.known || !exit.known || entry.time > exit.time);
  const digits = t.entryPrice >= 1000 ? 2 : t.entryPrice >= 10 ? 4 : 6;
  const exitDay =
    closeOnly && !exit.known && exit.day ? parseISO(exit.day) : undefined;
  const start = closeOnly ? (exitDay ? +exitDay : exit.time) : entry.time;
  const end = exitDay
    ? Math.min(now, +endOfDay(exitDay))
    : done
      ? exit.time
      : now;
  const span = end - start;
  const [choice, choose] = useState<Interval>();
  const [page, setPage] = useState<number>();
  const interval = choice ?? autoInterval(span);
  const [quote, setSide] = useState<QuoteSide>();
  const side = quote ?? (t.direction === 'long' ? 'sell' : 'buy');
  const ready =
    market && !!interval && Number.isFinite(span) && span >= 0 && end <= now;
  const { count, index } = ready
    ? chartWindow(interval, start, end, page ?? (done ? 0 : Infinity))
    : { count: 1, index: 0 };
  const paged = count > 1;
  const key = JSON.stringify([
    t.symbol,
    start,
    end,
    interval,
    side,
    now,
    index,
  ]);
  const [result, setResult] = useState<{
    key: string;
    bars: Candle[];
    error?: string;
  }>();
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const { signal } = controller;
    const client = new BitgetClient();
    loadCandles(
      (q) => client.getCandles(q, signal),
      { symbol: t.symbol, interval, side },
      start,
      end,
      now,
      index,
    )
      .then((bars) => {
        if (!signal.aborted)
          setResult({
            key,
            bars,
            error: bars.length ? '' : '该时段没有返回 K 线，可切换周期或报价。',
          });
      })
      .catch((error) => {
        if (!signal.aborted)
          setResult({
            key,
            bars: [],
            error: /未配置/.test(error.message)
              ? '在设置中配置 Bitget 后可读取行情。'
              : 'K 线读取失败，请检查网络和 Bitget 行情权限。',
          });
      });
    return () => controller.abort();
  }, [ready, key, interval, t.symbol, side, start, end, now, index]);
  const data = result?.key === key ? result : null;
  const bars = data?.bars || [];
  const { first, last, excursion, before } = closeOnly
    ? {
        first: -1,
        last: locate(bars, exit.time, intervals[interval || '1m'] * minute),
        excursion: undefined,
        before: undefined,
      }
    : reviewStats(
        bars,
        interval || '1m',
        entry.time,
        end,
        t.entryPrice,
        t.direction === 'short',
      );
  const tp = closeOnly ? undefined : t.bitget?.takeProfit,
    sl = closeOnly ? undefined : t.bitget?.stopLoss;
  const closePriceKnown = hasBitgetCloseFill(t);
  const levels: Level[] = closeOnly
    ? []
    : [{ label: '入场', value: t.entryPrice, color: blue }];
  if (done && (!closeOnly || closePriceKnown))
    levels.push({ label: '平仓', value: t.exitPrice, color: gold });
  if (tp > 0) levels.push({ label: '止盈', value: tp, color: green });
  if (sl > 0) levels.push({ label: '止损', value: sl, color: red });
  const points =
    (t.exitPrice - t.entryPrice) * (t.direction === 'short' ? -1 : 1);
  const risk = (t.entryPrice - sl) * (t.direction === 'short' ? -1 : 1);
  const approximate = entry.approximate || (done && exit.approximate);
  const message = !market
    ? '该来源暂无 K 线，以下为记录价格。'
    : closeOnly && !exit.day
      ? '没有平仓时间或日期，暂无法定位行情。'
      : !closeOnly && (!entry.known || (done && !exit.known))
        ? '待补齐交易时刻后显示 K 线。仅有日期时无法定位。'
        : !ready
          ? '交易时间超出图表范围。'
          : !data
            ? '正在读取 Bitget 行情…'
            : data.error;
  return (
    <section className="reviewChart" aria-label="交易图表">
      <div className="line chartHeading">
        <h2>
          <ChartCandlestick />
          交易图表
        </h2>
        {market && (
          <div className="line">
            <span>{t.symbol} · Bitget</span>
            {ready && (
              <button
                type="button"
                aria-label="刷新行情"
                onClick={() => {
                  if (!done) setPage(undefined);
                  refresh(Date.now());
                }}
              >
                <RefreshCw />
              </button>
            )}
          </div>
        )}
      </div>
      {ready && (
        <div className="chartPeriods">
          {periods.map((i) => (
            <button
              type="button"
              key={i}
              aria-pressed={interval === i}
              onClick={() => {
                if (i === interval) return;
                setPage(undefined);
                choose(i);
                if (!done) refresh(Date.now());
              }}
            >
              {i}
            </button>
          ))}
          <button
            type="button"
            className="quoteSwitch"
            aria-label="切换买卖报价"
            onClick={() => setSide(side === 'buy' ? 'sell' : 'buy')}
          >
            {side === 'buy' ? '买价' : '卖价'} ⇄
          </button>
        </div>
      )}
      {paged && (
        <div className="chartPages" role="group" aria-label="分段查看持仓行情">
          <button
            type="button"
            disabled={index === 0}
            onClick={() => setPage(0)}
          >
            {closeOnly ? '首段' : '入场'}
          </button>
          <button
            type="button"
            disabled={index === 0}
            onClick={() => setPage(index - 1)}
          >
            上一段
          </button>
          <span>
            {index + 1} / {count}
          </span>
          <button
            type="button"
            disabled={index === count - 1}
            onClick={() => setPage(index + 1)}
          >
            下一段
          </button>
          <button
            type="button"
            disabled={done && index === count - 1}
            onClick={() => {
              if (!done) refresh(Date.now());
              setPage(done ? count - 1 : undefined);
            }}
          >
            {exitDay ? '末段' : done ? '平仓' : '最新'}
          </button>
        </div>
      )}
      {message ? (
        <div className="chartMessage" role="status">
          {message}
        </div>
      ) : (
        <CandlePlot
          key={key}
          {...{
            digits,
            paged,
            first,
            last,
            closeOnly,
            closePriceKnown,
            bars,
            levels,
            entry: entry.time,
            end,
            t,
            step: intervals[interval] * minute,
          }}
        />
      )}
      {levels.length > 0 && (
        <div className="priceLegend">
          {levels.map((l) => (
            <div key={l.label} style={{ color: l.color }}>
              <span>{l.label}</span>
              <b>{fmt(l.value, digits)}</b>
              {l.label === '入场' && entry.known && (
                <span className="legendTime">{entry.short}</span>
              )}
              {l.label === '平仓' && exit.known && (
                <span className="legendTime">{exit.short}</span>
              )}
            </div>
          ))}
        </div>
      )}
      {!closeOnly && (
        <div className="chartFacts">
          <div>
            <span>{done ? '持仓时长' : '持仓至 ' + format(now, 'HH:mm')}</span>
            <b>{elapsed}</b>
          </div>
          <div>
            <span>盈亏点数</span>
            <b
              style={{
                color:
                  done && points !== 0 ? (points > 0 ? green : red) : undefined,
              }}
            >
              {done ? signed(points, digits) + ' 点' : '持仓中'}
            </b>
          </div>
          {excursion && (
            <div>
              <span>最大浮盈 / 浮亏 · 点（按 K 线估算）</span>
              <b>
                {signed(excursion.mfe, digits)} /{' '}
                {signed(-excursion.mae, digits)}
              </b>
            </div>
          )}
          {before && (
            <div>
              <span>入场前 60 分钟</span>
              <b>{signed(before.change, digits)} 点</b>
              {before.position != null && (
                <span>
                  {before.position > 100
                    ? '入场高于区间'
                    : before.position < 0
                      ? '入场低于区间'
                      : '入场位于区间 ' + before.position + '%'}
                </span>
              )}
            </div>
          )}
          {done && sl > 0 && risk > 0 && (
            <div>
              <span>盈亏倍数 · 按止损</span>
              <b>{(points / risk).toFixed(2)} R</b>
            </div>
          )}
          {done &&
            sl > 0 &&
            risk > 0 &&
            tp > 0 &&
            (tp - t.entryPrice) * (t.direction === 'short' ? -1 : 1) > 0 && (
              <div>
                <span>目标盈亏比</span>
                <b>{(Math.abs(tp - t.entryPrice) / risk).toFixed(2)} : 1</b>
              </div>
            )}
          {t.strategy && (
            <div>
              <span>策略</span>
              <b>{t.strategy}</b>
            </div>
          )}
        </div>
      )}
      <div className="chartNotes">
        {closeOnly && (
          <p>
            {exitDay
              ? '仅有平仓日期，显示当天附近行情。'
              : '显示平仓前后行情。'}
            当前时间数据无法定位完整的持仓区间。
          </p>
        )}
        {closeOnly && exit.known && exit.approximate && (
          <p>平仓时刻按历史委托的时间区间估算。</p>
        )}
        {ready && interval === '5m' && (
          <p>5 分钟 K 线由 Bitget 1 分钟行情合成。</p>
        )}
        {!closeOnly &&
          t.tags?.some(
            (tag) => tag.startsWith('bitget-entry-') && tag.includes('+'),
          ) && <p>分批开仓按首笔时间、加权入场价标记。</p>}
        {!closeOnly && approximate && entry.known && (
          <p>标“约”的时刻为估算值，进出位置可能有偏差。</p>
        )}
        {!closeOnly && bars.length > 0 && (
          <p>
            {paged
              ? '当前只显示部分持仓行情，切换到较大周期可查看全程。'
              : first < 0 || last < 0
                ? '部分时刻缺少 K 线，仅标出有对应行情的位置。'
                : !excursion
                  ? '持仓区间有行情缺口，未估算浮盈浮亏。'
                  : '阴影为持仓区间。浮盈浮亏按整根 K 线估算，可能包含入场前或平仓后的波动。'}
          </p>
        )}
        {(tp > 0 || sl > 0) && (
          <p>
            止盈止损取自{done ? '开仓委托' : '持仓快照'}，可能与最终设置不同。
          </p>
        )}
      </div>
    </section>
  );
}
