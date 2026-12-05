import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cx, variants } from './variants';

const button = variants(
  'ui-control inline-flex items-center justify-center gap-2 font-ui font-medium whitespace-nowrap select-none ' +
    'border rounded-md cursor-pointer transition-colors duration-150 ' +
    'disabled:opacity-50 disabled:cursor-default disabled:pointer-events-none',
  {
    variant: {
      primary: 'bg-accent text-on-accent border-accent shadow-sm hover:bg-accent-strong hover:border-accent-strong',
      secondary: 'bg-surface text-fg border-line-strong hover:bg-surface-2',
      quiet: 'bg-transparent text-fg-muted border-transparent hover:text-fg hover:bg-surface-2',
      danger: 'bg-surface text-danger border-line-strong hover:bg-danger-soft hover:border-danger'
    },
    size: {
      sm: 'h-8 px-3 text-xs',
      md: 'h-10 px-4 text-sm',
      lg: 'h-12 px-6 text-base'
    }
  },
  { variant: 'secondary', size: 'md' }
);

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a quiet spinner and blocks clicks; the label stays so the width doesn't jump. */
  loading?: boolean;
  /** An icon before the label. */
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant, size, loading, icon, className, children, disabled, type = 'button', ...rest }, ref
) {
  return (
    <button
      ref={ref}
      type={type}
      className={button({ variant, size }, className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Spin /> : icon}
      {children}
    </button>
  );
});

/** A small ring, for buttons that are working. */
export function Spin({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cx('inline-block size-3.5 rounded-full border-2 border-current border-r-transparent animate-spin motion-reduce:animate-none', className)}
    />
  );
}

const iconButton = variants(
  'ui-icon-btn inline-flex items-center justify-center rounded-md border border-transparent bg-transparent cursor-pointer ' +
    'text-fg-muted transition-colors duration-150 hover:text-fg hover:bg-surface-2 disabled:opacity-50 disabled:cursor-default',
  { size: { sm: 'size-8', md: 'size-10' } },
  { size: 'md' }
);

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  /** Required: an icon-only control must say what it does. */
  label: string;
  size?: 'sm' | 'md';
  children: ReactNode;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, size, className, children, type = 'button', ...rest }, ref
) {
  return (
    <button ref={ref} type={type} aria-label={label} title={label} className={iconButton({ size }, className)} {...rest}>
      {children}
    </button>
  );
});
