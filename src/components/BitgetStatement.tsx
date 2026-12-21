import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { useJournal } from '@/lib/JournalProvider';
import { header, reconcile } from '@/lib/bitgetStatement';
import { local, money } from '@/lib/journal';

export function BitgetStatement({ syncing }: { syncing: boolean }) {
  const { all, busy, commit } = useJournal();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  let preview: ReturnType<typeof reconcile>;
  let error = '';
  if (text)
    try {
      preview = reconcile(all, text);
    } catch (e) {
      error = (e as Error).message;
    }
  const updates = preview?.updates;
  const changes = updates ? [...updates.values()] : [];
  const before = new Map(all.map((t) => [t.id, t.profit]));
  const clear = () => {
    setText('');
    input.current.value = '';
  };
  return (
    <details className="panel">
      <summary>用已完成订单核对估算盈亏</summary>
      <div className="stack">
        <small>
          选择本机 CSV 核对表。仅更新仓位 ID
          与开仓单号一致、品种、方向、手数和平仓日期相符的单笔交易。复盘笔记保留，后续自动同步不会覆盖核对结果。
        </small>
        <label>
          选择核对表
          <input
            type="file"
            accept=".csv,text/csv"
            ref={input}
            disabled={busy || syncing}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              setText('');
              if (!file) return;
              if (file.size > 1024 * 1024)
                return toast.error('核对表请控制在 1 MB 以内');
              try {
                setText((await file.text()) || ' ');
              } catch {
                toast.error('文件读取失败');
              }
            }}
          />
        </label>
        <small>
          UTF-8 表头按以下顺序排列，时间使用本机时区，扣费填负数。
          <br />
          {header}
        </small>
        {error && <p role="alert">{error}</p>}
        {preview && (
          <>
            <strong>
              可更新 {changes.length} 笔 · 跳过 {preview.skipped.length} 笔
            </strong>
            {preview.skipped.length > 0 && (
              <small>
                已核对、分笔或无法唯一匹配的仓位 ID 为{' '}
                {preview.skipped.join('、')}
              </small>
            )}
            {changes.map((t) => (
              <div key={t.id} className="stat">
                <small>
                  {t.symbol} · {t.bitget.statement.positionId}
                  <br />
                  {local(t.exitDate, 'MM/dd HH:mm:ss')}
                </small>
                <b>
                  {money(before.get(t.id))} → {money(t.profit)}
                </b>
              </div>
            ))}
            {changes.length > 0 && (
              <button
                className="primaryBtn"
                disabled={busy || syncing}
                onClick={async () => {
                  if (await commit(all.map((t) => updates.get(t.id) ?? t))) {
                    clear();
                    toast.success('已核对 ' + changes.length + ' 笔交易');
                  }
                }}
              >
                确认更新 {changes.length} 笔
              </button>
            )}
            <button className="textBtn" onClick={clear}>
              取消
            </button>
          </>
        )}
      </div>
    </details>
  );
}
