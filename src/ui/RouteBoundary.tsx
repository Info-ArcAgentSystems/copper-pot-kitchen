/**
 * NO BLANK SCREENS. If a screen throws while drawing, or its code cannot be
 * downloaded, this shows what happened and one way out — instead of the white
 * page React leaves behind.
 *
 * The common case is not a bug: Vercel deploys a new version while the app is
 * open, and the next tab he taps asks for a file the new deploy has replaced.
 * That is said as what it is — "a newer version is ready" — with a Reload.
 * Anything else says the screen could not be shown, keeps the message for
 * whoever debugs it, and offers the same Reload. Nothing is lost: every saved
 * change is in the database already.
 *
 * Reset by a `key` on the route, so moving to another tab tries again.
 * No DOM globals beyond `location.reload`, reached through `globalThis`.
 */

import { Component, type ReactNode } from 'react';

interface State {
  readonly error: Error | null;
}

/** Errors that mean "this file is from an older deploy", not "this screen is broken". */
export function isStaleChunk(message: string): boolean {
  return /dynamically imported module|Importing a module script failed|Loading chunk|error loading dynamically/i.test(
    message,
  );
}

const reload = (): void => {
  (globalThis as unknown as { location?: { reload: () => void } }).location?.reload();
};

export class RouteBoundary extends Component<{ readonly children: ReactNode }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (error === null) return this.props.children;

    const stale = isStaleChunk(error.message);
    return (
      <div className="route-error" role="alert">
        <h2>{stale ? 'A newer version of the app is ready' : 'This screen could not be shown'}</h2>
        <p className="muted">
          {stale
            ? 'The app was updated while it was open. Reload to get the new version — nothing you saved is lost.'
            : 'Something went wrong drawing it. Nothing you saved is lost. Reload to try again, or open another tab.'}
        </p>
        <button type="button" className="primary" onClick={reload}>
          Reload
        </button>
        {!stale && <p className="hint muted">Details: {error.message}</p>}
      </div>
    );
  }
}
