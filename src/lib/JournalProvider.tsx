import {
  createContext,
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
import { toast } from 'sonner';

interface Journal {
  all: Trade[];
  rows: Trade[];
  busy: boolean;
  date: string;
  commit: (next: Trade[]) => Promise<boolean>;
}
const Context = createContext<Journal>(null);
export const useJournal = () => useContext(Context);
export function JournalProvider({ children }: { children: ReactNode }) {
  const { sourceView } = useTradeSourceView();
  const [all, setAll] = useState<Trade[]>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [date, setDate] = useState(today);
  const lock = useRef(false);
  const latest = useRef<Trade[]>(null);
  const load = () => {
    setError(false);
    loadTradeRecords<Trade>()
      .then((items) => {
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
      totalTrades: s.count,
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
  async function commit(next: Trade[]) {
    if (lock.current || all !== latest.current) {
      toast.error('交易记录已变动，请重新操作');
      return false;
    }
    lock.current = true;
    setBusy(true);
    try {
      const saved = await saveTradeRecords(next);
      latest.current = saved;
      setAll(saved);
      return true;
    } catch {
      toast.error('保存失败，请检查本机存储空间后重试');
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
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
    <Context.Provider value={{ all, rows, date, busy, commit }}>
      {children}
    </Context.Provider>
  );
}
