import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import {
  REDRAFT_PARTS, redraftableParts, redraftSummary, redraftWorld, snapshotWorld, undoRedraft, type RedraftPart, type RedraftUndo
} from '../ai/redraft';
import { Button, TextInput, DraftIcon, UndoIcon } from '../ui/kit';
import { ClassifiedErrorNote } from '../ui/bits';

const isAbortError = (e: unknown) => (e as Error)?.name === 'AbortError';
/**
 * "Redraft the whole world": tick the parts to draw again, add an optional note, and the AI
 * writes them anew. Only what the AI wrote is replaced; one Undo puts everything back.
 */
export function WorldRedraftPanel({ worldId, before, after, disabled }: {
  worldId: string;
  /** Save typing still waiting on its pause. */
  before?: () => Promise<void> | void;
  /** Reload what the screen holds, after the redraft and after an undo. */
  after?: () => Promise<void> | void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [ticked, setTicked] = useState<Set<RedraftPart>>(() => new Set(REDRAFT_PARTS.map((p) => p.id)));
  const [note, setNote] = useState('');
  const [progress, setProgress] = useState<string | null>(null);
  const [result, setResult] = useState<{ text: string; undo: RedraftUndo | null } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  const begun = (useLiveQuery(() => db.turns.where('worldId').equals(worldId).count(), [worldId]) ?? 0) > 0;
  const there = useLiveQuery(() => redraftableParts(worldId), [worldId]) ?? [];
  const parts = there.filter((id) => ticked.has(id));

  const toggle = (id: RedraftPart) => setTicked((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const go = async () => {
    const c = new AbortController();
    ctrl.current = c;
    setError(null);
    setResult(null);
    setProgress('Getting ready…');
    let undo: RedraftUndo | null = null;
    try {
      await before?.();
      undo = await snapshotWorld(worldId, 'Redraft the world');
      const r = await redraftWorld(worldId, parts, { note: note.trim() || undefined, signal: c.signal, onProgress: setProgress });
      await after?.();
      setNote('');
      setResult({ text: redraftSummary(r), undo: r.redrafted.length ? undo : null });
    } catch (e) {
      await after?.();
      if (c.signal.aborted || isAbortError(e)) {
        setResult({ text: 'Stopped. What finished was kept.', undo });
      } else {
        setError(e);
        if (undo) setResult({ text: 'Something went wrong part way. What finished was kept.', undo });
      }
    } finally {
      if (ctrl.current === c) ctrl.current = null;
      setProgress(null);
    }
  };

  const undoIt = async (u: RedraftUndo) => {
    setError(null);
    try {
      await undoRedraft(u);
      await after?.();
      setResult({ text: 'Put back as it was.', undo: null });
    } catch (e) {
      setError(e);
    }
  };

  const busy = progress !== null;

  if (!open) {
    return (
      <div>
        <Button variant="quiet" size="sm" icon={<DraftIcon size={16} />} disabled={disabled} onClick={() => setOpen(true)}>
          Redraft the whole world…
        </Button>
      </div>
    );
  }

  return (
    <div className="craft-row flex flex-col gap-3 p-4" role="group" aria-label="Redraft the whole world">
      <div className="text-sm font-semibold text-fg">Redraft the whole world</div>
      <p className="m-0 text-xs leading-relaxed text-fg-muted">
        The AI writes the ticked parts again. Only what it wrote is replaced: anything you wrote or edited stays, and the
        new draft fits around it.{' '}
        {begun
          ? 'The story has begun, so people and places keep who they are and get new sheets.'
          : 'People and places the AI made, that you have not touched, are replaced by new ones.'}
      </p>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {REDRAFT_PARTS.filter((p) => there.includes(p.id)).map((p) => (
          <label key={p.id} className="flex items-center gap-2 text-xs text-fg">
            <input type="checkbox" className="w-auto" checked={ticked.has(p.id)} disabled={busy} onChange={() => toggle(p.id)} />
            {p.label}
          </label>
        ))}
      </div>
      <TextInput
        value={note}
        maxLength={400}
        disabled={busy}
        onChange={(e) => setNote(e.target.value)}
        placeholder="What should be different? (optional) e.g. darker, set in winter, fewer nobles"
        aria-label="What should be different in the new draft (optional)"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary" size="sm" icon={<DraftIcon size={16} />} loading={busy}
          disabled={disabled || busy || parts.length === 0}
          onClick={() => void go()}
        >
          {busy ? progress : 'Redraft'}
        </Button>
        {busy && <Button variant="quiet" size="sm" onClick={() => ctrl.current?.abort()}>Stop</Button>}
        {!busy && <Button variant="quiet" size="sm" onClick={() => { setOpen(false); setResult(null); }}>Close</Button>}
        {!busy && result?.undo && (
          <Button variant="quiet" size="sm" icon={<UndoIcon size={16} />} onClick={() => void undoIt(result.undo!)}>
            Undo redraft
          </Button>
        )}
      </div>
      {result && <p className="m-0 text-xs leading-relaxed text-fg-muted" role="status">{result.text}</p>}
      {error != null && <ClassifiedErrorNote error={error} onDismiss={() => setError(null)} />}
    </div>
  );
}
