/**
 * WHILE A RECEIPT IS BEING READ — the file, how far along, and a way out.
 *
 * Every figure here is one the screen actually knows. A long receipt is cut
 * into pieces and each piece is read on its own, so "3 of 5 pieces read" is a
 * real count, and the bar moves only when a piece comes back. A single photo is
 * one piece, so the bar sits at "reading" until the answer lands; the moving
 * sweep inside it says "working", never a made-up percentage.
 *
 * Cancel stops the screen waiting. Nothing has been saved at this point — a
 * reading is only ever saved by his tap after the review — so there is nothing
 * to undo.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';

export type ReadStage = 'preparing' | 'reading' | 'checking';

export interface ReadProgress {
  readonly fileName: string;
  readonly stage: ReadStage;
  /** Pieces (or PDF pages) back from the scanner, out of how many were sent. */
  readonly done: number;
  readonly of: number;
  /** Set when an earlier reading didn't add up and it is being read again. */
  readonly attempt: { readonly n: number; readonly of: number; readonly because?: string } | null;
  readonly startedAt: number;
}

/** After this long the wait gets an explanation, not just a bar. */
export const SLOW_AFTER_MS = 15_000;

const STAGES: readonly { readonly key: ReadStage; readonly label: string }[] = [
  { key: 'preparing', label: 'Preparing the photo' },
  { key: 'reading', label: 'Reading the lines' },
  { key: 'checking', label: 'Checking the totals' },
];

/** How far the bar sits: only ever a stage, or pieces actually read. */
export function barFraction(p: Pick<ReadProgress, 'stage' | 'done' | 'of'>): number {
  if (p.stage === 'preparing') return 0.05;
  if (p.stage === 'checking') return 0.95;
  return p.of <= 0 ? 0.1 : 0.1 + 0.8 * (Math.min(p.done, p.of) / p.of);
}

export function ScanProgress({ progress, onCancel }: { progress: ReadProgress; onCancel: () => void }): ReactNode {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const elapsed = Math.max(0, now - progress.startedAt);
  const seconds = Math.floor(elapsed / 1000);
  const at = STAGES.findIndex((s) => s.key === progress.stage);

  return (
    <section className="scan-progress" aria-labelledby="scan-progress-file">
      <div className="scan-progress-head">
        <p id="scan-progress-file" className="scan-progress-file">
          {progress.fileName}
        </p>
        <p className="muted num">
          {seconds} second{seconds === 1 ? '' : 's'}
        </p>
      </div>

      <div className="scan-progress-track" aria-hidden="true">
        <span className="scan-progress-fill" style={{ transform: `scaleX(${barFraction(progress)})` }} />
        <span className="scan-progress-sweep" />
      </div>

      <ol className="scan-progress-stages" role="status" aria-live="polite">
        {STAGES.map((s, i) => (
          <li key={s.key} className={i < at ? 'is-done' : i === at ? 'is-now' : 'is-todo'}>
            <span className="scan-progress-dot" aria-hidden="true" />
            <span>
              {s.label}
              {i === at && '…'}
              {s.key === 'reading' && i === at && progress.of > 1 && (
                <span className="muted num">
                  {' '}
                  {progress.done} of {progress.of} pieces read
                </span>
              )}
              {i < at && <span className="visually-hidden"> (done)</span>}
            </span>
          </li>
        ))}
      </ol>

      {progress.attempt !== null && (
        <p className="muted">
          {progress.attempt.because ?? 'The first reading didn’t add up to the receipt’s total'}, so it is reading it
          again ({progress.attempt.n} of {progress.attempt.of}).
        </p>
      )}

      {elapsed >= SLOW_AFTER_MS && (
        <p className="scan-progress-slow">
          This is taking longer than usual. A long receipt can take up to a minute. Keep waiting, or cancel and
          try a sharper photo.
        </p>
      )}

      <div className="actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </section>
  );
}

/**
 * One reading at a time, for every scanner. `begin` hands back what that
 * reading may do — move its own progress, and ask whether it is still the
 * current one — so an answer that lands after Cancel, or after a new file was
 * chosen, is dropped instead of shown.
 */
export interface Reading {
  readonly live: () => boolean;
  readonly step: (patch: Partial<ReadProgress>) => void;
  readonly pieceBack: () => void;
  readonly end: () => void;
}

export function useReading(): {
  progress: ReadProgress | null;
  lastFile: File | null;
  begin: (file: File) => Reading;
  cancel: () => void;
  forget: () => void;
} {
  const run = useRef(0);
  const [progress, setProgress] = useState<ReadProgress | null>(null);
  const [lastFile, setLastFile] = useState<File | null>(null);

  const begin = (file: File): Reading => {
    run.current += 1;
    const mine = run.current;
    const live = (): boolean => run.current === mine;
    setLastFile(file);
    setProgress({ fileName: file.name, stage: 'preparing', done: 0, of: 0, attempt: null, startedAt: Date.now() });
    return {
      live,
      step: (patch) => {
        if (live()) setProgress((p) => (p === null ? p : { ...p, ...patch }));
      },
      pieceBack: () => {
        if (live()) setProgress((p) => (p === null ? p : { ...p, done: p.done + 1 }));
      },
      end: () => {
        if (live()) setProgress(null);
      },
    };
  };

  const cancel = (): void => {
    run.current += 1;
    setProgress(null);
  };

  const forget = (): void => {
    cancel();
    setLastFile(null);
  };

  return { progress, lastFile, begin, cancel, forget };
}

/** A reading that came back with nothing to work from: the reason, and two ways on. */
export function ReadFailed({
  what,
  reason,
  onRetry,
  onOther,
}: {
  /** "receipt", "job sheet", "recipe card", "menu". */
  what: string;
  reason: string;
  onRetry: () => void;
  onOther: () => void;
}): ReactNode {
  return (
    <section className="scan-failed" role="alert">
      <h2>The {what} couldn’t be read</h2>
      <p>{reason}</p>
      <p className="muted">Nothing was saved.</p>
      <div className="actions">
        <button type="button" className="primary" onClick={onRetry}>
          Try again
        </button>
        <button type="button" onClick={onOther}>
          Choose a different file
        </button>
      </div>
    </section>
  );
}

/** The file on screen, once read, and the way back to choosing another. */
export function ScanFile({
  name,
  what,
  busy,
  onOther,
}: {
  name: string;
  what: string;
  busy: boolean;
  onOther: () => void;
}): ReactNode {
  return (
    <div className="scan-file">
      <p className="scan-file-name">{name}</p>
      <button type="button" className="ghost" disabled={busy} onClick={onOther}>
        Scan a different {what}
      </button>
    </div>
  );
}
