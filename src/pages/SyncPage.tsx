import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { RefreshCw, Settings } from 'lucide-react';
import { toast } from 'sonner';
import { loadBitgetCredentials, loadGateCredentials } from '@/lib/credentials';
import { useJournal } from '@/lib/JournalProvider';
import { useTradeSourceView } from '@/lib/tradeSource';
import { Tabs } from '@/components/JournalUI';
import { useSync, isSyncing } from '@/lib/SyncProvider';
import { BitgetStatement } from '@/components/BitgetStatement';
import { DAY } from '@/lib/bitgetHistory';

export default function SyncPage() {
  const { date } = useJournal();
  const { sourceView } = useTradeSourceView();
  const { status, start, cancel } = useSync();
  const [params] = useSearchParams();
  const [tab, setTab] = useState(() => {
    if (params.get('source') === 'bitget') return 0;
    const issue = (phase: string) => phase === 'error' || phase === 'partial';
    if (issue(status.gate.phase) !== issue(status.bitget.phase))
      return issue(status.gate.phase) ? 1 : 0;
    if (isSyncing(status.gate) !== isSyncing(status.bitget))
      return isSyncing(status.gate) ? 1 : 0;
    return sourceView === 'gate' ||
      (status.bitget.phase === 'idle' && status.gate.phase !== 'idle')
      ? 1
      : 0;
  });
  const [syncFromDate, setSyncFromDate] = useState('');
  const [mode, setMode] = useState(0);
  const [symbols, setSymbols] = useState('');
  const [info, setInfo] = useState(['检查中', '检查中']);
  const source = tab ? 'gate' : 'bitget';
  const result = status[source];
  const busy = isSyncing(result);
  const finished = result.phase === 'done' || result.phase === 'partial';
  useEffect(() => {
    Promise.all([loadBitgetCredentials(), loadGateCredentials()])
      .then(([b, g]) =>
        setInfo([
          b ? (b.demo ? '模拟盘' : '实盘') : '未配置',
          g ? '已配置' : '未配置',
        ]),
      )
      .catch(() => setInfo(['读取失败', '读取失败']));
  }, []);
  function sync() {
    if (tab) {
      start('gate');
      return;
    }
    let pickedStart: number | undefined;
    if (mode === 2) {
      pickedStart = new Date(syncFromDate + 'T00:00:00').getTime();
      if (
        !Number.isFinite(pickedStart) ||
        pickedStart >= Date.now() ||
        Date.now() - pickedStart > 90 * DAY
      ) {
        toast.warning('请选择过去 90 天内的起始日期');
        return;
      }
    }
    const selected =
      mode === 3
        ? symbols
            .trim()
            .split(/[,，\s]+/)
            .filter(Boolean)
            .join(',')
        : undefined;
    if (mode === 3 && !selected) {
      toast.warning('请输入交易品种');
      return;
    }
    start('bitget', {
      mode:
        mode === 3
          ? 'symbols'
          : mode === 2
            ? 'date'
            : mode === 1
              ? 'full'
              : 'incremental',
      pickedStart,
      symbols: selected,
    });
  }
  return (
    <div className="stack editor">
      <section className="panel stack">
        <Tabs
          items={['Bitget', 'Gate']}
          value={tab}
          change={setTab}
          label="选择交易所"
        />
        <div className="line">
          <h2>{tab ? 'Gate TradFi' : 'Bitget CFD'}</h2>
          <small>{info[tab]}</small>
        </div>
        <p className="hint">
          打开应用后自动同步已配置的交易所。同步时可以继续记交易或写复盘。
        </p>
        {result.phase !== 'idle' && (
          <div role="status" className="syncStatus">
            <strong>
              {busy
                ? '正在同步'
                : result.phase === 'error'
                  ? '同步失败'
                  : result.phase === 'partial'
                    ? '部分同步完成'
                    : finished
                      ? '同步完成'
                      : '同步已取消'}
            </strong>
            {result.time && (
              <small>
                {' '}
                ·{' '}
                {new Date(result.time).toLocaleTimeString('zh-CN', {
                  hour12: false,
                })}
              </small>
            )}
            <p className="hint">{result.message}</p>
            {result.phase === 'running' && (
              <button className="textBtn" onClick={() => cancel(source)}>
                取消同步
              </button>
            )}
          </div>
        )}
        {tab ? (
          <p className="hint">同步今天的 TradFi 交易和持仓。</p>
        ) : (
          <>
            <label>
              同步范围
              <select
                value={mode}
                disabled={busy}
                onChange={(e) => setMode(+e.target.value)}
              >
                <option value="0">快速同步 · 已有品种与活跃品种</option>
                <option value="3">指定品种 · 近 30 天</option>
                <option value="1">全部品种 · 近 30 天</option>
                <option value="2">全部品种 · 指定开始日期</option>
              </select>
            </label>
            {mode === 3 && (
              <label>
                交易品种
                <input
                  disabled={busy}
                  value={symbols}
                  placeholder="例如 NAS100, XAUUSD"
                  onChange={(e) => setSymbols(e.target.value)}
                />
              </label>
            )}
            {mode === 2 && (
              <label>
                开始日期
                <input
                  type="date"
                  disabled={busy}
                  max={date}
                  value={syncFromDate}
                  onChange={(e) => setSyncFromDate(e.target.value)}
                />
              </label>
            )}
            <small>
              {mode === 0
                ? '增量更新时也会回查近 7 天的估算单。首次会查全部品种，只做少数品种可选「指定品种」。'
                : mode === 3
                  ? '多个品种用逗号分隔。'
                  : '全品种查询较慢，最多回溯 90 天。'}{' '}
              无匹配流水时按委托估算盈亏，新订单仅补到交易日。
            </small>
          </>
        )}

        <button
          className="primaryBtn"
          disabled={busy || !['已配置', '模拟盘', '实盘'].includes(info[tab])}
          onClick={sync}
        >
          <RefreshCw className={busy ? 'animate-spin' : ''} />
          {busy ? '正在同步…' : '立即同步'}
        </button>
        {finished && (
          <Link className="secondaryBtn" to="/trades" replace>
            查看交易记录
          </Link>
        )}
        {!busy && (
          <Link className="textBtn" to="/settings">
            <Settings />
            设置交易所凭证
          </Link>
        )}
      </section>
      {!tab && <BitgetStatement syncing={busy} />}
    </div>
  );
}
