import { beatsToProse, validBeats } from './ai/beatProtocol';
import type { Turn, TurnBeat } from './types';

/** "Mara:" on a line of its own, with nothing after it. */
const BARE_NAME = /(?:^|\n)[^\n:]{1,60}:$/;

/** Take `cut` (found once at `at`) out of `text`, closing the gap it leaves. A name left with nothing said goes with it. */
function cutAt(text: string, at: number, cut: string): string {
  const after = text.slice(at + cut.length).replace(/^[ \t]+/, '');
  let before = text.slice(0, at).replace(/[ \t]+$/, '');
  if (!after || /^\n[ \t]*\n/.test(after)) before = before.replace(BARE_NAME, '');
  // Mid-paragraph the two sides need a space; at a line break they keep the break.
  const join = before && after && !before.endsWith('\n') && !after.startsWith('\n') ? ' ' : '';
  return `${before}${join}${after}`.replace(/\n{3,}/g, '\n\n').trim();
}

function onlyIndexOf(text: string, part: string): number {
  const at = text.indexOf(part);
  if (at < 0 || text.indexOf(part, at + 1) >= 0) return -1;
  return at;
}

/**
 * The turn with one shown line taken out, for "Delete this line".
 * Null when the line can't be found exactly once in the stored words (then only the
 * whole passage can go), or when nothing would be left (delete the turn instead).
 * Tagged beats keep their speakers when the line is in exactly one of them; otherwise
 * they are dropped and the prose splitter reads the shortened text, as after an edit.
 */
export function withoutLine(
  turn: Pick<Turn, 'text' | 'beats'>,
  line: string
): { text: string; beats: TurnBeat[] | undefined } | null {
  const cut = line.trim();
  if (!cut) return null;
  const at = onlyIndexOf(turn.text, cut);
  if (at < 0) return null;
  let text = cutAt(turn.text, at, cut);
  if (!text) return null;
  let beats: TurnBeat[] | undefined;
  if (turn.beats?.length) {
    const holders = turn.beats.filter((beat) => beat.text.includes(cut));
    const holder = holders.length === 1 ? holders[0] : null;
    const inHolder = holder ? onlyIndexOf(holder.text, cut) : -1;
    if (holder && inHolder >= 0) {
      const left = cutAt(holder.text, inHolder, cut);
      beats = turn.beats
        .map((beat) => (beat === holder ? { ...beat, text: left } : beat))
        .filter((beat) => beat.text.trim());
      if (beats.length === 0) beats = undefined;
      else if (validBeats(turn)) text = beatsToProse(beats);
    }
  }
  return { text, beats };
}
