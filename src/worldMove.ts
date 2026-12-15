/**
 * "Let time pass": the world takes a turn without the player. The story skips ahead to where it
 * next picks up: the chapter outline's next beat, what someone here wants, or what is due.
 */

import type { CalendarEvent } from './types';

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
export function timePassCue(due = ''): string {
  return [
    'Let time pass. Skip ahead, without waiting for the player, to where the story next picks up: the ★ beat of the outline when there is one, or what someone here wants, or what is due.',
    'Say plainly how much time has passed: minutes, hours, or later the same day, whatever the story needs. Make it concrete, not a recap.',
    due.trim() ? 'Due now or soon: ' + due.trim() + '.' : '',
    'Stop where the player can act. Do not write the player\'s response.'
  ].filter(Boolean).join(' ');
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
