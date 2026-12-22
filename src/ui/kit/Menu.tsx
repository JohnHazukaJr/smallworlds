import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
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

/** The list opens over everything else on the page, so what the button is in can't cut it off. */
const ON_TOP = typeof HTMLElement !== 'undefined' && 'popover' in HTMLElement.prototype;
/** Pixels between the list and its button, and between it and the edge of the screen. */
const GAP = 4;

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
    list.current?.querySelector<HTMLButtonElement>('[role=menuitem]:not([disabled])')?.focus({ preventScroll: true });
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  // Beside its button, on the side asked for unless there is only room on the other.
  useLayoutEffect(() => {
    const [el, button] = [list.current, root.current];
    if (!open || !ON_TOP || !el || !button) return;
    el.showPopover();
    const place = () => {
      const at = button.getBoundingClientRect();
      const [over, under] = [at.top - GAP * 2, window.innerHeight - at.bottom - GAP * 2];
      el.style.maxHeight = '';
      const up = side === 'above' ? over >= Math.min(el.offsetHeight, under) : under < Math.min(el.offsetHeight, over);
      el.style.maxHeight = `${up ? over : under}px`;
      el.style.top = `${up ? at.top - GAP - el.offsetHeight : at.bottom + GAP}px`;
      const left = align === 'end' ? at.right - el.offsetWidth : at.left;
      el.style.left = `${Math.max(GAP, Math.min(left, window.innerWidth - el.offsetWidth - GAP))}px`;
    };
    place();
    window.addEventListener('scroll', place, { capture: true, passive: true });
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, { capture: true });
      window.removeEventListener('resize', place);
    };
  }, [open, side, align, items.length]);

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
          popover={ON_TOP ? 'manual' : undefined}
          onKeyDown={onKey}
          className={cx(
            'min-w-48 py-1 px-0 bg-surface border border-solid border-line rounded-md shadow-lg animate-fade',
            ON_TOP ? 'fixed inset-auto m-0 overflow-y-auto' : cx(
              'absolute z-50', side === 'above' ? 'bottom-full mb-1' : 'top-full mt-1', align === 'end' ? 'right-0' : 'left-0'
            )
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
