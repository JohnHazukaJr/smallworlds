/**
 * Messages (beta): photos in a chat, reactions, and the contact page behind someone's name.
 * A photo arrives covered. Opening it makes the picture, once, and keeps it.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { deletePhoto, openPhoto } from '../ai/messages';
import { dataUrlToBlob, db } from '../db';
import { bothAdults, TEXT_VOICE_MAX } from '../messaging';
import { REACTIONS, reactionFace, reactionName, readReaction } from '../reactions';
import type { Character, MessagePhoto, MessagingStyle, TextMessage, World } from '../types';
import { ClassifiedErrorNote } from '../ui/bits';
import { downloadBlob, fileSlug } from '../ui/download';
import { showActions } from '../ui/stayAtEnd';
import { characterPortraits } from '../worldOps';

/** What a photo is called in each medium. */
export const PHOTO_WORD: Record<MessagingStyle, string> = {
  phone: 'Photo', letter: 'Enclosed picture', telegram: 'Picture', stone: 'Vision', terminal: 'Image'
};

export interface ViewedPhoto {
  id: string;
  dataUrl: string;
  name: string;
}

/** Everything about making and looking at photos, shared by the chat and the contact page. */
export function usePhotoDesk(world: World) {
  const [making, setMaking] = useState<Record<string, true>>({});
  const [failed, setFailed] = useState<Record<string, unknown>>({});
  const [note, setNote] = useState('');
  const [viewing, view] = useState<ViewedPhoto | null>(null);
  const ctrls = useRef(new Map<string, AbortController>());

  const make = async (messageId: string) => {
    if (ctrls.current.has(messageId)) return;
    const c = new AbortController();
    ctrls.current.set(messageId, c);
    setMaking((cur) => ({ ...cur, [messageId]: true }));
    setFailed(({ [messageId]: _was, ...rest }) => rest);
    try {
      await openPhoto({ world, messageId, signal: c.signal, onNote: setNote });
    } catch (e) {
      if (!c.signal.aborted) setFailed((cur) => ({ ...cur, [messageId]: e }));
    } finally {
      ctrls.current.delete(messageId);
      setMaking(({ [messageId]: _done, ...rest }) => rest);
    }
  };
  const stop = (messageId: string) => ctrls.current.get(messageId)?.abort();
  return { making, failed, note, clearNote: () => setNote(''), viewing, view, make, stop };
}

export type PhotoDesk = ReturnType<typeof usePhotoDesk>;

/** A short one-line caption on a phone photo sits across the picture, the way phone camera apps put it. */
export function captionOnPhoto(message: Pick<TextMessage, 'text'>, look: MessagingStyle): boolean {
  const text = message.text.trim();
  return look === 'phone' && text.length > 0 && text.length <= CAPTION_ON_PHOTO_MAX && !/\n/.test(text);
}

const CAPTION_ON_PHOTO_MAX = 40;

export function PhotoBubble({ message, person, look, desk, caption, onPick }: {
  message: TextMessage;
  person: Character;
  look: MessagingStyle;
  desk: PhotoDesk;
  /** Their message beside the photo, shown under it, or across it once it is open (captionOnPhoto). */
  caption?: ReactNode;
  onPick: () => void;
}) {
  const kept = useLiveQuery(() => db.messagePhotos.get(message.id), [message.id]);
  const making = !!desk.making[message.id];
  const failure = desk.failed[message.id];
  const cover = characterPortraits(person)[0];
  const word = PHOTO_WORD[look];
  const more = (
    <button type="button" className="msg-photo-more" aria-label="Photo options" onClick={onPick}><i /><i /><i /></button>
  );

  if (kept) {
    const across = captionOnPhoto(message, look);
    return (
      <>
        <div className="msg-photo">
          <button
            type="button"
            className="msg-photo-open"
            aria-label={`${word} from ${person.name}${across ? `: ${message.text.trim()}` : ''}. Full screen`}
            onClick={() => desk.view({ id: message.id, dataUrl: kept.dataUrl, name: person.name })}
          >
            <img src={kept.dataUrl} alt={message.photo?.shows ?? ''} />
            {across && <span className="msg-photo-caption" aria-hidden>{message.text.trim()}</span>}
          </button>
          {more}
        </div>
        {!across && caption}
      </>
    );
  }
  return (
    <>
      <div className="msg-photo msg-photo-shut">
        {cover && <img src={cover} alt="" aria-hidden />}
        <button
          type="button"
          className="msg-photo-cover"
          aria-busy={making}
          onClick={() => (making ? desk.stop(message.id) : void desk.make(message.id))}
        >
          {making && <span className="msg-photo-spin" aria-hidden />}
          <span className="msg-photo-word">{making ? 'Opening…' : word}</span>
          <span className="msg-photo-hint">{making ? 'Tap to stop' : failure != null ? 'Tap to try again' : 'Tap to open'}</span>
        </button>
        {more}
      </div>
      {failure != null && !making && <div className="msg-photo-failed"><ClassifiedErrorNote error={failure} /></div>}
      {caption}
    </>
  );
}

/** Who reacted to a message, and with what. */
export function ReactionMarks({ reactions }: { reactions: { by: string; emoji: string }[] }) {
  if (!reactions.length) return null;
  const said = reactions.map((r) => `${r.by} reacted: ${reactionName(r.emoji)}`).join(', ');
  return (
    <span className="msg-reaction" role="img" aria-label={said}>{[...new Set(reactions.map((r) => reactionFace(r.emoji)))].join('')}</span>
  );
}

/** Beyond the six quick ones: what people reach for, and a box for any other. */
const MORE_REACTIONS = [
  '😭', '💀', '🤣', '😅', '🥹', '🥰', '😍', '😘', '😊', '😉', '😏', '😳', '🥺', '🙄', '😬', '🤔',
  '😴', '😤', '😡', '🤯', '😱', '🥳', '🫠', '🤦', '👀', '🙏', '👏', '🙌', '💪', '👎', '🫶', '💔'
];

/** `any`: every emoji there is, not only the quick ones. */
export function ReactionPicker({ current, any, onPick }: { current?: string; any: boolean; onPick: (emoji: string) => void }) {
  const [more, setMore] = useState(false);
  const all = useRef<HTMLSpanElement>(null);
  useEffect(() => { if (more) showActions(all.current); }, [more]);
  const mine = current && reactionFace(current);
  const face = (r: string) => (
    <button
      key={r}
      type="button"
      className={mine === r ? 'msg-react msg-react-on' : 'msg-react'}
      aria-pressed={mine === r}
      aria-label={reactionName(r)}
      onClick={() => onPick(r)}
    >{r}</button>
  );
  return (
    <span ref={all} className="msg-reactions" role="group" aria-label="React">
      {REACTIONS.map(face)}
      {any && <button type="button" className="msg-react msg-react-more" aria-label="More reactions" aria-expanded={more} onClick={() => setMore(!more)}>+</button>}
      {more && (
        <span className="msg-reactions-more">
          {MORE_REACTIONS.map(face)}
          <input
            className="msg-react-any"
            aria-label="Any other emoji"
            placeholder="Any emoji"
            onChange={(e) => {
              const typed = /[\p{Extended_Pictographic}\p{RI}]/u.test(e.target.value) ? readReaction(e.target.value) : undefined;
              if (typed) onPick(typed);
            }}
          />
        </span>
      )}
    </span>
  );
}

export function PhotoViewer({ photo, onClose }: { photo: ViewedPhoto; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCloseRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="msg-viewer" role="dialog" aria-modal="true" aria-label={`Photo from ${photo.name}`} onClick={onClose}>
      <img src={photo.dataUrl} alt={`From ${photo.name}`} onClick={(e) => e.stopPropagation()} />
      <div className="msg-viewer-bar" onClick={(e) => e.stopPropagation()}>
        <button type="button" onClick={() => downloadBlob(dataUrlToBlob(photo.dataUrl), `${fileSlug(photo.name)}-photo.jpg`)}>Save</button>
        <button type="button" onClick={() => { void deletePhoto(photo.id); onClose(); }}>Delete</button>
        <button type="button" ref={close} onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

/** Behind their name: what this chat may hold, and every photo opened in it. */
export function ContactPage({ person, player, look, thread, avatar, onBack, onView }: {
  person: Character;
  player: Character | undefined;
  look: MessagingStyle;
  thread: TextMessage[];
  avatar: ReactNode;
  onBack: () => void;
  onView: (photo: ViewedPhoto) => void;
}) {
  const ids = thread.filter((m) => m.photo && !m.unsent).map((m) => m.id);
  const photos = useLiveQuery(
    async () => (await db.messagePhotos.bulkGet(ids)).filter((p): p is MessagePhoto => !!p).reverse(),
    [ids.join()]
  ) ?? [];
  const first = person.name.split(/\s+/)[0];
  const on = person.sexting === true;
  const [voice, setVoice] = useState(person.textVoice ?? '');
  useEffect(() => { setVoice(person.textVoice ?? ''); }, [person.textVoice]);
  const saveVoice = () => {
    const next = voice.trim().slice(0, TEXT_VOICE_MAX);
    if (next !== (person.textVoice ?? '').trim()) void db.characters.update(person.id, { textVoice: next || undefined, textVoiceKept: true, updatedAt: Date.now() });
  };
  return (
    <div className="msg-screen">
      <div className="msg-inbox-bar"><button type="button" className="msg-link" onClick={onBack}>Back</button></div>
      <div className="msg-contact">
        {avatar}
        <h2 className="msg-contact-name">{person.name}</h2>
        {person.role && <p className="msg-contact-role">{person.role}</p>}
        {bothAdults(person, player) && (
          <div className="msg-card">
            <div className="msg-card-row">
              <span id="msg-sexting">Sexting</span>
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-labelledby="msg-sexting"
                className={on ? 'msg-switch msg-switch-on' : 'msg-switch'}
                onClick={() => void db.characters.update(person.id, { sexting: !on, updatedAt: Date.now() })}
              ><span /></button>
            </div>
            <p>{on
              ? `Explicit messages and photos with ${first}, in ${first}’s own way.`
              : `Off: ${first} can flirt, but nothing gets explicit.`}</p>
          </div>
        )}
        {look !== 'telegram' && (
          <div className="msg-card">
            <label className="msg-card-row" htmlFor="msg-voice">How {first} {look === 'letter' ? 'writes' : 'texts'}</label>
            <textarea
              id="msg-voice"
              rows={2}
              maxLength={TEXT_VOICE_MAX}
              value={voice}
              placeholder={`Written at the first chat. Say how ${first} types: capitals, emoji, slang, how much.`}
              onChange={(e) => setVoice(e.target.value)}
              onBlur={saveVoice}
            />
          </div>
        )}
        <h3 className="msg-group">Photos</h3>
        {photos.length > 0 ? (
          <div className="msg-gallery">
            {photos.map((p) => (
              <button key={p.id} type="button" aria-label="Full screen" onClick={() => onView({ id: p.id, dataUrl: p.dataUrl, name: person.name })}>
                <img src={p.dataUrl} alt={thread.find((m) => m.id === p.id)?.photo?.shows ?? ''} />
              </button>
            ))}
          </div>
        ) : (
          <p className="msg-empty">{look === 'telegram' ? 'Telegrams carry no pictures.' : `Photos you open from ${first} are kept here.`}</p>
        )}
      </div>
    </div>
  );
}
