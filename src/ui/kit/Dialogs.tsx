import { useEffect, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { Button } from './Button';
import { FormField, TextArea, TextInput } from './Field';
import { CloseIcon } from './icons';
import { cx } from './variants';

// ---------- confirm ----------

export interface ConfirmOptions {
  title: string;
  body?: ReactNode;
  /** The button that goes ahead, as a verb: "Delete world". */
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
  /** For permanent deletes: the person types this to confirm. */
  requireText?: string;
}

/** What the person picked in a dialog with two ways forward. */
export type Choice = 'confirm' | 'alt' | null;

/** Room for a few words in a dialog. */
export interface NoteField {
  label: string;
  placeholder?: string;
  help?: string;
  /** What it holds when it opens. */
  value?: string;
}

interface ConfirmState {
  open: (ConfirmOptions & { altLabel?: string; note?: NoteField; resolve: (choice: Choice, note: string) => void }) | null;
}
const useConfirmStore = create<ConfirmState>(() => ({ open: null }));

/**
 * Ask before something that matters. Resolves true when the person goes ahead.
 * Replaces window.confirm: same use, `if (!(await confirmDialog({...}))) return;`.
 */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return choiceDialog(options).then((choice) => choice === 'confirm');
}

/**
 * Ask with two ways forward and Cancel: resolves 'confirm' for the main button,
 * 'alt' for the second one (`altLabel`), or null for Cancel.
 */
export function choiceDialog(options: ConfirmOptions & { altLabel?: string }): Promise<Choice> {
  return new Promise((resolve) => {
    // A dialog already open answers "no" before the next one takes its place.
    useConfirmStore.getState().open?.resolve(null, '');
    useConfirmStore.setState({ open: { ...options, resolve } });
  });
}

/** Ask, with room for a few words. Resolves what they typed, which may be nothing, or null for Cancel. */
export function noteDialog(options: ConfirmOptions & { note: NoteField }): Promise<string | null> {
  return new Promise((resolve) => {
    useConfirmStore.getState().open?.resolve(null, '');
    useConfirmStore.setState({ open: { ...options, resolve: (choice, note) => resolve(choice === 'confirm' ? note.trim() : null) } });
  });
}

/** Mount once, near the root. */
export function ConfirmHost() {
  const open = useConfirmStore((s) => s.open);
  const ref = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState('');

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      setTyped(open.note?.value ?? '');
      el.showModal();
      // The first field gets the cursor. On a phone that brings up the keyboard, over the dialog's own buttons.
      if (open.note && !window.matchMedia('(pointer: fine)').matches) el.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus();
    }
    if (!open && el.open) el.close();
  }, [open]);

  const finish = (choice: Choice) => {
    open?.resolve(choice, typed);
    useConfirmStore.setState({ open: null });
  };
  const blocked = !!open?.requireText && typed.trim() !== open.requireText.trim();

  return (
    <dialog
      ref={ref}
      className="ui-dialog"
      aria-labelledby="confirm-title"
      onCancel={(e) => { e.preventDefault(); finish(null); }}
    >
      {open && (
        <form
          method="dialog"
          className="flex flex-col gap-4 p-6"
          onSubmit={(e) => { e.preventDefault(); if (!blocked) finish('confirm'); }}
        >
          <h2 id="confirm-title" className="m-0 text-lg font-semibold text-fg">{open.title}</h2>
          {open.body && <div className="text-sm text-fg-muted">{open.body}</div>}
          {open.requireText && (
            <label className="flex flex-col gap-2 text-sm text-fg">
              <span>Type <strong>{open.requireText}</strong> to confirm.</span>
              <TextInput value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus autoComplete="off" />
            </label>
          )}
          {open.note && (
            <FormField label={open.note.label} help={open.note.help}>
              {({ id, describedBy }) => (
                <TextArea
                  id={id} aria-describedby={describedBy} value={typed} placeholder={open.note!.placeholder}
                  onChange={(e) => setTyped(e.target.value)} onFocus={(e) => e.target.select()} enterKeyHint="go"
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
                    e.preventDefault();
                    finish('confirm');
                  }}
                />
              )}
            </FormField>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="quiet" onClick={() => finish(null)} autoFocus={!open.requireText}>
              {open.cancelLabel ?? 'Cancel'}
            </Button>
            {open.altLabel && (
              <Button variant="secondary" onClick={() => finish('alt')}>{open.altLabel}</Button>
            )}
            <Button type="submit" variant={open.tone === 'danger' ? 'danger' : 'primary'} disabled={blocked}>
              {open.confirmLabel}
            </Button>
          </div>
        </form>
      )}
    </dialog>
  );
}

// ---------- toasts ----------

interface Toast {
  id: number;
  message: string;
  action?: { label: string; onClick: () => void };
  tone: 'default' | 'danger';
}
interface ToastState { toasts: Toast[] }
const useToastStore = create<ToastState>(() => ({ toasts: [] }));
let nextToast = 1;

/** A short note at the bottom of the screen: "Saved", or "Archived" with Undo. Gives back a way to clear it early. */
export function toast(message: string, opts: { action?: Toast['action']; tone?: Toast['tone']; ms?: number } = {}): () => void {
  const id = nextToast++;
  useToastStore.setState((s) => ({ toasts: [...s.toasts.slice(-2), { id, message, action: opts.action, tone: opts.tone ?? 'default' }] }));
  window.setTimeout(() => dismissToast(id), opts.ms ?? (opts.action ? 7000 : 3500));
  return () => dismissToast(id);
}

function dismissToast(id: number) {
  useToastStore.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

/** Mount once, near the root. Sits above the phone tab bar. */
export function ToastHost({ bottomInset = '0px' }: { bottomInset?: string }) {
  const toasts = useToastStore((s) => s.toasts);
  return (
    <div
      aria-live="polite"
      className="fixed left-1/2 -translate-x-1/2 z-50 flex flex-col items-center gap-2 pointer-events-none px-4 w-full max-w-md"
      style={{ bottom: `calc(16px + ${bottomInset})` }}
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cx(
            'pointer-events-auto flex items-center gap-3 w-full rounded-md border border-line bg-fg px-4 py-3 text-sm shadow-lg animate-fade',
            t.tone === 'danger' ? 'text-danger-soft' : 'text-canvas'
          )}
        >
          <span className="flex-1">{t.message}</span>
          {t.action && (
            <button
              type="button"
              className="border-0 bg-transparent text-sm font-semibold text-canvas underline underline-offset-2 cursor-pointer"
              onClick={() => { t.action!.onClick(); dismissToast(t.id); }}
            >
              {t.action.label}
            </button>
          )}
          <button type="button" aria-label="Dismiss" className="border-0 bg-transparent text-canvas opacity-70 cursor-pointer p-1" onClick={() => dismissToast(t.id)}>
            <CloseIcon size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}
