import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BookOpen, ChevronRight, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useWakeNotes } from '@/lib/WakeNotesProvider';
import {
  findWakeNotes,
  noteKindLabel,
  type WakeNote,
  type WakeNoteDraft,
  type WakeNoteKind,
} from '@/lib/wakeNotes';
import '@/components/wake-notes.css';

const home = '/wake-notes';
const newNote = home + '?new=1';
const kinds = ['quote', 'summary'] as const;
const detail = (id: string) => home + '?id=' + encodeURIComponent(id);
const noteDate = (note: WakeNote) =>
  new Date(note.updatedAt).toLocaleDateString('zh-CN');

function NoteEditor({
  note,
  onSave,
}: {
  note?: WakeNote;
  onSave: (id: string) => void;
}) {
  const { save } = useWakeNotes();
  const [draft, setDraft] = useState<WakeNoteDraft>(
    note ?? {
      kind: 'quote',
      title: '',
      text: '',
      attribution: '',
      showOnOpen: true,
    },
  );
  const [busy, setBusy] = useState(false);
  const field = <K extends keyof WakeNoteDraft>(
    key: K,
    value: WakeNoteDraft[K],
  ) => setDraft((previous) => ({ ...previous, [key]: value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !draft.text.trim()) return;
    setBusy(true);
    try {
      onSave(await save(draft, note?.id));
      toast.success('已保存到醒记');
    } catch {
      toast.error('醒记保存失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel stack wakeEditor" onSubmit={submit}>
      <h2>{note ? '编辑醒记' : '新建醒记'}</h2>
      <div>
        <label htmlFor="wake-note-kind">类型</label>
        <select
          id="wake-note-kind"
          value={draft.kind}
          onChange={(e) => field('kind', e.target.value as WakeNoteKind)}
        >
          {kinds.map((kind) => (
            <option key={kind} value={kind}>
              {noteKindLabel[kind]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="wake-note-title">
          标题 <small>选填</small>
        </label>
        <input
          id="wake-note-title"
          value={draft.title}
          maxLength={80}
          onChange={(e) => field('title', e.target.value)}
        />
      </div>
      <div>
        <label htmlFor="wake-note-text">正文</label>
        <textarea
          id="wake-note-text"
          value={draft.text}
          onChange={(e) => field('text', e.target.value)}
          placeholder={
            draft.kind === 'quote'
              ? '记下一句想经常看到的话'
              : '记下自己的发现和体会'
          }
          rows={6}
          maxLength={5000}
          required
        />
      </div>
      <div>
        <label htmlFor="wake-note-source">
          出处 <small>选填</small>
        </label>
        <input
          id="wake-note-source"
          value={draft.attribution}
          maxLength={80}
          onChange={(e) => field('attribution', e.target.value)}
        />
      </div>
      <label className="wakeToggle">
        <input
          type="checkbox"
          checked={draft.showOnOpen}
          onChange={(e) => field('showOnOpen', e.target.checked)}
        />
        <span>
          加入开屏提醒<small>启动 App 时，这条笔记有机会显示在开屏页。</small>
        </span>
      </label>
      <div className="wakeActions">
        <Link
          className="secondaryBtn"
          to={note ? detail(note.id) : home}
          replace
        >
          取消
        </Link>
        <button
          type="submit"
          className="primaryBtn"
          disabled={busy || !draft.text.trim()}
        >
          {busy ? '保存中…' : '保存'}
        </button>
      </div>
    </form>
  );
}

function NoteDetail({
  note,
  onDelete,
}: {
  note: WakeNote;
  onDelete: () => void;
}) {
  const { remove } = useWakeNotes();
  const [busy, setBusy] = useState(false);
  async function deleteNote() {
    if (busy || !window.confirm('删除这条醒记？删除后无法撤销。')) return;
    setBusy(true);
    try {
      await remove(note.id);
      onDelete();
      toast.success('醒记已删除');
    } catch {
      toast.error('醒记删除失败，请重试');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <section className="panel stack wakeDetail">
        <div className="wakeMeta">
          <span>{noteKindLabel[note.kind]}</span>
          <small>{noteDate(note)}</small>
        </div>
        {note.title && <h2>{note.title}</h2>}
        <p>{note.text}</p>
        {note.attribution && <small>出处 · {note.attribution}</small>}
        <small>{note.showOnOpen ? '已加入开屏提醒' : '未加入开屏提醒'}</small>
        <div className="wakeActions">
          <button
            type="button"
            className="secondaryBtn wakeDelete"
            disabled={busy}
            onClick={deleteNote}
          >
            删除
          </button>
          <Link to={detail(note.id) + '&edit=1'} className="primaryBtn" replace>
            编辑
          </Link>
        </div>
      </section>
      <Link to={home} className="textBtn" replace>
        查看全部醒记
      </Link>
    </>
  );
}

export default function WakeNotesPage() {
  const { notes, loadFailed, retry } = useWakeNotes();
  const [params, setParams] = useSearchParams();
  const [kind, setKind] = useState<WakeNoteKind | 'all'>('all');
  const [query, setQuery] = useState('');
  const id = params.get('id');
  const selected = notes?.find((note) => note.id === id);
  if (loadFailed)
    return (
      <section className="panel stack">
        <p>醒记读取失败，原有内容已保留。</p>
        <button type="button" className="secondaryBtn" onClick={retry}>
          重试
        </button>
      </section>
    );
  if (!notes) return <p role="status">正在读取醒记…</p>;
  if (params.get('new') === '1' || (selected && params.get('edit') === '1')) {
    return (
      <NoteEditor
        key={selected?.id ?? 'new'}
        note={selected}
        onSave={(next) => setParams({ id: next }, { replace: true })}
      />
    );
  }
  if (selected)
    return (
      <NoteDetail
        key={selected.id}
        note={selected}
        onDelete={() => setParams({}, { replace: true })}
      />
    );
  if (id)
    return (
      <section className="panel stack">
        <p>这条醒记已不存在。</p>
        <Link to={home} className="textBtn" replace>
          查看全部醒记
        </Link>
      </section>
    );

  const filtered = findWakeNotes(notes, kind, query);
  return (
    <>
      <section className="panel stack wakeLibrary" aria-label="筛选醒记">
        <div className="wakeLibraryTitle">
          <div>
            <h2>交易笔记</h2>
            <small>语录与总结 · 共 {notes.length} 条</small>
          </div>
          <Link to={newNote} className="primaryBtn">
            <Plus aria-hidden="true" /> 新建
          </Link>
        </div>
        {notes.length > 0 && (
          <>
            <input
              type="search"
              aria-label="搜索醒记"
              placeholder="搜索正文、标题或出处"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="wakeFilters" role="group" aria-label="笔记类型">
              {(['all', ...kinds] as const).map((item) => (
                <button
                  type="button"
                  className="secondaryBtn"
                  aria-pressed={kind === item}
                  key={item}
                  onClick={() => setKind(item)}
                >
                  {item === 'all' ? '全部' : noteKindLabel[item]}
                </button>
              ))}
            </div>
          </>
        )}
      </section>
      {filtered.length > 0 ? (
        <ul className="panel wakeList">
          {filtered.map((note) => (
            <li key={note.id}>
              <Link to={detail(note.id)}>
                <div>
                  <h3>{note.title || note.text}</h3>
                  {note.title && <p>{note.text}</p>}
                  <div className="wakeMeta">
                    <span>{noteKindLabel[note.kind]}</span>
                    <small>{noteDate(note)}</small>
                    {note.attribution && (
                      <small className="wakeAuthor">{note.attribution}</small>
                    )}
                  </div>
                </div>
                <ChevronRight aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <section className="panel wakeEmpty">
          <BookOpen aria-hidden="true" />
          <h3>
            {notes.length ? '没有找到符合条件的醒记' : '把想记住的话留在这里'}
          </h3>
          <p>
            {notes.length
              ? '试试其他关键词或笔记类型。'
              : '一句交易语录，或者一段自己的总结。'}
          </p>
        </section>
      )}
    </>
  );
}
