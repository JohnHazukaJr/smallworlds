/**
 * Echo: an NPC opening by saying the player's line back ("See who took it? Aye…")
 * instead of answering it. Small models do this even when told not to, so the
 * scene writer checks for it in code and asks once for a rewrite.
 */

import { parseDeliveryTone } from './deliveryTone';
import type { ComposeMode, TurnBeat } from '../types';

const STOP = new Set(
  ('the a an and or but of to in on at for with from by is are was were be been it its this that these those ' +
    'i you he she we they me him her us them my your his our their what who why how when where do does did not ' +
    'no yes just so if then there here have has had will would can could should ' +
    // Light verbs: "do you think", "you know", "did you see" carry no topic of their own.
    'think know see say said tell mean want get got like about all any').split(' ')
);

const QUOTED = /["“]([^"”“]{2,})["”]/g;

function words(text: string): string[] {
  return text
    .replace(/[‘’]/g, "'")
    .toLowerCase()
    .replace(/[^a-z0-9' ]+/g, ' ')
    .split(' ')
    .filter(Boolean);
}

function isContent(word: string): boolean {
  return word.length > 2 && !STOP.has(word);
}

/**
 * How much of the player's line a reply says back: the longest run of the player's
 * words in a row (and whether that run holds a real word, not just "do you think"),
 * and the share of the player's content words reused.
 */
export function echoOf(playerLine: string, reply: string): { run: number; runHasContent: boolean; share: number } {
  const p = words(playerLine);
  const r = words(reply);
  let run = 0;
  let at = 0;
  for (let i = 0; i < p.length; i++) {
    for (let j = 0; j < r.length; j++) {
      let k = 0;
      while (i + k < p.length && j + k < r.length && p[i + k] === r[j + k]) k++;
      if (k > run) { run = k; at = i; }
    }
  }
  const content = [...new Set(p.filter(isContent))];
  const said = new Set(r);
  const share = content.length ? content.filter((w) => said.has(w)).length / content.length : 0;
  return { run, runHasContent: p.slice(at, at + run).some(isContent), share };
}

/** What the player said aloud on this move, or '' when they only acted or directed. */
export function playerSpokenWords(mode: ComposeMode, input: string): string {
  const { body } = parseDeliveryTone(input.trim());
  if (mode === 'speak') return body.replace(/^"|"$/g, '').trim();
  if (mode === 'play') {
    const quoted = [...body.matchAll(QUOTED)].map((m) => m[1].trim());
    if (quoted.length > 0) return quoted.join(' ');
    // No quotes: the move reads as speech when it is aimed at someone, so judge all of it.
    return body.replace(/\*[^*]*\*/g, ' ').trim();
  }
  return '';
}

/** The first sentence the first NPC speaks. */
export function openingSpokenSentence(text: string, beats?: TurnBeat[]): string {
  const source = beats?.find((b) => b.role === 'character')?.text ?? text;
  const first = [...source.matchAll(QUOTED)][0]?.[1] ?? '';
  return (first.trim().match(/^.*?[.!?…]+(?=\s|$)/)?.[0] ?? first).trim();
}

/**
 * True when the reply opens by saying the player's line back: re-asking it as a question,
 * or repeating five or more of its words verbatim. "I signed this page." after
 * "Who signed this page?" is an answer, not an echo, and passes.
 */
export function opensWithEcho(playerLine: string, text: string, beats?: TurnBeat[]): string | null {
  if (words(playerLine).length < 4) return null;
  const opener = openingSpokenSentence(text, beats);
  if (!opener) return null;
  const { run, runHasContent } = echoOf(playerLine, opener);
  const reAsked = run >= 3 && runHasContent && /\?\s*$/.test(opener);
  return reAsked || run >= 5 ? opener : null;
}

/*
 * Re-ask: an NPC pressing again for something the player already answered, dodged,
 * or let pass ("Who sent you?" … "I came alone." … "Who sent you, then?"). The rules
 * say not to; small models do it anyway, so the scene writer checks in code.
 */

const QUESTION_WORD = /^(who|whom|whose|what|where|when|why|how|which)\b/;
/** Orders that are really a question: "Tell me who sent you." "Give me a name." */
const DEMAND = /^(?:tell me|give me|answer me|answer the question|say it|out with it|name (?:him|her|them|it|names)|spit it out)\b/i;

/** Plural and simple tense endings off, so "names" meets "name" and "sent" stays "sent". */
function stem(word: string): string {
  const w = word.replace(/'s$/, '');
  if (w.length > 4 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

function contentKeys(sentence: string): Set<string> {
  return new Set(words(sentence).filter(isContent).map(stem));
}

/** What a line says aloud: its quotes, or the whole line less *actions* when nothing is quoted. */
function spokenParts(text: string): string[] {
  const quoted = [...text.matchAll(QUOTED)].map((m) => m[1].trim());
  if (quoted.length > 0) return quoted;
  return [text.replace(/\*[^*]*\*/g, ' ').trim()].filter(Boolean);
}

/** The questions and demands a spoken line puts to someone. */
export function asksIn(line: string): string[] {
  return spokenParts(line)
    .flatMap((part) => part.match(/[^.!?…]+[.!?…]*/g) ?? [])
    .map((s) => s.trim())
    .filter((s) => /\?\s*$/.test(s) || DEMAND.test(s));
}

/**
 * Two asks want the same thing: they share most of their real words, or they are
 * the same short question word for word ("Who sent you?" / "Who sent you, then?").
 */
export function sameAsk(a: string, b: string): boolean {
  const ka = contentKeys(a);
  const kb = contentKeys(b);
  if (ka.size === 0 || kb.size === 0) return false;
  const shared = [...ka].filter((k) => kb.has(k)).length;
  if (shared >= 2 && shared / Math.min(ka.size, kb.size) >= 0.6) return true;
  // The same question word, and the shorter ask holds nothing the longer one did not:
  // "Who sent you here, stranger?" → "Who sent you?"
  const qa = words(a)[0];
  const qb = words(b)[0];
  return shared === Math.min(ka.size, kb.size) && QUESTION_WORD.test(qa ?? '') && qa === qb;
}

/** What the NPCs say aloud in a reply. */
function spokenInReply(text: string, beats?: TurnBeat[]): string[] {
  const lines = beats?.filter((b) => b.role === 'character').map((b) => b.text);
  if (lines && lines.length > 0) return lines.flatMap((l) => [...l.matchAll(QUOTED)].map((m) => m[1].trim()));
  return [...text.matchAll(QUOTED)].map((m) => m[1].trim());
}

/**
 * The ask in this reply that presses again for something already put to the player.
 * `earlier` is what the people here said before the player's latest line.
 */
export function reAskedQuestion(earlier: string[], text: string, beats?: TurnBeat[]): string | null {
  const before = earlier.flatMap(asksIn);
  if (before.length === 0) return null;
  for (const part of spokenInReply(text, beats)) {
    for (const ask of asksIn(`"${part}"`)) {
      if (before.some((b) => sameAsk(ask, b))) return ask;
    }
  }
  return null;
}
