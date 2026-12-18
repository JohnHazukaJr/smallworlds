import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, uid } from '../db';
import { formatUserError } from '../errors';
import {
  livingAvatarModel, makeLivingAvatar, quoteLivingAvatar, type LivingAvatarStatus
} from '../ai/video';
import { useSettings } from '../store/settings';
import type { Character, World } from '../types';
import { ErrorNote } from '../ui/bits';
import { Button, confirmDialog } from '../ui/kit';
import { characterPortraits, saveCharacterPictures } from '../worldOps';

/** Clips kept per character. */
export const MAX_AVATAR_CLIPS = 4;

function statusText(s: LivingAvatarStatus | null): string {
  if (!s) return '';
  if (s.stage === 'sending') return 'Sending the portrait…';
  if (s.stage === 'downloading') return 'Saving the clip…';
  return s.progress != null
    ? `Making the clip… ${Math.round(s.progress * 100)}%`
    : 'Making the clip… this takes a minute or two.';
}

/**
 * Living avatars for one character: make a looping clip from their portrait, choose
 * which one plays in place of the still, or turn it off. Clips stay on this device.
 */
export function LivingAvatarTools({
  character, world, onSaved
}: {
  character: Character;
  world: World;
  /** Told what was saved, so an open card can show it. Must not write it again. */
  onSaved?: (saved: { avatarClipId: string | null }) => void;
}) {
  const providers = useSettings((s) => s.providers);
  const videoModel = useSettings((s) => s.videoModel);
  const clips = useLiveQuery(
    () => db.avatarClips.where('characterId').equals(character.id).sortBy('createdAt'),
    [character.id]
  ) ?? [];
  const [status, setStatus] = useState<LivingAvatarStatus | null>(null);
  const [error, setError] = useState('');
  const [quote, setQuote] = useState<number | null>(null);
  const [cost, setCost] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const portrait = characterPortraits(character)[0];
  const pick = livingAvatarModel(world, character, { providers, videoModel });
  const busy = status !== null;
  const full = clips.length >= MAX_AVATAR_CLIPS;

  /** Pick the clip that plays (null: the still), on the stored row of this character. */
  const chooseClip = async (id: string | null, opts: { onlyIfNone?: boolean } = {}) => {
    const saved = await saveCharacterPictures(character.id, (row) =>
      (opts.onlyIfNone && row.avatarClipId ? null : { avatarClipId: id }));
    if (saved && saved.avatarClipId !== undefined) onSaved?.({ avatarClipId: saved.avatarClipId });
  };

  useEffect(() => {
    setQuote(null);
    if (!pick || pick.route !== 'venice') return;
    const ac = new AbortController();
    void quoteLivingAvatar(pick, ac.signal).then((q) => { if (!ac.signal.aborted) setQuote(q); });
    return () => ac.abort();
  }, [pick?.provider.id, pick?.model, pick?.route]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const make = async () => {
    if (!portrait || busy || full) return;
    const ac = new AbortController();
    abortRef.current = ac;
    setError('');
    setCost(null);
    setStatus({ stage: 'sending' });
    try {
      const made = await makeLivingAvatar({ world, character, portrait, signal: ac.signal, onStatus: setStatus });
      const id = uid();
      await db.avatarClips.add({
        id, worldId: character.worldId, characterId: character.id, blob: made.blob, model: made.model, createdAt: Date.now()
      });
      if (made.cost != null) setCost(made.cost);
      // Cancelled, or the card closed, after the clip was saved: it stays in the list, unused.
      if (!ac.signal.aborted) await chooseClip(id, { onlyIfNone: true });
    } catch (e) {
      if (!(e instanceof Error && e.name === 'AbortError')) setError(formatUserError(e));
    } finally {
      abortRef.current = null;
      setStatus(null);
    }
  };

  const remove = async (id: string) => {
    const ok = await confirmDialog({
      title: 'Delete this clip?',
      body: 'It is only on this device, so it cannot be brought back.',
      confirmLabel: 'Delete'
    });
    if (!ok) return;
    const cleared = await saveCharacterPictures(character.id, (row) => (row.avatarClipId === id ? { avatarClipId: null } : null));
    if (cleared) onSaved?.({ avatarClipId: null });
    await db.avatarClips.delete(id);
  };

  return (
    <section aria-label="Living avatar" className="flex flex-col gap-2">
      <div className="label text-xs">Living avatar</div>
      <p className="text-xs leading-relaxed text-fg-muted">
        A few seconds of quiet motion (breathing, a blink, a turn of the head) made from the main photo,
        looping in place of the still on the Stage and in the cast. Kept on this device.
      </p>
      {!portrait ? (
        <p className="text-xs text-fg-muted">Add or make a portrait first; the clip starts from it.</p>
      ) : !pick ? (
        <p className="text-xs text-fg-muted">Needs an OpenRouter or Venice key. Add one in Settings.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {busy ? (
            <>
              <span role="status" className="text-xs text-fg-muted">{statusText(status)}</span>
              <Button size="sm" variant="quiet" onClick={() => abortRef.current?.abort()}>Cancel</Button>
            </>
          ) : (
            <Button size="sm" onClick={() => void make()} disabled={full}>
              {clips.length ? 'Make another' : 'Make a living avatar'}
            </Button>
          )}
          <span className="text-xs text-fg-muted">
            {pick.model}
            {quote != null && ` · about $${quote.toFixed(2)} a clip`}
            {cost != null && ` · that one cost $${cost.toFixed(2)}`}
          </span>
        </div>
      )}
      {full && !busy && <p className="text-xs text-fg-muted">Up to {MAX_AVATAR_CLIPS} clips; delete one to make another.</p>}
      {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
      {clips.length > 0 && (
        <ul className="m-0 flex list-none flex-wrap gap-3 p-0">
          {clips.map((c) => (
            <ClipTile
              key={c.id}
              blob={c.blob}
              inUse={character.avatarClipId === c.id}
              onUse={() => void chooseClip(c.id).catch((e) => setError(formatUserError(e)))}
              onDelete={() => void remove(c.id)}
            />
          ))}
        </ul>
      )}
      {character.avatarClipId && (
        <div>
          <Button size="sm" variant="quiet" onClick={() => void chooseClip(null).catch((e) => setError(formatUserError(e)))}>Show the still photo instead</Button>
        </div>
      )}
    </section>
  );
}

function ClipTile({ blob, inUse, onUse, onDelete }: {
  blob: Blob; inUse: boolean; onUse: () => void; onDelete: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return (
    <li className="flex flex-col items-center gap-1">
      {url && (
        <video
          src={url}
          muted
          loop
          autoPlay
          playsInline
          aria-label="Living avatar clip"
          className={`h-32 w-24 rounded-md border-2 object-cover ${inUse ? 'border-accent' : 'border-line'}`}
        />
      )}
      <div className="flex gap-1">
        <Button size="sm" variant={inUse ? 'primary' : 'secondary'} onClick={onUse} aria-pressed={inUse}>
          {inUse ? 'In use' : 'Use'}
        </Button>
        <Button size="sm" variant="quiet" onClick={onDelete} aria-label="Delete clip">Delete</Button>
      </div>
    </li>
  );
}
