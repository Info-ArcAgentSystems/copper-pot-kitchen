/**
 * PANEL — the one box every part of a screen goes in.
 *
 * Asked for 17 Dec: "every details is inside the box", so he can always tell
 * which instructions belong to which part of a screen. Modelled on a settings
 * page: a header bar naming the part and saying what it is for, rows inside it
 * (a label and a line of explanation on the left, the value or control on the
 * right), and a footer bar holding that part's buttons — so an action is never
 * further from its explanation than the panel it sits in.
 *
 * A danger panel (restore, delete everything) is the same shape with a red edge
 * and title, so it reads as different before a word of it is read.
 */
import { useId, type ReactNode } from 'react';

export function Panel({
  title,
  description,
  tone = 'default',
  footer,
  footerNote,
  actions,
  children,
}: {
  readonly title: string;
  /** Buttons that belong to the whole panel, at the right of its header bar ("Add a customer"). */
  readonly actions?: ReactNode;
  /** One or two sentences: what this part of the screen is for. */
  readonly description?: ReactNode;
  readonly tone?: 'default' | 'danger';
  /** The buttons for this part. They sit at the right of the footer bar. */
  readonly footer?: ReactNode;
  /** A short line at the left of the footer bar, beside the buttons. */
  readonly footerNote?: ReactNode;
  readonly children?: ReactNode;
}): ReactNode {
  const id = useId();
  return (
    <section className={tone === 'danger' ? 'panel is-danger' : 'panel'} aria-labelledby={id}>
      <header className="panel-head">
        <div className="panel-head-text">
          <h2 id={id}>{title}</h2>
          {description !== undefined && <p className="panel-desc">{description}</p>}
        </div>
        {actions !== undefined && <div className="panel-head-actions">{actions}</div>}
      </header>
      {children !== undefined && children !== null && children !== false && (
        <div className="panel-body">{children}</div>
      )}
      {(footer !== undefined || footerNote !== undefined) && (
        <footer className="panel-foot">
          {footerNote !== undefined && <p className="panel-foot-note">{footerNote}</p>}
          {footer !== undefined && <div className="panel-foot-actions">{footer}</div>}
        </footer>
      )}
    </section>
  );
}

/**
 * One row of a panel: what it is on the left, the value or control on the
 * right. On a phone the two stack, label first.
 */
export function PanelRow({
  label,
  hint,
  children,
}: {
  readonly label: string;
  /** A line of explanation under the label. */
  readonly hint?: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="panel-row">
      <div className="panel-row-label">
        <p className="panel-row-title">{label}</p>
        {hint !== undefined && <p className="panel-row-hint">{hint}</p>}
      </div>
      <div className="panel-row-value">{children}</div>
    </div>
  );
}

/** A full-width row: a form field, a message, anything that needs the whole width. */
export function PanelBlock({ children }: { readonly children: ReactNode }): ReactNode {
  return <div className="panel-block">{children}</div>;
}
