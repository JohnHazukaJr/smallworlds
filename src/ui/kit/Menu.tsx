import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from './variants';
import { IconButton } from './Button';
import { MoreIcon } from './icons';

export interface MenuItem {
  label: string;
  onSelect: () => void;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  /** A line above this item. */
  separated?: boolean;
}

/**
 * An overflow menu: a button that opens a short list. Arrow keys move, Escape closes and returns
 * focus to the button, a click outside closes.
 */
export function Menu({
  items, label = 'More', trigger, align = 'end', side = 'below', className
}: {
  items: MenuItem[];
  label?: string;
  /** A custom trigger; defaults to a "more" icon button. */
  trigger?: (props: { open: boolean; toggle: () => void; id: string }) => ReactNode;
  align?: 'start' | 'end';
  /** Open upward, for a button near the bottom of the screen. */
  side?: 'below' | 'above';
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const enabled = items.filter((i) => !i.disabled);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    list.current?.querySelector<HTMLButtonElement>('[role=menuitem]:not([disabled])')?.focus();
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    root.current?.querySelector<HTMLButtonElement>('[aria-haspopup]')?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]:not([disabled])') ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); buttons[(at + 1) % buttons.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); buttons[(at - 1 + buttons.length) % buttons.length]?.focus(); }
    else if (e.key === 'Tab') setOpen(false);
  };
  const toggle = () => setOpen((o) => !o);

  return (
    <div ref={root} className={cx('relative inline-flex', className)}>
      {trigger ? trigger({ open, toggle, id }) : (
        <IconButton label={label} aria-haspopup="menu" aria-expanded={open} aria-controls={id} onClick={toggle}>
          <MoreIcon />
        </IconButton>
      )}
      {open && enabled.length > 0 && (
        <div
          ref={list}
          id={id}
          role="menu"
          onKeyDown={onKey}
          className={cx(
            'absolute z-50 min-w-48 py-1 bg-surface border border-line rounded-md shadow-lg animate-fade',
            side === 'above' ? 'bottom-full mb-1' : 'top-full mt-1',
            align === 'end' ? 'right-0' : 'left-0'
          )}
        >
          {items.map((item) => (
            <div key={item.label}>
              {item.separated && <div role="separator" className="my-1 h-px bg-line" />}
              <button
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => { setOpen(false); item.onSelect(); }}
                className={cx(
                  'ui-control flex w-full items-center gap-3 h-9 px-3 border-0 bg-transparent text-left text-sm cursor-pointer',
                  'hover:bg-surface-2 focus:bg-surface-2 focus:outline-none disabled:opacity-50 disabled:cursor-default',
                  item.danger ? 'text-danger' : 'text-fg'
                )}
              >
                {item.icon && <span className="text-fg-muted">{item.icon}</span>}
                {item.label}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
