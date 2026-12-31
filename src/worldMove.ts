/**
 * "Let time pass": the world takes a turn without the player. The story skips ahead to where it
 * next picks up: the chapter outline's next beat, what someone here wants, or what is due.
 */

import { namesIn } from './ai/nameMatch';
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
    'Say plainly how much time has passed, as much as the story needs: minutes, hours, or until another day. Make it concrete, not a recap.',
    due.trim() ? 'Due now or soon: ' + due.trim() + '.' : '',
    'Stop where the player can act. Do not write the player\'s response.'
  ].filter(Boolean).join(' ');
}

/**
 * Play: the player has walked here since the last passage. `arriving` makes the turn their
 * arrival; otherwise this only says so, ahead of what they do next.
 */
export function walkCue(walk: {
  from: string;
  to: string;
  /** Who came along. */
  company: string[];
  /** The last passage was here too, before they went off to `from`. */
  back: boolean;
  /** Someone was here already. */
  met: boolean;
  arriving: boolean;
}): string {
  const way = [
    walk.from && `from ${walk.from}`, `${walk.back ? 'back ' : ''}to ${walk.to}`,
    walk.company.length > 0 && `with ${walk.company.join(' and ')}`
  ].filter(Boolean).join(' ');
  if (!walk.arriving) return `Since the last passage the player has walked ${way}, and is there now.`;
  return [
    `The player has just walked ${way}.`,
    walk.met
      ? 'Write them arriving: what meets them, and what whoever was already there is busy with.'
      : 'Write them arriving, and what meets them there.',
    'Stop where the player can act. Do not write the player\'s response.'
  ].join(' ');
}

/**
 * The player moved the story's time by hand. `arriving` makes the turn the story picking up then;
 * otherwise this only says so, ahead of what they do next.
 */
export function skipCue({ from, to, arriving }: { from: string; to: string; arriving: boolean }): string {
  const skipped = `Since the last passage the story has moved on from ${from}, to ${to}. It is that time now.`;
  if (!arriving) return skipped;
  return `${skipped} Pick it up then: where the player is by now, who is with them, and what the time between has changed. ` +
    'Stop where the player can act. Do not write the player\'s response.';
}

/** The player saw somebody off after the last passage. */
export function leftCue(names: readonly string[]): string {
  const [who, they] = names.length > 1 ? [`${names.slice(0, -1).join(', ')} and ${names.at(-1)} have`, 'none of them comes'] : [`${names[0]} has`, 'they do not come'];
  return `${who} left since the last passage: this one opens without them, and ${they} back in it.`;
}

/** Whom the player took out of the story, for as long as what a model reads still has them. */
export function outNote(names: readonly string[] | undefined, reads: string): string {
  const still = names?.length ? namesIn(reads, names) : [];
  return still.length > 0 ? `Out of the story: ${still.join(', ')}. Nobody brings them up, and they do not come back.` : '';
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
