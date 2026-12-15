/**
 * Directions in force: what the author directed keeps holding on later turns until the story
 * has played it out. The keeper marks one done; until then the writer sees it every turn.
 */

import type { StoryDirection } from '../types';

/** Most directions held at once. An older one gives way to a newer one. */
export const DIRECTIONS_CAP = 4;

/** The list with a new direction added last. The same direction given again is not doubled. */
export function withDirection(
  list: StoryDirection[] | undefined,
  text: string,
  makeId: () => string,
  now: number
): StoryDirection[] {
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, 400);
  const kept = (list ?? []).filter((d) => d.text.trim().toLowerCase() !== clean.toLowerCase());
  if (!clean) return kept;
  return [...kept, { id: makeId(), text: clean, createdAt: now }].slice(-DIRECTIONS_CAP);
}
