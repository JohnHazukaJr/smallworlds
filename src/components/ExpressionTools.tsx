import { useRef, useState } from 'react';
import { generateCharacterPortrait, imageModelAcceptsRefs } from '../ai/image';
import { configuredImageModel } from '../ai/models';
import type { PortraitStyle } from '../ai/portrait';
import { formatUserError } from '../errors';
import {
  EXPRESSION_LABEL, expressionPrompt, expressionsOffered, expressionsWithheldNote,
  type ExpressionKey, type Expressions
} from '../expressions';
import type { Character, World } from '../types';
import { ErrorNote } from '../ui/bits';
import { downscaleImage } from '../ui/image';
import { Button } from '../ui/kit';
import { characterPortraits } from '../worldOps';

function aborted(e: unknown): boolean {
  return e instanceof Error && e.name === 'AbortError';
}

/**
 * Their face in other moods, made from the main photo, one picture each.
 * Shown beside their lines when a line reads that way. Nothing is made until asked.
 */
export function ExpressionTools({
  character, world, look, onChange
}: {
  character: Character;
  world: World | null;
  /** Realistic or comic, as picked above. */
  look: PortraitStyle;
  onChange: (next: { expressions: Expressions }) => void | Promise<void>;
}) {
  const abortRef = useRef<AbortController | null>(null);
  const madeRef = useRef<Expressions>(character.expressions ?? {});
  madeRef.current = character.expressions ?? {};
  const [making, setMaking] = useState<ExpressionKey | null>(null);
  const [queue, setQueue] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState('');

  const mature = !!world?.ai.mature;
  const offered = expressionsOffered(character, { mature });
  const withheld = expressionsWithheldNote(character, { mature });
  const made = character.expressions ?? {};
  const hasFace = characterPortraits(character).length > 0;
  const model = configuredImageModel(world);
  const keepsFaces = !!model && imageModelAcceptsRefs(model.provider, model.model);
  const missing = offered.filter((k) => !made[k]);
  const busy = making !== null;

  const save = async (next: Expressions) => {
    madeRef.current = next;
    await onChange({ expressions: next });
  };

  const makeOne = async (key: ExpressionKey, signal: AbortSignal) => {
    if (!world) throw new Error('Open a world before making faces.');
    setMaking(key);
    const url = await generateCharacterPortrait({
      world, character, style: look, scene: expressionPrompt(key, { mature }), signal
    });
    const small = await downscaleImage(url);
    await save({ ...madeRef.current, [key]: small });
  };

  const run = async (keys: ExpressionKey[]) => {
    if (busy) {
      abortRef.current?.abort();
      return;
    }
    if (keys.length === 0) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setError('');
    setQueue({ done: 0, total: keys.length });
    try {
      for (let i = 0; i < keys.length; i++) {
        if (controller.signal.aborted) break;
        await makeOne(keys[i], controller.signal);
        setQueue({ done: i + 1, total: keys.length });
      }
    } catch (e) {
      setError(aborted(e) ? 'Stopped. The faces already made are kept.' : formatUserError(e));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setMaking(null);
      setQueue(null);
    }
  };

  const remove = (key: ExpressionKey) => {
    const next = { ...madeRef.current };
    delete next[key];
    void Promise.resolve(save(next)).catch((e) => setError(formatUserError(e)));
  };

  if (!hasFace) {
    return (
      <p className="m-0 text-xs text-fg-muted">
        Faces: add or generate a main photo first. Each face is made from it.
      </p>
    );
  }

  return (
    <section aria-label="Faces" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="m-0 flex-1 text-xs font-semibold text-fg-muted">
          Faces · {offered.filter((k) => made[k]).length}/{offered.length}
        </h4>
        {keepsFaces && (
          <Button size="sm" variant={busy ? 'danger' : 'secondary'} disabled={!busy && missing.length === 0}
            onClick={() => void run(missing)}>
            {busy
              ? `Stop${queue ? ` (${queue.done}/${queue.total})` : ''}`
              : missing.length === offered.length ? `Make ${missing.length} faces` : `Make ${missing.length} missing`}
          </Button>
        )}
      </div>
      <div role="list" aria-label="Faces" className="flex flex-wrap gap-3">
        {offered.map((key) => {
          const url = made[key];
          const label = EXPRESSION_LABEL[key];
          return (
            <div key={key} role="listitem" className="flex w-16 flex-col items-center gap-1">
              <div className="relative size-14 overflow-hidden rounded-md border border-line bg-surface-2">
                {url
                  ? <img src={url} alt={`${character.name || 'Character'}, ${label.toLowerCase()}`} className="size-full object-cover" />
                  : <span className="flex size-full items-center justify-center text-xs text-fg-muted">
                      {making === key ? '…' : '—'}
                    </span>}
              </div>
              <span className="text-xs text-fg">{label}</span>
              {keepsFaces && (
                <div className="flex gap-1">
                  <button type="button" className="btn-quiet text-xs text-fg-muted" disabled={busy}
                    aria-label={`${url ? 'Redo' : 'Make'} ${label.toLowerCase()} face`}
                    onClick={() => void run([key])}>
                    {url ? 'Redo' : 'Make'}
                  </button>
                  {url && (
                    <button type="button" className="btn-quiet text-xs text-fg-muted" disabled={busy}
                      aria-label={`Remove ${label.toLowerCase()} face`} onClick={() => remove(key)}>
                      ×
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <p className="m-0 text-xs text-fg-muted">
        {keepsFaces
          ? `Shown beside their lines when a line reads that way. Each face is one picture from your image model.${withheld ? ` ${withheld}` : ''}`
          : 'Faces need an image model that can keep a face from a photo. Pick one in Settings.'}
      </p>
      {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
    </section>
  );
}
