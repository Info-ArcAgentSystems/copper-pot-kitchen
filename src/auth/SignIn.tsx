/**
 * The signed-out screens: sign in, forgot password, and set a new password.
 *
 * No sign-up, by design. Accounts are granted a kitchen through
 * `kitchen_members` by someone who already has access, so self-serve
 * registration would only ever produce the no_kitchen state (Rule 17) — and
 * `enable_signup = false` in supabase/config.toml says the same on the server.
 */

import { useState, type FormEvent, type ReactNode } from 'react';
import { resetLinkProblem, sendPasswordReset, setNewPassword, signIn } from './session';
import { useKitchen } from './kitchenState';
import { PasswordField } from './PasswordField';

function PotMark(): ReactNode {
  return (
    <svg className="auth-mark" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path d="M17 12c0-3 3-4 3-7M24 12c0-3 3-4 3-7M31 12c0-3 3-4 3-7" />
      <path d="M8 20h32M4 22h4M40 22h4" />
      <path d="M10 20v12c0 5 4 9 9 9h10c5 0 9-4 9-9V20" />
    </svg>
  );
}

function AuthLayout({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}): ReactNode {
  return (
    <main className="signin">
      <section className="auth-brand">
        <PotMark />
        <h1>Copper Pot Kitchen</h1>
        <p className="auth-tagline">Jobs, menus, shopping and prep for a private kitchen.</p>
        <p className="auth-promise">
          Every quantity and price shows where it came from. If something isn’t known, it says
          so.
        </p>
      </section>

      <section className="panel auth-panel" aria-labelledby="auth-title">
        <header className="panel-head">
          <div className="panel-head-text">
            <h2 id="auth-title">{title}</h2>
            <p className="panel-desc">{description}</p>
          </div>
        </header>
        <div className="panel-body">{children}</div>
        {footer !== undefined && <footer className="panel-foot auth-foot">{footer}</footer>}
      </section>
    </main>
  );
}

type Mode = 'sign_in' | 'forgot' | 'sent';

// Read once: the hash is cleared as soon as it has been looked at.
const LINK_PROBLEM = resetLinkProblem();

export function SignIn(): ReactNode {
  const { refresh } = useKitchen();
  const [mode, setMode] = useState<Mode>('sign_in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(
    LINK_PROBLEM === null
      ? null
      : `That reset link didn’t work (${LINK_PROBLEM}). Ask for a new one below.`,
  );
  const [busy, setBusy] = useState(false);

  const go = (next: Mode): void => {
    setMode(next);
    setError(null);
  };

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setError(null);

    try {
      if (mode === 'forgot') {
        await sendPasswordReset(email.trim());
        setMode('sent');
      } else {
        await signIn(email.trim(), password);
        await refresh();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  if (mode === 'sent') {
    return (
      <AuthLayout
        title="Check your email"
        description={
          <>
            If there’s an account for <strong>{email.trim()}</strong>, a link to set a new
            password is on its way. It can take a minute — check spam too.
          </>
        }
        footer={
          <button type="button" className="link" onClick={() => go('sign_in')}>
            Back to sign in
          </button>
        }
      >
        <div className="auth-form">
          <button type="button" onClick={() => go('forgot')}>
            Send it again
          </button>
        </div>
      </AuthLayout>
    );
  }

  const forgot = mode === 'forgot';

  return (
    <AuthLayout
      title={forgot ? 'Reset your password' : 'Sign in'}
      description={
        forgot
          ? 'Enter your email and we’ll send you a link to set a new password.'
          : 'Welcome back. Sign in to your kitchen.'
      }
      footer={
        forgot ? (
          <button type="button" className="link" onClick={() => go('sign_in')}>
            Back to sign in
          </button>
        ) : (
          <p className="panel-foot-note">
            New here? There’s no sign-up — ask the kitchen owner to add you.
          </p>
        )
      }
    >
      <form
        className="auth-form"
        onSubmit={(e) => {
          void submit(e);
        }}
      >
        <label htmlFor="email">Email</label>
        <input
          id="email"
          type="email"
          inputMode="email"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />

        {!forgot && (
          <>
            <div className="auth-label-row">
              <label htmlFor="password">Password</label>
              <button type="button" className="link" onClick={() => go('forgot')}>
                Forgot password?
              </button>
            </div>
            <PasswordField
              id="password"
              autoComplete="current-password"
              value={password}
              onChange={setPassword}
            />
          </>
        )}

        {error !== null && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        <button type="submit" className="primary" disabled={busy}>
          {forgot
            ? busy
              ? 'Sending…'
              : 'Send reset link'
            : busy
              ? 'Signing in…'
              : 'Sign in'}
        </button>
      </form>
    </AuthLayout>
  );
}

/**
 * Shown after arriving from a reset email. The link has already signed the
 * account in; this sets the password before the app opens.
 */
export function SetNewPassword({ onDone }: { onDone: () => void }): ReactNode {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (password !== again) {
      setError('The two passwords don’t match.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await setNewPassword(password);
      onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not set the password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title="Set a new password"
      description="Choose a new password for your account. You’ll use it next time you sign in."
    >
      <form
        className="auth-form"
        onSubmit={(e) => {
          void submit(e);
        }}
      >
        <label htmlFor="new-password">New password</label>
        <PasswordField
          id="new-password"
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
        />

        <label htmlFor="new-password-again">Type it again</label>
        <PasswordField
          id="new-password-again"
          autoComplete="new-password"
          value={again}
          onChange={setAgain}
        />

        {error !== null && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save password'}
        </button>
      </form>
    </AuthLayout>
  );
}
