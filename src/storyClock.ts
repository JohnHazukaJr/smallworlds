/**
 * The story's clock, and story time in words. Pure: storyTime.ts keeps it.
 *
 * A chapter knows the day it has got to and, once the story has said, the time. The pass that runs
 * after each reply reads both on from the page; the player can move them by hand.
 */
import type { Episode, StoryTime, World } from './types';

export const DAY = 24 * 60;
/** Until then people still call it last night. */
const NIGHT_ENDS = 5 * 60;
/** When the day begins, for whoever has just got up. */
export const MORNING = 8 * 60;

/** The day that counts as now in a chapter. */
export function episodeSceneDay(episode: Pick<Episode, 'storyDay' | 'storyDayEnd'>, cal: { currentDay: number }): number {
  if (episode.storyDayEnd && episode.storyDayEnd > 0) return episode.storyDayEnd;
  if (episode.storyDay && episode.storyDay > 0) return episode.storyDay;
  return cal.currentDay;
}

const storyTime = (day: number, clock?: number | null): StoryTime => (clock == null ? { day } : { day, clock });

/** The day and, when the story has said, the time. */
export function storyNow(
  episode: Pick<Episode, 'storyDay' | 'storyDayEnd' | 'clock'> | null | undefined, cal: { currentDay: number }
): StoryTime {
  return episode ? storyTime(episodeSceneDay(episode, cal), episode.clock) : storyTime(cal.currentDay);
}

/** Past midnight, with the night not over: the next morning is still the same date. */
export function pastMidnight(clock: number | undefined): boolean {
  return clock != null && clock < NIGHT_ENDS;
}

/** How long from one moment to another, or null when either time is missing. */
export function minutesBetween(from: StoryTime, to: StoryTime): number | null {
  return from.clock == null || to.clock == null ? null : (to.day - from.day) * DAY + to.clock - from.clock;
}

/** Whether `to` comes after `from`. */
export function isLater(to: StoryTime, from: StoryTime): boolean {
  return to.day !== from.day ? to.day > from.day : (minutesBetween(from, to) ?? 0) > 0;
}

/** That many minutes on, past midnight if need be. */
export function minutesOn(at: StoryTime, minutes: number): StoryTime {
  if (at.clock == null) return at;
  const total = at.clock + Math.max(0, Math.round(minutes));
  return { day: at.day + Math.floor(total / DAY), clock: total % DAY };
}

// ---------- reading a time ----------

const TIME = /(?<![\d:.])([01]?\d|2[0-4])(?:[:.h]([0-5]\d))?(?:\s*([ap])\.?\s?m\b)?(?!\d)/g;

/** The first time of day in some text, as written: an hour alone is not one. */
function timeIn(text: string): { hour: number; minute: number; half?: 'a' | 'p' } | undefined {
  for (const m of text.toLowerCase().matchAll(TIME)) {
    const hour = Number(m[1]);
    if ((!m[2] && !m[3]) || (m[3] && (hour > 12 || hour < 1))) continue;
    return { hour, minute: Number(m[2] ?? 0), ...(m[3] ? { half: m[3] as 'a' | 'p' } : {}) };
  }
  return undefined;
}

const onClock = (hour: number, minute: number, half?: 'a' | 'p') =>
  ((half ? (hour % 12) + (half === 'p' ? 12 : 0) : hour % 24) * 60) + minute;

/** "21:40", "9:40 PM", "9pm", "noon", "midnight": minutes after midnight, or undefined. */
export function readClock(text: unknown): number | undefined {
  if (typeof text !== 'string') return undefined;
  const t = timeIn(text);
  if (t) return onClock(t.hour, t.minute, t.half);
  if (/\bmidnight\b/i.test(text)) return 0;
  return /\b(?:noon|midday)\b/i.test(text) ? 12 * 60 : undefined;
}

/** Parts of a day as a plan names them, and about when they are. */
const PLAN_PARTS: ReadonlyArray<readonly [RegExp, number]> = [
  [/\bbreakfast\b/, 8 * 60 + 30], [/\bbrunch\b/, 11 * 60], [/\b(?:lunch(?:time)?|noon|midday)\b/, 12 * 60 + 30],
  [/\bafter (?:school|class)\b/, 15 * 60 + 30], [/\bafter work\b/, 18 * 60], [/\bmorning\b/, 9 * 60], [/\bafternoon\b/, 15 * 60],
  [/\b(?:evening|tonight|dinner|supper|sunset)\b/, 19 * 60], [/\b(?:night|late|midnight)\b/, 21 * 60]
];
const EVENING = /\b(?:evening|tonight|night|dinner|supper|drinks?|movies?|film|show|gig|concert|party|p\.?m)\b/;
const EARLY = /\b(?:morning|breakfast|a\.?m)\b/;

/** What time a plan is for, from when they said it is and what it is. `exact` when they named the hour. */
export function planClock(when: string, what = ''): { clock: number; exact: boolean } | null {
  const w = when.toLowerCase();
  const both = `${w} ${what.toLowerCase()}`;
  // "At 10" is a morning unless they say otherwise; "at 3" never is.
  const guess = (hour: number, minute: number) =>
    onClock(hour, minute, EVENING.test(both) || (hour < 8 && !EARLY.test(both)) || hour === 12 ? 'p' : 'a');
  const told = timeIn(w);
  if (told) return { clock: told.half || told.hour > 12 || told.hour < 1 ? onClock(told.hour, told.minute, told.half) : guess(told.hour, told.minute), exact: true };
  const bare = /(?:\b(?:at|around|about|by|say)|@|~)\s*(1[0-2]|[1-9])(?:\s*-?ish|\s*o['’]?clock)?\b(?!\s*(?:st|nd|rd|th|days?|weeks?)\b)|\b(1[0-2]|[1-9])\s*(?:-?ish|o['’]?clock)\b/.exec(w);
  if (bare) return { clock: guess(Number(bare[1] ?? bare[2]), 0), exact: true };
  const part = PLAN_PARTS.find(([re]) => re.test(w)) ?? PLAN_PARTS.find(([re]) => re.test(both));
  return part ? { clock: part[1], exact: false } : null;
}

// ---------- the story moving it ----------

/** What the pass after a reply says about when its newest beats end. */
export interface TimeTold {
  /** "HH:MM". */
  time?: string;
  /** Whole days on from the day it was given. */
  daysLater?: number;
}

/** What the words on a page take: a line or two is a minute, a long reply several. */
const minutesFor = (text: string) => Math.min(10, Math.max(1, Math.round(text.split(/\s+/).length / 130)));

/**
 * Where the clock stands after the newest beats. It never runs backwards: an hour that reads
 * earlier is past midnight when it goes from an evening to a morning, and a slip otherwise.
 */
export function storyMovesOn(now: StoryTime, told: TimeTold, newest: string): StoryTime {
  const said = readClock(told.time);
  const days = Math.max(0, Math.floor(Number(told.daysLater) || 0));
  // Up past midnight, "the next morning" is still the same date.
  const sameDate = days === 0 || (days === 1 && pastMidnight(now.clock) && said != null && said > now.clock!);
  if (!sameDate || now.clock == null) return storyTime(now.day + days, said);
  const least = minutesOn(now, minutesFor(newest));
  if (said == null) return least;
  if (said < now.clock) return now.clock >= 18 * 60 && said < 12 * 60 ? storyTime(now.day + 1, said) : least;
  return isLater(least, { day: now.day, clock: said }) ? least : storyTime(now.day, said);
}

// ---------- in words ----------

const PARTS: ReadonlyArray<readonly [until: number, words: string]> = [
  [30, 'around midnight'], [NIGHT_ENDS, 'past midnight'], [7 * 60, 'early morning'], [11 * 60, 'morning'], [12 * 60, 'late morning'],
  [13 * 60 + 30, 'midday'], [16 * 60 + 30, 'afternoon'], [18 * 60, 'late afternoon'], [21 * 60, 'evening'], [23 * 60 + 30, 'late evening'],
  [DAY, 'around midnight']
];

/** "late evening", for people who have no clock to look at. */
export function clockWords(clock: number): string {
  return PARTS.find(([until]) => clock < until)?.[1] ?? 'around midnight';
}

/** "21:40", as a time field wants it. */
export function clockField(clock: number): string {
  return `${String(Math.floor(clock / 60) % 24).padStart(2, '0')}:${String(clock % 60).padStart(2, '0')}`;
}

/** Whether people in this world tell the time to the minute: where there are phones or terminals. Settled with its messages. */
export function hasClocks(world: Pick<World, 'messaging'> | null | undefined): boolean {
  return world?.messaging?.style === 'phone' || world?.messaging?.style === 'terminal';
}

/** A time as this world tells it: "9:40 PM", or "late evening". */
export function timeOfDay(clock: number, world: Pick<World, 'messaging'> | null | undefined): string {
  if (!hasClocks(world)) return clockWords(clock);
  const hour = Math.floor(clock / 60) % 24;
  return `${hour % 12 || 12}:${String(clock % 60).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** The same on screen, the way this device writes a time. */
export function shownTime(clock: number, world: Pick<World, 'messaging'> | null | undefined): string {
  if (!hasClocks(world)) return clockWords(clock);
  return new Date(2000, 0, 1, Math.floor(clock / 60), clock % 60).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** How long ago something was, as someone would say it. */
export function agoPhrase(days: number): string {
  const n = Math.floor(days);
  if (n <= 0) return 'earlier today';
  if (n === 1) return 'yesterday';
  if (n < 7) return `${n} days ago`;
  if (n < 14) return 'last week';
  if (n < 60) return `${Math.round(n / 7)} weeks ago`;
  if (n < 365) return `${Math.round(n / 30)} months ago`;
  const years = Math.round(n / 365);
  return years <= 1 ? 'a year ago' : `${years} years ago`;
}

/** The same, to the hour when both times are known. */
export function sincePhrase(now: StoryTime, then: StoryTime): string {
  const days = now.day - then.day;
  const minutes = minutesBetween(then, now);
  if (minutes == null || minutes < 0 || days > 1) return agoPhrase(days);
  if (minutes < 10) return 'just now';
  if (minutes < 50) return `${Math.round(minutes / 10) * 10} minutes ago`;
  if (minutes < 90) return 'an hour ago';
  if (days === 0 || minutes < 5 * 60) return `${Math.round(minutes / 60)} hours ago`;
  return then.clock! >= 17 * 60 ? 'last night' : 'yesterday';
}

/** How far off something is. */
export function aheadPhrase(days: number): string {
  const n = Math.floor(days);
  if (n <= 0) return 'today';
  return n === 1 ? 'tomorrow' : `in ${n} days`;
}
