import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useWakeNotes } from '@/lib/WakeNotesProvider';
import { layoutWakeSplashText } from '@/lib/wakeNotes';
import './wake-splash.css';

const readingTimeMs = 4000;
const startupBudgetMs = 1500;

export default function WakeSplash() {
  const { launchNote } = useWakeNotes();
  const [dismissed, setDismissed] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const visible = !dismissed && launchNote !== null;
  const hasNote = Boolean(launchNote);

  useLayoutEffect(() => {
    if (!visible) return;
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, [visible]);

  useEffect(() => {
    if (!visible || hasNote) return;
    const timeout = window.setTimeout(
      () => setDismissed(true),
      startupBudgetMs,
    );
    return () => window.clearTimeout(timeout);
  }, [visible, hasNote]);

  useEffect(() => {
    if (!visible || !hasNote) return;
    let frame = 0;
    let timeout = 0;
    const stop = () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
    };
    const start = () => {
      stop();
      if (document.hidden) return;
      // Start after the first paint with the actual note, not during storage reads.
      frame = window.requestAnimationFrame(() => {
        frame = window.requestAnimationFrame(() => {
          timeout = window.setTimeout(() => setDismissed(true), readingTimeMs);
        });
      });
    };
    start();
    document.addEventListener('visibilitychange', start);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', start);
    };
  }, [visible, hasNote]);

  if (!visible) return null;
  const text = launchNote?.text ?? '';
  const { style, splitAt } = layoutWakeSplashText(text);
  return (
    <dialog
      ref={dialogRef}
      className="wakeSplash"
      aria-label={hasNote ? '醒记开屏' : '时醒正在启动'}
      onCancel={(event) => {
        event.preventDefault();
        setDismissed(true);
      }}
    >
      {launchNote && (
        <>
          <div className="wakeSplashLayout">
            <blockquote className={`wakeSplashText wakeSplashText--${style}`}>
              {splitAt ? (
                <>
                  <span>{text.slice(0, splitAt)}</span>
                  <span>{text.slice(splitAt)}</span>
                </>
              ) : (
                text
              )}
            </blockquote>
          </div>
          <button
            type="button"
            className="wakeSplashTap"
            aria-label="跳过开屏"
            onClick={() => setDismissed(true)}
          />
        </>
      )}
    </dialog>
  );
}
