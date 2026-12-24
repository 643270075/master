import { BookOpen, ChevronRight, Shuffle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useWakeNotes } from '@/lib/WakeNotesProvider';
import { noteKindLabel } from '@/lib/wakeNotes';
import './wake-notes.css';

export default function WakeReminder() {
  const { notes, reminder, shuffle } = useWakeNotes();
  return (
    <section className="panel wakeReminder" aria-label="开屏提醒">
      <div className="wakeReminderBar">
        <span>
          <BookOpen aria-hidden="true" /> 开屏提醒
        </span>
        <div>
          {notes?.filter((note) => note.showOnOpen).length > 1 && (
            <button
              type="button"
              className="textBtn"
              aria-label="换一条提醒"
              onClick={shuffle}
            >
              <Shuffle aria-hidden="true" /> 换一条
            </button>
          )}
          <Link to="/wake-notes" className="textBtn">
            醒记 <ChevronRight aria-hidden="true" />
          </Link>
        </div>
      </div>
      <div aria-live="polite">
        {reminder ? (
          <Link
            to={'/wake-notes?id=' + encodeURIComponent(reminder.id)}
            className="wakeReminderText"
          >
            <p>{reminder.text}</p>
            <small>
              {noteKindLabel[reminder.kind]}
              {reminder.attribution && ' · ' + reminder.attribution}
            </small>
          </Link>
        ) : (
          <p className="wakeReminderText">时刻保持清醒。</p>
        )}
      </div>
    </section>
  );
}
