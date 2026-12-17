/**
 * Sign in, sign out, and the current session.
 *
 * This is the second and last file permitted to import the Supabase client —
 * `tests/data/purity.test.ts` names it explicitly rather than the rule being
 * widened. Auth is genuinely a client concern; everything else goes through a
 * repository.
 *
 * There is no sign-up. Rule: the app ships empty and has one owner plus named
 * collaborators, added through `kitchen_members` by someone who already has
 * access. A self-serve sign-up would create accounts with no kitchen, which is
 * exactly the state Rule 17 wants to be deliberate.
 */

import { supabaseClient } from '../data/client';

export interface SignedInUser {
  readonly id: string;
  readonly email: string | null;
}

export class SignInError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SignInError';
  }
}

export async function signIn(email: string, password: string): Promise<SignedInUser> {
  const { data, error } = await supabaseClient().auth.signInWithPassword({ email, password });

  // Supabase deliberately does not say which of the two was wrong, and neither
  // does this — repeating the message back is the whole point.
  if (error !== null) throw new SignInError(error.message);
  if (data.user === null) throw new SignInError('Sign in returned no user.');

  return { id: data.user.id, email: data.user.email ?? null };
}

/*
 * Password reset.
 *
 * The reset email links back to this site with `#…type=recovery` (or an
 * `#error=…` when the link has expired). Both are read ONCE, at module load,
 * before the Supabase client is first created — the client consumes the hash
 * and clears it, so reading it later would find nothing.
 */
const LOAD_HASH = typeof window === 'undefined' ? '' : window.location.hash;
const LOAD_PARAMS = new URLSearchParams(LOAD_HASH.replace(/^#/, ''));

/** True when this page was opened from a password-reset email. */
export function arrivedFromResetLink(): boolean {
  return LOAD_PARAMS.get('type') === 'recovery';
}

/** The reason a reset link was refused (usually: it expired), or null. */
export function resetLinkProblem(): string | null {
  const description = LOAD_PARAMS.get('error_description');
  if (description === null) return null;
  // Leave the address bar clean; the message is shown once on the sign-in screen.
  if (typeof window !== 'undefined') {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }
  return description.replace(/\+/g, ' ');
}

/** Sends the reset email. Supabase does not say whether the address exists. */
export async function sendPasswordReset(email: string): Promise<void> {
  const { error } = await supabaseClient().auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}/`,
  });
  if (error !== null) throw new SignInError(error.message);
}

/** Sets a new password for the account signed in through the reset link. */
export async function setNewPassword(password: string): Promise<void> {
  const { error } = await supabaseClient().auth.updateUser({ password });
  if (error !== null) throw new SignInError(error.message);
}

/** Fires when Supabase reports a password-recovery sign-in. Returns an unsubscribe. */
export function onPasswordRecovery(handler: () => void): () => void {
  const { data } = supabaseClient().auth.onAuthStateChange((event) => {
    if (event === 'PASSWORD_RECOVERY') handler();
  });
  return () => data.subscription.unsubscribe();
}

export async function signOut(): Promise<void> {
  const { error } = await supabaseClient().auth.signOut();
  if (error !== null) throw new SignInError(error.message);
}

export async function currentUser(): Promise<SignedInUser | null> {
  const { data } = await supabaseClient().auth.getUser();
  return data.user === null ? null : { id: data.user.id, email: data.user.email ?? null };
}

/** Fires on sign-in, sign-out and token refresh. Returns an unsubscribe. */
export function onAuthChange(handler: (user: SignedInUser | null) => void): () => void {
  const { data } = supabaseClient().auth.onAuthStateChange((_event, session) => {
    const user = session?.user ?? null;
    handler(user === null ? null : { id: user.id, email: user.email ?? null });
  });

  return () => data.subscription.unsubscribe();
}
