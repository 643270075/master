import { Link, useNavigate, useParams } from 'react-router-dom';
import { PencilLine, Trash2 } from 'lucide-react';
import { parseISO } from 'date-fns';
import { toast } from 'sonner';
import { useJournal } from '@/lib/JournalProvider';
import {
  closed,
  bitgetOrderId,
  estimated,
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
  const ledger = t.bitget?.settlement;
  const statement = t.bitget?.statement;
  const timeText = (v: string, source?: string) => {
    if (!v) return '—';
    if (source === 'day' || v.length === 10) return local(v) + ' · 仅日期';
    const value = local(v, 'yyyy-MM-dd HH:mm:ss');
    if (
      t.source !== 'bitget' ||
      source === 'execution' ||
      source === 'statement'
    )
      return value;
    return value + (source === 'ledger' ? ' · 流水' : ' · 估算');
  };
  const duration =
    t.entryDate?.length === 10 || t.exitDate?.length === 10
      ? NaN
      : Math.floor(
          ((done ? +parseISO(t.exitDate) : Date.now()) -
            +parseISO(t.entryDate)) /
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
        '删除 ' +
          t.symbol +
          ' 的这笔交易及其复盘？此操作无法撤销。' +
          (manual
            ? ''
            : '下次自动同步可能重新导入交易，已删除的复盘无法恢复。'),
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
            {estimated(t) ? '≈ ' : ''}
            {money(t.profit)} <small>{percent(t.profitPercent)}</small>
          </div>
        ) : (
          <strong className="holding">尚未平仓</strong>
        )}
        {done && t.source === 'bitget' && (
          <small>
            {statement
              ? '已按 Bitget 已完成订单核对'
              : ledger
                ? ledger.allocated
                  ? '同一笔平仓流水按数量分摊'
                  : ledger.entryMatched
                    ? '按已匹配的 Bitget 流水计算'
                    : '仅核对平仓流水，开仓费用未确认'
                : '估算盈亏 · 未核对平仓流水'}
          </small>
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
          ['入场时间', timeText(t.entryDate, t.bitget?.entrySource)],
          ['出场价格', done ? number(t.exitPrice) : ''],
          ['出场时间', timeText(t.exitDate, t.bitget?.exitSource)],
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
      {done && t.source === 'bitget' && (
        <section className="panel">
          <h2>Bitget 盈亏核对</h2>
          {(['entry', 'exit'] as const).map(
            (side) =>
              bitgetOrderId(t, side) && (
                <div className="stat" key={side}>
                  <small>{side === 'entry' ? '开仓单号' : '平仓单号'}</small>
                  <b>{bitgetOrderId(t, side)}</b>
                </div>
              ),
          )}
          {statement && (
            <div className="stat">
              <small>下单时间</small>
              <b>{local(statement.orderDate, 'yyyy-MM-dd HH:mm:ss')}</b>
            </div>
          )}
          {(statement
            ? ([
                ['总盈亏', t.bitget.gross],
                ['手续费', -t.fees],
                ['掉期', statement.swap],
                ['净盈亏', t.profit],
              ] as const)
            : ledger
              ? ([
                  ['已结盈亏（未扣费）', ledger.gross],
                  ['掉期费', ledger.swap],
                  ['手续费影响', t.fees != null ? -t.fees : undefined],
                  [
                    '开仓余额变化（分摊）',
                    ledger.entryMatched ? ledger.entryChange : undefined,
                  ],
                  ['平仓余额变化', ledger.closingChange],
                ] as const)
              : ([
                  ['估算毛盈亏', t.bitget?.gross],
                  ['估算开仓手续费', t.fees != null ? -t.fees : undefined],
                ] as const)
          ).map(([k, v]) => (
            <div key={k} className="stat">
              <small>{k}</small>
              <b>{v == null ? '—' : money(v)}</b>
            </div>
          ))}
          <small>
            {statement
              ? '已从核对表导入，净盈亏已包含手续费和掉期。'
              : ledger
                ? ledger.entryMatched
                  ? '计入匹配到的开仓与平仓余额变化。'
                  : '仅计入平仓余额变化，未确认另收的开仓费用。'
                : '按成交均价或委托价、合约乘数和费率估算，可能与实际成交、汇率或隔夜费用有差异。'}
          </small>
        </section>
      )}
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
