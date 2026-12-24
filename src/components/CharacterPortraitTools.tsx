import { useRef, useState } from 'react';
import { generateCharacterPortrait } from '../ai/image';
import {
  rememberedPortraitFraming, rememberedPortraitStyle, rememberPortraitFraming, rememberPortraitStyle,
  type PortraitFraming, type PortraitStyle
} from '../ai/portrait';
import { formatUserError } from '../errors';
import type { Character, World } from '../types';
import { ErrorNote } from '../ui/bits';
import { Button } from '../ui/kit';
import { ExpressionTools } from './ExpressionTools';
import { PhotosFromWorldButton } from './FromWorld';
import { LivingAvatarTools } from './LivingAvatarTools';
import { fileToPortraitImage } from '../ui/image';
import { ACCENT } from '../ui/theme';
import {
  addFigureTo, addPortraitTo, characterPortraits, MAX_CHARACTER_PORTRAITS, portraitsPatch, portraitStylesPatch,
  saveCharacterPictures, type CharacterPicturePatch
} from '../worldOps';

function aborted(e: unknown): boolean {
  return e instanceof Error && e.name === 'AbortError';
}

const chipStyle = (on: boolean) => ({
  fontSize: 'var(--text-xs)', padding: '6px 12px', minHeight: 36,
  borderColor: on ? ACCENT : undefined,
  fontWeight: on ? 600 : 500
});

/**
 * Photo gallery for one character. The first photo is the avatar and the face
 * the story's pictures keep. Head-and-shoulders portraits join that list.
 * Full-body and scene pictures go to their own row and never become the avatar.
 */
export function CharacterPortraitTools({
  character,
  world,
  onSaved
}: {
  character: Character;
  world: World | null;
  /**
   * Told what was saved, so an open card can show it. The tools save to the
   * database themselves, from the stored row: this must not write it again.
   */
  onSaved?: (saved: CharacterPicturePatch) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [style, setStyle] = useState<PortraitStyle>(rememberedPortraitStyle);
  const [framing, setFraming] = useState<PortraitFraming>(rememberedPortraitFraming);
  const [scene, setScene] = useState('');
  const [uploadBusy, setUploadBusy] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  /** The last generate failed (not stopped): offer to run it again. */
  const [canRetry, setCanRetry] = useState(false);
  const gallery = characterPortraits(character);
  const figures = character.figures ?? [];
  const full = gallery.length >= MAX_CHARACTER_PORTRAITS;
  const figuresFull = figures.length >= MAX_CHARACTER_PORTRAITS;
  /** Head and shoulders with no scene is a portrait; anything else is a figure. */
  const makesFigure = framing === 'full' || !!scene.trim();
  const targetFull = makesFigure ? figuresFull : full;
  const busy = uploadBusy || generating;

  /** Save a change built from the stored row, then show it on the open card. */
  const save = async (change: Parameters<typeof saveCharacterPictures>[1]): Promise<boolean> => {
    const saved = await saveCharacterPictures(character.id, change);
    if (saved) onSaved?.(saved);
    return !!saved;
  };
  const saveQuietly = (change: Parameters<typeof saveCharacterPictures>[1]) => {
    void save(change).catch((e) => setError(formatUserError(e)));
  };

  const chooseStyle = (next: PortraitStyle) => {
    setStyle(next);
    rememberPortraitStyle(next);
  };
  const chooseFraming = (next: PortraitFraming) => {
    setFraming(next);
    rememberPortraitFraming(next);
  };

  const onFile = async (file: File) => {
    if (full) {
      setError(`Up to ${MAX_CHARACTER_PORTRAITS} photos per character.`);
      return;
    }
    setUploadBusy(true);
    setError('');
    try {
      const url = await fileToPortraitImage(file);
      if (!await save((row) => addPortraitTo(row, url))) {
        setError(`Up to ${MAX_CHARACTER_PORTRAITS} photos per character.`);
      }
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setUploadBusy(false);
    }
  };

  const generate = async () => {
    if (generating) {
      abortRef.current?.abort();
      return;
    }
    if (!world) {
      setError('Open a world before generating a portrait.');
      return;
    }
    if (targetFull) {
      setError(makesFigure
        ? `Up to ${MAX_CHARACTER_PORTRAITS} full-body and scene pictures per character. Remove one first.`
        : `Up to ${MAX_CHARACTER_PORTRAITS} photos per character.`);
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setGenerating(true);
    setError('');
    setNote('');
    setCanRetry(false);
    try {
      const url = await generateCharacterPortrait({
        world,
        character,
        style,
        framing,
        scene,
        signal: controller.signal,
        onNote: setNote
      });
      // Stop was pressed while it came back: keep nothing.
      if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      // The style is recorded, so later pictures in this style pick this face as their reference.
      const kept = await save((row) => (makesFigure ? addFigureTo(row, url) : addPortraitTo(row, url, style)));
      if (!kept) {
        setError(makesFigure
          ? `Up to ${MAX_CHARACTER_PORTRAITS} full-body and scene pictures per character. Remove one first.`
          : `Up to ${MAX_CHARACTER_PORTRAITS} photos per character.`);
      }
    } catch (e) {
      if (aborted(e)) setError('Portrait cancelled.');
      else {
        setError(formatUserError(e));
        setCanRetry(true);
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setGenerating(false);
    }
  };

  const generateLabel = generating
    ? 'Stop'
    : scene.trim()
      ? 'Generate scene'
      : framing === 'full'
        ? 'Generate full body'
        : gallery.length ? 'Generate another' : 'Generate portrait';

  return (
    <>
      {gallery.length > 0 && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {gallery.map((url, i) => (
            <div key={`${i}-${url.slice(0, 24)}`} style={{ position: 'relative' }}>
              <button
                type="button"
                aria-pressed={i === 0}
                aria-label={i === 0 ? 'Main photo, used as the avatar' : 'Make this the main photo'}
                title={i === 0 ? 'Main photo' : 'Make this the main photo'}
                onClick={() => {
                  if (i === 0 || busy) return;
                  saveQuietly((row) => {
                    const stored = characterPortraits(row);
                    return stored.includes(url) ? portraitsPatch([url, ...stored.filter((u) => u !== url)]) : null;
                  });
                }}
                style={{
                  width: 52, height: 52, borderRadius: 10, padding: 0, cursor: i === 0 ? 'default' : 'pointer',
                  border: i === 0 ? `2px solid ${ACCENT}` : '1px solid var(--rule)',
                  backgroundImage: `url(${url})`, backgroundSize: 'cover', backgroundPosition: 'center top'
                }}
              />
              {i === 0 && (
                <span style={{
                  position: 'absolute', left: 4, bottom: 4, fontFamily: 'var(--font-ui)',
                  fontSize: 'var(--text-xs)', letterSpacing: '0.04em', color: '#fff', background: 'rgba(0,0,0,0.55)',
                  padding: '1px 4px', borderRadius: 3, pointerEvents: 'none'
                }}>main</span>
              )}
              <button
                type="button"
                className="btn-quiet"
                title="Remove photo"
                aria-label={i === 0 ? 'Remove main photo' : 'Remove photo'}
                disabled={busy}
                onClick={() => saveQuietly((row) => {
                  const stored = characterPortraits(row);
                  const at = stored.indexOf(url);
                  if (at < 0) return null;
                  const next = stored.filter((_, j) => j !== at);
                  return { ...portraitsPatch(next), portraitStyles: portraitStylesPatch(row, next) };
                })}
                style={{
                  position: 'absolute', top: -6, right: -6, width: 18, height: 18, padding: 0,
                  borderRadius: '50%', fontSize: 'var(--text-xs)', lineHeight: '18px',
                  background: 'var(--page)', border: '1px solid var(--rule)'
                }}
              >×</button>
            </div>
          ))}
        </div>
      )}
      <input
        ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = ''; }}
      />
      <div role="radiogroup" aria-label="Portrait style" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {(['realistic', 'comic'] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={style === id}
            className="btn-ghost"
            style={chipStyle(style === id)}
            onClick={() => chooseStyle(id)}
          >
            {id === 'realistic' ? 'Realistic' : 'Comic'}
          </button>
        ))}
      </div>
      <div role="radiogroup" aria-label="Framing" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {(['head', 'full'] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={framing === id}
            className="btn-ghost"
            style={chipStyle(framing === id)}
            onClick={() => chooseFraming(id)}
          >
            {id === 'head' ? 'Head & shoulders' : 'Full body'}
          </button>
        ))}
      </div>
      <input
        aria-label="Scene or pose"
        placeholder="Scene or pose (optional)"
        title="e.g. reading by lamplight at the docks"
        value={scene}
        onChange={(e) => setScene(e.target.value)}
        disabled={generating}
        style={{ fontSize: 'var(--text-sm)' }}
      />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          type="button"
          className="btn-ghost"
          style={{ fontSize: 'var(--text-xs)', padding: '6px 12px', minHeight: 36 }}
          disabled={busy || full}
          onClick={() => fileRef.current?.click()}
        >
          {uploadBusy ? 'Uploading…' : gallery.length ? 'Add photo' : 'Upload photo'}
        </button>
        <button
          type="button"
          className="btn-ghost"
          style={{ fontSize: 'var(--text-xs)', padding: '6px 12px', minHeight: 36 }}
          disabled={(uploadBusy || targetFull) && !generating}
          onClick={() => void generate()}
        >
          {generateLabel}
        </button>
        {character.worldId && (
          <PhotosFromWorldButton
            into={character.worldId} who={character} disabled={busy || (full && figuresFull)}
            onPick={async (photos) => {
              setError('');
              for (const p of photos) {
                if (await save((row) => (p.figure ? addFigureTo(row, p.url) : addPortraitTo(row, p.url, p.style)))) continue;
                setError(`Up to ${MAX_CHARACTER_PORTRAITS} ${p.figure ? 'full-body and scene pictures' : 'photos'} per character.`);
              }
            }}
          />
        )}
        {gallery.length > 0 && (
          <span style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', opacity: 0.55 }}>
            {gallery.length}/{MAX_CHARACTER_PORTRAITS}
          </span>
        )}
      </div>
      <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.45, color: 'var(--ink-muted)' }}>
        {makesFigure
          ? 'Full-body and scene pictures keep the main photo’s face and the written appearance. They go in their own row and never replace the avatar.'
          : gallery.length > 0
            ? 'The highlighted photo is the avatar. Tap another to make it the main photo.'
            : 'A generated portrait becomes this character’s avatar. You can add more and choose the main photo.'}
      </div>

      {figures.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', letterSpacing: '0.01em', opacity: 0.7 }}>
            Full body &amp; scenes · {figures.length}/{MAX_CHARACTER_PORTRAITS}
          </div>
          <div role="list" aria-label="Full body and scene pictures" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {figures.map((url, i) => (
              <div key={`${i}-${url.slice(0, 24)}`} role="listitem" style={{ position: 'relative' }}>
                <button
                  type="button"
                  aria-label={`Open picture ${i + 1}`}
                  onClick={() => setViewing(url)}
                  style={{
                    width: 52, height: 78, borderRadius: 8, padding: 0, cursor: 'zoom-in',
                    border: '1px solid var(--rule)',
                    backgroundImage: `url(${url})`, backgroundSize: 'cover', backgroundPosition: 'center top'
                  }}
                />
                <button
                  type="button"
                  className="btn-quiet"
                  title="Remove picture"
                  aria-label={`Remove picture ${i + 1}`}
                  disabled={busy}
                  onClick={() => saveQuietly((row) => {
                    const stored = row.figures ?? [];
                    const at = stored.indexOf(url);
                    return at < 0 ? null : { figures: stored.filter((_, j) => j !== at) };
                  })}
                  style={{
                    position: 'absolute', top: -6, right: -6, width: 18, height: 18, padding: 0,
                    borderRadius: '50%', fontSize: 'var(--text-xs)', lineHeight: '18px',
                    background: 'var(--page)', border: '1px solid var(--rule)'
                  }}
                >×</button>
              </div>
            ))}
          </div>
        </div>
      )}

      {world && character.worldId && <LivingAvatarTools character={character} onSaved={onSaved} />}

      <ExpressionTools character={character} world={world} look={style} onSaved={onSaved} />

      {viewing && (
        <div
          role="dialog"
          aria-label="Picture"
          onClick={() => setViewing(null)}
          onKeyDown={(e) => { if (e.key === 'Escape') setViewing(null); }}
          tabIndex={-1}
          style={{
            position: 'fixed', inset: 0, zIndex: 50, background: 'rgba(0,0,0,0.82)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, cursor: 'zoom-out'
          }}
        >
          <img src={viewing} alt={`${character.name || 'Character'}, full picture`}
            style={{ maxWidth: '100%', maxHeight: '100%', borderRadius: 8, objectFit: 'contain' }} />
        </div>
      )}

      {error && <ErrorNote error={error} onDismiss={() => { setError(''); setCanRetry(false); }} />}
      {note && !error && <p role="status" className="m-0 text-xs text-fg-muted">{note}</p>}
      {error && canRetry && !generating && (
        <Button size="sm" variant="secondary" className="self-start" disabled={busy || targetFull} onClick={() => void generate()}>
          Try again
        </Button>
      )}
    </>
  );
}
