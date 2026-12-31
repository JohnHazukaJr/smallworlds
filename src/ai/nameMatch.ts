/**
 * Shared name checks for room ranking and for crediting a quote.
 * Kept apart so those two modules can call each other without a cycle.
 */

import { escapeRe } from './escapeRe';

/**
 * Whole labels that are also ordinary words. A mention of "will" is not the
 * person Will. "Will," and "tell Will" still count.
 */
const COMMON_LABELS = new Set([
  'will', 'may', 'can', 'art', 'hope', 'mark', 'bill', 'pat', 'don', 'guy', 'rose', 'joy',
  'faith', 'grace', 'frank', 'amber', 'chase', 'summer', 'april', 'june', 'august', 'just',
  'like', 'well', 'come', 'look', 'tell', 'said', 'want', 'need', 'have', 'that', 'this',
  'with', 'from', 'your', 'what', 'when', 'then', 'than', 'them', 'they', 'were', 'been',
  'into', 'over', 'back', 'down', 'here', 'there', 'about', 'after', 'before', 'would',
  'could', 'should', 'shall', 'must', 'adult', 'person', 'people', 'their', 'which',
  'where', 'while', 'still', 'never', 'every'
]);

/** What comes with a name and says nothing about who it is: "Deputy Wade Hollis", "Mother Sallow", "Professor Sethi". */
const TITLES = new Set([
  'the', 'and', 'old', 'young', 'mr', 'ms', 'mrs', 'miss', 'mister', 'master', 'mistress', 'dr', 'doctor', 'nurse', 'prof', 'professor',
  'headmaster', 'headmistress', 'coach', 'st', 'saint', 'mother', 'father', 'sister', 'brother', 'aunt', 'auntie', 'uncle', 'grandma', 'grandpa',
  'granny', 'deputy', 'sheriff', 'officer', 'constable', 'inspector', 'detective', 'sergeant', 'lieutenant', 'captain', 'colonel', 'commander',
  'admiral', 'mayor', 'reverend', 'lady', 'lord', 'sir', 'dame', 'madam', 'madame', 'baroness', 'duchess', 'countess', 'emperor', 'empress'
]);
/** Ranks that are first names too: Prince Edric, but also Duke Callahan. */
const RANKS = new Set(['king', 'queen', 'prince', 'princess', 'duke', 'baron', 'count', 'major', 'general', 'judge', 'chief', 'prefect']);

export function isTitle(word: string, ranks = false): boolean {
  const w = word.trim().toLowerCase().replace(/\.$/, '');
  return TITLES.has(w) || (ranks && RANKS.has(w));
}

/** What someone goes by for short: their first name, or the name after a title ("Madam Rosmerta" is Rosmerta). "The Grey Lady" stays whole. */
export function givenName(name: string): string {
  const words = name.trim().split(/\s+/);
  return /^the$/i.test(words[0]) ? words.join(' ') : words.find((w) => !isTitle(w)) ?? words.join(' ');
}

/** A name that is also an ordinary word. "will you" is not the person Will. */
export function isCommonLabel(label: string): boolean {
  return COMMON_LABELS.has(label.trim().toLowerCase());
}

/** Two-letter words that open a sentence. There the capital says nothing: "Do you know?", "An apple." */
const SHORT_OPENERS = new Set([
  'am', 'an', 'as', 'at', 'be', 'by', 'do', 'he', 'if', 'is', 'it', 'me', 'my', 'of', 'or', 'to', 'us', 'we'
]);
/** Openers that also stand alone before a comma: "So, what now?" */
const SHORT_ASIDES = new Set([
  'ah', 'eh', 'er', 'go', 'ha', 'hi', 'hm', 'in', 'mm', 'no', 'oh', 'ok', 'on', 'ow', 'so', 'uh', 'um', 'up', 'yo'
]);
const SENTENCE_OPEN = /(?:^|[.!?…:;\n—–]|["“”'‘*([])[\s"“”'‘*([]*$/;

/** A two-letter name or alias: Jo, Al, Li, TJ. */
export function isShortName(label: string): boolean {
  return /^\p{L}{2}$/u.test(label.trim());
}

/**
 * The line with a two-letter name left only where it is really the name: written with the
 * capitals on the card, and not an everyday word opening a sentence. Every other "al" or "do"
 * becomes "_", so the usual patterns can run on the rest. Longer names leave the line unchanged.
 */
function keepShortName(text: string, label: string): string {
  const name = label.trim();
  if (!isShortName(name)) return text;
  const lower = name.toLowerCase();
  const aside = SHORT_ASIDES.has(lower);
  const everyday = aside || SHORT_OPENERS.has(lower);
  // A hyphen joins it to a longer name: Li-Wen is not Li.
  const word = new RegExp(`(?<![\\p{L}\\p{N}]|[\\p{L}\\p{N}]-)${name}(?![\\p{L}\\p{N}]|-[\\p{L}\\p{N}])`, 'u');
  return text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${name}(?![\\p{L}\\p{N}])`, 'giu'), (found, at: number) => {
    const after = text.slice(at + found.length);
    const around = text.slice(Math.max(0, at - 2), at + found.length + 2);
    if (found !== name || !word.test(around)) return '_';
    if (lower === 'al' && /^\s+(?:dente|fresco|forno)\b/i.test(after)) return '_';
    if (!everyday) return found;
    if (name === lower) return '_';
    if (!SENTENCE_OPEN.test(text.slice(0, at))) return found;
    return !aside && /^\s*(?:[,!?:]|and\b|$)/i.test(after) ? found : '_';
  });
}

/** True when a two-letter name stands in the text as a name. False for any longer label. */
export function showsShortName(text: string, label: string): boolean {
  const name = label.trim();
  return isShortName(name) &&
    new RegExp(`(?<![\\p{L}\\p{N}])${name}(?![\\p{L}\\p{N}])`, 'u').test(keepShortName(text, name));
}

/**
 * Whether a text says this name. Capitals only matter for a two-letter name, and for one that is an
 * ordinary word too: "Will you?" and "I will, Dan" do not name Will, "I told Will" does.
 */
export function saysName(text: string, label: string): boolean {
  const name = label.trim();
  if (isShortName(name)) return showsShortName(text, name);
  if (!name) return false;
  const common = isCommonLabel(name);
  return [...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(name)}(?![\\p{L}\\p{N}])`, common ? 'gu' : 'giu'))].some((m) =>
    !common || !SENTENCE_OPEN.test(text.slice(0, m.index)) || /^(?:\s*[,!?:]|['’]s\b)/.test(text.slice(m.index + name.length)));
}

/** The words of a name that say who it is. "The Nurse" has nothing else. */
function wordsOf(name: string): string[] {
  const all = name.trim().toLowerCase().replace(/^the\s+/, '').split(/\s+/);
  const own = all.filter((w) => !isTitle(w));
  return own.length > 0 ? own : all;
}

/** "Luca" is Luca Moretti, and "the barista" the Barista. */
export function sameName(a: string, b: string): boolean {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  return x.join(' ') === y.join(' ') || (x.length === 1 && y.includes(x[0])) || (y.length === 1 && x.includes(y[0]));
}

/** Whether somebody of these names is meant by a name the writer put on a line. */
export const isOneOf = (names: readonly string[], written: string): boolean => names.some((n) => sameName(n, written));

/** Those of these names a text says. */
export const namesIn = (text: string, names: readonly string[]): string[] =>
  names.filter((n) => [n, givenName(n)].some((label) => saysName(text, label)));

/** Words long enough to tell people apart. Short and ordinary words are skipped. */
export function distinctiveTokens(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length < 5 || COMMON_LABELS.has(raw) || out.includes(raw)) continue;
    out.push(raw);
  }
  return out;
}

/** "student" matches "students". "keeper" matches "innkeeper". */
export function tokensLooselyMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length < 5) return false;
  if (long.startsWith(short)) {
    const extra = long.slice(short.length);
    return extra === 's' || extra === 'es';
  }
  return long.endsWith(short);
}

/**
 * The one way a name the model wrote finds a person: their full name, one of their aliases,
 * or a first name nobody else in the list has. Case and outer spaces do not matter.
 */
export function findPerson<T extends { name: string; aliases?: string[] }>(
  people: readonly T[],
  raw: string | undefined
): T | undefined {
  const key = (raw ?? '').trim().toLowerCase();
  if (!key) return undefined;
  const full = people.find((p) => p.name.trim().toLowerCase() === key);
  if (full) return full;
  const alias = people.find((p) => (p.aliases ?? []).some((a) => a.trim().toLowerCase() === key));
  if (alias) return alias;
  const firsts = people.filter((p) => p.name.trim().split(/\s+/)[0]?.toLowerCase() === key);
  return firsts.length === 1 ? firsts[0] : undefined;
}
