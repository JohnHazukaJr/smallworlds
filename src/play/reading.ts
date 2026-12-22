import { replyStartIndex } from '../ui/presence';

/**
 * Which line of the reply the player is on in Play. A reply is read from its first line, one line at
 * a time, and reading can start while the rest is still being written. When the finished reply is
 * saved, the same words come back as saved lines, and the player stays on the line they were on.
 */
export interface Reading {
  /** The saved lines this was worked out for. */
  keys: readonly string[];
  /** The line on screen: the saved ones first, then the ones still being written. */
  at: number;
  /** Lines of a reply that isn't saved yet are being read. */
  live: boolean;
  /** The last reply that is among the saved lines. What still comes in of it is the same words again. */
  saved: number;
}

export const NOTHING_READ: Reading = { keys: [], at: 0, live: false, saved: 0 };

export interface PageNow {
  /** The saved lines of the latest reply. */
  keys: readonly string[];
  /** The last of them is the story's. If it is the player's own, the answer is still to come. */
  answered: boolean;
  /** How many lines of the reply being written there are. */
  coming: number;
  /** A reply is being written. */
  writing: boolean;
  /** Which one, counting up. */
  reply: number;
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((k, i) => k === b[i]);

/** Where reading stands after the page changed. Gives back the same object when nothing did. */
export function readOn(was: Reading, now: PageNow): Reading {
  let { at, live, saved } = was;
  const turned = !same(was.keys, now.keys);
  if (turned) {
    /** How far into the reply being written they are. */
    const into = live ? Math.max(0, at - was.keys.length) : 0;
    if (live && !now.answered) at = now.keys.length + into;
    else {
      at = replyStartIndex(was.keys, now.keys) + into;
      live = false;
    }
    // One that comes all at once can be saved before it was seen coming in. The first page ever is
    // whatever was there already.
    if (now.writing && now.answered && was !== NOTHING_READ) saved = now.reply;
  }
  if (now.writing && now.reply !== saved && !live && now.coming > 0) {
    live = true;
    at = now.keys.length;
  }
  // Nothing came of it: back to the last thing that was said.
  if (live && (!now.writing || now.coming === 0)) {
    live = false;
    at = now.keys.length - 1;
  }
  at = Math.max(0, Math.min(at, now.keys.length + (live ? now.coming : 0) - 1));
  return !turned && at === was.at && live === was.live && saved === was.saved ? was : { keys: now.keys, at, live, saved };
}
