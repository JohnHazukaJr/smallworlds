/**
 * Messages (beta): a phone notification over the story when someone texts while the phone is
 * shut. Tap to open the chat; dismissing it leaves the message unread, as a phone would.
 */
import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { useTextDesk } from '../store/textDesk';
import type { Character, ChatGroup, TextMessage } from '../types';
import { characterPortraits } from '../worldOps';

const SHOWN_MS = 9000;

/** The newest unread message that arrived after `since` and was not dismissed, or taken back. One on a page of the story is read there. */
export function bannerMessage(messages: TextMessage[], since: number, dismissed: Set<string>, fleeting: ReadonlySet<string> = new Set()): TextMessage | null {
  return messages
    .filter((m) => m.from === 'them' && !m.read && !m.fromTurn && m.createdAt >= since && !dismissed.has(m.id) && (!m.unsent || fleeting.has(m.id)))
    .sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
}

export function PhoneBanner({ worldId, characters, groups = [], hidden, appName, onOpen }: {
  worldId: string;
  characters: Character[];
  groups?: ChatGroup[];
  /** The phone is open, or texting is off. */
  hidden: boolean;
  appName: string;
  onOpen: (characterId: string) => void;
}) {
  const since = useRef(Date.now());
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const messages = useLiveQuery(() => db.messages.where('worldId').equals(worldId).toArray(), [worldId]) ?? [];
  const unshown = useTextDesk((s) => s.unshown);
  const fleeting = useTextDesk((s) => s.fleeting);
  const shown = hidden ? null : bannerMessage(messages.filter((m) => !unshown.has(m.id)), since.current, dismissed, fleeting);
  const dismiss = (id: string) => setDismissed((d) => new Set(d).add(id));

  useEffect(() => {
    if (!shown) return;
    const t = window.setTimeout(() => dismiss(shown.id), SHOWN_MS);
    return () => window.clearTimeout(t);
  }, [shown?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!shown) return null;
  // In a group, the face is whoever wrote, and the chat it opens is the group's.
  const group = shown.groupId ? groups.find((g) => g.id === shown.groupId) : undefined;
  const person = characters.find((c) => c.id === (shown.senderId ?? shown.characterId));
  if (!person || (shown.groupId && !group)) return null;
  const title = group ? `${person.name.trim().split(/\s+/)[0]} · ${group.name}` : person.name;
  const face = characterPortraits(person)[0];
  const line = shown.voice ? 'Voice message' : shown.text.trim() || (shown.photo ? 'Sent a photo' : '');
  return (
    <div className="phone-banner" role="status">
      <button
        type="button"
        className="phone-banner-open"
        onClick={() => { dismiss(shown.id); onOpen(shown.characterId); }}
        aria-label={`${title}: ${line}. Open the chat`}
      >
        {face
          ? <img className="phone-banner-face" src={face} alt="" />
          : <span className="phone-banner-face" aria-hidden>{person.name.trim()[0] ?? '?'}</span>}
        <span className="phone-banner-body">
          <span className="phone-banner-top">
            <span className="phone-banner-name">{title}</span>
            <span className="phone-banner-app">{appName} · now</span>
          </span>
          <span className="phone-banner-line">{line}</span>
        </span>
      </button>
      <button type="button" className="phone-banner-close" aria-label="Dismiss" onClick={() => dismiss(shown.id)}>×</button>
    </div>
  );
}
