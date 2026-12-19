import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react';

export type TradeSourceView = 'bitget' | 'gate' | 'manual' | 'all';
export type TradeRecordSource = 'bitget' | 'gate' | 'manual';

const STORAGE_KEY = 'trade_source_view_v1';
const DEFAULT_SOURCE_VIEW: TradeSourceView = 'all';

interface ITradeSourceContextValue {
  sourceView: TradeSourceView;
  setSourceView: (view: TradeSourceView) => void;
}

const TradeSourceContext = createContext<ITradeSourceContextValue>({
  sourceView: DEFAULT_SOURCE_VIEW,
  setSourceView: () => undefined,
});

const readStoredSourceView = (): TradeSourceView => {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (
      stored === 'bitget' ||
      stored === 'gate' ||
      stored === 'manual' ||
      stored === 'all'
    )
      return stored;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_SOURCE_VIEW;
};

export const resolveRecordSource = (record: {
  source?: string;
  id?: string;
  tags?: string[];
}): TradeRecordSource => {
  if (record.source === 'manual') return 'manual';
  if (record.source === 'bitget' || record.source === 'gate')
    return record.source;
  if (typeof record.id === 'string') {
    if (record.id.startsWith('bitget_')) return 'bitget';
    if (record.id.startsWith('gate_')) return 'gate';
  }
  if (Array.isArray(record.tags)) {
    if (record.tags.includes('bitget')) return 'bitget';
    if (record.tags.includes('gate')) return 'gate';
  }
  return 'manual';
};

export const matchesSourceView = (
  record: { source?: string; id?: string; tags?: string[] },
  view: TradeSourceView,
) => {
  if (view === 'all') return true;
  return resolveRecordSource(record) === view;
};

export const TradeSourceProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [sourceView, setSourceViewState] =
    useState<TradeSourceView>(readStoredSourceView);

  const setSourceView = useCallback((view: TradeSourceView) => {
    setSourceViewState(view);
    try {
      localStorage.setItem(STORAGE_KEY, view);
    } catch {
      // ignore storage errors
    }
  }, []);

  const value = useMemo(
    () => ({ sourceView, setSourceView }),
    [sourceView, setSourceView],
  );

  return (
    <TradeSourceContext.Provider value={value}>
      {children}
    </TradeSourceContext.Provider>
  );
};

export const useTradeSourceView = () => useContext(TradeSourceContext);
