import { useEffect, useRef, useState } from 'react';
import { ArrowDown, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { useSync } from '@/lib/SyncProvider';
import { useTradeSourceView } from '@/lib/tradeSource';

const threshold = 76;

export function PullToSync() {
  const { refresh } = useSync();
  const { sourceView } = useTradeSourceView();
  const indicator = useRef<HTMLDivElement>(null);
  const running = useRef(false);
  const [distance, setDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const main = indicator.current?.closest('main');
    if (!main || sourceView === 'manual') return;
    const source = sourceView;
    let start: { id: number; x: number; y: number } | undefined;
    let pull = 0;
    function reset() {
      start = undefined;
      pull = 0;
      setDistance(0);
    }
    function touchStart(e: TouchEvent) {
      if (
        running.current ||
        window.scrollY > 1 ||
        e.touches.length !== 1 ||
        (e.target instanceof Element &&
          e.target.closest('input, textarea, select, [contenteditable]'))
      ) {
        if (start) reset();
        return;
      }
      const touch = e.touches[0];
      start = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
    }
    function touchMove(e: TouchEvent) {
      if (!start) return;
      const touch = e.touches[0];
      if (
        e.touches.length !== 1 ||
        touch.identifier !== start.id ||
        window.scrollY > 1
      ) {
        reset();
        return;
      }
      const dy = touch.clientY - start.y;
      const dx = Math.abs(touch.clientX - start.x);
      if (!pull && (dy < -5 || dx > Math.max(8, dy))) {
        reset();
        return;
      }
      if (!pull && dy < 5) return;
      if (e.cancelable) e.preventDefault();
      pull = Math.max(0, dy);
      setDistance(pull);
    }
    function touchEnd() {
      if (!start) return;
      const ready = pull >= threshold;
      reset();
      if (!ready || running.current) return;
      running.current = true;
      setRefreshing(true);
      void refresh(source)
        .then((message) => toast(message))
        .catch(() => toast.error('同步失败，可查看同步详情'))
        .finally(() => {
          running.current = false;
          setRefreshing(false);
        });
    }
    main.addEventListener('touchstart', touchStart, { passive: true });
    main.addEventListener('touchmove', touchMove, { passive: false });
    main.addEventListener('touchend', touchEnd);
    main.addEventListener('touchcancel', reset);
    return () => {
      main.removeEventListener('touchstart', touchStart);
      main.removeEventListener('touchmove', touchMove);
      main.removeEventListener('touchend', touchEnd);
      main.removeEventListener('touchcancel', reset);
    };
  }, [refresh, sourceView]);

  const height = refreshing ? 44 : Math.min(58, Math.round(distance * 0.58));
  return (
    <div ref={indicator} className="pullSync" style={{ height }} role="status">
      {height >= 18 && (
        <span>
          {refreshing ? <RefreshCw className="animate-spin" /> : <ArrowDown />}
          {refreshing
            ? '正在同步交易…'
            : distance >= threshold
              ? '松手同步'
              : '下拉同步'}
        </span>
      )}
    </div>
  );
}
