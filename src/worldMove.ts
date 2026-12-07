/**
 * "Let time pass": the world takes a turn without the player. One person here
 * acts on what they want; with nobody here, the world itself shifts.
 */

import type { CalendarEvent, Character } from './types';

export interface MoverCandidate {
  id: string;
  name: string;
  /** What they want right now. */
  goal?: string;
  /** Spoken lines since they last spoke; Infinity when they never have. */
  silence: number;
  importance?: string;
}

const IMPORTANCE_WEIGHT: Record<string, number> = { lead: 3, regular: 2, occasional: 1, background: -2 };

/**
 * Who moves: someone with a live goal, who has been quiet a while, weighted by
 * how central they are. `rng` breaks ties so it is not always the same person.
 */
export function pickWorldMover(candidates: MoverCandidate[], rng: () => number = Math.random): MoverCandidate | null {
  if (candidates.length === 0) return null;
  let best: MoverCandidate | null = null;
  let bestScore = -Infinity;
  for (const c of candidates) {
    const quiet = Number.isFinite(c.silence) ? Math.min(c.silence, 6) : 6;
    const score =
      (c.goal?.trim() ? 4 : 0) +
      quiet * 0.6 +
      (IMPORTANCE_WEIGHT[c.importance ?? 'regular'] ?? 2) +
      rng() * 1.5;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/** Calendar events due today or tomorrow, as a short clause. */
export function dueEventsLine(events: CalendarEvent[], today: number): string {
  return events
    .filter((e) => typeof e.storyDay === 'number' && e.storyDay >= today && e.storyDay <= today + 1)
    .map((e) => e.title?.trim())
    .filter(Boolean)
    .slice(0, 2)
    .join('; ');
}

/** The instruction for a world turn. */
/**
 * The instruction for a world turn. `short`: a little while passes and the move is modest,
 * because the player has been steering. `long`: later the same day, and something comes due,
 * because the scene was idling or an event is near.
 */
export function worldMoveCue(input: {
  mover: Pick<Character, 'name'> & { goal?: string } | null;
  due?: string;
  scale?: 'short' | 'long';
}): string {
  const due = input.due?.trim() ? ` If it fits, let this bear on it: ${input.due.trim()}.` : '';
  const long = input.scale === 'long';
  const time = long
    ? 'Time moves on without waiting for the player: skip ahead to later the same day, and say plainly how much time has passed. '
    : 'A little time passes, a few minutes or so, without waiting for the player. ';
  const close = `End on something the player can answer.${due} Do not write the player's response.`;
  if (!input.mover) {
    return time + (long
      ? 'Something in the world comes to a head on its own: an open thread comes due, a consequence of earlier events catches up, or news arrives that changes things. '
      : 'Something small shifts on its own: the weather or the crowd turns, someone passes through, a sound or a detail draws attention. ') +
      `Make it concrete. ${close}`;
  }
  const goal = input.mover.goal?.trim();
  return time + `${input.mover.name} acts on what they want` +
    (goal ? ` (${goal})` : '') +
    (long
      ? ': a decisive move that changes the situation, or brings an open thread to a turn. Not small talk and not a recap. '
      : ': a concrete, modest step that fits what was already happening. Not small talk, not a recap, and no twist that takes the scene away from the player. ') +
    `Others here may react. ${close}`;
}

/** Clean the live pass's next-move ideas: short, distinct, at most three. */
export function cleanSuggestions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const text = item.replace(/\s+/g, ' ').trim().slice(0, 140);
    const key = text.toLowerCase();
    if (text.length < 3 || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= 3) break;
  }
  return out;
}
