/**
 * Messages (beta): the pure parts. Who the player can write to and who is in the room, how a
 * reply becomes bubbles, photos and reactions, who may write first, when a chat is due to
 * become a memory, and the medium a world uses.
 */
import { isDeparted } from './ai/characterWeight';
import { adultPicturesAllowed, textLooksSexual, unfitForMinor } from './ai/portrait';
import { sceneNamesMinor } from './ai/ageRead';
import { readReaction } from './reactions';
import { DAY, MORNING, isLater, minutesOn, pastMidnight, planClock } from './storyClock';
import type { Character, ChatGroup, Episode, MessagingMedium, MessagingStyle, StoryTime, TextInvite, TextMessage, TextQuote } from './types';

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

/** People the player knows: a tie either way, still in the story. */
export function knownPeople(characters: Character[]): Character[] {
  const player = characters.find((c) => c.isPlayer);
  if (!player) return [];
  const knows = new Set(player.relationships.map((r) => r.targetId));
  return characters.filter((c) => !c.isPlayer
    && c.name.trim()
    && !isDeparted(c)
    && (knows.has(c.id) || c.relationships.some((r) => r.targetId === player.id)));
}

/** Ties where people would have each other's number already. */
const CLOSE_TIE = /\b(family|mother|mom|mum|father|dad|parent|sister|brother|sibling|son|daughter|child|kid|aunt|uncle|cousin|niece|nephew|grand\w*|step\w*|wife|husband|spouse|partner|girlfriend|boyfriend|lover|fianc\w*|ex|friends?|bff|roommate|flatmate|housemate|co-?worker|colleague|workmate|boss|employer|employee|manager|classmate|teammate|neighbou?r|dating|date)\b/i;

/**
 * Whether the player has their number. Set by the story when they swap numbers, or by hand;
 * otherwise yes for close ties (family, partners, friends, workmates, classmates, neighbours)
 * and for anyone they have already been writing to.
 */
export function hasTheirNumber(person: Character, player: Character | undefined, messages: TextMessage[] = []): boolean {
  if (person.inPhone != null) return person.inPhone;
  if (messages.some((m) => m.characterId === person.id)) return true;
  const ties = [
    ...person.relationships.filter((r) => r.targetId === player?.id),
    ...(player?.relationships ?? []).filter((r) => r.targetId === person.id)
  ];
  return ties.some((r) => CLOSE_TIE.test(`${r.kind} ${r.note ?? ''}`));
}

/** Who the player can write to: people they know and whose number they have, and whoever has written to them. */
export function messageContacts(characters: Character[], messages: TextMessage[] = []): Character[] {
  const player = characters.find((c) => c.isPlayer);
  const known = new Set(knownPeople(characters));
  const wrote = new Set(messages.map((m) => m.characterId));
  return characters.filter((c) => (known.has(c) ? hasTheirNumber(c, player, messages)
    : wrote.has(c.id) && !c.isPlayer && !!c.name.trim() && !isDeparted(c) && c.inPhone !== false));
}

/** People the player knows but has no number for. */
export function noNumberYet(characters: Character[], messages: TextMessage[] = []): Character[] {
  const player = characters.find((c) => c.isPlayer);
  return knownPeople(characters).filter((c) => !hasTheirNumber(c, player, messages));
}

/**
 * Who is in the same room as the player, so they talk in the story and not in a chat. The story
 * keeps a chapter's cast as people come and go. A new chapter opens on the old cast, so when time
 * has passed they are apart until its scene has begun.
 */
export function withYouNow(opts: {
  episode: Pick<Episode, 'status' | 'castIds' | 'storyDay' | 'afterGap'> | null | undefined;
  /** The chapter before it, if any. */
  previous?: Pick<Episode, 'storyDay' | 'storyDayEnd'> | null;
  /** The chapter has lines in it. */
  begun: boolean;
  playerId?: string;
}): Set<string> {
  const { episode, previous, begun, playerId } = opts;
  if (!episode || episode.status !== 'active') return new Set();
  if (playerId && !episode.castIds.includes(playerId)) return new Set();
  if (!begun && (episode.afterGap || (previous && (episode.storyDay ?? 0) > (previous.storyDayEnd ?? previous.storyDay ?? 0)))) return new Set();
  return new Set(episode.castIds.filter((id) => id !== playerId));
}

/** Both sides of a chat read as adults. Nothing explicit happens in it otherwise, whatever is switched on. */
export function bothAdults(person: Character, player: Character | undefined): boolean {
  const adult = (c: Character) => adultPicturesAllowed({ ...c, age: c.age ?? '' });
  return adult(person) && (!player || adult(player));
}

/** The one gate for explicit messages and photos in a chat. */
export function chatIntimacy(person: Character, player: Character | undefined): boolean {
  return person.sexting === true && bothAdults(person, player);
}

/**
 * Whether one of their messages may be passed on to someone else. Never an explicit photo,
 * nothing sexual (that was said to the player alone), and nothing from a chat with an under-18.
 */
export function forwardable(m: TextMessage, from: Character, player: Character | undefined): boolean {
  if (m.from !== 'them' || m.forwarded || m.invite || m.groupId || m.voice || m.unsent) return false;
  if (!m.text.trim() && !m.photo) return false;
  if (m.photo?.explicit || !bothAdults(from, player)) return false;
  return !textLooksSexual([m.text, m.photo?.shows ?? ''].join(' '));
}

/** Who a message from `from` can be passed to: anyone else in the phone, not in the room. */
export function forwardTargets(contacts: Character[], from: Character, here: Set<string>): Character[] {
  return contacts.filter((c) => c.id !== from.id && !here.has(c.id));
}

/** How passing a message on is called in each style. */
export const FORWARD_WORD: Record<MessagingStyle, string> = {
  phone: 'Screenshot', letter: 'Show the letter', telegram: 'Pass it on', stone: 'Pass it on', terminal: 'Forward'
};

/** More than this is one message running on. */
const MAX_BUBBLES = 6;

export interface ReplyBubble {
  text: string;
  /** What a photo in this message shows. */
  photo?: string;
  /** An invitation in this message, as written. */
  invite?: { what: string; where: string; when: string };
  /** The first words of the message it answers. */
  re?: string;
  /** Spoken: the text is what they say. */
  voice?: boolean;
  /** Sent, and taken back. */
  unsent?: boolean;
}

export interface ParsedReply {
  bubbles: ReplyBubble[];
  /** Their reaction to the player's last message: an emoji. */
  reaction?: string;
}

/** Asked whether they would write first, they would not. */
export function nothingToSay(text: string): boolean {
  return /^\s*\[?\s*(nothing|no message|silence)\s*\]?[.\s]*$/i.test(text);
}

/** "(Today, 9:42 PM.)" or "[9:42 PM]": the time over a message, as a prompt writes it and a model may copy it. */
const TIME_NOTE = /^[ \t]*[([](?:[^()[\]\n,.]{2,24}, \d{1,2}:\d\d(?: ?[AP]M)?\.?|\d{1,2}:\d\d ?[AP]M\.?|(?:today|yesterday|[a-z]+day)(?:, [^()[\]\n.]{2,24})?\.)[)\]][ \t]*/gim;
/** A note between brackets, or the end of one, is about the message and not part of it. "[redacted]" and ":]" are. */
const isNote = (text: string) => /^\[[^[\]]*\s[^[\]]*\]$/.test(text) || (/[^\s:;=8x'’^-]\]$/i.test(text) && text.split(']').length > text.split('[').length);

/** `[voice: what they say]`, over several lines if need be. The closing bracket may be missing when the reply was cut short. */
const VOICE_TAG = /\[\s*voice(?:\s+(?:message|note|memo))?\s*:\s*([^[\]]*)(?:\]|$)/gi;
const VOICE_SLOT = '\u0003';
/** `[re: first words]`, before the answer to that message. */
const RE_TAG = /\[\s*(?:re|reply(?:ing)?(?:\s+to)?)\s*:\s*([^[\]\n]*)\]/gi;
/** `[unsend]`, after the message taken back. */
const UNSEND_TAG = /\[\s*(?:unsends?|unsent|takes? (?:it |that )?back)\s*\]/gi;

/** How long a voice message runs: about as long as saying it. */
export function voiceSeconds(text: string): number {
  return Math.max(2, Math.round(text.split(/\s+/).filter(Boolean).length / 2.6 + 0.4 * (text.match(/[.!?…]+/g)?.length ?? 0)));
}

/** Nothing is known of a message taken back before it was read. */
export const wasRead = (m: TextMessage): boolean => !m.unsent || m.from === 'them' || m.unsent.seen;

/** A message as a reply to it quotes it. */
export function quoteOf(m: TextMessage): TextQuote {
  const text = (m.text.trim() || m.photo?.shows || m.invite?.what || m.forwarded?.text || '').replace(/\s+/g, ' ');
  return {
    id: m.id, from: m.from, ...(m.senderId ? { senderId: m.senderId } : {}),
    text: text.length > 160 ? `${text.slice(0, 159).trimEnd()}…` : text,
    ...(m.photo && !m.text.trim() ? { photo: true } : {})
  };
}

/** The message a reply says it answers, by its first words. Nothing when it is the last thing said: that needs no quote. */
export function quotedIn(thread: TextMessage[], words: string): TextQuote | undefined {
  const plain = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const said = plain(words);
  if (!said) return undefined;
  for (let i = thread.length - 1; i >= Math.max(0, thread.length - 40); i--) {
    const m = thread[i];
    const text = plain(m.text);
    if (m.unsent || !text || !(text.startsWith(said) || (text.length > 5 && said.startsWith(text)))) continue;
    return i === thread.length - 1 ? undefined : quoteOf(m);
  }
  return undefined;
}

const PHOTO_WORD = '(?:(?:sends?|sent|attached|encloses?|enclosed)\\s+)?(?:an?\\s+)?(?:photo(?:graph)?|picture|pic|image|selfie|sketch|vision)';
/** A photo or reaction tag. The closing bracket may be missing when the reply was cut short. */
const TAG = new RegExp(`\\[\\s*(?:(${PHOTO_WORD})|(react(?:ion|s|ed)?))\\b\\s*(?:of|with|:|-)?\\s*(?:([^\\[\\]]*)\\]|([^\\[\\]\\n]*))`, 'gi');
const PHOTO_SLOT = '\u0001';
const SHOWS_MAX = 500;

/** `[invite: what · where · when]`. The closing bracket may be missing when the reply was cut short. */
const INVITE_TAG = /\[\s*invit(?:e|ation)\b\s*:?\s*(?:([^\[\]]*)\]|([^\[\]\n]*))/gi;
const INVITE_SLOT = '\u0002';

/** The three parts of an invite, split on · | ; or " - ". Nothing without a what and a when. */
export function readInvite(body: string): ReplyBubble['invite'] | undefined {
  const parts = body.split(/\s*[·|;]\s*|\s+[-–—]\s+/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (parts.length < 2) return undefined;
  const [what, where, when] = parts.length === 2 ? [parts[0], '', parts[1]] : parts;
  // Of two parts, the second can as well be where.
  if (!where && !SAYS_WHEN.test(when) && !planClock(when) && !/\b(?:now|today|soon|next|this)\b/i.test(when)) return undefined;
  return { what: what.slice(0, 80), where: where.slice(0, 80), when: when.slice(0, 60) };
}

/**
 * The story day an invite's "when" falls on: today or tonight, tomorrow, in N days, next week,
 * or a weekday name (the next one, today included). Anything else is tomorrow. Up past midnight
 * (`late`), tomorrow is after a night's sleep: the same date.
 */
export function inviteDay(when: string, today: number, weekdayOf: (day: number) => string, late = false): number {
  const w = when.toLowerCase();
  if (/\b(today|tonight|this (?:evening|afternoon|morning)|now|later)\b/.test(w)) return today;
  if (/\btomorrow\b/.test(w)) return today + (late ? 0 : 1);
  const inDays = w.match(/\bin (\d+|two|three|four|five|six) days?\b/);
  if (inDays) {
    const n = Number(inDays[1]) || ['two', 'three', 'four', 'five', 'six'].indexOf(inDays[1]) + 2;
    return today + n;
  }
  for (let d = today; d < today + 8; d++) {
    const name = weekdayOf(d).toLowerCase();
    if (name.length >= 3 && new RegExp(`\\b${name.slice(0, 3)}`).test(w)) return d;
  }
  if (/\bnext week\b/.test(w)) return today + 7;
  if (/\bweekend\b/.test(w)) return today + 2;
  return today + 1;
}

// ---------- no answer for now ----------

/** `[later: 8am · asleep]`, or `[read]`. The closing bracket may be missing when the reply was cut short. */
const SILENCE_TAG = /\[\s*(later|(?:left on )?read|seen)\b\s*[:–—-]?\s*([^[\]\n]*)\]?/gi;
/** The part of it that says when. */
const SAYS_WHEN = /\d|\b(?:minutes?|mins?|hours?|hrs?|morning|noon|midday|afternoon|evening|tonight|night|tomorrow|after|later|until|till|when|once|wak\w+|week\w*|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i;
/** Why someone would read a message and still not answer it. For anything else they have not looked. */
const READ_ANYWAY = /\b(?:hurt|upset|angry|mad|furious|annoyed|sulk\w*|ignor\w*|avoid\w*|think\w*|(?:needs?|wants?) (?:time|space)|not ready|what to say|embarrass\w*|asham\w*|shy|scared|nervous|unsure|torn|crying|stung|jealous|stubborn|cool|wait|confus\w*|overwhelm\w*)\b/i;

/** An answer that is none for now: put off (`until`, as they put it), or read and left at that. */
export interface Silence { until?: string; why?: string; seen: boolean }

export function readSilence(text: string): Silence | null {
  const [, kind, body] = new RegExp(SILENCE_TAG.source, 'i').exec(text) ?? [];
  if (!kind) return null;
  const parts = body.split(/\s*[·|;,]\s*|\s+[-–—]\s+/).map((p) => p.trim()).filter(Boolean);
  if (kind.toLowerCase() !== 'later') return { seen: true, ...(parts.length ? { why: parts.join(', ').slice(0, 80) } : {}) };
  const until = parts.find((p) => SAYS_WHEN.test(p)) ?? '';
  const why = (parts.filter((p) => p !== until).join(', ') || until.replace(/\b(?:until|till|for|in)\b.*$/i, '').trim()).slice(0, 80);
  return { until, seen: READ_ANYWAY.test(why), ...(why && why !== until ? { why } : {}) };
}

const COUNTS: Record<string, number> = { 'half an': 0.5, a: 1, an: 1, one: 1, two: 2, couple: 2, three: 3, few: 3, four: 4, five: 5, six: 6 };
const SPAN = /(\d+)\s*(h|m)(?:ou)?(?:rs?|ins?|inutes?)?\b|\b(half an|an?|one|two|three|four|five|six|couple|few)\s+(?:of\s+)?(h|m)(?:ou)?(?:rs?|ins?|inutes?)\b/;

/** When "later" is: "in an hour", "8am", "after work", "when she wakes up", "tomorrow". Some time today or the next, and never at once. */
export function laterAt(when: string, now: StoryTime, weekdayOf: (day: number) => string): StoryTime {
  const w = when.toLowerCase();
  const soonest = minutesOn(now, 10);
  const span = SPAN.exec(w);
  if (span) {
    const many = span[1] ? Number(span[1]) : COUNTS[span[3]];
    return minutesOn(now, Math.max(10, Math.min(2 * DAY, many * ((span[2] ?? span[4]) === 'h' ? 60 : 1))));
  }
  const told = planClock(w) ?? (/\bwak\w+|\bup\b/.test(w) ? { clock: MORNING, exact: false } : null);
  const named = /\btomorrow\b|\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b/.test(w);
  if (named) {
    const day = Math.min(now.day + 2, inviteDay(w, now.day, weekdayOf, pastMidnight(now.clock)));
    const at = { day, clock: told?.clock ?? MORNING };
    return isLater(at, soonest) ? at : soonest;
  }
  if (told && (now.clock == null || told.clock > now.clock)) return { day: now.day + (now.clock == null ? 1 : 0), clock: told.clock };
  // It has gone by today: that hour, or that morning, is tomorrow's. "Tonight" said at night is later on.
  return told && (told.exact || told.clock < 12 * 60) ? { day: now.day + 1, clock: told.clock } : minutesOn(now, 2 * 60);
}

/** Their plan for today or tomorrow, while neither has written since it came that close. */
export function planComing(thread: TextMessage[], today: number): TextInvite | null {
  const made = thread.filter((m) => m.invite?.status === 'yes' && (m.invite.day === today || m.invite.day === today + 1)).pop();
  const spoken = made && thread.some((m) => m.createdAt > made.createdAt && (m.storyDay ?? 0) >= made.invite!.day - 1);
  return (!spoken && made?.invite) || null;
}

/** The nearest plan the player said yes to that has not happened yet: today or later. */
export function nextInvite(messages: TextMessage[], today: number): TextMessage | null {
  return messages
    .filter((m) => m.invite?.status === 'yes' && m.invite.day >= today)
    .sort((a, b) => a.invite!.day - b.invite!.day || a.createdAt - b.createdAt)[0] ?? null;
}

/** Plans the player said yes to whose day has gone by. */
export function invitesMissed(messages: TextMessage[], today: number): TextMessage[] {
  return messages.filter((m) => m.invite?.status === 'yes' && m.invite.day < today);
}

/**
 * A reply as the messages it sends. A letter is one letter; anything else splits on blank
 * lines. `[photo: what it shows]` becomes a photo with the rest of its paragraph as the caption
 * (one per reply), `[react: 😭]` a reaction, `[voice: …]` a voice message (one per reply), and a
 * phone has `[re: …]` and `[unsend]` too. Tags never show as text, however broken, and neither does
 * saying there is no answer (see readSilence). Name tags and wrapping quotes the model adds are
 * taken off. `quick`: only the six quick reactions, as with someone under 18.
 */
export function parseReply(text: string, style: MessagingStyle, name: string, quick = false): ParsedReply {
  let photo = '';
  let voice = '';
  let reaction: string | undefined;
  let invite: ReplyBubble['invite'];
  const spoken = text.replace(TIME_NOTE, '').replace(SILENCE_TAG, '').replace(VOICE_TAG, (_all, body: string) => {
    const said = tidyBubble(body.replace(/\s+/g, ' '), name);
    if (style !== 'phone' || voice || !said) return said;
    voice = said;
    return `\n\n${VOICE_SLOT}\n\n`;
  });
  const withoutInvites = spoken.replace(INVITE_TAG, (_all, closed: string | undefined, open: string | undefined) => {
    if (invite) return '';
    invite = readInvite(closed ?? open ?? '');
    return invite ? INVITE_SLOT : '';
  });
  const plain = withoutInvites.replace(TAG, (_all, isPhoto: string | undefined, _react: string | undefined, closed: string | undefined, open: string | undefined) => {
    const said = (closed ?? open ?? '').replace(/\s+/g, ' ').trim();
    if (!isPhoto) {
      reaction ??= readReaction(said, quick);
      return '';
    }
    if (photo || !said || style === 'telegram') return '';
    photo = said.slice(0, SHOWS_MAX);
    return PHOTO_SLOT;
  });
  const bubbles: ReplyBubble[] = [];
  const bare = (part: string) => part.replace(PHOTO_SLOT, '').replace(INVITE_SLOT, '');
  if (style === 'letter') {
    const whole = tidyBubble(bare(plain.replace(RE_TAG, '').replace(UNSEND_TAG, '')), name);
    if (whole || invite) bubbles.push({ text: whole, ...(invite ? { invite } : {}) });
    if (photo) bubbles.push({ text: '', photo });
  } else {
    // What a tag on a line of its own is about: the message after `[re: …]`, the one before `[unsend]`.
    let re = '';
    for (const part of plain.split(/\n\s*\n/)) {
      const has = part.includes(PHOTO_SLOT);
      const asks = part.includes(INVITE_SLOT);
      const speaks = part.includes(VOICE_SLOT);
      const takenBack = part.search(UNSEND_TAG) >= 0;
      const rest = part.replace(RE_TAG, (_all, words: string) => { re ||= words.trim(); return ''; }).replace(UNSEND_TAG, '').replace(VOICE_SLOT, '');
      const typed = tidyBubble(bare(rest).replace(/ {2,}/g, ' '), name);
      const said = speaks ? voice : isNote(typed) ? '' : typed;
      if (said || has || asks) {
        bubbles.push({
          text: said, ...(has ? { photo } : {}), ...(asks && invite ? { invite } : {}), ...(speaks ? { voice: true } : {}),
          ...(style === 'phone' && re ? { re } : {}), ...(style === 'phone' && takenBack ? { unsent: true } : {})
        });
        re = '';
      } else if (style === 'phone' && takenBack && bubbles.length) bubbles[bubbles.length - 1].unsent = true;
    }
  }
  if (bubbles.length > MAX_BUBBLES) {
    const rest = bubbles.splice(MAX_BUBBLES - 1);
    const sent = rest.find((b) => b.photo);
    const asked = rest.find((b) => b.invite);
    const words = rest.map((b) => b.text).filter(Boolean).join('\n');
    bubbles.push({ text: words, ...(sent ? { photo: sent.photo } : {}), ...(asked ? { invite: asked.invite } : {}) });
  }
  return { bubbles, ...(reaction ? { reaction } : {}) };
}

function tidyBubble(part: string, name: string): string {
  const first = name.trim().split(/\s+/)[0]?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') ?? '';
  let t = part.trim();
  if (first) t = t.replace(new RegExp(`^\\s*(?:\\*\\*)?${first}(?:\\*\\*)?\\s*:\\s*`, 'i'), '');
  if (/^["“][^"“”]*["”]$/.test(t)) t = t.slice(1, -1).trim();
  return t;
}

/** Someone in the photo or the chat reads as under 18: by their card, or by what the photo shows. */
export function photoHasMinor(shows: string, person: Character, player: Character | undefined, cast: Character[] = []): boolean {
  return !bothAdults(person, player) || sceneNamesMinor(shows)
    || cast.some((c) => !adultPicturesAllowed({ ...c, age: c.age ?? '' }) && namedIn(c.name, shows));
}

/** What may be sent as a photo in this chat, checked when it arrives and again when it is opened. */
export function photoAllowed(shows: string, person: Character, player: Character | undefined, cast: Character[] = []): boolean {
  if (photoHasMinor(shows, person, player, cast)) return !unfitForMinor(shows);
  return chatIntimacy(person, player) || !textLooksSexual(shows);
}

export function namedIn(name: string, text: string): boolean {
  const words = text.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return name.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => w.length > 1 && w !== 'the' && words.includes(w));
}

/** Between two telegrams. */
export function typingPause(bubble: Pick<TextMessage, 'text' | 'photo'>): number {
  if (bubble.photo) return 1500;
  return Math.min(2800, 500 + bubble.text.length * 26);
}

/** The plan the player was a no-show for, when they have not written since. */
export function standingUp(thread: TextMessage[]): TextInvite | null {
  for (let i = thread.length - 1; i >= 0; i--) {
    if (thread[i].from === 'player' && !thread[i].invite) return null;
    if (thread[i].invite?.status === 'missed') return thread[i].invite!;
  }
  return null;
}

/**
 * Their messages since the player last wrote, oldest first. A tapped yes or no to an invite is an
 * answer, one the story skipped days over is no longer waiting for any, and one they took back never was.
 */
export function unansweredRun(all: TextMessage[]): TextMessage[] {
  const thread = all.filter((m) => m.from === 'player' || !m.unsent);
  const out: TextMessage[] = [];
  const answered = (m: TextMessage) => m.from === 'player' || !!m.letGo || (!!m.invite && ['yes', 'no', 'played', 'passed'].includes(m.invite.status));
  for (let i = thread.length - 1; i >= 0 && !answered(thread[i]); i--) out.unshift(thread[i]);
  return out;
}

/**
 * How long their last message has gone unanswered, in story days, and whether the player opened
 * it ("read") or never did ("delivered"). Null when the player wrote last or nothing is dated.
 */
export function leftOnRead(thread: TextMessage[], today: number): { days: number; seen: boolean } | null {
  const waiting = unansweredRun(thread);
  const last = waiting[waiting.length - 1];
  if (!last || last.storyDay == null) return null;
  return { days: Math.max(0, today - last.storyDay), seen: waiting.every((m) => m.read) };
}

/** How long the note on how someone types can be, on the card and in the field where the player edits it. */
export const TEXT_VOICE_MAX = 500;

/**
 * How many messages someone sends, how fast they answer, what they open with. Said of them once, it
 * comes true in every answer they ever write.
 */
const SAME_EVERY_TIME = new RegExp([
  '\\bin a row\\b', '\\bbursts?\\b', '\\bback[- ]to[- ]back\\b', '\\brapid[- ]fire\\b', '\\bone after (?:another|the other)\\b', '\\bdouble[- ]?texts?\\b',
  '\\b(?:two|three|four|five|six|several|multiple|separate|\\d+)\\b[^,;.]*\\b(?:messages|texts|bubbles)\\b', '\\bone (?:\\w+ )?message\\b',
  '\\b(?:seconds?|minutes?|hours?)\\b', '\\bon read\\b', '\\balways (?:answers|replies)\\b',
  '\\b(?:answers?|repl(?:y|ies)|responds?|texts? back)\\b.*\\b(?:fast|quick(?:ly)?|slow(?:ly)?|instant(?:ly)?|immediately|days|late)\\b',
  '\\b(?:fast|quick|slow) to (?:answer|reply|respond)\\b', '\\bopener\\b', '\\b(?:opens|starts|begins) (?:with|every|each|most)\\b', '\\buntil you (?:answer|reply)\\b'
].join('|'), 'i');

/** A text in parts, split where `at` matches outside quotes and brackets. Each part keeps what it was split at. */
function partsOf(text: string, at: RegExp): { part: string; after: string }[] {
  const hidden = text.replace(/\([^()]*\)|[“"][^“”"]*[”"]|(?<![\p{L}\p{N}])['‘][^'‘’]*['’](?![\p{L}])/gu, (m) => '\u0003'.repeat(m.length));
  const out: { part: string; after: string }[] = [];
  let from = 0;
  for (const m of hidden.matchAll(new RegExp(at.source, 'gu'))) {
    out.push({ part: text.slice(from, m.index), after: text.slice(m.index, m.index + m[0].length) });
    from = m.index + m[0].length;
  }
  out.push({ part: text.slice(from), after: '' });
  return out;
}

/** How someone types, without what would make all their answers alike. Never leaves nothing. */
export function lastingStyle(style: string): string {
  // One that ran out of room ends in the middle of something.
  const cut = /(?:…|\.{3})\s*$/.test(style);
  const sentences = partsOf(style.trim(), /(?<![\s.])[.!?]+(?=\s|$)\s*|;\s*|\n+/).filter((s) => s.part.trim()).map((s, i, all) => {
    const clauses = partsOf(s.part, /[,:]\s+|\s+[—–-]\s+/);
    if (cut && i === all.length - 1) clauses.pop();
    const kept = clauses.flatMap(({ part, after }) => {
      if (!SAME_EVERY_TIME.test(part)) return [{ part, after }];
      const halves = partsOf(part, /\s+(?:and|but|then)\s+/).filter((h) => h.part.trim() && !SAME_EVERY_TIME.test(h.part));
      return halves.length ? [{ part: halves.map((h) => h.part.trim()).join(' and '), after }] : [];
    });
    const text = kept.map((k, j) => k.part + (j < kept.length - 1 ? k.after : '')).join('').trim()
      .replace(/(?:[\s,:]+(?:and|or|but|with|like|(?:lots |plenty )?of|an?|the))*[\s,:]*$/i, '');
    return { text, end: /[.!?]/.exec(s.after)?.[0] ?? (s.after.includes(';') ? ';' : '.') };
  }).filter((s) => /\p{L}{2}/u.test(s.text));
  const tidy = sentences.map((s, i) => {
    const text = s.text.replace(/^(?:and|but|then|with|or)\s+/i, '');
    return `${i && sentences[i - 1].end === ';' ? text : text[0].toUpperCase() + text.slice(1)}${i === sentences.length - 1 && s.end === ';' ? '.' : s.end}`;
  }).join(' ');
  return tidy || style.trim();
}

/** Pictographs, and the joiners and variation marks inside them. */
const EMOJI = /\p{Extended_Pictographic}/gu;

/** What their last three answers all had in common, so the next one can go another way. Nothing when they varied. */
export function repeatedHabits(thread: TextMessage[]): string[] {
  const answers: string[][] = [];
  thread.forEach((m, i) => {
    if (m.from !== 'them' || !m.text.trim()) return;
    if (answers.length && thread[i - 1]?.from === 'them') answers[answers.length - 1].push(m.text);
    else answers.push([m.text]);
  });
  const last = answers.slice(-3);
  if (last.length < 3) return [];
  const every = (f: (a: string[]) => string) => {
    const [one, ...rest] = last.map(f);
    return one && rest.every((x) => x === one) ? one : '';
  };
  // One message at a time is how plenty of people text; it is no pattern to break.
  const count = every((a) => (a.length > 1 ? String(a.length) : ''));
  const asks = every((a) => (/\?(?:["”')\]\s\uFE0F]|\p{Extended_Pictographic})*$/u.test(a[a.length - 1]) ? 'yes' : ''));
  const opener = every((a) => /[\p{L}\p{N}']+/u.exec(a[0].toLowerCase())?.[0] ?? '');
  const emoji = [...new Set(last[0].join(' ').match(EMOJI) ?? [])].filter((e) => last.every((a) => a.join(' ').includes(e)));
  return [
    ...(count ? [`came as ${count} messages`] : []),
    ...(asks ? ['ended on a question'] : []),
    ...(opener ? [`began with "${opener}"`] : []),
    ...(emoji.length ? [`used ${emoji.join(' and ')}`] : [])
  ];
}

/**
 * A chat is worth filing once both sides have said something since the last time, three
 * messages in all: "meet at 8?" "yes" "see you" is a plan the story should hold to.
 */
export function memoryDue(thread: TextMessage[]): boolean {
  const fresh = thread.filter((m) => !m.remembered && !m.unsent);
  return fresh.length >= 3 && fresh.some((m) => m.from === 'player') && fresh.some((m) => m.from === 'them');
}

/** Where story posts are kept in `messages`: no person or group has this id. */
export const FEED_ID = 'feed';
/** Posts last the day they went up and the next. */
export const POST_DAYS = 1;

/** Story posts still up today, newest first. */
export function livePosts(messages: TextMessage[], today: number): TextMessage[] {
  return messages
    .filter((m) => m.post && m.characterId === FEED_ID && m.storyDay != null && today - m.storyDay <= POST_DAYS)
    .sort((a, b) => b.createdAt - a.createdAt);
}

/** One ring per person with posts up, unseen first, then the newest. Each ring's posts are oldest first. */
export function postRings(posts: TextMessage[], characters: Character[]): { person: Character; posts: TextMessage[]; unseen: boolean }[] {
  const by = new Map<string, TextMessage[]>();
  for (const p of posts) if (p.senderId) by.set(p.senderId, [...(by.get(p.senderId) ?? []), p]);
  return [...by.entries()]
    .map(([id, list]) => ({ person: characters.find((c) => c.id === id), posts: [...list].sort((a, b) => a.createdAt - b.createdAt) }))
    .filter((r): r is { person: Character; posts: TextMessage[] } => !!r.person)
    .map((r) => ({ ...r, unseen: r.posts.some((p) => !p.post?.seen) }))
    .sort((a, b) => Number(b.unseen) - Number(a.unseen) || b.posts[b.posts.length - 1].createdAt - a.posts[a.posts.length - 1].createdAt);
}

/** A group has two to six people besides the player. */
export const GROUP_MIN = 2;
export const GROUP_MAX = 6;

/** The members still in the story, in the group's order. */
export function groupMembers(group: ChatGroup, characters: Character[]): Character[] {
  return group.memberIds
    .map((id) => characters.find((c) => c.id === id))
    .filter((c): c is Character => !!c && !c.isPlayer && !isDeparted(c));
}

/** One line of a group's reply: a message, or a reaction to the message before it, or both. */
export interface GroupLine {
  senderId: string;
  text: string;
  react?: string;
  /** The first words of the message it answers. */
  re?: string;
  unsent?: boolean;
}

/**
 * Read a group reply written as "Name: message" lines. A line with no name goes on with whoever
 * spoke last; names not among `speakers` are dropped, and so is everything they wrote. No
 * photos, invites or voice messages in a group: those tags are taken out. `quick` as in parseReply.
 */
export function parseGroupReply(text: string, speakers: Character[], quick = false): GroupLine[] {
  const out: GroupLine[] = [];
  const byName = (raw: string) => {
    const n = raw.replace(/[*_[\]]/g, '').trim().toLowerCase();
    if (!n) return undefined;
    return speakers.find((c) => c.name.trim().toLowerCase() === n)
      ?? speakers.find((c) => c.name.trim().split(/\s+/)[0].toLowerCase() === n);
  };
  let current: Character | null | undefined;
  for (const raw of text.replace(TIME_NOTE, '').split('\n')) {
    const line = raw.replace(/\[(?:photo|invite)[^\]]*\]/gi, '').replace(VOICE_TAG, (_all, said: string) => said).trim();
    if (!line) continue;
    const tagged = /^\**([^:*\n]{1,40}?)\**\s*:\s*(.*)$/.exec(line);
    const who = tagged ? byName(tagged[1]) : undefined;
    if (tagged && who) current = who;
    else if (tagged && /^[\p{Lu}][\p{L}.' -]{0,30}$/u.test(tagged[1].trim())) current = null;
    let body = (tagged && (who || current === null) ? tagged[2] : line).trim();
    if (!current || !body) continue;
    let re = '';
    let react: string | undefined;
    const unsent = body.search(UNSEND_TAG) >= 0;
    body = body
      .replace(/\[\s*react(?:ion|s|ed)?\b\s*:?\s*([^\]]*)(?:\]|$)/gi, (_all, said: string) => { react ??= readReaction(said, quick); return ''; })
      .replace(RE_TAG, (_all, words: string) => { re ||= words.trim(); return ''; })
      .replace(UNSEND_TAG, '').replace(/ {2,}/g, ' ').trim();
    if (isNote(body)) body = '';
    if (body || react) out.push({ senderId: current.id, text: body, ...(react ? { react } : {}), ...(body && re ? { re } : {}), ...(body && unsent ? { unsent } : {}) });
    else if (unsent && out[out.length - 1]?.senderId === current.id) out[out.length - 1].unsent = true;
  }
  return out.slice(0, GROUP_MAX);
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

/** Chats being filed into the story right now, by world. */
const filing = new Map<string, Set<Promise<unknown>>>();

/** Note a chat being filed, so the next story turn can wait for it. */
export function trackFiling<T>(worldId: string, run: Promise<T>): Promise<T> {
  const set = filing.get(worldId) ?? new Set<Promise<unknown>>();
  filing.set(worldId, set);
  set.add(run);
  const done = () => { set.delete(run); };
  run.then(done, done);
  return run;
}

/**
 * Wait, at most `maxMs`, for chats still being filed in this world: a plan made just before
 * the phone closed then reaches the next reply. Never throws.
 */
export async function filingSettled(worldId: string, maxMs = 6000): Promise<void> {
  const set = filing.get(worldId);
  if (!set?.size) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.allSettled([...set]),
    new Promise<void>((resolve) => { timer = setTimeout(resolve, maxMs); })
  ]);
  clearTimeout(timer);
}
