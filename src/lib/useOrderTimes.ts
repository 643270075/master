import { useCallback, useEffect, useRef, useState } from 'react';
import { getStoredValue, setStoredValue } from './storage';
import { orderTimeTargets, type OrderTimes } from './tradeTimes';
import type { BitgetClient } from './bitgetClient';
import type { Trade } from './journal';

const key = 'mobile_bitget_order_times_v1';
const pendingRetry = 60 * 60 * 1000;
async function loadTimes(): Promise<OrderTimes> {
  try {
    const parsed = JSON.parse((await getStoredValue(key)) || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      return parsed;
  } catch {}
  return {};
}

// 查询只在同步保存之后触发，浏览交易不发请求。
export function useOrderTimes() {
  const [orderTimes, setTimes] = useState<OrderTimes>({});
  const retryAt = useRef(new Map<string, number>());
  useEffect(() => {
    let active = true;
    loadTimes().then((value) => {
      if (active) setTimes(value);
    });
    return () => {
      active = false;
    };
  }, []);
  const lookup = useCallback(
    async (client: BitgetClient, trades: Trade[], signal: AbortSignal) => {
      let cache = await loadTimes();
      if (signal.aborted) return;
      const now = Date.now();
      for (const [id, until] of retryAt.current)
        if (until <= now) retryAt.current.delete(id);
      const targets = orderTimeTargets(trades, cache, now).filter(
        (t) => !retryAt.current.has(t.key),
      );
      if (!targets.length) return;
      const find = await client.createOrderTimeLookup(signal);
      for (const t of targets) {
        if (signal.aborted || document.hidden || navigator.onLine === false)
          return;
        const time = await find(t.symbol, t.id, t.date);
        if (signal.aborted) return;
        if (time == null) {
          retryAt.current.set(t.key, Date.now() + pendingRetry);
          continue;
        }
        cache = {
          ...cache,
          [t.symbol]: { ...cache[t.symbol], [t.id]: time },
        };
        setTimes(cache);
        await setStoredValue(key, JSON.stringify(cache));
      }
    },
    [],
  );
  return { orderTimes, lookup };
}
