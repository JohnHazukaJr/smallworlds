import type { Turn } from '../types';
import { contentWords, isAsk, sentencesOf } from './echo';

/**
 * Questions a person has already put to someone. A question is asked once: whatever comes
 * back (an answer, a dodge, a joke, a lie) settles it. These helpers tell when a new
 * question is that same one again, or only the player's own words said back, and take a
 * person's looping questions out of their line before it reaches the page.
 */

/** Words that start or pad a question without saying what it is about. */
const FILLER = new Set(['wait', 'actually', 'really', 'okay', 'hold', 'seriously', 'well', 'right', 'gonna', 'yeah', 'honestly', 'literally', 'mean', 'hon', 'honey', 'dude', 'bro', 'mijo', 'sweetie', 'buddy', 'babe']);

const topic = (s: string) => contentWords(s).filter((w) => !FILLER.has(w));

const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Whether two questions ask the same thing: most of the shorter one's topic words are in the other. */
export function sameAsk(a: string, b: string): boolean {
  const A = new Set(topic(a));
  const B = new Set(topic(b));
  if (A.size === 0 || B.size === 0) return flat(a) === flat(b);
  let shared = 0;
  for (const w of A) if (B.has(w)) shared++;
  const small = Math.min(A.size, B.size);
  return shared >= Math.min(2, small) && shared / small >= 0.5;
}

/** Whether a question is mostly the player's own words handed back ("Hollin, are we?"). */
export function echoesPlayer(ask: string, playerLine: string): boolean {
  const q = topic(ask);
  if (q.length === 0 || !playerLine.trim()) return false;
  const said = new Set(contentWords(playerLine));
  return q.filter((w) => said.has(w)).length / q.length >= 0.6;
}

/** Each line this person spoke in these turns, oldest first, with the turn it is in. */
export function linesBy(turns: Turn[], personId: string): Array<{ at: number; text: string }> {
  const out: Array<{ at: number; text: string }> = [];
  turns.forEach((t, at) => {
    if (t.beats?.length) {
      for (const b of t.beats) if (b.role === 'character' && b.speakerId === personId && b.text.trim()) out.push({ at, text: b.text });
    } else if (t.role === 'character' && (t.characterId === personId || t.guestId === personId) && t.text.trim()) {
      out.push({ at, text: t.text });
    }
  });
  return out;
}

/** What this person has asked that the player has since had a turn to answer, dodge, or let go. */
export function settledAsks(turns: Turn[], personId: string): string[] {
  const lastMove = turns.map((t) => t.role).lastIndexOf('user');
  if (lastMove < 0) return [];
  return linesBy(turns, personId)
    .filter((l) => l.at < lastMove)
    .flatMap((l) => sentencesOf(l.text).filter(isAsk));
}

/** Whether this person's last line ended by asking something. */
export function endedAsking(turns: Turn[], personId: string): boolean {
  const lines = linesBy(turns, personId);
  const last = lines[lines.length - 1];
  if (!last) return false;
  const said = sentencesOf(last.text);
  return said.length > 0 && isAsk(said[said.length - 1]);
}

/** Whether a sentence is the player's own line copied out, nearly word for word. */
export function parrots(sentence: string, playerLine: string): boolean {
  const words = (s: string) => s.toLowerCase().match(/[a-z0-9']+/g) ?? [];
  const said = words(sentence);
  if (said.length < 5) return false;
  const theirs = new Set(words(playerLine));
  return said.filter((w) => theirs.has(w)).length / said.length >= 0.9;
}

const QUOTE = /(["“])([^"”“]*)(["”])/g;

/**
 * The line with its looping questions taken out: any question this person already asked
 * and the player has had their say on, any question that only hands the player's words
 * back ("Three videos and a prayer?"), and, when their last line also ended on a question,
 * a closing question after something they actually said. What else they say and do stays.
 * A line that is only a fresh question is left alone.
 */
export function trimAsking(line: string, opts: { settled: string[]; askedLastTime: boolean; playerSaid?: string }): string {
  const segments = [...line.matchAll(QUOTE)];
  if (segments.length === 0) return line;
  const looping = (s: string) =>
    isAsk(s) && (opts.settled.some((a) => sameAsk(a, s)) || (!!opts.playerSaid && echoesPlayer(s, opts.playerSaid)));
  const kept = segments.map((m) => sentencesOf(m[2]).filter((s: string) => !looping(s) && !(opts.playerSaid && parrots(s, opts.playerSaid))));
  if (opts.askedLastTime && kept.flat().some((s) => !isAsk(s))) {
    for (let i = kept.length - 1; i >= 0; i--) {
      while (kept[i].length > 0 && isAsk(kept[i][kept[i].length - 1])) kept[i].pop();
      if (kept[i].length > 0) break;
    }
  }
  let i = 0;
  const out = line
    .replace(QUOTE, (_whole: string, open: string, _body: string, close: string) => {
      const said = kept[i++];
      return said.length > 0 ? `${open}${said.join(' ')}${close}` : '';
    })
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  // Nothing left to say or do: keep the line as written rather than leave them mute.
  return out.replace(/\*/g, '').trim() ? out : line;
}

/**
 * Whether a goal is only an answer to get out of the player ("Get Eli to admit how he moved
 * so fast", "Find out what Eli is hiding"). Those are not a person's own aims: once the player
 * has had their say, keeping one alive makes the person circle the same thing every turn.
 */
export function pressesPlayer(goal: string, playerNames: string[]): boolean {
  const names = [...new Set(playerNames.map((n) => n.trim()).filter((n) => n.length >= 2))]
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const who = `(?:${[...names, 'the player'].join('|')})`;
  const press = new RegExp(
    `\\b(?:get|make|push|press|convince|pressure|force|coax|nudge)\\s+${who}(?:'s)?\\s+(?:to\\s+)?` +
    `(?:admit|confess|explain|tell|talk|say|open up|come clean|own up|spill|answer|fess)`, 'i');
  const learn = new RegExp(`\\b(?:find out|figure out|work out|uncover|get to the bottom of)\\b.*\\b${who}\\b`, 'i');
  const hiding = new RegExp(`\\b${who}\\b.*\\b(?:hiding|hides|lied|lying)\\b|\\b(?:hiding|hides|lied|lying)\\b.*\\b${who}\\b`, 'i');
  return press.test(goal) || learn.test(goal) || hiding.test(goal);
}
