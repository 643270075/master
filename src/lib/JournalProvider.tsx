import {
  createContext,
  useCallback,
  useContext,
  useState,
  useMemo,
  useRef,
  useEffect,
  type ReactNode,
} from 'react';
import { loadTradeRecords, saveTradeRecords } from './tradeStore';
import { matchesSourceView, useTradeSourceView } from './tradeSource';
import { stats, ordered, today, type Trade } from './journal';
import { excludeTrades } from './tradeExclusions';
import { toast } from 'sonner';

interface Journal {
  all: Trade[];
  rows: Trade[];
  busy: boolean;
  date: string;
  commit: (next: Trade[]) => Promise<boolean>;
  deleteTrades: (selected: Trade[]) => Promise<boolean>;
  readLatest: () => Trade[];
  applySync: (
    merge: (current: Trade[], excluded: ReadonlySet<string>) => Trade[],
  ) => Promise<void>;
}
const Context = createContext<Journal>(null);
export const useJournal = () => useContext(Context);
export function JournalProvider({ children }: { children: ReactNode }) {
  const { sourceView } = useTradeSourceView();
  const [all, setAll] = useState<Trade[]>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [date, setDate] = useState(today);
  const writes = useRef(Promise.resolve());
  const latest = useRef<Trade[]>(null);
  const excluded = useRef<ReadonlySet<string>>(new Set());
  const readLatest = useCallback(() => latest.current, []);
  const load = () => {
    setError(false);
    loadTradeRecords<Trade>()
      .then(({ items, excluded: savedExclusions }) => {
        excluded.current = savedExclusions;
        latest.current = items;
        setAll(items);
      })
      .catch(() => setError(true));
  };
  useEffect(() => {
    load();
    const tick = () => setDate(today());
    const id = setInterval(tick, 30000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
  const rows = useMemo(
    () => ordered((all || []).filter((t) => matchesSourceView(t, sourceView))),
    [all, sourceView],
  );
  useEffect(() => {
    if (!all) return;
    const s = stats(rows);
    const snapshot = {
      totalTrades: s.closedCount,
      winningTrades: s.wins,
      losingTrades: s.losses,
      winRate: s.count ? (s.wins * 100) / s.count : 0,
      profitFactor: Number(s.factor) || 0,
      averageWin: s.avgWin,
      averageLoss: s.avgLoss,
      totalProfit: s.sum,
      maxDrawdown: s.drawdown,
      riskRewardRatio: Number(s.reward) || 0,
      consecutiveWins: s.maxW,
      consecutiveLosses: s.maxL,
      bestTrade: s.best,
      worstTrade: s.worst,
    };
    try {
      sessionStorage.setItem(
        '__global_trading_stats',
        JSON.stringify(snapshot),
      );
    } catch {}
  }, [rows, all]);
  // 网络请求可以并行，写入串行执行。每次合并都以最近一次成功保存的版本为准。
  const writeJournal = useCallback(
    (
      change: (
        current: Trade[],
        exclusions: ReadonlySet<string>,
      ) => { items: Trade[]; excluded: ReadonlySet<string> },
    ) => {
      const write = writes.current.then(async () => {
        const current = latest.current;
        const next = change(current, excluded.current);
        if (current === next.items && excluded.current === next.excluded)
          return;
        setBusy(true);
        try {
          const saved = await saveTradeRecords(next.items, next.excluded);
          excluded.current = next.excluded;
          latest.current = saved;
          setAll(saved);
        } finally {
          setBusy(false);
        }
      });
      writes.current = write.catch(() => {});
      return write;
    },
    [],
  );
  const applySync = useCallback<Journal['applySync']>(
    (merge) =>
      writeJournal((current, excluded) => ({
        items: merge(current, excluded),
        excluded,
      })),
    [writeJournal],
  );
  async function deleteTrades(selected: Trade[]) {
    try {
      await writeJournal((current, excluded) =>
        excludeTrades(current, selected, excluded),
      );
      return true;
    } catch {
      toast.error('删除失败，请检查本机存储空间后重试');
      return false;
    }
  }
  async function commit(next: Trade[]) {
    try {
      await applySync((current) => {
        if (current !== all) throw Error('交易记录已更新，请重新保存');
        return next;
      });
      return true;
    } catch (error) {
      toast.error(
        latest.current !== all
          ? '交易记录已更新，请重新保存'
          : '保存失败，请检查本机存储空间后重试',
      );
      return false;
    }
  }
  if (error)
    return (
      <section className="blank">
        <h2>无法读取本机交易记录</h2>为保护原有记录，已暂停写入。
        <button className="primaryBtn" onClick={load}>
          重新读取
        </button>
      </section>
    );
  if (!all)
    return (
      <div className="blank" role="status">
        正在读取本机记录…
      </div>
    );
  return (
    <Context.Provider
      value={{
        all,
        rows,
        date,
        busy,
        commit,
        deleteTrades,
        readLatest,
        applySync,
      }}
    >
      {children}
    </Context.Provider>
  );
}
