import { useCallback, useEffect, useRef, useState } from 'react';
import { BitgetClient } from './bitgetClient';
import { getStoredValue, setStoredValue } from './storage';
import { missingOrders, type OrderTimes } from './tradeTimes';
import type { Trade } from './journal';

const key = 'mobile_bitget_order_times_v1';

export function useOrderTimes() {
  const cache = useRef<OrderTimes>({});
  const [orderTimes, setTimes] = useState<OrderTimes>(null);
  useEffect(() => {
    let active = true;
    getStoredValue(key)
      .then((value) => {
        const parsed = JSON.parse(value || '{}');
        if (
          active &&
          parsed &&
          typeof parsed === 'object' &&
          !Array.isArray(parsed)
        )
          cache.current = parsed;
      })
      .catch(() => {})
      .finally(() => {
        if (active) setTimes(cache.current);
      });
    return () => {
      active = false;
    };
  }, []);

  const lookup = useCallback(
    async (
      trades: Trade[],
      signal: AbortSignal,
      progress: (id: string) => void,
    ) => {
      let find: Awaited<ReturnType<BitgetClient['createOrderTimeLookup']>>;
      for (const t of trades) {
        const missing = missingOrders(t, cache.current);
        if (!missing.length) continue;
        if (signal.aborted || document.hidden || !navigator.onLine) return;
        progress(t.id);
        find ??= await new BitgetClient().createOrderTimeLookup(signal);
        for (const order of missing) {
          const time = await find(order);
          if (signal.aborted) return;
          if (!time) continue;
          const { symbol, orderId } = order;
          cache.current = {
            ...cache.current,
            [symbol]: { ...cache.current[symbol], [orderId]: time },
          };
          setTimes(cache.current);
          await setStoredValue(key, JSON.stringify(cache.current));
        }
      }
    },
    [],
  );
  return { orderTimes, lookup };
}
