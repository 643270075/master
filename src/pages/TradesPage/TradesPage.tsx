import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { SlidersHorizontal, Search, X } from 'lucide-react';
import { useTimeLookup } from '@/lib/SyncProvider';
import { useJournal } from '@/lib/JournalProvider';
import { useTradeSourceView } from '@/lib/tradeSource';
import {
  closed,
  bitgetOrderId,
  day,
  calendarDay,
  pending,
  stats,
  group,
  money,
  tone,
  labels,
  local,
} from '@/lib/journal';
import { TradeRow, Empty, Tabs } from '@/components/JournalUI';

export default function TradesPage() {
  const { rows, date: today } = useJournal();
  const { sourceView, setSourceView } = useTradeSourceView();
  const [params, set] = useSearchParams();
  const get = (k: string) => params.get(k) || '';
  const calendar = get('calendar') === '1';
  const groupDay = calendar ? calendarDay : day;
  const [open, show] = useState(false);
  const limit = Number(get('limit')) || 30;
  function update(k: string, v: string) {
    const p = new URLSearchParams(params);
    if (k !== 'limit') p.delete('limit');
    if (k === 'from' || k === 'to') p.delete('date');
    if (v) p.set(k, v);
    else p.delete(k);
    set(p, { replace: true });
  }
  const start = get('from') || get('date'),
    end = get('to') || get('date');
  const results = rows.filter((t) => {
    const needle = get('q').trim().toLowerCase();
    if (
      needle &&
      ![
        t.symbol,
        bitgetOrderId(t, 'entry'),
        bitgetOrderId(t, 'exit'),
        t.strategy,
        t.emotions,
        t.setupNotes,
        t.exitNotes,
        ...labels(t),
      ]
        .join(' ')
        .toLowerCase()
        .includes(needle)
    )
      return false;
    if (get('direction') && t.direction !== get('direction')) return false;
    if (get('strategy') && (t.strategy || '未分类') !== get('strategy'))
      return false;
    if (calendar && day(t) > today) return false;
    const date = groupDay(t);
    if ((start && date < start) || (end && (!date || date > end))) return false;
    if (
      get('result') &&
      (!closed(t) || Math.sign(t.profit) !== Number(get('result')))
    )
      return false;
    return (
      !get('status') ||
      (get('status') === 'pending' ? pending(t) : t.status === get('status'))
    );
  });
  const visible = results.slice(0, limit);
  // 快速滑过时不逐笔补查，停下后只处理屏幕附近的记录。
  const [inView, setInView] = useState<Set<string>>(null);
  const listKey = JSON.stringify(visible.map((t) => t.id));
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return;
    const ids = new Set<string>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = entry.target.getAttribute('data-time-id');
        if (entry.isIntersecting) ids.add(id);
        else ids.delete(id);
      }
      setInView(new Set(ids));
    });
    document
      .querySelectorAll('[data-time-id]')
      .forEach((row) => observer.observe(row));
    return () => observer.disconnect();
  }, [listKey]);
  const checking = useTimeLookup(
    inView ? visible.filter((t) => inView.has(t.id)) : visible,
  );
  const types = ['', 'open', 'closed', 'pending'];
  const s = stats(results);
  const active = [
    start,
    end,
    get('strategy'),
    get('result'),
    get('direction'),
  ].filter(Boolean).length;
  const reset = () => {
    set({}, { replace: true });
    show(false);
  };
  return (
    <>
      <section className="panel stack">
        <div className="line">
          <label className="search grow">
            <Search />
            <input
              type="search"
              aria-label="搜索交易"
              placeholder="标的、单号或笔记"
              value={get('q')}
              onChange={(e) => update('q', e.target.value)}
            />
          </label>
          <button
            className="secondaryBtn"
            aria-expanded={open}
            onClick={() => show(!open)}
          >
            <SlidersHorizontal />
            筛选{active || ''}
          </button>
        </div>
        <Tabs
          items={['全部', '持仓中', '已平仓', '待复盘']}
          value={types.indexOf(get('status'))}
          change={(i) => update('status', types[i])}
          label="状态"
        />
        {open && (
          <div className="stack">
            <div className="pair">
              <label>
                开始日期
                <input
                  type="date"
                  value={start}
                  onChange={(e) => update('from', e.target.value)}
                />
              </label>
              <label>
                结束日期
                <input
                  type="date"
                  value={end}
                  onChange={(e) => update('to', e.target.value)}
                />
              </label>
            </div>
            {start && end && start > end && (
              <p role="alert" className="loss">
                开始日期不能晚于结束日期
              </p>
            )}
            <div className="pair">
              <label>
                方向
                <select
                  value={get('direction')}
                  onChange={(e) => update('direction', e.target.value)}
                >
                  <option value="">全部方向</option>
                  <option value="long">做多</option>
                  <option value="short">做空</option>
                </select>
              </label>
              <label>
                盈亏
                <select
                  value={get('result')}
                  onChange={(e) => update('result', e.target.value)}
                >
                  <option value="">盈亏不限</option>
                  <option value="1">盈利</option>
                  <option value="-1">亏损</option>
                  <option value="0">持平</option>
                </select>
              </label>
            </div>
            <label>
              策略
              <select
                value={get('strategy')}
                onChange={(e) => update('strategy', e.target.value)}
              >
                <option value="">全部策略</option>
                {[
                  ...new Set([
                    ...rows.map((t) => t.strategy || '未分类'),
                    get('strategy'),
                  ]),
                ]
                  .filter(Boolean)
                  .map((k) => (
                    <option key={k}>{k}</option>
                  ))}
              </select>
            </label>
            <div className="pair">
              <button className="secondaryBtn" onClick={reset}>
                重置
              </button>
              <button className="primaryBtn" onClick={() => show(false)}>
                查看 {results.length} 笔
              </button>
            </div>
          </div>
        )}
        {calendar && <small>按交易日历分组，周末同步单计入周五。</small>}
        {!open && (active > 0 || calendar) && (
          <button className="textBtn" onClick={reset}>
            {start || end
              ? (start || '最早') + ' 至 ' + (end || '今天')
              : '已筛选'}{' '}
            · 清空条件
            <X />
          </button>
        )}
        <div className="line">
          <small>
            共 {results.length} 笔 · 已平仓 {s.count} 笔
          </small>
          <b className={tone(s.sum)}>
            {s.estimates ? '≈ ' : ''}
            {money(s.sum)}
          </b>
        </div>
        {s.estimates > 0 && (
          <small>
            含 {s.estimates} 笔未完全核对的盈亏。
            <Link className="text-primary" to="/sync?source=bitget">
              查看同步与核对
            </Link>
          </small>
        )}
      </section>
      {group(visible, (t) => groupDay(t) || '时间未知').map(([k, items]) => (
        <section className="panel" key={k}>
          <div className="line groupTitle">
            <h2>{local(k, 'yyyy年M月d日') || k}</h2>
            {k !== '时间未知' && (
              <Link
                className="textBtn"
                to={'/review?date=' + k + (calendar ? '&calendar=1' : '')}
              >
                当日复盘
              </Link>
            )}
          </div>
          {items.map((t) => (
            <TradeRow
              key={t.id}
              t={t}
              grouped={!calendar}
              showTimes
              checking={checking === t.id}
            />
          ))}
        </section>
      ))}
      {results.length > limit && (
        <button
          className="secondaryBtn"
          onClick={() => update('limit', String(limit + 30))}
        >
          加载更多 · 剩余 {results.length - limit} 笔
        </button>
      )}
      {!results.length && (
        <Empty title="没有符合条件的交易">
          {(params.toString() || sourceView !== 'all') && (
            <button
              className="textBtn"
              onClick={() => {
                reset();
                setSourceView('all');
              }}
            >
              显示全部交易
            </button>
          )}
          <Link className="primaryBtn" to="/trades/new">
            记一笔
          </Link>
        </Empty>
      )}
    </>
  );
}
