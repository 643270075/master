import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { loadBitgetCredentials, loadGateCredentials } from './credentials';
import { BitgetClient } from './bitgetClient';
import { fetchTodayGateTradfiOrders } from './gateClient';
import { useJournal } from './JournalProvider';
import {
  buildBitgetSyncPlan,
  mergeBitget,
  mergeGate,
  type SyncOptions,
} from './syncRecords';
import { useOrderTimes } from './useOrderTimes';
import type { OrderTimes } from './tradeTimes';
import type { Trade } from './journal';

const exchanges = ['bitget', 'gate'] as const;
type Exchange = (typeof exchanges)[number];
type Phase =
  | 'idle'
  | 'running'
  | 'saving'
  | 'done'
  | 'partial'
  | 'error'
  | 'cancelled';
type Status = { phase: Phase; message: string; time?: number };
type Task = { controller: AbortController; saving: boolean };
const idle: Status = { phase: 'idle', message: '' };
const cooldown = 60000;
export const isSyncing = (status: Status) =>
  status.phase === 'running' || status.phase === 'saving';
type SyncContext = {
  orderTimes: OrderTimes;
  status: Record<Exchange, Status>;
  start: (source: Exchange, options?: SyncOptions) => void;
  cancel: (source: Exchange) => void;
  credentialsChanged: (source: Exchange) => void;
};
const Context = createContext<SyncContext>(null);
export const useSync = () => useContext(Context);

export function SyncProvider({ children }: { children: ReactNode }) {
  const { applySync, readLatest } = useJournal();
  const { orderTimes, lookup } = useOrderTimes();
  const [status, setStatus] = useState({ bitget: idle, gate: idle });
  const tasks = useRef<Partial<Record<Exchange, Task>>>({});
  const timeLookup = useRef<AbortController>(undefined);
  const lastAttempt = useRef({ bitget: 0, gate: 0 });
  const update = useCallback((source: Exchange, state: Status) => {
    setStatus((old) => ({ ...old, [source]: state }));
  }, []);
  const cancel = useCallback(
    (source: Exchange) => {
      const task = tasks.current[source];
      if (!task || task.saving) return;
      task.controller.abort();
      delete tasks.current[source];
      lastAttempt.current[source] = Date.now();
      update(source, {
        phase: 'cancelled',
        message: '已取消同步，本机交易未变更。',
      });
    },
    [update],
  );

  const run = useCallback(
    async (
      source: Exchange,
      options: SyncOptions = { mode: 'incremental' },
      automatic = false,
    ) => {
      if (tasks.current[source]) return;
      if (source === 'bitget') timeLookup.current?.abort();
      const task: Task = { controller: new AbortController(), saving: false };
      tasks.current[source] = task;
      const signal = task.controller.signal;
      const current = () => tasks.current[source] === task && !signal.aborted;
      const progress = (message: string) => {
        if (current()) update(source, { phase: 'running', message });
      };
      try {
        const bitget =
          source === 'bitget' ? await loadBitgetCredentials() : null;
        const gate = source === 'gate' ? await loadGateCredentials() : null;
        if (!current()) return;
        if (!bitget && !gate) {
          update(
            source,
            automatic
              ? idle
              : { phase: 'error', message: '请先在设置中保存交易所凭证' },
          );
          return;
        }
        lastAttempt.current[source] = Date.now();
        const initial = readLatest();
        let merge: (trades: Trade[]) => ReturnType<typeof mergeBitget>;
        let client: BitgetClient;
        let report = '',
          partial = false;
        if (bitget) {
          const { params } = buildBitgetSyncPlan(initial, options);
          client = new BitgetClient(async () => bitget);
          const data = await client.syncTrades({
            ...params,
            signal,
            onProgress: progress,
          });
          const d = data.diagnostics;
          partial = d.errors.length > 0;
          report = partial
            ? '部分品种暂未更新，已保留本机记录。'
            : '已检查交易和持仓。';
          if (!data.items.length && partial)
            throw Error(automatic ? report : d.errors[0].message);
          merge = (trades) => mergeBitget(trades, data.items);
        } else {
          progress('读取今日成交与持仓');
          const data = await fetchTodayGateTradfiOrders(
            { limit: 100, skipDiagnostics: true },
            gate,
          );
          report = data.items.length
            ? '已检查今日成交与当前持仓。'
            : '今日暂无成交与持仓。';
          merge = (trades) => mergeGate(trades, data.items);
        }
        if (!current()) return;
        await applySync((trades) => {
          if (!current()) return trades;
          // 拉取期间如用户删除了该来源的数据，避免旧响应把它重新写回。
          if (initial !== trades) {
            const ids = new Set(trades.map((t) => t.id));
            if (initial.some((t) => t.source === source && !ids.has(t.id)))
              throw Error('本机记录已删除，已跳过本次同步。');
          }
          const { next, created, updated, protectedCount } = merge(trades);
          report =
            (created || updated
              ? '新增 ' + created + ' 笔，更新 ' + updated + ' 笔。'
              : '本机记录无变化。') +
            (protectedCount
              ? '保留已核对的记录 ' + protectedCount + ' 笔。'
              : '') +
            report;
          if (!created && !updated) return trades;
          task.saving = true;
          update(source, { phase: 'saving', message: '保存交易与复盘' });
          return next;
        });
        if (current()) {
          update(source, {
            phase: partial ? 'partial' : 'done',
            message: report,
            time: Date.now(),
          });
          if (client) {
            const job = new AbortController();
            timeLookup.current = job;
            void lookup(client, readLatest(), job.signal)
              .catch(() => {})
              .finally(() => {
                if (timeLookup.current === job) timeLookup.current = undefined;
              });
          }
        }
      } catch (error) {
        if (current())
          update(source, {
            phase: 'error',
            message:
              error instanceof Error
                ? error.message
                : '同步失败，已保留本机交易',
          });
      } finally {
        if (current()) delete tasks.current[source];
      }
    },
    [readLatest, applySync, lookup, update],
  );

  const credentialsChanged = useCallback(
    (source: Exchange) => {
      cancel(source);
      lastAttempt.current[source] = 0;
      update(source, idle);
      void run(source, undefined, true);
    },
    [cancel, run, update],
  );

  useEffect(() => {
    const refresh = () => {
      if (document.hidden || navigator.onLine === false) return;
      for (const source of exchanges) {
        if (Date.now() - lastAttempt.current[source] >= cooldown)
          void run(source, undefined, true);
      }
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('journal-resume', refresh);
    const reconnect = () => {
      for (const source of exchanges) {
        if (!tasks.current[source]) lastAttempt.current[source] = 0;
      }
      refresh();
    };
    window.addEventListener('online', reconnect);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('journal-resume', refresh);
      window.removeEventListener('online', reconnect);
      for (const source of exchanges) tasks.current[source]?.controller.abort();
      timeLookup.current?.abort();
      tasks.current = {};
    };
  }, [run]);
  return (
    <Context.Provider
      value={{ orderTimes, status, start: run, cancel, credentialsChanged }}
    >
      {children}
    </Context.Provider>
  );
}
