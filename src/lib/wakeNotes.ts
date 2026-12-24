export const WAKE_NOTES_KEY = 'journal.wake-notes.v1';
export const WAKE_REMINDER_KEY = 'journal.wake-reminder.v1';

export type WakeNoteKind = 'quote' | 'summary';
export type WakeNoteDraft = {
  kind: WakeNoteKind;
  title: string;
  text: string;
  attribution: string;
  showOnOpen: boolean;
};
export type WakeNote = WakeNoteDraft & { id: string; updatedAt: string };

export const noteKindLabel: Record<WakeNoteKind, string> = {
  quote: '交易语录',
  summary: '我的总结',
};

export function parseWakeNotes(raw: string | null): WakeNote[] {
  if (raw === null) return [];
  const value: unknown = JSON.parse(raw);
  const ids = new Set<string>();
  if (
    !Array.isArray(value) ||
    !value.every((note) => {
      if (
        !note ||
        typeof note.id !== 'string' ||
        !note.id ||
        ids.has(note.id) ||
        (note.kind !== 'quote' && note.kind !== 'summary') ||
        typeof note.title !== 'string' ||
        typeof note.text !== 'string' ||
        !note.text.trim() ||
        typeof note.attribution !== 'string' ||
        typeof note.showOnOpen !== 'boolean' ||
        typeof note.updatedAt !== 'string' ||
        !Number.isFinite(Date.parse(note.updatedAt))
      )
        return false;
      ids.add(note.id);
      return true;
    })
  ) {
    throw new Error('醒记格式无效');
  }
  return value;
}

export function pickWakeReminder(
  notes: WakeNote[],
  previousId?: string | null,
  random = Math.random,
): WakeNote | undefined {
  const eligible = notes.filter((note) => note.showOnOpen);
  const alternatives = eligible.filter((note) => note.id !== previousId);
  const pool = alternatives.length ? alternatives : eligible;
  return pool[Math.floor(random() * pool.length)];
}

export function findWakeNotes(
  notes: WakeNote[],
  kind: WakeNoteKind | 'all',
  query: string,
): WakeNote[] {
  const term = query.trim().toLowerCase();
  return notes
    .filter((note) => kind === 'all' || note.kind === kind)
    .filter((note) =>
      [note.title, note.text, note.attribution].some((value) =>
        value.toLowerCase().includes(term),
      ),
    )
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}
