import { getStoredValue, setStoredValue } from './storage';

const STORAGE_KEY = '__global_trading_records';
const RECORDS_STORE_KEY = 'mobile_trade_records_v1';

interface ITradeRecordsPayload<T = unknown> {
  items: T[];
  excludedSyncOrders?: string[];
  updatedAt?: string;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
};

const isTradeRecordLike = (
  value: unknown,
): value is Record<string, unknown> => {
  if (!isPlainObject(value)) return false;
  return typeof value.id === 'string' && typeof value.symbol === 'string';
};

const toNumber = (value: unknown, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

const normalizeTags = (value: unknown) => {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is string =>
      typeof item === 'string' && item.trim().length > 0,
  );
};

const normalizeDirection = (value: unknown): 'long' | 'short' => {
  return value === 'short' ? 'short' : 'long';
};

const normalizeStatus = (value: unknown): 'open' | 'closed' => {
  return value === 'open' ? 'open' : 'closed';
};

const resolveTradeSource = (
  value: Record<string, unknown>,
): 'manual' | 'gate' | 'bitget' => {
  if (value.source === 'gate' || value.source === 'bitget') return value.source;
  if (typeof value.id === 'string') {
    if (value.id.startsWith('gate_')) return 'gate';
    if (value.id.startsWith('bitget_')) return 'bitget';
  }
  if (value.source !== 'manual') {
    const tags = normalizeTags(value.tags);
    if (tags.includes('gate')) return 'gate';
    if (tags.includes('bitget')) return 'bitget';
  }
  return 'manual';
};

const sanitizeTradeRecord = (value: Record<string, unknown>) => {
  const tags = normalizeTags(value.tags);
  const source = resolveTradeSource(value);
  const tagPrefix =
    source === 'bitget'
      ? 'bitget-order-'
      : source === 'gate'
        ? 'gate-order-'
        : '';
  const rawSourceOrderId =
    typeof value.sourceOrderId === 'string' ? value.sourceOrderId.trim() : '';
  const tagSourceOrderId = tagPrefix
    ? tags.find((tag) => tag.startsWith(tagPrefix))?.slice(tagPrefix.length) ||
      ''
    : '';

  return {
    ...value,
    id: value.id as string,
    symbol: value.symbol as string,
    direction: normalizeDirection(value.direction),
    entryPrice: toNumber(value.entryPrice, 0),
    exitPrice: toNumber(value.exitPrice, 0),
    quantity: toNumber(value.quantity, 0),
    entryDate: typeof value.entryDate === 'string' ? value.entryDate : '',
    exitDate: typeof value.exitDate === 'string' ? value.exitDate : '',
    profit: toNumber(value.profit, 0),
    profitPercent: toNumber(value.profitPercent, 0),
    status: normalizeStatus(value.status),
    strategy: typeof value.strategy === 'string' ? value.strategy : '',
    setupNotes: typeof value.setupNotes === 'string' ? value.setupNotes : '',
    exitNotes: typeof value.exitNotes === 'string' ? value.exitNotes : '',
    emotions: typeof value.emotions === 'string' ? value.emotions : '',
    tags,
    source,
    sourceOrderId: rawSourceOrderId || tagSourceOrderId,
  };
};

const mergeDuplicateRecord = (
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
) => {
  const merged: Record<string, unknown> = { ...existing };
  const mergeFields = [
    'entryDate',
    'exitDate',
    'strategy',
    'setupNotes',
    'exitNotes',
    'emotions',
    'sourceOrderId',
  ];
  mergeFields.forEach((field) => {
    const current = merged[field];
    const next = incoming[field];
    if ((current === '' || current === undefined || current === null) && next) {
      merged[field] = next;
    }
  });
  if (
    merged.source === 'manual' &&
    incoming.source &&
    incoming.source !== 'manual'
  ) {
    merged.source = incoming.source;
  }
  merged.tags = Array.from(
    new Set([
      ...(Array.isArray(existing.tags) ? (existing.tags as string[]) : []),
      ...(Array.isArray(incoming.tags) ? (incoming.tags as string[]) : []),
    ]),
  );
  return merged;
};

const normalizeTradeRecords = <T = unknown>(input: unknown): T[] => {
  const queue: unknown[] = Array.isArray(input) ? [...input] : [];
  const normalized: T[] = [];
  const indexById = new Map<string, number>();

  for (let cursor = 0; cursor < queue.length; cursor++) {
    const current = queue[cursor];
    if (Array.isArray(current)) {
      queue.push(...current);
      continue;
    }
    if (isTradeRecordLike(current)) {
      const sanitized = sanitizeTradeRecord(current);
      const existingIndex = indexById.get(sanitized.id);
      if (existingIndex === undefined) {
        indexById.set(sanitized.id, normalized.length);
        normalized.push(sanitized as T);
      } else {
        const existing = normalized[existingIndex] as Record<string, unknown>;
        normalized[existingIndex] = mergeDuplicateRecord(
          existing,
          sanitized,
        ) as T;
      }
    }
  }

  return normalized;
};

export const readCachedTradeRecords = <T = unknown>(): T[] => {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return normalizeTradeRecords<T>(parsed);
  } catch {
    return [];
  }
};

export const writeCachedTradeRecords = <T = unknown>(records: T[]) => {
  const normalized = normalizeTradeRecords<T>(records);
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // 忽略 sessionStorage 不可用的情况
  }
};

export const loadTradeRecords = async <T = unknown>() => {
  const raw = await getStoredValue(RECORDS_STORE_KEY);
  if (raw === null)
    return { items: readCachedTradeRecords<T>(), excluded: new Set<string>() };
  const parsed = JSON.parse(raw);
  const items = Array.isArray(parsed) ? parsed : parsed?.items;
  if (!Array.isArray(items) || !items.flat(Infinity).every(isTradeRecordLike)) {
    throw new Error('本地记录格式异常，已暂停写入');
  }
  const keys: unknown = parsed?.excludedSyncOrders;
  if (
    keys !== undefined &&
    (!Array.isArray(keys) || keys.some((key) => typeof key !== 'string'))
  )
    throw new Error('本地同步过滤记录格式异常');
  const stored = normalizeTradeRecords<T>(items);
  writeCachedTradeRecords(stored);
  return {
    items: stored,
    excluded: new Set<string>(Array.isArray(keys) ? keys : []),
  };
};

export const saveTradeRecords = async <T = unknown>(
  records: T[],
  excluded: ReadonlySet<string>,
) => {
  const normalized = normalizeTradeRecords<T>(records);
  const payload: ITradeRecordsPayload<T> = {
    items: normalized,
    excludedSyncOrders: [...excluded],
    updatedAt: new Date().toISOString(),
  };
  await setStoredValue(RECORDS_STORE_KEY, JSON.stringify(payload));
  writeCachedTradeRecords(normalized);
  return normalized;
};
