import { useEffect, useRef, useState } from 'react';
import {
  Shuffle,
  Check,
  History,
  ChevronRight,
  CalendarDays,
  SlidersHorizontal,
  RotateCcw,
} from 'lucide-react';
import { toast } from 'sonner';
import { useJournal } from '@/lib/JournalProvider';
import { money, tone } from '@/lib/journal';
import { getStoredValue, setStoredValue } from '@/lib/storage';
import { Curve } from '@/components/Curve';
import { Tabs } from '@/components/JournalUI';
import {
  replayKey,
  readReplay,
  recordResult,
  replayStats,
  nextRound,
  drawDate,
  roundLength,
  contract,
  weekday,
  validDate,
  parseAmount,
  replayCsv,
  importReplayCsv,
  type Replay,
  type Result,
} from '@/lib/replay';
import './replay.css';

function EntryForm({
  date,
  existing,
  save,
  remove,
}: {
  date: string;
  existing?: Result;
  save: (entry: Result) => void;
  remove: () => void;
}) {
  const [amount, setAmount] = useState(
    existing ? String(Math.abs(existing.pl)) : '',
  );
  const [note, setNote] = useState(existing?.note || '');
  const [negative, setNegative] = useState((existing?.pl ?? 0) < 0);
  const value = parseAmount((negative ? '-' : '') + amount);
  const changed =
    !existing || value !== existing.pl || note.trim() !== existing.note;
  const input = useRef<HTMLInputElement>(null);
  return (
    <form
      className="replayEntry"
      onSubmit={(e) => {
        e.preventDefault();
        if (value === null || !changed) return;
        input.current?.blur();
        save({ date, pl: value, note: note.trim() });
      }}
    >
      <div className="line">
        <label htmlFor="replayAmount">当日盈亏 · USD</label>
        <div className="polarity">
          {['盈利', '亏损'].map((label, i) => (
            <button
              type="button"
              key={label}
              aria-pressed={negative === !!i}
              onClick={() => {
                setNegative(i === 1);
                input.current?.focus();
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className={'replayAmount ' + tone(value || 0)}>
        <span>{negative ? '−$' : '$'}</span>
        <input
          id="replayAmount"
          ref={input}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          value={amount}
          onFocus={(e) => {
            if (existing && !changed) e.target.select();
          }}
          onChange={(e) => {
            const raw = e.target.value
              .trim()
              .replace(/^−/, '-')
              .replace(/[,。]/g, '.');
            if (/^[+-]/.test(raw)) setNegative(raw[0] === '-');
            setAmount(raw.replace(/^[+-]/, ''));
          }}
        />
      </div>
      {amount && value === null && (
        <small role="alert">请输入有效金额，最多两位小数</small>
      )}
      <div className="replayQuick">
        {[0, 500, 1000, 2000].map((n) => (
          <button
            type="button"
            key={n}
            onClick={() => {
              if (!n) setNegative(false);
              setAmount(String(n));
            }}
          >
            {n === 0 ? '持平' : (negative ? '−' : '+') + n}
          </button>
        ))}
      </div>
      <details open={!!existing?.note}>
        <summary>训练备注（选填）</summary>
        <textarea
          aria-label="训练备注"
          rows={2}
          placeholder="今天的执行有什么值得记住？"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </details>
      <div className="line">
        {existing && (
          <button className="textBtn delete" type="button" onClick={remove}>
            删除
          </button>
        )}
        <button
          className="primaryBtn grow"
          type="submit"
          disabled={value === null || !changed}
        >
          <Check />
          {existing ? (changed ? '更新当天盈亏' : '已保存') : '保存回放'}
        </button>
      </div>
    </form>
  );
}

function Log({
  entries,
  select,
}: {
  entries: Result[];
  select?: (date: string) => void;
}) {
  return (
    <>
      {entries
        .map((e, i) => {
          const row = (
            <>
              <span className="grow">
                第 {i + 1} 天 · {e.date}
                {e.note && <small>{e.note}</small>}
              </span>
              <b className={tone(e.pl)}>{money(e.pl)}</b>
            </>
          );
          return select ? (
            <button
              className="stat replayRow"
              key={e.date}
              onClick={() => select(e.date)}
            >
              {row}
              <ChevronRight />
            </button>
          ) : (
            <div className="stat replayRow" key={e.date}>
              {row}
            </div>
          );
        })
        .reverse()}
    </>
  );
}

function Training({
  data,
  today,
  commit,
}: {
  data: Replay;
  today: string;
  commit: (next: Replay, message?: string) => Promise<boolean>;
}) {
  const [tab, setTab] = useState(0);
  const [selected, select] = useState<string | null>(null);
  const [backup, setBackup] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const { entries, history, target, balance, pending } = data;
  const date = selected || pending || today;
  const active = entries.find((e) => e.date === date);
  const completed = entries.length === roundLength;
  const stats = replayStats(entries);
  const total = [...history, data].flatMap((r) => r.entries);
  const overall = replayStats(total);
  const round = history.length + 1;
  const go = (key: string | null) => {
    select(key);
    setTab(0);
    window.scrollTo(0, 0);
  };
  async function draw() {
    const pick = drawDate(data, today);
    if (!pick)
      return toast.error('这个范围内已没有新日期，请在训练设置中扩大范围');
    if (await commit({ ...data, pending: pick })) go(null);
  }
  async function archive() {
    if (
      !confirm(
        '将本轮 ' +
          entries.length +
          ' 天记录归档，开始第 ' +
          (round + 1) +
          ' 轮？',
      )
    )
      return;
    if (await commit(nextRound(data), '本轮已归档')) go(null);
  }
  async function importFile(f: File) {
    try {
      if (f.size > 3000000) throw Error('文件过大，请选择原网页导出的 CSV');
      const incoming = importReplayCsv(await f.text(), today);
      const n = incoming.history.length + 1;
      if (!confirm('导入 ' + n + ' 轮回放，最后一轮作为当前轮次？')) return;
      if (
        await commit(
          { ...incoming, range: data.range, target },
          '回放记录已导入',
        )
      )
        go(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '文件读取失败');
    }
  }
  function exportFile() {
    const csv = replayCsv(data);
    const f = new File([csv], 'NQ回放_' + today + '.csv', { type: 'text/csv' });
    try {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(f);
      a.download = f.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch {
      setBackup(csv);
    }
  }
  async function copyBackup() {
    const csv = replayCsv(data);
    try {
      await navigator.clipboard.writeText(csv);
      toast.success('已复制全部回放 CSV');
    } catch {
      setBackup(csv);
    }
  }
  return (
    <div className="stack replay">
      <Tabs
        label="回放训练"
        items={['本轮训练', '历次成绩', '训练设置']}
        value={tab}
        change={(i) => {
          setTab(i);
          setBackup('');
        }}
      />
      {!tab && (
        <>
          <section className="panel replayTask">
            <div className="line">
              <h2>
                <RotateCcw />
                NQ · 第 {round} 轮
              </h2>
              <small>
                {entries.length} / {roundLength} 天
              </small>
            </div>
            <div className="replaySteps" aria-hidden="true">
              {Array.from({ length: roundLength }, (_, i) => (
                <i
                  key={i}
                  className={entries[i] ? tone(entries[i].pl) || 'even' : ''}
                />
              ))}
            </div>
            {completed && (
              <div className="stack">
                <div className="line">
                  <span>本轮已完成</span>
                  <b className={tone(stats.net)}>{money(stats.net)}</b>
                </div>
                <button className="primaryBtn" onClick={archive}>
                  归档并开启第 {round + 1} 轮
                </button>
              </div>
            )}
            {(!completed || active) && (
              <>
                <div className="line">
                  <label className="replayDate">
                    <CalendarDays />
                    {date === today ? '今天' : date} · {weekday(date)}
                    <input
                      aria-label="回放日期"
                      type="date"
                      max={today}
                      value={date}
                      onChange={(e) => {
                        const key = e.target.value;
                        if (validDate(key) && key <= today) go(key);
                      }}
                    />
                  </label>
                  <div className="line">
                    {date !== today && (
                      <button className="textBtn" onClick={() => go(today)}>
                        今天
                      </button>
                    )}
                    {!completed && (
                      <button className="textBtn" onClick={draw}>
                        <Shuffle />
                        {date === pending ? '重抽' : '随机抽日'}
                      </button>
                    )}
                  </div>
                </div>
                {date !== today && (
                  <small>
                    行情日期 · 参考合约 NQ{contract(date)} / MNQ{contract(date)}
                  </small>
                )}
                {pending && pending !== date && (
                  <button className="textBtn" onClick={() => go(null)}>
                    继续抽到的 {pending}
                  </button>
                )}
                <EntryForm
                  key={date + JSON.stringify(active)}
                  date={date}
                  existing={active}
                  save={async (entry) => {
                    if (
                      await commit(
                        recordResult(data, entry),
                        '已保存 ' + money(entry.pl),
                      )
                    )
                      go(entry.date);
                  }}
                  remove={async () => {
                    if (
                      confirm('删除 ' + date + ' 的回放结果？') &&
                      (await commit(
                        {
                          ...data,
                          entries: entries.filter((e) => e.date !== date),
                        },
                        '已删除',
                      ))
                    )
                      go(null);
                  }}
                />
              </>
            )}
            <p className="hint">回放独立统计，不计入交易看板。</p>
          </section>
          <section className="panel replaySummary">
            <div className="line">
              <h2>本轮净盈亏</h2>
              <small>
                模拟资金 {money(balance + stats.net).replace(/^\+/, '')}
              </small>
            </div>
            <div className={'amount ' + tone(stats.net)}>
              {money(stats.net)}
            </div>
            {!!entries.length && <Curve points={stats.points} />}
            <div className="metrics">
              <div>
                <small>盈利天数占比</small>
                <b>{stats.rate}</b>
              </div>
              <div>
                <small>盈亏比</small>
                <b>{stats.factor}</b>
              </div>
              <div>
                <small>最大回撤</small>
                <b>{money(-stats.dd)}</b>
              </div>
            </div>
            <div className="line replayGoal">
              <small>目标 {money(target)}</small>
              <small>
                {stats.net >= target
                  ? '已达标'
                  : '还差 ' + money(target - stats.net).slice(1)}
              </small>
            </div>
            <progress
              value={Math.max(0, stats.net)}
              max={target}
              aria-label="目标完成进度"
            />
            {!!entries.length && (
              <details>
                <summary>本轮明细 · 点记录修改</summary>
                <small>
                  最长连盈 {stats.maxWinRun} 天 · 最长连亏 {stats.maxLossRun} 天
                </small>
                <Log entries={entries} select={go} />
              </details>
            )}
          </section>
          <section className="panel heat">
            <div className="line">
              <h2>20 天训练日历</h2>
              <small>按练习顺序</small>
            </div>
            <div className="calendar replayGrid">
              {Array.from({ length: roundLength }, (_, i) => {
                const e = entries[i];
                if (!e)
                  return (
                    <span className="cell outside" key={i}>
                      {i + 1}
                    </span>
                  );
                const short =
                  Math.abs(e.pl) >= 10000
                    ? (e.pl > 0 ? '+' : '−') +
                      Math.abs(e.pl).toLocaleString('en-US', {
                        notation: 'compact',
                        maximumSignificantDigits: 3,
                      })
                    : money(e.pl).replace(/[$,]/g, '');
                return (
                  <button
                    key={i}
                    className={'cell ' + (tone(e.pl) || 'flat')}
                    aria-current={date === e.date ? 'date' : undefined}
                    aria-label={e.date + ' ' + money(e.pl)}
                    onClick={() => go(e.date)}
                  >
                    <time>{i + 1}</time>
                    <span className="dayResult">
                      <span className={short.length > 7 ? 'longAmount' : ''}>
                        {short}
                      </span>
                      <small>{e.date.slice(5).replace('-', '/')}</small>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        </>
      )}
      {tab === 1 && (
        <>
          <section className="panel">
            <div className="line">
              <h2>
                <History />
                累计训练
              </h2>
              <small>含本轮 · {total.length} 天</small>
            </div>
            <div className={'amount ' + tone(overall.net)}>
              {money(overall.net)}
            </div>
            <small>
              盈利天数占比 {overall.rate} · 盈亏比 {overall.factor}
            </small>
          </section>
          {[...history, data]
            .map((r, i) => {
              const s = replayStats(r.entries);
              return (
                <details className="panel" key={i} open={i === history.length}>
                  <summary>
                    第 {i + 1} 轮{r === data ? '（当前）' : ''} ·{' '}
                    {r.entries.length} 天　
                    <b className={tone(s.net)}>{money(s.net)}</b>
                  </summary>
                  <small>
                    盈利天数占比 {s.rate} · 最大回撤 {money(-s.dd)}
                  </small>
                  <Log
                    entries={r.entries}
                    select={r === data ? go : undefined}
                  />
                </details>
              );
            })
            .reverse()}
        </>
      )}
      {tab === 2 && (
        <>
          <form
            className="panel stack"
            onSubmit={(e) => {
              e.preventDefault();
              const fields = new FormData(e.currentTarget);
              const b = parseAmount(String(fields.get('balance'))),
                t = parseAmount(String(fields.get('target')));
              if (!b || !t || b < 0 || t < 0)
                return toast.error('初始资金和目标都应为正数，最多两位小数');
              void commit(
                {
                  ...data,
                  balance: b,
                  target: t,
                  range: Number(fields.get('range')),
                },
                '训练设置已保存',
              );
            }}
          >
            <h2>
              <SlidersHorizontal />
              每轮 20 个训练日
            </h2>
            <div className="pair">
              <label>
                初始资金 ($)
                <input
                  inputMode="decimal"
                  name="balance"
                  defaultValue={balance}
                />
              </label>
              <label>
                盈利目标 ($)
                <input
                  inputMode="decimal"
                  name="target"
                  defaultValue={target}
                />
              </label>
            </div>
            <label>
              随机抽取范围
              <select name="range" defaultValue={data.range}>
                {[90, 180, 365, 730].map((v) => (
                  <option key={v} value={v}>
                    过去 {v} 天
                  </option>
                ))}
              </select>
            </label>
            <small>
              抽取时避开周末、已练日期及原网页列出的休市日。合约沿用原网页的换月估算。
            </small>
            <button className="primaryBtn">保存设置</button>
            <button
              className="secondaryBtn"
              type="button"
              disabled={!entries.length}
              onClick={archive}
            >
              归档本轮并开始下一轮
            </button>
          </form>
          <section className="panel stack">
            <h2>回放记录迁移</h2>
            {total.length ? (
              <>
                <button className="secondaryBtn" onClick={exportFile}>
                  导出全部回放 CSV
                </button>
                <button className="secondaryBtn" onClick={copyBackup}>
                  复制 CSV 备份
                </button>
                {backup && (
                  <label>
                    如未下载，可全选复制 CSV
                    <textarea
                      rows={5}
                      readOnly
                      value={backup}
                      onFocus={(e) => e.target.select()}
                    />
                  </label>
                )}
                <small>
                  记录仅保存在本机。为保护已有记录，仅在没有训练记录时可导入。
                </small>
              </>
            ) : (
              <>
                <p className="hint">
                  在电脑的 nq--美.html 点「导出
                  CSV」，将文件传到手机后选择导入。最后一轮作为当前轮次。
                </p>
                <input
                  hidden
                  ref={file}
                  type="file"
                  accept=".csv,text/csv,text/plain"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) void importFile(f);
                  }}
                />
                <button
                  className="secondaryBtn"
                  onClick={() => file.current?.click()}
                >
                  导入桌面回放 CSV
                </button>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

export default function ReplayPage() {
  const { date } = useJournal();
  const [data, setData] = useState<Replay | null>(null);
  const [failed, fail] = useState(false);
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    let live = true;
    getStoredValue(replayKey)
      .then((raw) => {
        if (live) setData(readReplay(raw));
      })
      .catch(() => {
        if (live) fail(true);
      });
    return () => {
      live = false;
    };
  }, []);
  async function commit(next: Replay, message?: string) {
    if (lock.current) return false;
    lock.current = true;
    setSaving(true);
    try {
      await setStoredValue(replayKey, JSON.stringify(next));
      setData(next);
      if (message) toast.success(message);
      return true;
    } catch {
      toast.error('回放保存失败，请重试');
      return false;
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  if (failed)
    return (
      <section className="panel">
        回放记录读取失败，原有数据已保留。请重新打开回放。
      </section>
    );
  if (!data) return <small>正在读取回放记录…</small>;
  return (
    <fieldset disabled={saving}>
      <Training data={data} today={date} commit={commit} />
    </fieldset>
  );
}
