import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './variants';

/** A surface with a hairline and a little lift. */
export function Card({ className, interactive, ...rest }: HTMLAttributes<HTMLDivElement> & { interactive?: boolean }) {
  return (
    <div
      className={cx(
        'bg-surface border border-line rounded-lg shadow-sm',
        interactive && 'transition-shadow duration-150 hover:shadow-md hover:border-line-strong',
        className
      )}
      {...rest}
    />
  );
}

/**
 * A titled part of a page: heading, one line of help, actions on the right, then the content.
 * Replaces the small uppercase labels and dash-separated notes.
 */
export function Section({
  title, description, actions, children, className, id
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section className={cx('flex flex-col gap-4', className)} aria-labelledby={id ? `${id}-title` : undefined}>
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1 min-w-0">
          <h2 id={id ? `${id}-title` : undefined} className="m-0 text-lg font-semibold text-fg">{title}</h2>
          {description && <p className="m-0 text-sm text-fg-muted max-w-prose">{description}</p>}
        </div>
        {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

/** A screen's title block. */
export function PageHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 pb-6">
      <div className="flex flex-col gap-2 min-w-0">
        <h1 className="m-0 font-display text-2xl font-normal text-fg">{title}</h1>
        {description && <p className="m-0 text-base text-fg-muted max-w-prose">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </header>
  );
}
