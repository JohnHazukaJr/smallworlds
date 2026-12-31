/**
 * Whether the story still tells something after one of its lines was changed or taken out.
 *
 * Nothing on file says which line it came from, and all of it is in the helper's words, not the
 * line's. So it is asked the other way round: of the words a note shares with the lines it was made
 * from, how many are still there? What only the lost line told loses most of them; a typo put right
 * costs none.
 */
import { sentenceSpans, STOP } from './echo';

/** With less than this left of what backed it, a note has lost what it was about. */
const KEPT = 0.6;

/** "Promised" and "promise" are one word here. */
const stems = (text: string): Set<string> => new Set(
  (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.slice(0, 5))
);

/** The lines something was filed from, before and after the change. Names are everywhere, so they back nothing. */
export interface Retelling { was: string; now: string; names: string }

export function stillTold(note: string, { was, now, names }: Retelling): boolean {
  const before = stems(was);
  const after = stems(now);
  const everywhere = stems(names);
  const backed = [...stems(note)].filter((w) => before.has(w) && !everywhere.has(w));
  return backed.length === 0 || backed.filter((w) => after.has(w)).length >= backed.length * KEPT;
}

/** A recap without the sentences that only the lost line told. */
export function keepTold(text: string, telling: Retelling): string {
  const kept = sentenceSpans(text).map((s) => text.slice(s.start, s.end)).filter((s) => stillTold(s, telling));
  return kept.map((s) => s.trim()).filter(Boolean).join(' ');
}

/** The same thing in other words, a word or two apart: nothing on file has to change for it. */
export function sameTelling(a: string, b: string): boolean {
  const [A, B] = [stems(a), stems(b)];
  return [...A].every((w) => B.has(w)) && [...B].every((w) => A.has(w));
}
