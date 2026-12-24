import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { useJournal } from '@/lib/JournalProvider';
import { header, reconcile } from '@/lib/bitgetStatement';
import {
  bitgetOrderId,
  hasTradeProfit,
  local,
  money,
  tone,
} from '@/lib/journal';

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
  const before = new Map(
    all.filter(hasTradeProfit).map((t) => [t.id, t.profit]),
  );
  const total = changes.reduce((sum, t) => sum + t.profit, 0);
  const clear = () => {
    setText('');
    input.current.value = '';
  };
  return (
    <details>
      <summary>导入历史核对表</summary>
      <div className="stack">
        <small>
          选择本机 CSV 核对表。多笔同时持仓时，在最后一列添加“平仓单号”，按仓位
          ID 和平仓单号成组核对。复盘笔记按平仓单保留，后续同步保留核对结果。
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
          <br />
          使用“平仓单号”列时，可留空下单时间。
        </small>
        {error && <p role="alert">{error}</p>}
        {preview && (
          <>
            <strong>
              可更新 {changes.length} 笔 · 跳过 {preview.skipped.length} 笔
            </strong>
            {preview.skipped.length > 0 && (
              <small>
                已核对、分笔、缺少平仓单号或无法唯一匹配的仓位 ID 为{' '}
                {preview.skipped.join('、')}
              </small>
            )}
            {changes.map((t) => (
              <div key={t.id} className="stat">
                <small>
                  {t.symbol} · 仓位 {t.bitget.statement.positionId}
                  <br />
                  平仓号 {bitgetOrderId(t, 'exit')}
                  <br />
                  {local(t.exitDate, 'MM/dd HH:mm:ss')}
                </small>
                <b>
                  <small>
                    {before.has(t.id)
                      ? '原 ' + money(before.get(t.id))
                      : '原净盈亏未确认'}
                  </small>
                  <br />
                  <span className={tone(t.profit)}>{money(t.profit)}</span>
                </b>
              </div>
            ))}
            {changes.length > 0 && (
              <div className="stat">
                <small>核对后合计（{changes.length} 笔）</small>
                <b className={tone(total)}>{money(total)}</b>
              </div>
            )}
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
