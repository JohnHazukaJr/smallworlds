/**
 * Words that are sent and not said: a text on the phone, a letter. On the page they are a beat of
 * their own. The writer tags it "@Ada by text" and it is kept as "Ada (by text): on my way", with
 * every further text of the same run on a line of its own.
 */
import type { Character, MessagingStyle, SentBy, Turn } from '../types';
import { escapeRe } from './escapeRe';
import { givenName } from './nameMatch';
import { namedElsewhere } from './sceneFit';

const HOW = String.raw`(texts?|texting|(?:text\s+)?messages?|dms?|letters?|telegrams?|(?:tele|cell\s*)?phone|call)`;
/** "Ada by text", "Ada (text)", "Ada via text message: ...". Never past a colon or a quote: those are her words already. */
const SENT = new RegExp(
  String.raw`^([^:"“”*]+?)[\s,–—-]*(?:[([]\s*(?:(?:by|via|over|on|in)\s+)?(?:an?\s+|the\s+)?${HOW}\s*[)\]]|\b(?:by|via|over|on)\s+(?:an?\s+|the\s+)?${HOW})(?=\s*(?:$|[:"“*,–—-]))\s*[:,–—-]*\s*`,
  'iu'
);

function wayOf(how: string): SentBy | undefined {
  if (/phone|call/i.test(how)) return undefined;
  if (/^letter/i.test(how)) return 'letter';
  if (/^telegram/i.test(how)) return 'telegram';
  return /^message/i.test(how) ? 'message' : 'text';
}

/** How a tag or a label says its words came. Without `via` it is a call: a voice, said out loud. Null when it says nothing. */
export function sentTag(raw: string): { name: string; via?: SentBy; rest: string } | null {
  const m = SENT.exec(raw.trim());
  if (!m) return null;
  const via = wayOf(m[2] ?? m[3]);
  return { name: m[1].trim(), ...(via ? { via } : {}), rest: raw.trim().slice(m[0].length) };
}

/** A letter comes whole, and not at once. */
export const onPaper = (by: SentBy): boolean => by === 'letter' || by === 'telegram';

/** What a page's label says: "Ada (by text)". */
export const sentLabel = (name: string, via: SentBy | undefined): string => (via ? `${name} (by ${via})` : name);

/** The word a world has for it, in a tag: its people text, write letters, or send word some other way. */
export const SENT_BY: Record<MessagingStyle, SentBy> = { phone: 'text', letter: 'letter', telegram: 'telegram', stone: 'message', terminal: 'message' };

const PART = /\*([^*]+)\*|[“"]([^“”"]+)[”"]/g;

/**
 * What was sent, as it was written: a text a line, a letter whole. Quotes around it are the page's,
 * and a gesture beside it ("*three dots, then nothing*") was not sent.
 */
export function sentWords(lines: readonly string[], via: SentBy): Array<{ text: string; aside?: true }> {
  const own = lines.map((l) => l.trim().replace(/^[>•]\s*/, '')).filter(Boolean);
  if (onPaper(via)) {
    const whole = own.join('\n').replace(/^[“"]([^“”"]*)[”"]$/, '$1').trim();
    return whole ? [{ text: whole }] : [];
  }
  return own.flatMap((line) => {
    const parts = [...line.matchAll(PART)];
    const between = line.replace(PART, '');
    const quoted = parts.some((p) => p[2] !== undefined);
    if (/[\p{L}\p{N}]/u.test(between) || !(quoted || parts.some((p) => /\s/.test(p[1].trim())))) return [{ text: line }];
    return parts.map((p) => (p[2] !== undefined ? { text: p[2].trim() } : { text: p[1].trim(), aside: true as const })).filter((p) => p.text);
  });
}

// ---------- the player's own line ----------

type Named = Pick<Character, 'id' | 'name' | 'aliases'> & Partial<Pick<Character, 'pronouns' | 'role'>>;

const WRITES = String.raw`(?:text|messag|dm|writ|wrot|wir|cabl|signal)(?:e|s|es|ed|ing|'d)?`;
const SENDS = String.raw`(?:send|sent|shoot|shot|drop|fire|type|write|wrote)(?:s|d|ing|ped|ping)?(?:\s+off)?`;
const NOUN = String.raw`(?:texts?|messages?|dms?|letters?|telegrams?|notes?|word)`;
/** A phone is not what a letter is written on. */
const ON_PAPER = /\b(?:letters?|notes?|postcards?|e-?mails?|telegrams?)\b/i;
/** Written, and not sent after all. */
const NOT_SENT = /\b(?:almost|nearly|never|not|[a-z]+n['’]t|wants?|wanted|think(?:ing)?|thought|consider(?:ing)?|could|should|would|might|imagine)\b/i;
const NOT_AFTER_ALL = /\b(?:delet(?:e|es|ed|ing)|eras(?:e|es|ed|ing)|(?:do|does|did)(?:n['’]t|\s+not)\s+(?:hit\s+)?send|without\s+sending|never\s+send)\b/i;
/** Said out loud after all: `"Like this," I say.` */
const SAID_ALOUD = /^\s*,?\s*(?:I|you|we)\s+(?:say|said|tell|told|ask|asked|whisper|mutter|murmur|call|shout)/i;
/** From the name to the words: a few of the player's own, and no other thing being done or said. */
const STRAIGHT_ON = /^(?!\s+(?:an?|some)\s)(?:\s+and\s+(?:ask|say|write|type)s?)?(?:[\s,]+(?!(?:and|then|while|before|after|as|but|when|until|says?|said|tells?|told|asks?|asked)\b)[\p{L}\p{N}'’-]+){0,7}[\s,.:;…–—-]*$/iu;

/**
 * What a line of the player's sends to somebody, in the words it gives: `I text Ada "on my way"`, or
 * `I text Ada: on my way`. Nothing for words that are only reported, never sent, or said out loud.
 * "Her" is whoever the line has just named, or `last`, whom they last wrote with; "my landlord" is the
 * only one there is. `to` is missing when that is nobody, or could be two.
 */
export function sentInLine(line: string, by: SentBy, people: readonly Named[], last?: string): Turn['texted'] {
  const labels = people.flatMap((p) => [p.name, givenName(p.name), ...(p.aliases ?? [])].map((l) => ({ label: l.trim(), id: p.id })))
    .filter((l) => l.label.length > 1)
    .sort((a, b) => b.label.length - a.label.length);
  const names = labels.map((l) => escapeRe(l.label)).join('|');
  const who = `(${names ? `${names}|` : ''}her|him|them|(?:my|the|our)(?:\\s+[\\p{L}'’-]+){1,3}?)(?![\\p{L}\\p{N}])`;
  const whose = `(?:${names ? `(${names})['’]s|` : ''}(her|his|their))`;
  const ways = [
    `(?<![\\p{L}\\p{N}])${WRITES}\\s+(?:back\\s+)?(?:to\\s+)?${who}(?:\\s+back)?`,
    `(?<![\\p{L}\\p{N}])${SENDS}\\s+${who}\\s+(?:a|an|another|one\\s+more|one\\s+last|the|my)\\s+(?:[\\p{L}-]+\\s+)?${NOUN}`,
    `(?<![\\p{L}\\p{N}])${NOUN}\\s+(?:back\\s+)?to\\s+${who}`,
    `(?<![\\p{L}\\p{N}])(?:repl|answer|respond)\\p{L}*\\s+(?:to\\s+)?${whose}\\s+(?:last\\s+)?${NOUN}`,
    `(?<![\\p{L}\\p{N}])${WRITES}\\s+back(?![\\p{L}])()`
  ].map((w) => new RegExp(w, 'iu'));
  const named = (label: string) => [...new Set(labels.filter((l) => l.label.toLowerCase() === label).map((l) => l.id))];
  const couldBe = (id: string, said: string) => {
    const theirs = people.find((p) => p.id === id)?.pronouns?.toLowerCase() ?? '';
    const word = said === 'her' ? 'she' : /^hi[ms]$/.test(said) ? 'he' : '';
    return !word || !/\b(?:she|he)\b/.test(theirs) || new RegExp(`\\b${word}\\b`).test(theirs);
  };

  for (const quote of line.matchAll(/[“"]([^“”"]+)[”"]|:[ \t]*([^\s“”"][^\n“”"]*)$/gmu)) {
    const sentence = line.slice(0, quote.index).replace(/\*/g, '').replace(/[\s.,:;…–—-]+$/, '').split(/[.!?…\n”"]\s*/).at(-1)!;
    for (const way of ways) {
      const m = way.exec(sentence);
      if (!m || !STRAIGHT_ON.test(sentence.slice(m.index + m[0].length)) || NOT_SENT.test(sentence)) continue;
      if (!onPaper(by) && ON_PAPER.test(sentence)) continue;
      // "Ada texts Ben": not theirs.
      if (names && new RegExp(`(?:${names})\\s+$`, 'iu').test(sentence.slice(0, m.index))) continue;
      const after = line.slice(quote.index! + quote[0].length).split(/[.!?\n]/)[0];
      if (NOT_AFTER_ALL.test(after) || SAID_ALOUD.test(after)) continue;
      const text = (quote[1] ?? quote[2]).trim().replace(/,$/, '');
      const said = (m[1] ?? m[2]).toLowerCase();
      // "My older sister about Ben" is as many words as it takes to know who.
      const words = /^(?:my|the|our)\s/.test(said) ? sentence.slice(m.index + m[0].toLowerCase().lastIndexOf(said)).split(/\s+/) : [];
      const meant = words.length ? [2, 3, 4].map((n) => namedElsewhere(words.slice(0, n).join(' '), people, []).map((p) => p.id)).find((ids) => ids.length) ?? [] : named(said);
      const before = names ? [...line.slice(0, quote.index).matchAll(new RegExp(`(?<![\\p{L}\\p{N}])(?:${names})(?![\\p{L}\\p{N}])`, 'gu'))].reverse().flatMap((n) => named(n[0].toLowerCase())) : [];
      const to = meant.length ? (meant.length === 1 ? meant[0] : meant.find((id) => id === last))
        : /^(?:her|him|them|his|their|)$/.test(said) ? [...before, ...(last ? [last] : [])].find((id) => couldBe(id, said)) : undefined;
      return text ? { text, ...(to ? { to } : {}) } : undefined;
    }
  }
  return undefined;
}
