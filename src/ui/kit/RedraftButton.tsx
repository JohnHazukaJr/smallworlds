import { useEffect, useRef, useState } from 'react';
import { Button, type ButtonSize } from './Button';
import { TextInput } from './Field';
import { DraftIcon, UndoIcon } from './icons';
import { ClassifiedErrorNote } from '../bits';
import { snapshotWorld, undoRedraft, type RedraftOpts, type RedraftUndo } from '../../ai/redraft';

const isAbortError = (e: unknown) => (e as Error)?.name === 'AbortError';

type Phase =
  | { kind: 'idle' }
  | { kind: 'asking' }
  | { kind: 'busy' }
  | { kind: 'done'; undo: RedraftUndo }
  | { kind: 'nothing' };

/**
 * "Redraft": a new AI draft of one part, in place of what the AI wrote before. It asks for an
 * optional note to steer the new draft, and offers one-step Undo after.
 *
 * `run` returns false when nothing there is the AI's to replace (it is all the author's own).
 * `before` saves typing still waiting on its pause; `after` reloads what the screen holds,
 * after the redraft and after an undo.
 */
export function RedraftButton({
  worldId, what, run, before, after, size = 'sm', disabled
}: {
  worldId: string;
  /** The part, as a noun phrase: "the opening", "Ada's sheet". */
  what: string;
  run: (opts: RedraftOpts & { signal: AbortSignal }) => Promise<boolean>;
  before?: () => Promise<void> | void;
  after?: () => Promise<void> | void;
  size?: ButtonSize;
  disabled?: boolean;
}) {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [note, setNote] = useState('');
  const [error, setError] = useState<unknown>(null);
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);

  const go = async () => {
    const c = new AbortController();
    ctrl.current = c;
    setPhase({ kind: 'busy' });
    setError(null);
    try {
      await before?.();
      const undo = await snapshotWorld(worldId, `Redraft ${what}`);
      const wrote = await run({ note: note.trim() || undefined, signal: c.signal });
      if (c.signal.aborted) {
        setPhase({ kind: 'idle' });
        return;
      }
      await after?.();
      setNote('');
      setPhase(wrote ? { kind: 'done', undo } : { kind: 'nothing' });
    } catch (e) {
      if (!c.signal.aborted && !isAbortError(e)) setError(e);
      setPhase({ kind: 'idle' });
    } finally {
      if (ctrl.current === c) ctrl.current = null;
    }
  };

  const undo = async (u: RedraftUndo) => {
    setError(null);
    try {
      await undoRedraft(u);
      await after?.();
      setPhase({ kind: 'idle' });
    } catch (e) {
      setError(e);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {phase.kind === 'asking' ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => { e.preventDefault(); void go(); }}
        >
          <TextInput
            autoFocus
            value={note}
            maxLength={400}
            onChange={(e) => setNote(e.target.value)}
            placeholder="What should be different? (optional)"
            aria-label={`What should be different in ${what} (optional)`}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="secondary" size={size} icon={<DraftIcon size={16} />}>Redraft</Button>
            <Button variant="quiet" size={size} onClick={() => setPhase({ kind: 'idle' })}>Cancel</Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="quiet" size={size} icon={<DraftIcon size={16} />}
            loading={phase.kind === 'busy'} disabled={disabled || phase.kind === 'busy'}
            onClick={() => setPhase({ kind: 'asking' })}
          >
            {phase.kind === 'busy' ? 'Redrafting…' : 'Redraft'}
          </Button>
          {phase.kind === 'busy' && (
            <Button variant="quiet" size={size} onClick={() => ctrl.current?.abort()}>Stop</Button>
          )}
          {phase.kind === 'done' && (
            <Button variant="quiet" size={size} icon={<UndoIcon size={16} />} onClick={() => void undo(phase.undo)}>
              Undo redraft
            </Button>
          )}
          {phase.kind === 'nothing' && (
            <span className="text-xs text-fg-muted" role="status">
              Nothing to redraft: {what} is your own writing.
            </span>
          )}
        </div>
      )}
      {error != null && <ClassifiedErrorNote error={error} onDismiss={() => setError(null)} />}
    </div>
  );
}
