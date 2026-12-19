import { Link, useNavigate, useParams } from 'react-router-dom';
import { PencilLine, Trash2 } from 'lucide-react';
import { parseISO } from 'date-fns';
import { toast } from 'sonner';
import { useJournal } from '@/lib/JournalProvider';
import {
  closed,
  local,
  money,
  tone,
  labels,
  number,
  percent,
  sources,
  pending,
} from '@/lib/journal';
import { Missing } from '@/components/JournalUI';

export default function TradeDetailPage() {
  const { id } = useParams(),
    nav = useNavigate();
  const { all, busy, commit } = useJournal();
  const t = all.find((t) => t.id === id);
  if (!t) return <Missing />;
  const edit = '/trades/' + encodeURIComponent(id) + '/edit';
  const done = closed(t),
    manual = t.source === 'manual';
  const duration = Math.floor(
    ((done ? +parseISO(t.exitDate) : Date.now()) - +parseISO(t.entryDate)) /
      60000,
  );
  const elapsed =
    duration >= 0
      ? (duration >= 1440 ? Math.floor(duration / 1440) + ' 天 ' : '') +
        Math.floor((duration % 1440) / 60) +
        ' 时 ' +
        (duration % 60) +
        ' 分'
      : '—';
  async function remove() {
    if (
      !window.confirm(
        '删除 ' + t.symbol + ' 的这笔交易及其复盘？此操作无法撤销。',
      )
    )
      return;
    if (await commit(all.filter((x) => x.id !== id))) {
      toast.success('已删除交易');
      nav('/trades', { replace: true });
    }
  }
  return (
    <div className="stack editor">
      <section className="panel stack">
        <div className="line">
          <h2>
            {t.symbol} · {t.direction === 'long' ? '做多' : '做空'}
          </h2>
          <small>
            {sources[t.source]} · {done ? '已平仓' : '持仓中'}
          </small>
        </div>
        {done ? (
          <div className={'amount ' + tone(t.profit)}>
            {money(t.profit)} <small>{percent(t.profitPercent)}</small>
          </div>
        ) : (
          <strong className="holding">尚未平仓</strong>
        )}
        <div className="pair">
          <Link className="secondaryBtn" to={edit}>
            <PencilLine />
            {manual ? '编辑交易' : '编辑笔记'}
          </Link>
          {done ? (
            <Link className="primaryBtn" to={edit + '?review=1'}>
              {pending(t) ? '写复盘' : '编辑复盘'}
            </Link>
          ) : manual ? (
            <Link className="primaryBtn" to={edit + '?close=1'}>
              记录平仓
            </Link>
          ) : (
            <Link className="primaryBtn" to="/sync">
              更新持仓
            </Link>
          )}
        </div>
      </section>
      <section className="panel">
        <h2>成交明细</h2>
        {[
          ['入场价格', number(t.entryPrice)],
          ['入场时间', local(t.entryDate, 'yyyy-MM-dd HH:mm:ss')],
          ['出场价格', done ? number(t.exitPrice) : ''],
          ['出场时间', local(t.exitDate, 'yyyy-MM-dd HH:mm:ss')],
          ['持仓时长', elapsed],
          ['数量', number(t.quantity)],
          ...(manual
            ? [
                ['合约乘数', number(t.multiplier || 1)],
                ['费用', money(t.fees || 0).replace('+', '')],
              ]
            : [['关联订单', t.sourceOrderId]]),
        ].map(([k, v]) => (
          <div key={k} className="stat">
            <small>{k}</small>
            <b>{v || '—'}</b>
          </div>
        ))}
      </section>
      <section className="panel stack">
        <h2>交易复盘</h2>
        {[
          ['策略', t.strategy],
          ['标签', labels(t).join(' · ')],
          ['入场理由', t.setupNotes],
          ['交易情绪', t.emotions],
          ['出场与反思', t.exitNotes],
        ].map(([k, v]) => (
          <div key={k}>
            <small>{k}</small>
            <p className="note">{v || '未记录'}</p>
          </div>
        ))}
      </section>
      <button className="textBtn delete" disabled={busy} onClick={remove}>
        <Trash2 />
        删除此笔交易
      </button>
    </div>
  );
}
