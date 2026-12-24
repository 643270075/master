import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getStoredValue, setStoredValue } from './storage';
import {
  parseWakeNotes,
  pickWakeReminder,
  WAKE_NOTES_KEY,
  WAKE_REMINDER_KEY,
  type WakeNote,
  type WakeNoteDraft,
} from './wakeNotes';

type WakeNotesState = {
  notes: WakeNote[] | null;
  loadFailed: boolean;
  retry: () => void;
  launchNote: WakeNote | null | undefined;
  reminder?: WakeNote;
  shuffle: () => void;
  save: (draft: WakeNoteDraft, id?: string) => Promise<string>;
  remove: (id: string) => Promise<void>;
};

const WakeNotesContext = createContext<WakeNotesState>(null);

export function WakeNotesProvider({ children }: { children: ReactNode }) {
  const [notes, setNotes] = useState<WakeNote[]>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [launchNote, setLaunchNote] = useState<WakeNote | null>();
  const [reminderId, setReminderId] = useState<string>();
  const writing = useRef(false);

  function show(note?: WakeNote) {
    setReminderId(note?.id);
    if (note) void setStoredValue(WAKE_REMINDER_KEY, note.id).catch(() => {});
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      getStoredValue(WAKE_NOTES_KEY),
      getStoredValue(WAKE_REMINDER_KEY).catch(() => null),
    ])
      .then(([raw, previous]) => {
        if (!active) return;
        const loaded = parseWakeNotes(raw);
        const picked = pickWakeReminder(loaded, previous);
        setNotes(loaded);
        setLaunchNote((first) =>
          first === undefined ? (picked ?? null) : first,
        );
        show(picked);
      })
      .catch(() => {
        if (active) {
          setLoadFailed(true);
          setLaunchNote((first) => (first === undefined ? null : first));
        }
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  async function update(next: WakeNote[]) {
    if (!notes || writing.current) throw new Error('醒记暂时无法保存');
    writing.current = true;
    try {
      await setStoredValue(WAKE_NOTES_KEY, JSON.stringify(next));
      setNotes(next);
      if (!next.some((note) => note.id === reminderId && note.showOnOpen)) {
        show(pickWakeReminder(next, reminderId));
      }
    } finally {
      writing.current = false;
    }
  }

  return (
    <WakeNotesContext.Provider
      value={{
        notes,
        loadFailed,
        launchNote,
        retry: () => {
          setLoadFailed(false);
          setAttempt((value) => value + 1);
        },
        reminder: notes?.find((note) => note.id === reminderId),
        shuffle: () => {
          if (notes) show(pickWakeReminder(notes, reminderId));
        },
        save: async (draft, id = crypto.randomUUID()) => {
          if (!notes || !draft.text.trim()) throw new Error('请输入正文');
          const next = {
            ...draft,
            id,
            title: draft.title.trim(),
            text: draft.text.trim(),
            attribution: draft.attribution.trim(),
            updatedAt: new Date().toISOString(),
          };
          await update([...notes.filter((note) => note.id !== id), next]);
          return id;
        },
        remove: async (id) => {
          if (notes) await update(notes.filter((note) => note.id !== id));
        },
      }}
    >
      {children}
    </WakeNotesContext.Provider>
  );
}

export const useWakeNotes = () => useContext(WakeNotesContext);
