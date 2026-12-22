import { useEffect, useState } from 'react';
import { getStoredValue } from './storage';
import type { OrderTimes } from './tradeTimes';

// 保留旧版本已经保存的时刻。浏览交易不会再发起逐笔补查。
export function useOrderTimes() {
  const [orderTimes, setTimes] = useState<OrderTimes>({});
  useEffect(() => {
    let active = true;
    getStoredValue('mobile_bitget_order_times_v1')
      .then((value) => {
        const parsed = JSON.parse(value || '{}');
        if (
          active &&
          parsed &&
          typeof parsed === 'object' &&
          !Array.isArray(parsed)
        )
          setTimes(parsed);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  return orderTimes;
}
