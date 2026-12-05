import { useEffect, useRef, useState } from 'react';
import { Button, type ButtonSize, type ButtonVariant } from './Button';
import { DraftIcon } from './icons';
import { ClassifiedErrorNote } from '../bits';

const isAbortError = (e: unknown) => (e as Error)?.name === 'AbortError';

/**
 * A button that asks the AI to do one thing: it owns the working state, a way to stop, and the
 * error. Replaces the button + spinner + error block each editor used to copy.
 */
export function AIAssistButton({
  label, workingLabel = 'Working…', run, variant = 'secondary', size = 'sm', disabled, onDone
}: {
  /** What it does, as a verb: "Draft this for me". */
  label: string;
  /** Shown while it runs: "Writing a first draft…". */
  workingLabel?: string;
  run: (signal: AbortSignal) => Promise<void>;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  onDone?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);

  const go = async () => {
    const c = new AbortController();
    ctrl.current = c;
    setBusy(true);
    setError(null);
    try {
      await run(c.signal);
      if (!c.signal.aborted) onDone?.();
    } catch (e) {
      if (!c.signal.aborted && !isAbortError(e)) setError(e);
    } finally {
      if (ctrl.current === c) ctrl.current = null;
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Button variant={variant} size={size} icon={<DraftIcon size={16} />} loading={busy} disabled={disabled} onClick={() => void go()}>
          {busy ? workingLabel : label}
        </Button>
        {busy && (
          <Button variant="quiet" size={size} onClick={() => ctrl.current?.abort()}>Stop</Button>
        )}
      </div>
      {error != null && <ClassifiedErrorNote error={error} onDismiss={() => setError(null)} />}
    </div>
  );
}
