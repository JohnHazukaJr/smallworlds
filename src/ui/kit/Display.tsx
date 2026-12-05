import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cx, variants } from './variants';
import { Spin } from './Button';

/** Tabs with arrow-key movement between them. */
export function Tabs<T extends string>({
  tabs, value, onChange, label, className
}: {
  tabs: Array<{ id: T; label: ReactNode }>;
  value: T;
  onChange: (id: T) => void;
  /** What the set of tabs is, for screen readers. */
  label: string;
  className?: string;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + tabs.length) % tabs.length;
    refs.current[next]?.focus();
    onChange(tabs[next].id);
  };
  return (
    <div role="tablist" aria-label={label} className={cx('flex gap-1 border-b border-line overflow-x-auto', className)}>
      {tabs.map((t, i) => {
        const active = t.id === value;
        return (
          <button
            key={t.id}
            ref={(el) => { refs.current[i] = el; }}
            role="tab"
            type="button"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => onKey(e, i)}
            className={cx(
              'ui-control h-10 px-3 -mb-px border-0 border-b-2 bg-transparent text-sm cursor-pointer whitespace-nowrap transition-colors duration-150',
              active ? 'border-accent text-fg font-medium' : 'border-transparent text-fg-muted hover:text-fg'
            )}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Pick one of a few options, shown side by side. Arrow keys move between them, as in a radio group.
 */
export function ChoiceGroup<T extends string>({
  options, value, onChange, label, className, size = 'md'
}: {
  options: Array<{ id: T; label: ReactNode; title?: string }>;
  value: T;
  onChange: (id: T) => void;
  label: string;
  className?: string;
  size?: 'sm' | 'md';
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + options.length) % options.length;
    refs.current[next]?.focus();
    onChange(options[next].id);
  };
  return (
    <div role="radiogroup" aria-label={label} className={cx('flex flex-wrap gap-2', className)}>
      {options.map((o, i) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            ref={(el) => { refs.current[i] = el; }}
            type="button"
            role="radio"
            aria-checked={on}
            title={o.title}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(o.id)}
            onKeyDown={(e) => onKey(e, i)}
            className={cx(
              'ui-control inline-flex items-center justify-center gap-2 rounded-md border cursor-pointer transition-colors duration-150',
              size === 'sm' ? 'h-8 px-3 text-xs' : 'h-10 px-3 text-sm',
              on ? 'border-accent bg-surface-2 text-fg font-medium' : 'border-line bg-surface text-fg-muted hover:text-fg hover:border-line-strong'
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

const badge = variants(
  'inline-flex items-center gap-1 rounded-full px-2 h-6 text-xs font-medium whitespace-nowrap',
  {
    tone: {
      neutral: 'bg-surface-2 text-fg-muted',
      accent: 'bg-surface-2 text-accent',
      success: 'bg-success-soft text-success',
      warn: 'bg-warn-soft text-warn',
      danger: 'bg-danger-soft text-danger'
    }
  },
  { tone: 'neutral' }
);

export function Badge({ tone, children, className }: { tone?: 'neutral' | 'accent' | 'success' | 'warn' | 'danger'; children: ReactNode; className?: string }) {
  return <span className={badge({ tone }, className)}>{children}</span>;
}

/** What a screen shows before it has anything: what goes here, and the way to start. */
export function EmptyState({
  title, body, action, art, className
}: { title: ReactNode; body?: ReactNode; action?: ReactNode; art?: ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-col items-center text-center gap-4 px-6 py-12 max-w-md mx-auto', className)}>
      {art}
      <h2 className="m-0 font-display text-xl font-normal text-fg">{title}</h2>
      {body && <p className="m-0 text-sm text-fg-muted">{body}</p>}
      {action}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cx('ui-skeleton h-4', className)} />;
}

/** A screen that is still loading: a quiet line, not a blank page. */
export function LoadingView({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-3 py-16 text-sm text-fg-muted">
      <Spin />
      <span>{label}</span>
    </div>
  );
}
