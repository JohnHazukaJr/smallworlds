import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { cx } from './variants';

/**
 * Boxed fields. The base layer still styles bare inputs as underlines for screens not yet
 * moved; these classes override that, so a kit field looks the same everywhere.
 */
const control =
  'ui-control w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-fg font-ui ' +
  'placeholder:text-fg-faint transition-colors duration-150 hover:border-fg-faint ' +
  'focus:border-accent focus:outline-none aria-invalid:border-danger pointer-coarse:text-base';

export const TextInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function TextInput(
  { className, ...rest }, ref
) {
  return <input ref={ref} className={cx(control, 'h-10', className)} {...rest} />;
});

/** `snug` is only as tall as what is written in it, for a list of short ones. */
export const TextArea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { reading?: boolean; snug?: boolean }>(
  function TextArea({ className, reading, snug, ...rest }, ref) {
    return (
      <textarea
        ref={ref} rows={snug ? 1 : undefined}
        className={cx(control, 'leading-relaxed', snug ? 'field-sizing-content resize-none' : 'min-h-24 resize-y', reading && 'font-read text-base', className)}
        {...rest}
      />
    );
  }
);

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, ...rest }, ref
) {
  return <select ref={ref} className={cx(control, 'h-10 pr-8', className)} {...rest} />;
});

/**
 * A label, the control, then one line of help or an error. The control is a render prop so it
 * gets the ids that tie the label and the help text to it.
 */
export function FormField({
  label, help, error, children, className
}: {
  label: ReactNode;
  help?: ReactNode;
  error?: ReactNode;
  children: (ids: { id: string; describedBy?: string; invalid: boolean }) => ReactNode;
  className?: string;
}) {
  const id = useId();
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy = [error ? errorId : '', help ? helpId : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cx('flex flex-col gap-2', className)}>
      <label htmlFor={id} className="text-sm font-medium text-fg">{label}</label>
      {children({ id, describedBy, invalid: !!error })}
      {error && <p id={errorId} className="m-0 text-xs text-danger">{error}</p>}
      {help && !error && <p id={helpId} className="m-0 text-xs text-fg-muted">{help}</p>}
    </div>
  );
}
