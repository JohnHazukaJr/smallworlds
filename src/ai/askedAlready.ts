import { contentWords } from './echo';

/**
 * Questions a person has already put to someone. A question is asked once: whatever comes
 * back (an answer, a dodge, a joke, a lie) settles it. These helpers tell when a new
 * question is that same one again, or only the player's own words said back.
 */

/** Words that start or pad a question without saying what it is about. */
const FILLER = new Set(['wait', 'actually', 'really', 'okay', 'hold', 'seriously', 'well', 'right', 'gonna', 'yeah', 'honestly', 'literally', 'mean']);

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
  const q = contentWords(ask);
  if (q.length === 0 || !playerLine.trim()) return false;
  const said = new Set(contentWords(playerLine));
  return q.filter((w) => said.has(w)).length / q.length >= 0.6;
}
