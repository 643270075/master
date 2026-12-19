import {
  format,
  parseISO,
  subDays,
  isWeekend,
  differenceInCalendarDays,
  addDays,
} from 'date-fns';

export const replayKey = 'journal.nq.replay.v1';
export const roundLength = 20;
export type Result = { date: string; pl: number; note: string };
export type Round = { balance: number; target: number; entries: Result[] };
export type Replay = Round & {
  history: Round[];
  pending: string | null;
  range: number;
};
export function initialReplay(): Replay {
  return {
    balance: 10000,
    target: 5000,
    range: 365,
    pending: null,
    entries: [],
    history: [],
  };
}

export function parseAmount(raw: string) {
  const value = raw.trim().replace(/^−/, '-').replace(/。/g, '.');
  if (!/^[+-]?(?:\d{1,10}(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return null;
  return Number(value);
}
export function validDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(+parseISO(date));
}
const validMoney = (value: number) =>
  typeof value === 'number' && parseAmount(String(value)) !== null;
function validRound(round: Round) {
  return (
    round &&
    [round.balance, round.target].every((v) => validMoney(v) && v > 0) &&
    Array.isArray(round.entries) &&
    round.entries.length <= roundLength &&
    round.entries.every(
      (e) =>
        e &&
        validDate(e.date) &&
        validMoney(e.pl) &&
        typeof e.note === 'string',
    ) &&
    new Set(round.entries.map((e) => e.date)).size === round.entries.length
  );
}
export function readReplay(raw: string | null): Replay {
  if (raw === null) return initialReplay();
  const data: Replay = JSON.parse(raw);
  if (
    !validRound(data) ||
    !Array.isArray(data.history) ||
    !data.history.every(validRound) ||
    ![90, 180, 365, 730].includes(data.range) ||
    !(data.pending === null || validDate(data.pending))
  )
    throw Error('回放数据格式异常');
  return data;
}

export function recordResult(state: Replay, entry: Result): Replay {
  const entries = [...state.entries];
  const index = entries.findIndex((e) => e.date === entry.date);
  if (index >= 0) entries[index] = entry;
  else entries.push(entry);
  const next = {
    ...state,
    entries,
    pending: entry.date === state.pending ? null : state.pending,
  };
  if (!validRound(next)) throw Error('回放日期或金额不正确，或已满 20 天');
  return next;
}
export function nextRound(state: Replay): Replay {
  const { entries, balance, target, history } = state;
  if (!entries.length) return state;
  return {
    ...state,
    history: [...history, { entries, balance, target }],
    entries: [],
    pending: null,
  };
}

// 金额以分累计，按练习顺序计算回撤，不按随机抽到的行情日期排序。
export function replayStats(entries: Result[]) {
  let total = 0,
    peak = 0,
    dd = 0,
    wins = 0,
    loss = 0,
    gain = 0;
  let winRun = 0,
    lossRun = 0,
    maxWinRun = 0,
    maxLossRun = 0;
  const points: [string, number][] = [['起点', 0]];
  entries.forEach(({ pl }, i) => {
    const cents = Math.round(pl * 100);
    total += cents;
    peak = Math.max(peak, total);
    dd = Math.max(dd, peak - total);
    if (cents > 0) {
      wins++;
      gain += cents;
    } else loss -= cents;
    winRun = cents > 0 ? winRun + 1 : 0;
    lossRun = cents < 0 ? lossRun + 1 : 0;
    maxWinRun = Math.max(maxWinRun, winRun);
    maxLossRun = Math.max(maxLossRun, lossRun);
    points.push(['第 ' + (i + 1) + ' 天', total / 100]);
  });
  return {
    net: total / 100,
    points,
    dd: dd / 100,
    maxWinRun,
    maxLossRun,
    rate: entries.length
      ? ((wins * 100) / entries.length).toFixed(1) + '%'
      : '—',
    factor: loss ? (gain / loss).toFixed(2) : gain ? '∞' : '—',
  };
}

// 沿用桌面回放的训练样本排除表和提前 8 天换月的估算规则。
const excluded = new Set([
  '2024-03-29',
  '2025-04-18',
  '2026-04-03',
  '2027-03-26',
]);
export function drawDate(state: Replay, today: string) {
  const used = new Set(
    [...state.history, state].flatMap((r) => r.entries.map((e) => e.date)),
  );
  const pool: string[] = [];
  const end = parseISO(today);
  for (let i = 1; i <= state.range; i++) {
    const d = subDays(end, i);
    if (isWeekend(d)) continue;
    const date = format(d, 'yyyy-MM-dd');
    if (
      !used.has(date) &&
      date !== state.pending &&
      !excluded.has(date) &&
      !/-(01-01|12-25)$/.test(date)
    )
      pool.push(date);
  }
  return pool[Math.floor(Math.random() * pool.length)] ?? null;
}
export function contract(date: string) {
  const d = parseISO(date);
  for (let q = 0; q < 5; q++) {
    const first = new Date(d.getFullYear(), q * 3 + 2, 1);
    const expiry = addDays(first, 14 + ((5 - first.getDay() + 7) % 7));
    if (differenceInCalendarDays(expiry, d) >= 8)
      return 'HMUZ'[q % 4] + String(first.getFullYear()).slice(-1);
  }
  return '';
}
export const weekday = (date: string) =>
  '周' + '日一二三四五六'[parseISO(date).getDay()];

const header = [
  '轮次',
  'Day',
  '复盘日期',
  '星期',
  '主力',
  '当日盈亏',
  '累计资金',
  '备注',
];
export function replayCsv(state: Replay) {
  const lines = [header.join(',')];
  [...state.history, state].forEach((round, i) => {
    let equity = Math.round(round.balance * 100);
    round.entries.forEach(({ date, pl, note }, j) => {
      equity += Math.round(pl * 100);
      const safeNote = note
        .replace(/^(\s*[=+@\-\t\r])/, "'$1")
        .replace(/"/g, '""');
      lines.push(
        [
          i + 1,
          j + 1,
          date,
          weekday(date),
          contract(date),
          pl,
          equity / 100,
          '"' + safeNote + '"',
        ].join(','),
      );
    });
  });
  return '\uFEFF' + lines.join('\r\n');
}

export function importReplayCsv(csv: string, today: string): Replay {
  const rows: string[][] = [];
  let row: string[] = [],
    field = '',
    quoted = false;
  const text = csv.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') + '\n';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (c === ',' || c === '\n')) {
      row.push(field);
      field = '';
      if (c === '\n') {
        if (row.some((v) => v.trim())) rows.push(row);
        row = [];
      }
    } else field += c;
  }
  if (quoted || rows.length < 2 || rows.shift().join(',') !== header.join(','))
    throw Error('请选择原网页导出的 NQ 回放 CSV');
  let state = initialReplay();
  for (const [i, fields] of rows.entries()) {
    const [no, day, date, , , amount, equity, note] = fields;
    const pl = parseAmount(amount);
    const error = new Error('第 ' + (i + 1) + ' 条回放的轮次、日期或金额异常');
    if (
      fields.length !== 8 ||
      !validDate(date) ||
      date > today ||
      pl === null ||
      !equity.trim() ||
      !Number.isFinite(Number(equity))
    )
      throw error;
    if (+no === state.history.length + 2 && state.entries.length)
      state = nextRound(state);
    if (
      +no !== state.history.length + 1 ||
      +day !== state.entries.length + 1 ||
      state.entries.some((e) => e.date === date)
    )
      throw error;
    if (!state.entries.length)
      state.balance = Math.round((Number(equity) - pl) * 100) / 100;
    state = recordResult(state, { date, pl, note });
  }
  return state;
}
