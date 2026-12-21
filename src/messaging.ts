/**
 * Messages (beta): the pure parts. Who the player can write to, how a reply becomes bubbles,
 * when a chat is due to become a memory, and the medium a world uses.
 */
import { isDeparted } from './ai/characterWeight';
import type { Character, MessagingMedium, MessagingStyle, TextMessage } from './types';

export const MESSAGING_STYLES: MessagingStyle[] = ['phone', 'letter', 'telegram', 'stone', 'terminal'];

export const DEFAULT_MEDIUM: MessagingMedium = {
  name: 'Messages',
  verb: 'text',
  style: 'phone',
  note: 'Text messages on a phone: short, casual, the way this person really texts.'
};

/** How each look reads, when a world names its own medium but not the feel. */
export const STYLE_NOTES: Record<MessagingStyle, string> = {
  phone: DEFAULT_MEDIUM.note,
  letter: 'A handwritten letter: one letter per reply, a greeting and a sign-off, as long as they would bother to write.',
  telegram: 'A telegram: terse, every word costs, no greeting, STOP between sentences.',
  stone: 'A message through a magical link: a few words at a time, the link carries only so much.',
  terminal: 'A message over a comm or terminal: clipped and practical, the way they talk on a channel.'
};

/** People the player can write to: they share a tie, either way, and are still in the story. */
export function messageContacts(characters: Character[]): Character[] {
  const player = characters.find((c) => c.isPlayer);
  if (!player) return [];
  const knows = new Set(player.relationships.map((r) => r.targetId));
  return characters.filter((c) => !c.isPlayer
    && c.name.trim()
    && !isDeparted(c)
    && (knows.has(c.id) || c.relationships.some((r) => r.targetId === player.id)));
}

const MAX_BUBBLES = 4;

/**
 * A reply as the messages it sends. A letter is one letter; anything else splits on blank
 * lines. Name tags and wrapping quotes the model adds are taken off.
 */
export function replyBubbles(text: string, style: MessagingStyle, name: string): string[] {
  const tag = new RegExp(`^\\s*(?:\\*\\*)?${name.trim().split(/\s+/)[0]?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') ?? ''}(?:\\*\\*)?\\s*:\\s*`, 'i');
  const tidy = (part: string) => {
    let t = part.trim();
    if (name.trim()) t = t.replace(tag, '');
    if (/^["“][^"“”]*["”]$/.test(t)) t = t.slice(1, -1).trim();
    return t;
  };
  if (style === 'letter') {
    const whole = tidy(text);
    return whole ? [whole] : [];
  }
  const parts = text.split(/\n\s*\n/).map(tidy).filter(Boolean);
  if (parts.length <= MAX_BUBBLES) return parts;
  return [...parts.slice(0, MAX_BUBBLES - 1), parts.slice(MAX_BUBBLES - 1).join('\n')];
}

/** A chat is worth a memory once both sides have said at least two things since the last one. */
export function memoryDue(thread: TextMessage[]): boolean {
  const fresh = thread.filter((m) => !m.remembered);
  return fresh.filter((m) => m.from === 'player').length >= 2 && fresh.filter((m) => m.from === 'them').length >= 2;
}

/** The thread with one person, oldest first. */
export function threadWith(messages: TextMessage[], characterId: string): TextMessage[] {
  return messages.filter((m) => m.characterId === characterId).sort((a, b) => a.createdAt - b.createdAt);
}

const clip = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max).trim() : '');

/** A model's idea of the medium, made safe. Anything missing falls back to a phone. */
export function normalizeMedium(raw: unknown): MessagingMedium {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const style = MESSAGING_STYLES.find((s) => s === clip(r.style, 20).toLowerCase()) ?? 'phone';
  const name = clip(r.name, 40);
  if (!name) return { ...DEFAULT_MEDIUM, style, note: STYLE_NOTES[style] };
  return {
    name,
    verb: clip(r.verb, 40) || (style === 'phone' ? 'text' : 'write to'),
    style,
    note: clip(r.note, 240) || STYLE_NOTES[style]
  };
}

export function mediumOf(world: { messaging?: MessagingMedium }): MessagingMedium {
  return world.messaging ?? DEFAULT_MEDIUM;
}
