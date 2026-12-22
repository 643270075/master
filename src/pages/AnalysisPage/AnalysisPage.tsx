import { useState } from 'react';
import { Link } from 'react-router-dom';
import { parseISO } from 'date-fns';
import { useJournal } from '@/lib/JournalProvider';
import {
  sources,
  stats,
  day,
  labels,
  closed,
  hasTradeProfit,
  tone,
  money,
  profitTotal,
  periods,
  periodStart,
  group,
  local,
  at,
  type Trade,
} from '@/lib/journal';
import { Empty, Metrics, Tabs, TradeRow } from '@/components/JournalUI';

function Breakdown({ rows }: { rows: Trade[] }) {
  const [mode, set] = useState(0);
  const buckets = new Map<string, Trade[]>();
  for (const t of rows) {
    const keys = [
      [t.strategy],
      [t.symbol],
      [t.emotions],
      labels(t),
      [local(at(t), 'i')],
      [sources[t.source || 'manual']],
    ][mode];
    for (const key of new Set(keys.length ? keys : ['未分类'])) {
      const name = key || '未分类';
      if (!buckets.has(name)) buckets.set(name, []);
      buckets.get(name).push(t);
    }
  }
  const data = [...buckets]
    .map(([key, items]) => ({ key, items, s: stats(items) }))
    .sort((a, b) =>
      mode === 4 ? Number(a.key) - Number(b.key) : b.s.sum - a.s.sum,
    );
  const max = Math.max(...data.map((x) => Math.abs(x.s.sum)), 1);
  return (
    <section className="panel stack">
      <h2>表现对比</h2>
      <Tabs
        items={['策略', '标的', '情绪', '标签', '星期', '来源']}
        label="对比维度"
        value={mode}
        change={set}
      />
      <small>
        {mode === 5
          ? '顶部选择「全部来源」可同时比较各来源。'
          : mode === 3
            ? '一笔交易可计入多个标签。'
            : ''}
        点开分组查看交易。
      </small>
      {data.map(({ key, items, s }) => (
        <details key={mode + key} className="breakdown">
          <summary>
            <div className="line">
              <strong>
                {mode === 4 && +key ? '周' + '一二三四五六日'[+key - 1] : key}
              </strong>
              <b className={tone(s.sum)}>{profitTotal(s)}</b>
            </div>
            <div className="bar">
              <i
                className={tone(s.sum)}
                style={{ width: (100 * Math.abs(s.sum)) / max + '%' }}
              />
            </div>
            <small>
              {items.length} 笔 · 胜率 {s.rate} · 盈亏比 {s.factor}
            </small>
          </summary>
          {items.map((t) => (
            <TradeRow t={t} key={t.id} />
          ))}
        </details>
      ))}
    </section>
  );
}
export default function AnalysisPage() {
  const { rows, date } = useJournal();
  const [period, set] = useState(3);
  const start = periodStart(period, parseISO(date));
  const list = rows.filter(
    (t) => closed(t) && day(t) >= start && day(t) <= date,
  );
  const s = stats(list);
  const months = group(list, (t) => day(t).slice(0, 7) || '时间未知').map(
    ([key, items]) => ({ key, ...stats(items) }),
  );
  const bins = [0, 0, 0, 0, 0, 0, 0];
  for (const { profit: p } of list.filter(hasTradeProfit))
    bins[
      p < -500
        ? 0
        : p < -100
          ? 1
          : p < 0
            ? 2
            : p === 0
              ? 3
              : p <= 100
                ? 4
                : p <= 500
                  ? 5
                  : 6
    ]++;
  return (
    <>
      <Tabs items={periods} label="统计周期" value={period} change={set} />
      {!list.length ? (
        <Empty title="所选周期暂无平仓交易">
          <Link className="textBtn" to="/trades">
            查看交易记录
          </Link>
        </Empty>
      ) : (
        <>
          <section
            className={
              'panel summary ' +
              (s.sum > 0 ? 'positive' : s.sum < 0 ? 'negative' : '')
            }
          >
            <div className="line">
              <small>
                {s.omitted ? '已统计盈亏 · USD' : '已实现盈亏 · USD'}
                {s.omitted > 0 && (
                  <>
                    <br />
                    {s.count} / {s.closedCount} 笔
                  </>
                )}
              </small>
              <small>
                {s.wins} 胜 · {s.losses} 负 · {s.count - s.wins - s.losses} 平
              </small>
            </div>
            <div className={'amount ' + tone(s.sum)}>{profitTotal(s)}</div>
            <Metrics s={s} />
            <details>
              <summary>统计口径</summary>
              <p className="hint">
                按本地平仓时间统计。胜率按有可用盈亏金额的平仓笔数计算，盈亏比为总盈利除以总亏损绝对值。仅盈利时显示
                ∞。持平会中断连胜或连亏。最大回撤按周期内累计已实现盈亏的峰值与随后低点计算。
              </p>
            </details>
          </section>
          <Breakdown rows={list} />
          <section className="panel stack">
            <h2>月度趋势</h2>
            <div className="trend">
              <small>月份</small>
              <small>胜率</small>
              <small>盈亏比</small>
              <small>净盈亏</small>
              {months.map((m) => (
                <div className="contents" key={m.key}>
                  <b>{m.key}</b>
                  <b>{m.rate}</b>
                  <b>{m.factor}</b>
                  <b className={tone(m.sum)}>{profitTotal(m)}</b>
                </div>
              ))}
            </div>
          </section>
          <section className="panel stack">
            <h2>单笔盈亏分布</h2>
            {[
              '小于 −500',
              '−500 至 −100（不含）',
              '−100 至 0（不含）',
              '持平',
              '0 以上至 100',
              '100 以上至 500',
              '大于 500',
            ].map((v, i) => (
              <div className="bin" key={v}>
                <small>{v}</small>
                <div className="bar">
                  <i
                    className={tone(i - 3)}
                    style={{
                      width: (100 * bins[i]) / Math.max(...bins, 1) + '%',
                    }}
                  />
                </div>
                <b>{bins[i]} 笔</b>
              </div>
            ))}
          </section>
          <section className="panel">
            <h2>回撤与连续盈亏</h2>
            {[
              ['最大回撤', money(-s.drawdown)],
              ['平均盈利', money(s.avgWin)],
              ['平均亏损', money(-s.avgLoss)],
              ['平均盈利 / 平均亏损', s.reward],
              ['单笔期望', s.count ? money(s.sum / s.count) : '—'],
              ['最长连胜 / 连亏', s.maxW + ' / ' + s.maxL],
            ].map(([k, v]) => (
              <div className="stat" key={k}>
                <small>{k}</small>
                <b>{s.count ? v : '—'}</b>
              </div>
            ))}
          </section>
          {s.best && s.worst && (
            <section className="panel">
              <h2>最佳单笔</h2>
              <TradeRow t={s.best} />
              <h2>最差单笔</h2>
              <TradeRow t={s.worst} />
            </section>
          )}
        </>
      )}
    </>
  );
}
