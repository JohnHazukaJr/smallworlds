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
  /** This reply has been saved, so what is still coming in is the same words again. */
  done: boolean;
}

export const NOTHING_READ: Reading = { keys: [], at: 0, live: false, done: false };

export interface PageNow {
  /** The saved lines of the latest reply. */
  keys: readonly string[];
  /** The last of them is the player's own, so the answer is still to come. */
  yours: boolean;
  /** How many lines of the reply being written there are. */
  coming: number;
  /** A reply is being written. */
  writing: boolean;
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((k, i) => k === b[i]);

/** Where reading stands after the page changed. Gives back the same object when nothing did. */
export function readOn(was: Reading, now: PageNow): Reading {
  let { at, live, done } = was;
  const turned = !same(was.keys, now.keys);
  if (turned) {
    /** How far into the reply being written they are. */
    const into = live ? Math.max(0, at - was.keys.length) : 0;
    if (live && now.yours) at = now.keys.length + into;
    else {
      at = replyStartIndex(was.keys, now.keys) + into;
      if (live) done = true;
      live = false;
    }
  }
  if (now.writing && !done && !live && now.coming > 0) {
    live = true;
    at = now.keys.length;
  }
  // Nothing came of it: back to the last thing that was said.
  if (live && (!now.writing || now.coming === 0)) {
    live = false;
    at = now.keys.length - 1;
  }
  if (!now.writing || now.coming === 0) done = false;
  at = Math.max(0, Math.min(at, now.keys.length + (live ? now.coming : 0) - 1));
  return !turned && at === was.at && live === was.live && done === was.done ? was : { keys: now.keys, at, live, done };
}
