import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { format } from 'date-fns';
import { getStoredValue, removeStoredValue, setStoredValue } from './storage';
import { loadTradeRecords } from './tradeStore';
import { parseWakeNotes, WAKE_NOTES_KEY } from './wakeNotes';
import { VOLATILITY_PLAN_KEY } from './volatility';

export const BACKUP_APP_ID = 'trade-journal-mobile';
export const BACKUP_VERSION = 1;

const RECORDS_KEY = 'mobile_trade_records_v1';
const DIARY_KEY = 'journal.daily.v2';
const REPLAY_KEY = 'journal.nq.replay.v1';
const ORDER_TIMES_KEY = 'mobile_bitget_order_times_v1';
const SIZING_KEYS = [
  '__position_sizing_prefs_v2',
  '__position_sizing_prefs_v2.spec',
  '__position_sizing_prefs_v1',
  '__position_sizing_prefs_v1.spec',
];
const STORED_KEYS = [RECORDS_KEY, ORDER_TIMES_KEY, DIARY_KEY, REPLAY_KEY, WAKE_NOTES_KEY, ...SIZING_KEYS];
const LOCAL_KEYS = ['trade_source_view_v1', VOLATILITY_PLAN_KEY];
const ALLOWED_KEYS = new Set([...STORED_KEYS, ...LOCAL_KEYS]);

export interface IBackupFile {
  app: string;
  version: number;
  exportedAt: string;
  entries: Record<string, string>;
}

export interface IBackupStats {
  records: number;
  diaryDays: number;
  replayDays: number;
  wakeNotes: number | null;
  hasOrderTimes: boolean;
  exportedAt: string;
}

const parseJsonSafe = (value: string | undefined): unknown => {
  if (typeof value !== 'string' || value.trim() === '') return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

export const countBackupStats = (backup: IBackupFile): IBackupStats => {
  const rawRecords = parseJsonSafe(backup.entries[RECORDS_KEY]);
  let records = 0;
  if (Array.isArray(rawRecords)) {
    records = rawRecords.length;
  } else if (rawRecords && typeof rawRecords === 'object') {
    const items = (rawRecords as { items?: unknown }).items;
    if (Array.isArray(items)) records = items.length;
  }
  const diary = parseJsonSafe(backup.entries[DIARY_KEY]);
  const replay = parseJsonSafe(backup.entries[REPLAY_KEY]);
  return {
    records,
    diaryDays: diary && typeof diary === 'object' && !Array.isArray(diary) ? Object.keys(diary).length : 0,
    replayDays: replay && typeof replay === 'object' && !Array.isArray(replay) ? Object.keys(replay).length : 0,
    wakeNotes: WAKE_NOTES_KEY in backup.entries ? parseWakeNotes(backup.entries[WAKE_NOTES_KEY]).length : null,
    hasOrderTimes: Boolean(backup.entries[ORDER_TIMES_KEY]),
    exportedAt: backup.exportedAt,
  };
};

export const buildBackup = async (): Promise<IBackupFile> => {
  const entries: Record<string, string> = {};
  for (const key of STORED_KEYS) {
    try {
      const value = await getStoredValue(key);
      if (typeof value === 'string') entries[key] = value;
      else if (key === WAKE_NOTES_KEY) entries[key] = '[]';
      else if (key === RECORDS_KEY) {
        const { items } = await loadTradeRecords();
        entries[key] = JSON.stringify(items);
      }
    } catch {
      // 读取失败的键不写入备份，不影响其他数据
    }
  }
  for (const key of LOCAL_KEYS) {
    try {
      const value = localStorage.getItem(key);
      if (typeof value === 'string') entries[key] = value;
    } catch {
      // ignore
    }
  }
  return {
    app: BACKUP_APP_ID,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    entries,
  };
};

export const parseBackupJson = (raw: string): IBackupFile => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(String(raw || '').replace(/^\uFEFF/, '').trim());
  } catch {
    throw new Error('备份文件不是有效的 JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('不是本应用导出的备份文件');
  }
  const maybe = parsed as Partial<IBackupFile>;
  if (maybe.app !== BACKUP_APP_ID) {
    throw new Error('不是本应用导出的备份文件');
  }
  if (!maybe.entries || typeof maybe.entries !== 'object' || Array.isArray(maybe.entries)) {
    throw new Error('备份文件内容不完整');
  }
  const entries: Record<string, string> = {};
  for (const [key, value] of Object.entries(maybe.entries)) {
    if (ALLOWED_KEYS.has(key) && typeof value === 'string') {
      entries[key] = value;
    }
  }
  if (!(RECORDS_KEY in entries)) {
    throw new Error('备份文件中缺少交易记录');
  }
  const rawRecords = parseJsonSafe(entries[RECORDS_KEY]);
  const items = Array.isArray(rawRecords)
    ? rawRecords
    : rawRecords && typeof rawRecords === 'object'
      ? (rawRecords as { items?: unknown }).items
      : null;
  if (!Array.isArray(items)) {
    throw new Error('备份文件中的交易记录格式无效');
  }
  for (const key of [DIARY_KEY, REPLAY_KEY]) {
    if (key in entries && entries[key].trim() !== '') {
      const value = parseJsonSafe(entries[key]);
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`备份文件中的 ${key === DIARY_KEY ? '每日日记' : '回放训练'} 格式无效`);
      }
    }
  }
  if (WAKE_NOTES_KEY in entries) {
    try {
      parseWakeNotes(entries[WAKE_NOTES_KEY]);
    } catch {
      throw new Error('备份文件中的醒记格式无效');
    }
  }
  return {
    app: BACKUP_APP_ID,
    version: typeof maybe.version === 'number' ? maybe.version : 1,
    exportedAt: typeof maybe.exportedAt === 'string' ? maybe.exportedAt : '',
    entries,
  };
};

export const applyBackup = async (backup: IBackupFile): Promise<void> => {
  for (const key of STORED_KEYS) {
    const value = backup.entries[key];
    if (typeof value === 'string') {
      await setStoredValue(key, value);
    } else if (key !== WAKE_NOTES_KEY) {
      try {
        await removeStoredValue(key);
      } catch {
        // ignore
      }
    }
  }
  for (const key of LOCAL_KEYS) {
    try {
      const value = backup.entries[key];
      if (typeof value === 'string') localStorage.setItem(key, value);
      else if (key !== VOLATILITY_PLAN_KEY) localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }
  try {
    sessionStorage.clear();
  } catch {
    // ignore
  }
};

export const exportBackupFile = async (): Promise<{
  fileName: string;
  stats: IBackupStats;
}> => {
  const backup = await buildBackup();
  const stats = countBackupStats(backup);
  const json = JSON.stringify(backup, null, 2);
  const fileName = `trade-journal-backup-${format(new Date(), 'yyyyMMdd-HHmm')}.json`;

  if (Capacitor.isNativePlatform()) {
    const file = await Filesystem.writeFile({
      path: fileName,
      data: json,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });
    await Share.share({
      title: '时醒数据备份',
      dialogTitle: '保存或发送备份文件',
      files: [file.uri],
    });
  } else {
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  return { fileName, stats };
};
