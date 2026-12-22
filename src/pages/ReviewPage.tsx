import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { format, parseISO, addDays } from 'date-fns';
import { Check, ChevronLeft, ChevronRight, NotebookPen } from 'lucide-react';
import { toast } from 'sonner';
import { getStoredValue, setStoredValue } from '@/lib/storage';
import { useJournal } from '@/lib/JournalProvider';
import {
  stats,
  day,
  calendarDay,
  pending,
  tone,
  profitTotal,
  local,
} from '@/lib/journal';
import { Empty, TradeRow, Tabs } from '@/components/JournalUI';

export const diaryKey = 'journal.daily.v2';
export type Diary = Record<string, string[]>;
const prompts = [
  '今天做对了什么？',
  '哪些操作偏离了计划？',
  '下一次只改一件事，会是什么？',
];

function Note({ date }: { date: string }) {
  const [entries, update] = useState<Diary>(null);
  const [failed, fail] = useState(false);
  const [saving, save] = useState(false);
  const key = diaryKey + '.draft.' + date;
  const [fields, set] = useState<string[]>(null);
  useEffect(() => {
    let alive = true;
    getStoredValue(diaryKey)
      .then((raw) => {
        if (!alive) return;
        const data = JSON.parse(raw || '{}');
        const draft = sessionStorage.getItem(key);
        update(data);
        set(draft ? JSON.parse(draft) : data[date] || ['', '', '']);
      })
      .catch(() => fail(true));
    return () => {
      alive = false;
    };
  }, [date]);
  async function persist() {
    save(true);
    const next = { ...entries, [date]: fields };
    if (!fields.some((v) => v.trim())) delete next[date];
    try {
      await setStoredValue(diaryKey, JSON.stringify(next));
      update(next);
      sessionStorage.removeItem(key);
      toast.success('日记已保存');
    } catch {
      toast.error('日记保存失败，请重试');
    } finally {
      save(false);
    }
  }
  if (failed) return <Empty title="日记读取失败，原有内容已保留" />;
  if (!fields) return <small>读取日记中…</small>;
  const dirty =
    JSON.stringify(fields) !== JSON.stringify(entries[date] || ['', '', '']);
  return (
    <section className="panel stack dailyNote">
      <div className="line">
        <h2>
          <NotebookPen />
          每日总结
        </h2>
        <small>
          {dirty ? '草稿 · 未保存' : entries[date] ? '已保存' : '所有来源共用'}
        </small>
      </div>
      {prompts.map((prompt, i) => (
        <label key={prompt}>
          {prompt}
          <textarea
            rows={2}
            placeholder="写几句话…"
            value={fields[i]}
            disabled={saving}
            onChange={(e) => {
              const next = fields.map((v, j) => (i === j ? e.target.value : v));
              set(next);
              try {
                sessionStorage.setItem(key, JSON.stringify(next));
              } catch {
                toast.error('草稿暂存失败，请及时保存');
              }
            }}
          />
        </label>
      ))}
      <button
        className="primaryBtn"
        onClick={persist}
        disabled={!dirty || saving}
      >
        <Check />
        {saving ? '保存中' : '保存日记'}
      </button>
      <details>
        <summary>历史日记 · {Object.keys(entries).length} 天</summary>
        {Object.keys(entries)
          .sort()
          .reverse()
          .map((k) => (
            <Link className="stat" to={'/review?date=' + k} key={k}>
              <b>{k}</b>
              <span className="truncate">
                {entries[k].find((v) => v.trim())}
              </span>
              <ChevronRight />
            </Link>
          ))}
      </details>
    </section>
  );
}

export default function ReviewPage() {
  const { rows, date: today } = useJournal();
  const [p, set] = useSearchParams();
  const date = local(p.get('date')) || today;
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [date]);
  const waiting = p.get('tab') === 'pending';
  const queue = rows.filter(pending);
  const calendar = p.get('calendar') === '1';
  const list = rows.filter((t) =>
    calendar ? calendarDay(t) === date && day(t) <= today : day(t) === date,
  );
  const merged = calendar && list.some((t) => day(t) !== date);
  const s = stats(list);
  const move = (n: number) =>
    set(
      { date: n ? format(addDays(parseISO(date), n), 'yyyy-MM-dd') : today },
      { replace: true },
    );
  return (
    <>
      <Tabs
        label="复盘方式"
        items={['每日复盘', '待复盘 · ' + queue.length]}
        value={+waiting}
        change={(i) =>
          set(
            {
              date,
              tab: i ? 'pending' : 'daily',
              ...(calendar ? { calendar: '1' } : {}),
            },
            { replace: true },
          )
        }
      />
      {waiting ? (
        <section className="panel stack">
          <h2>补写出场与反思</h2>
          <small>
            已平仓且尚未填写出场笔记的交易。点一笔直接填写，保存后自动移出。
          </small>
          <div>
            {queue.length ? (
              queue.map((t) => <TradeRow key={t.id} t={t} review />)
            ) : (
              <Empty title="当前没有待复盘的交易" />
            )}
          </div>
        </section>
      ) : (
        <>
          <section className="panel">
            <div className="line dayPicker">
              <button
                className="iconBtn"
                aria-label="前一天"
                onClick={() => move(-1)}
              >
                <ChevronLeft />
              </button>
              <input
                aria-label="复盘日期"
                type="date"
                value={date}
                onChange={(e) =>
                  e.target.value &&
                  set({ date: e.target.value }, { replace: true })
                }
              />
              <button
                className="iconBtn"
                aria-label="后一天"
                onClick={() => move(1)}
              >
                <ChevronRight />
              </button>
              <button className="textBtn" onClick={() => move(0)}>
                今天
              </button>
            </div>
            <div className="stat">
              <small>
                {merged ? '合计平仓' : '当日平仓'} {s.closedCount} 笔 · 胜率{' '}
                {s.rate}
                {s.omitted > 0 && (
                  <>
                    <br />
                    盈亏已统计 {s.count} 笔
                  </>
                )}
              </small>
              <b className={tone(s.sum)}>{profitTotal(s)}</b>
            </div>
            {merged && <small>含周末同步单，列表显示实际成交时间。</small>}
            {list.length ? (
              list.map((t) => <TradeRow key={t.id} t={t} />)
            ) : (
              <p className="hint">这一天没有交易，也可以写日记。</p>
            )}
          </section>
          <Note key={date} date={date} />
        </>
      )}
    </>
  );
}
