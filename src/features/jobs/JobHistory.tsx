/**
 * HISTORY at the foot of a job's form — the trail `job_changes` has kept since
 * the first day (Rules 10 and 14), shown for the first time.
 *
 * Its own read, NOT part of the Jobs screen's gate: the form is fully usable
 * without it, so a failed read says so on this one line rather than blocking the
 * job. Read-only — the trail is never edited from the app.
 */

import { useState, type ReactNode } from 'react';
import { supabaseDb } from '../../data/client';
import { jobChangeRepository } from '../../data/repositories';
import type { JobId } from '../../engine/types';
import { historyLines } from '../../ui/jobHistory';
import { useAsync } from '../../ui/useAsync';

const FIRST = 8;

export function JobHistory({ jobId }: { readonly jobId: JobId }): ReactNode {
  const db = supabaseDb();
  const changes = useAsync(() => jobChangeRepository(db).forJob(jobId), [jobId]);
  const [all, setAll] = useState(false);

  return (
    <fieldset className="units job-history">
      <legend>History</legend>
      {changes.state.status === 'loading' && <p className="muted">Loading the history…</p>}
      {changes.state.status === 'error' && (
        <p className="muted">
          The history could not be loaded — the job itself is fine.{' '}
          <button type="button" className="link" onClick={changes.reload}>
            Try again
          </button>
        </p>
      )}
      {changes.state.status === 'ready' &&
        (() => {
          const lines = historyLines(changes.state.data);
          if (lines.length === 0) return <p className="muted">No changes since it was created.</p>;
          const shownLines = all ? lines : lines.slice(0, FIRST);
          return (
            <>
              <ol className="history">
                {shownLines.map((l, i) => (
                  <li key={i}>
                    <span>{l.what}</span>
                    <span className="muted num">{l.when}</span>
                  </li>
                ))}
              </ol>
              {!all && lines.length > FIRST && (
                <button type="button" className="link" onClick={() => setAll(true)}>
                  Show all {lines.length} changes
                </button>
              )}
            </>
          );
        })()}
    </fieldset>
  );
}
