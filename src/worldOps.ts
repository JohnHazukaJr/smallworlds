import { db, guardStorage, uid } from './db';
import { tombstoneFor } from './worldRows';
import { evaluateCalendarEvents } from './calendarEvents';
import { pastMidnight, timeOfDay } from './storyClock';
import { useSettings } from './store/settings';
import type {
  Character, Episode, EpisodeGuest, Location, PlotTarget, Season, StoryDirection, StoryStance, StoryTime, World, WorldAISettings, WorldCalendar
} from './types';

/** Max pending plot targets stored on an episode or season. */
export const PLOT_TARGET_CAP = 8;

export function pendingPlotTargets(list?: PlotTarget[] | null): PlotTarget[] {
  return (list ?? []).filter((t) => t.status === 'pending' && t.text.trim());
}

/** Prefer newly aimed texts, then carried pending; dedupe by normalized text. */
export function buildEpisodePlotTargets(opts: {
  aimedTexts: string[];
  carried?: PlotTarget[] | null;
  cap?: number;
}): PlotTarget[] {
  const cap = opts.cap ?? PLOT_TARGET_CAP;
  const aimed: PlotTarget[] = opts.aimedTexts
    .map((text) => text.trim())
    .filter(Boolean)
    .map((text) => ({
      id: uid(),
      text,
      status: 'pending' as const,
      source: 'wrap-beat' as const
    }));
  const carried: PlotTarget[] = pendingPlotTargets(opts.carried).map((t) => ({
    id: uid(),
    text: t.text.trim(),
    status: 'pending' as const,
    source: 'carried' as const
  }));
  const seen = new Set<string>();
  const out: PlotTarget[] = [];
  for (const t of [...aimed, ...carried]) {
    const key = t.text.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= cap) break;
  }
  return out;
}

export function buildSeasonPlotTargets(raiseBeats: Array<{ text: string; consequence?: string }>): PlotTarget[] {
  const seen = new Set<string>();
  const out: PlotTarget[] = [];
  for (const b of raiseBeats) {
    const text = `${b.text.trim()}${b.consequence?.trim() ? ` → ${b.consequence.trim()}` : ''}`.trim();
    const key = text.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: uid(),
      text,
      status: 'pending',
      source: 'season-raise'
    });
    if (out.length >= PLOT_TARGET_CAP) break;
  }
  return out;
}

/**
 * Merge Raise beats + kept plot-arc proposals + carried pending season targets.
 * Dedupes by normalized text (strips trailing " → consequence"); Raise first, then arc, then carried.
 */
export function buildNextSeasonPlotTargets(opts: {
  raiseBeats: Array<{ text: string; consequence?: string }>;
  plotArc?: Array<{ text: string; keep?: boolean }> | null;
  carried?: PlotTarget[] | null;
  cap?: number;
}): PlotTarget[] {
  const cap = opts.cap ?? PLOT_TARGET_CAP;
  const normalizeKey = (text: string) =>
    text.trim().toLowerCase().replace(/\s*→\s*.*$/, '').trim();
  const raised = buildSeasonPlotTargets(opts.raiseBeats);
  const arc: PlotTarget[] = (opts.plotArc ?? [])
    .filter((p) => p.keep !== false)
    .map((p) => p.text.trim())
    .filter(Boolean)
    .map((text) => ({
      id: uid(),
      text,
      status: 'pending' as const,
      source: 'season-raise' as const
    }));
  const carried: PlotTarget[] = pendingPlotTargets(opts.carried).map((t) => ({
    id: uid(),
    text: t.text.trim(),
    status: 'pending' as const,
    source: 'carried' as const
  }));
  const seen = new Set<string>();
  const out: PlotTarget[] = [];
  for (const t of [...raised, ...arc, ...carried]) {
    const key = normalizeKey(t.text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= cap) break;
  }
  return out;
}

/** Default Earth-style week when the world hasn't defined its own. */
export const DEFAULT_WEEKDAYS = [
  'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'
];

export const DEFAULT_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

/** Non-leap Earth month lengths. */
export const DEFAULT_MONTH_LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export interface ResolvedCalendar {
  currentDay: number;
  system: string;
  weekdays: string[];
  dayOneWeekday: number;
  episodeAdvanceDays: number;
  months: string[];
  monthLengths: number[];
  yearOne: number;
  dayOneMonth: number;
  dayOneDate: number;
}

export interface StoryDateParts {
  year: number;
  /** 0-based month index */
  monthIndex: number;
  monthName: string;
  dayOfMonth: number;
  weekday: string;
  /** Absolute story day */
  day: number;
}

/** Worlds created before the calendar field existed won't have it — always read through this. */
export function worldCalendar(world: World | null | undefined): ResolvedCalendar {
  const c = world?.calendar;
  const customDays = c?.weekdays?.map((w) => w.trim()).filter(Boolean) ?? [];
  const weekdays = customDays.length > 0 ? customDays : DEFAULT_WEEKDAYS;
  const customMonths = c?.months?.map((m) => m.trim()).filter(Boolean) ?? [];
  const months = customMonths.length > 0 ? customMonths : DEFAULT_MONTHS;
  const rawLengths = c?.monthLengths ?? [];
  const monthLengths = months.map((_, i) => {
    const n = rawLengths[i];
    if (typeof n === 'number' && Number.isFinite(n) && n >= 1) return Math.min(90, Math.floor(n));
    return DEFAULT_MONTH_LENGTHS[i % DEFAULT_MONTH_LENGTHS.length] ?? 30;
  });
  const dayOne = typeof c?.dayOneWeekday === 'number' ? c.dayOneWeekday : 0;
  const advance = typeof c?.episodeAdvanceDays === 'number' ? c.episodeAdvanceDays : 1;
  const yearOne = typeof c?.yearOne === 'number' && Number.isFinite(c.yearOne) ? Math.floor(c.yearOne) : 1;
  const dayOneMonth = typeof c?.dayOneMonth === 'number' ? c.dayOneMonth : 0;
  const dayOneDate = typeof c?.dayOneDate === 'number' ? c.dayOneDate : 1;
  return {
    currentDay: Math.max(1, c?.currentDay || 1),
    system: c?.system ?? '',
    weekdays,
    dayOneWeekday: ((dayOne % weekdays.length) + weekdays.length) % weekdays.length,
    episodeAdvanceDays: Math.max(0, Math.min(365, advance)),
    months,
    monthLengths,
    yearOne,
    dayOneMonth: ((dayOneMonth % months.length) + months.length) % months.length,
    dayOneDate: Math.max(
      1,
      Math.min(
        monthLengths[((dayOneMonth % months.length) + months.length) % months.length] ?? 30,
        Math.floor(dayOneDate)
      )
    )
  };
}

/** Weekday name for an absolute story day. */
export function weekdayForDay(cal: ResolvedCalendar, day: number): string {
  const d = Math.max(1, day);
  const idx = (cal.dayOneWeekday + (d - 1)) % cal.weekdays.length;
  return cal.weekdays[idx] ?? cal.weekdays[0];
}

function monthLen(cal: ResolvedCalendar, monthIndex: number): number {
  const i = ((monthIndex % cal.months.length) + cal.months.length) % cal.months.length;
  return cal.monthLengths[i] ?? 30;
}

/** Convert absolute story day → year / month / day-of-month. */
export function partsForDay(cal: ResolvedCalendar, day: number): StoryDateParts {
  const abs = Math.max(1, Math.floor(day));
  let remaining = abs - 1;
  let year = cal.yearOne;
  let month = cal.dayOneMonth;
  let dom = Math.min(cal.dayOneDate, monthLen(cal, month));

  while (remaining > 0) {
    const len = monthLen(cal, month);
    const leftInMonth = len - dom + 1;
    if (remaining < leftInMonth) {
      dom += remaining;
      remaining = 0;
    } else {
      remaining -= leftInMonth;
      dom = 1;
      month += 1;
      if (month >= cal.months.length) {
        month = 0;
        year += 1;
      }
    }
  }

  return {
    year,
    monthIndex: month,
    monthName: cal.months[month] ?? `Month ${month + 1}`,
    dayOfMonth: dom,
    weekday: weekdayForDay(cal, abs),
    day: abs
  };
}

/** Days in a full calendar year (sum of month lengths). */
export function yearLength(cal: ResolvedCalendar): number {
  return cal.monthLengths.reduce((a, b) => a + b, 0);
}

/** 1-based ordinal day within a year (Jan 1 → 1). */
function ordinalInYear(cal: ResolvedCalendar, monthIndex: number, dayOfMonth: number): number {
  const m = ((monthIndex % cal.months.length) + cal.months.length) % cal.months.length;
  const d = Math.max(1, Math.min(monthLen(cal, m), Math.floor(dayOfMonth)));
  let o = d;
  for (let i = 0; i < m; i++) o += monthLen(cal, i);
  return o;
}

/** Convert year / month / day-of-month → absolute story day (clamped). */
export function dayFromParts(
  cal: ResolvedCalendar,
  year: number,
  monthIndex: number,
  dayOfMonth: number
): number {
  const mCount = cal.months.length;
  const y = Math.floor(year);
  const m = ((Math.floor(monthIndex) % mCount) + mCount) % mCount;
  const d = Math.max(1, Math.min(monthLen(cal, m), Math.floor(dayOfMonth)));
  const yLen = yearLength(cal);
  if (yLen < 1) return 1;

  const anchorOrd = ordinalInYear(cal, cal.dayOneMonth, cal.dayOneDate);
  const targetOrd = ordinalInYear(cal, m, d);
  const abs = 1 + (y - cal.yearOne) * yLen + (targetOrd - anchorOrd);
  return Math.max(1, Math.floor(abs));
}

/** Which month a name means, in full or by its first letters; -1 when none. */
export function monthNamed(cal: ResolvedCalendar, name: string): number {
  const said = name.trim().toLowerCase();
  const whole = cal.months.findIndex((m) => m.toLowerCase() === said);
  return whole >= 0 || said.length < 3 ? whole : cal.months.findIndex((m) => m.toLowerCase().startsWith(said));
}

/** The next time a date comes round, from that day on. */
export function nextDateFrom(cal: ResolvedCalendar, from: number, monthIndex: number, dayOfMonth: number): number {
  const { year } = partsForDay(cal, from);
  const date = Math.max(1, Math.min(monthLen(cal, monthIndex), Math.floor(dayOfMonth)));
  const day = dayFromParts(cal, year, monthIndex, date);
  // There is no day before the story's first: a date from before then reads as that one.
  const at = partsForDay(cal, day);
  return day >= from && at.monthIndex === monthIndex && at.dayOfMonth === date ? day : dayFromParts(cal, year + 1, monthIndex, date);
}

/** The time a date comes round nearest to a day, and never before `from`. */
export function dateNear(cal: ResolvedCalendar, day: number, monthIndex: number, dayOfMonth: number, from: number): number {
  return nextDateFrom(cal, Math.max(from, day - Math.floor(yearLength(cal) / 2)), monthIndex, dayOfMonth);
}

/** Advance absolute day by N calendar months (clamps day-of-month). */
export function advanceMonths(cal: ResolvedCalendar, day: number, months: number): number {
  const p = partsForDay(cal, day);
  let y = p.year;
  let m = p.monthIndex + Math.floor(months);
  while (m >= cal.months.length) {
    m -= cal.months.length;
    y += 1;
  }
  while (m < 0) {
    m += cal.months.length;
    y -= 1;
  }
  return dayFromParts(cal, y, m, p.dayOfMonth);
}

/** Earth months and Monday–Sunday weeks, so real weekdays can be worked out. */
export function isEarthCalendar(cal: ResolvedCalendar): boolean {
  return cal.months.join('|') === DEFAULT_MONTHS.join('|') &&
    cal.weekdays.join('|') === DEFAULT_WEEKDAYS.join('|') &&
    cal.monthLengths.join('|') === DEFAULT_MONTH_LENGTHS.join('|');
}

/** Monday = 0 … Sunday = 6 for a real Gregorian date (year 1 and up). */
export function gregorianWeekday(year: number, monthIndex: number, dayOfMonth: number): number {
  const d = new Date(Date.UTC(2000, 0, 1));
  d.setUTCFullYear(Math.floor(year), monthIndex, dayOfMonth);
  return (d.getUTCDay() + 6) % 7;
}

/**
 * Calendar patch that makes story day 1 fall on this date. On an Earth calendar
 * the weekday is the real one; otherwise the chosen (or current) weekday is kept.
 */
export function startDatePatch(
  cal: ResolvedCalendar,
  pick: { year: number; monthIndex: number; dayOfMonth: number; weekdayIndex?: number }
): Partial<WorldCalendar> {
  const m = ((Math.floor(pick.monthIndex) % cal.months.length) + cal.months.length) % cal.months.length;
  const d = Math.max(1, Math.min(cal.monthLengths[m] ?? 30, Math.floor(pick.dayOfMonth)));
  const year = Math.floor(pick.year);
  const weekday = isEarthCalendar(cal) && year >= 1
    ? gregorianWeekday(year, m, d)
    : (pick.weekdayIndex ?? cal.dayOneWeekday);
  return { yearOne: year, dayOneMonth: m, dayOneDate: d, dayOneWeekday: weekday };
}

/** Whether anyone has said when the story begins. A new world opens on the first day of year 1. */
export function startIsPicked(cal: ResolvedCalendar): boolean {
  return cal.currentDay > 1 || cal.yearOne !== 1 || cal.dayOneMonth !== 0 || cal.dayOneDate !== 1;
}

/** "Thursday, 12 March, Year 3"; a year of ours is only its number: "Friday, 1 September 2017". */
export function formatStoryDateLong(cal: ResolvedCalendar, day: number): string {
  const p = partsForDay(cal, day);
  return `${p.weekday}, ${p.dayOfMonth} ${p.monthName}${p.year >= 1000 && isEarthCalendar(cal) ? ` ${p.year}` : `, Year ${p.year}`}`;
}

/** The same with the day of the story: "Thursday, 12 March, Year 3 · day 72". */
export function formatStoryDate(cal: ResolvedCalendar, day: number): string {
  return `${formatStoryDateLong(cal, day)} · day ${partsForDay(cal, day).day}`;
}

/** Compact label without absolute day (UI headers). */
export function formatStoryDateShort(cal: ResolvedCalendar, day: number): string {
  const p = partsForDay(cal, day);
  return `${p.weekday}, ${p.dayOfMonth} ${p.monthName} ${p.year >= 1000 && isEarthCalendar(cal) ? '' : 'Y'}${p.year}`;
}

/** "Thu 12 March", where room is short. A week of the world's own keeps its names whole. */
export function formatStoryDateBrief(cal: ResolvedCalendar, day: number): string {
  const p = partsForDay(cal, day);
  return `${DEFAULT_WEEKDAYS.includes(p.weekday) ? p.weekday.slice(0, 3) : p.weekday} ${p.dayOfMonth} ${p.monthName}`;
}

/** A moment as a prompt says it: "Thursday, 12 March, 9:40 PM". */
export function storyMoment(world: World, at: StoryTime): string {
  const p = partsForDay(worldCalendar(world), at.day);
  return `${p.weekday}, ${p.dayOfMonth} ${p.monthName}${at.clock == null ? '' : `, ${timeOfDay(at.clock, world)}`}`;
}

/** Range label for an episode: single day or "Mon day 3 → Wed day 5". */
export function formatEpisodeDateRange(
  cal: ResolvedCalendar,
  startDay: number | null | undefined,
  endDay?: number | null
): string {
  const start = startDay && startDay > 0 ? startDay : cal.currentDay;
  const end = endDay && endDay > 0 ? endDay : null;
  if (!end || end === start) return formatStoryDate(cal, start);
  return `${formatStoryDateShort(cal, start)} → ${formatStoryDateShort(cal, end)}`;
}

/** Persistable calendar patch merged onto resolved defaults. */
export function calendarPatch(
  world: World,
  patch: Partial<WorldCalendar>
): WorldCalendar {
  const base = worldCalendar(world);
  return {
    currentDay: patch.currentDay ?? base.currentDay,
    system: patch.system ?? base.system,
    weekdays: patch.weekdays ?? base.weekdays,
    dayOneWeekday: patch.dayOneWeekday ?? base.dayOneWeekday,
    episodeAdvanceDays: patch.episodeAdvanceDays ?? base.episodeAdvanceDays,
    months: patch.months ?? base.months,
    monthLengths: patch.monthLengths ?? base.monthLengths,
    yearOne: patch.yearOne ?? base.yearOne,
    dayOneMonth: patch.dayOneMonth ?? base.dayOneMonth,
    dayOneDate: patch.dayOneDate ?? base.dayOneDate
  };
}

export const DEFAULT_AI: WorldAISettings = {
  pov: 'second',
  tense: 'present',
  proseDensity: 45,
  pacing: 50,
  contentNotes: '',
  narratorRules: [],
  customInstructions: '',
  mature: true
};

export const STORY_STANCES: Array<{ id: StoryStance; label: string; line: string }> = [
  { id: 'longform', label: 'One long story I keep returning to', line: 'Chapters, a cast that ages and remembers.' },
  { id: 'wander', label: 'A world I want to wander', line: 'Loose places, many characters, no fixed plot.' },
  { id: 'intimate', label: 'A single character I want to know', line: 'One person, deeply modelled, many conversations.' },
  { id: 'sandbox', label: 'I want to see what happens', line: 'Start blank. Decide later.' }
];

/** Older worlds kept how the story feels as a "Shape: …" line in the author's instructions. It is read, never written. */
export function isGeneratedShapeTag(custom: string): boolean {
  const t = custom.trim();
  return STORY_STANCES.some((s) => t === `Shape: ${s.label} — ${s.line}` || t.startsWith(`Shape: ${s.label}`));
}

export function inferStanceFromInstructions(custom: string): StoryStance | null {
  const t = custom.trim();
  if (!t) return null;
  for (const s of STORY_STANCES) {
    if (t.includes(`Shape: ${s.label}`)) return s.id;
  }
  return null;
}

export function storyStanceOf(
  world: Pick<World, 'storyStance' | 'ai'> | null | undefined
): StoryStance {
  if (world?.storyStance && STORY_STANCES.some((s) => s.id === world.storyStance)) {
    return world.storyStance;
  }
  return inferStanceFromInstructions(world?.ai.customInstructions ?? '') ?? 'longform';
}

export function protagonistRoleForPov(pov: WorldAISettings['pov']): string {
  if (pov === 'first') return 'protagonist · first person';
  if (pov === 'third') return 'protagonist · third person';
  return 'protagonist · second person';
}

export function povPersonLabel(pov: WorldAISettings['pov']): string {
  if (pov === 'first') return 'first person';
  if (pov === 'third') return 'third person';
  return 'second person';
}

/** Add or remove an NPC from the open episode. The player always stays in scene. */
export function nextSceneCastIds(castIds: string[], characterId: string, isPlayer: boolean): string[] {
  if (isPlayer) {
    return castIds.includes(characterId) ? castIds : [...castIds, characterId];
  }
  return castIds.includes(characterId)
    ? castIds.filter((id) => id !== characterId)
    : [...castIds, characterId];
}

/** Episodes that still list a character who is leaving the world. */
export function pruneCharacterFromEpisodePatches(
  episodes: Array<{ id: string; castIds: string[] }>,
  characterId: string
): Array<{ id: string; castIds: string[] }> {
  return episodes
    .filter((e) => e.castIds.includes(characterId))
    .map((e) => ({ id: e.id, castIds: e.castIds.filter((id) => id !== characterId) }));
}

/** Hears about each row a removal or a merge changes, so an undo log can record it. */
export type RowLog = (
  table: 'worlds' | 'characters' | 'locations' | 'episodes',
  row: World | Character | Location | Episode,
  keys: string[]
) => void;

/**
 * Remove a person and every reference to them: other people's ties, places they live,
 * and scene lists. Runs inside the caller's transaction when there is one. Returns the
 * removed row, or undefined when it was already gone. No tombstone: see deleteCharacter.
 */
export async function removeCharacterRows(
  worldId: string,
  id: string,
  log?: RowLog
): Promise<Character | undefined> {
  return db.transaction('rw', [db.characters, db.locations, db.episodes], async () => {
    const row = await db.characters.get(id);
    if (!row) return undefined;
    const now = Date.now();
    for (const other of await db.characters.where('worldId').equals(worldId).toArray()) {
      if (other.id === id || !other.relationships.some((r) => r.targetId === id)) continue;
      log?.('characters', other, ['relationships']);
      await db.characters.update(other.id, { relationships: other.relationships.filter((r) => r.targetId !== id), updatedAt: now });
    }
    for (const place of await db.locations.where('worldId').equals(worldId).toArray()) {
      if (!place.residentIds?.includes(id)) continue;
      log?.('locations', place, ['residentIds']);
      await db.locations.update(place.id, { residentIds: place.residentIds.filter((x) => x !== id), updatedAt: now });
    }
    const episodes = await db.episodes.where('worldId').equals(worldId).toArray();
    for (const patch of pruneCharacterFromEpisodePatches(episodes, id)) {
      log?.('episodes', episodes.find((e) => e.id === patch.id)!, ['castIds']);
      await db.episodes.update(patch.id, { castIds: patch.castIds, updatedAt: now });
    }
    await db.characters.delete(id);
    return row;
  });
}

/** Delete a person from the world, and record the deletion for sync, in one transaction. */
export async function deleteCharacter(worldId: string, id: string): Promise<void> {
  await guardStorage(() => db.transaction('rw', [db.characters, db.locations, db.episodes, db.tombstones], async () => {
    const row = await removeCharacterRows(worldId, id);
    if (row) await db.tombstones.put(tombstoneFor('characters', row, worldId, Date.now()));
  }));
  await db.avatarClips.where('characterId').equals(id).delete().catch(() => undefined);
  await db.sceneArt.where('ownerId').equals(id).delete().catch(() => undefined);
  await db.messages.where('worldId').equals(worldId).filter((m) => m.characterId === id).delete().catch(() => undefined);
  await db.messagePhotos.where('worldId').equals(worldId).filter((p) => p.characterId === id).delete().catch(() => undefined);
}

/** Clear an old generated Shape: line, now that the world's own setting says it; the author's instructions are left alone. */
export function withoutShapeTag(ai: WorldAISettings): WorldAISettings {
  return isGeneratedShapeTag(ai.customInstructions ?? '') ? { ...ai, customInstructions: '' } : ai;
}

export interface NewWorldInput {
  title: string;
  line: string;
  bible: string;
  premise: string;
  hue?: number;
  storyStance?: StoryStance;
  /** overrides for the world's narrator settings; merges onto defaults */
  ai?: Partial<WorldAISettings>;
}

/** Create a world with season 1 / episode 1 and a player character, ready to write. */
export async function createWorld(input: NewWorldInput): Promise<World> {
  const s = useSettings.getState();
  const now = Date.now();
  const worldId = uid();
  const seasonId = uid();

  const storyStance = input.storyStance ?? 'longform';
  const mergedAi = { ...DEFAULT_AI, mature: s.matureDefault, ...input.ai };
  const world: World = {
    id: worldId,
    title: input.title || 'Untitled world',
    line: input.line,
    bible: input.bible,
    hue: input.hue ?? Math.floor(Math.random() * 360),
    visibility: s.defaultVisibility,
    ai: withoutShapeTag(mergedAi),
    storyStance,
    proseModel: null,
    utilityModel: null,
    imageModel: null,
    activeSeasonId: seasonId,
    calendar: {
      currentDay: 1,
      system: '',
      weekdays: [...DEFAULT_WEEKDAYS],
      dayOneWeekday: 0,
      episodeAdvanceDays: 1,
      months: [...DEFAULT_MONTHS],
      monthLengths: [...DEFAULT_MONTH_LENGTHS],
      yearOne: 1,
      dayOneMonth: 0,
      dayOneDate: 1
    },
    calendarEventPrefs: {
      enabled: true,
      defaultVisibility: 'title'
    },
    createdAt: now,
    updatedAt: now
  };

  const season: Season = {
    id: seasonId, worldId, number: 1, title: '',
    premise: input.premise, timeGap: null, bible: null, status: 'active', createdAt: now
  };

  const player: Character = emptyCharacter(worldId, {
    name: 'you', role: protagonistRoleForPov(mergedAi.pov), hue: 60, isPlayer: true
  });

  const episode: Episode = {
    id: uid(), seasonId, worldId, number: 1, title: '', location: '', locationId: null,
    castIds: [player.id], storyDay: 1, storyDayEnd: null, dateNote: null,
    status: 'active', createdAt: now
  };

  await db.transaction('rw', [db.worlds, db.seasons, db.episodes, db.characters], async () => {
    await db.worlds.add(world);
    await db.seasons.add(season);
    await db.episodes.add(episode);
    await db.characters.add(player);
  });

  return world;
}

export const MAX_CHARACTER_PORTRAITS = 6;

/** Resolve the photo gallery, migrating a lone legacy `portrait` into the list. */
export function characterPortraits(c: Pick<Character, 'portrait' | 'portraits'>): string[] {
  if (c.portraits && c.portraits.length > 0) return c.portraits.filter(Boolean);
  return c.portrait ? [c.portrait] : [];
}

/**
 * A short fingerprint of a picture, so its style survives the gallery being reordered.
 * Data URLs run to hundreds of KB: the length plus a sample of the bytes is enough.
 */
export function portraitKey(url: string): string {
  let h = 0x811c9dc5;
  const step = Math.max(1, Math.floor(url.length / 512));
  for (let i = 0; i < url.length; i += step) {
    h ^= url.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  for (let i = Math.max(0, url.length - 64); i < url.length; i++) {
    h ^= url.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${url.length.toString(36)}-${(h >>> 0).toString(36)}`;
}

/**
 * The face reference for a picture in `style`: the first portrait made in that style,
 * else the primary one. Image models copy a reference's art style, so a comic portrait as
 * the reference kept realistic pictures drawn, and the other way round.
 */
export function faceRefFor(
  c: Pick<Character, 'portrait' | 'portraits' | 'portraitStyles'>,
  style?: 'realistic' | 'comic'
): string | undefined {
  const all = characterPortraits(c);
  if (style && c.portraitStyles) {
    const match = all.find((url) => c.portraitStyles?.[portraitKey(url)] === style);
    if (match) return match;
  }
  return all[0];
}

/** Styles for the pictures still on the character, plus one new one. */
export function portraitStylesPatch(
  c: Pick<Character, 'portrait' | 'portraits' | 'portraitStyles'>,
  keep: string[],
  added?: { url: string; style: 'realistic' | 'comic' }
): Record<string, 'realistic' | 'comic'> {
  const live = new Set(keep.map(portraitKey));
  const out: Record<string, 'realistic' | 'comic'> = {};
  for (const [k, v] of Object.entries(c.portraitStyles ?? {})) if (live.has(k)) out[k] = v;
  if (added) out[portraitKey(added.url)] = added.style;
  return out;
}

/** Patch that keeps `portrait` (primary) aligned with `portraits[0]`. */
export function portraitsPatch(urls: string[]): Pick<Character, 'portraits' | 'portrait'> {
  const portraits = urls.filter(Boolean).slice(0, MAX_CHARACTER_PORTRAITS);
  return { portraits, portrait: portraits[0] ?? null };
}

/** The picture fields of a character: written only through `saveCharacterPictures`. */
export type CharacterPicturePatch = Partial<Pick<Character, 'portraits' | 'portrait' | 'figures' | 'portraitStyles' | 'expressions' | 'avatarClipId'>>;

/**
 * Change one character's pictures from their stored row, in one transaction.
 * A picture takes up to minutes to make: building the change from the row as it
 * is now (not a copy from when Generate was clicked) means two pictures that land
 * together both stay, and a picture can only ever land on the character it is for.
 * Returns what was written, so an open card can show it; null when the row is gone.
 */
export async function saveCharacterPictures(
  id: string,
  change: (row: Character) => CharacterPicturePatch | null
): Promise<CharacterPicturePatch | null> {
  return guardStorage(() => db.transaction('rw', db.characters, async () => {
    const row = await db.characters.get(id);
    if (!row) return null;
    const patch = change(row);
    if (!patch) return null;
    await db.characters.update(id, { ...patch, updatedAt: Date.now() });
    return patch;
  }));
}

/** The picture fields as stored, for a whole-row save that must not overwrite them. */
export function pictureFieldsOf(row: Character): CharacterPicturePatch {
  return {
    portraits: row.portraits,
    portrait: row.portrait,
    figures: row.figures,
    portraitStyles: row.portraitStyles,
    expressions: row.expressions,
    avatarClipId: row.avatarClipId
  };
}

/** Add a head-and-shoulders photo to the gallery, with the style it was made in. */
export function addPortraitTo(row: Character, url: string, style?: 'realistic' | 'comic'): CharacterPicturePatch | null {
  const gallery = characterPortraits(row);
  if (gallery.length >= MAX_CHARACTER_PORTRAITS) return null;
  const next = [...gallery, url];
  return {
    ...portraitsPatch(next),
    portraitStyles: portraitStylesPatch(row, next, style ? { url, style } : undefined)
  };
}

/** Add a full-body or scene picture. */
export function addFigureTo(row: Character, url: string): CharacterPicturePatch | null {
  const figures = row.figures ?? [];
  if (figures.length >= MAX_CHARACTER_PORTRAITS) return null;
  return { figures: [...figures, url] };
}

export function emptyCharacter(worldId: string, patch: Partial<Character> = {}): Character {
  const now = Date.now();
  const base: Character = {
    id: uid(), worldId,
    name: '', role: '', aliases: [], hue: Math.floor(Math.random() * 360), isPlayer: false, selfTag: false,
    portrait: null, portraits: [],
    age: '', appearance: '', mannerisms: '', backstory: '', summary: '',
    speechStyle: '', exampleLines: [],
    traits: '', desires: '', fears: '', flaws: '',
    secrets: '', mustNotKnow: '',
    relationships: [], anchors: [], customInstructions: '',
    state: { goal: '', emotion: '', location: '', condition: '' },
    createdAt: now, updatedAt: now,
    ...patch
  };
  // Normalize primary ↔ gallery if the patch only set one of them.
  const gallery = characterPortraits(base);
  return { ...base, ...portraitsPatch(gallery) };
}

export function emptyLocation(worldId: string, patch: Partial<Location> = {}): Location {
  const now = Date.now();
  return {
    id: uid(), worldId,
    name: '', tagline: '', hue: Math.floor(Math.random() * 360),
    summary: '', atmosphere: '', features: '', history: '', inhabitants: '',
    rules: [], secrets: '', currentState: '', customInstructions: '',
    createdAt: now, updatedAt: now,
    ...patch
  };
}

export interface WorldWriteReadyResult {
  ok: boolean;
  missing: string[];
  /** Soft warnings — do not block Enter. */
  warnings: string[];
}

export const BIBLE_MIN_CHARS = 120;

/** Generic filler rule formerly auto-injected — soft-warn if still present. */
export const GENERIC_LOCATION_RULE =
  'Respect the place’s hard rules as written on this sheet.';

export function isGenericLocationRule(rule: string): boolean {
  const t = rule.trim().toLowerCase();
  return t === GENERIC_LOCATION_RULE.toLowerCase()
    || t.startsWith('respect the place');
}

/** Empty or stock speechStyle that will not distinguish an NPC. */
export function isVagueSpeechStyle(style: string): boolean {
  const t = style.trim().toLowerCase().replace(/[.!]+$/, '');
  if (!t) return true;
  return /^(normal|casual|speaks?\s+normally|ordinary|average|typical|friendly|polite|regular|default)$/.test(t);
}

/**
 * Checklist for an onboard / day-0 world before Story.
 * Pure evaluation of loaded rows — no AI.
 * Hard blockers stay in `missing`; quality nudges stay in `warnings`.
 */
export function evaluateWorldWriteReady(opts: {
  world: World | null | undefined;
  season: Season | null | undefined;
  episode: Episode | null | undefined;
  characters: Character[];
  locations: Location[];
  continuityCount?: number;
}): WorldWriteReadyResult {
  const missing: string[] = [];
  const warnings: string[] = [];
  const { world, season, episode, characters, locations } = opts;

  if (!world) {
    return { ok: false, missing: ['Create the world first'], warnings: [] };
  }
  if (!world.title.trim() || world.title.trim() === 'Untitled world') {
    missing.push('Give the world a title');
  }
  if (!world.line.trim()) missing.push('Add a one-sentence world logline');
  if (world.bible.trim().length < BIBLE_MIN_CHARS) {
    missing.push(`Expand the world bible (at least ${BIBLE_MIN_CHARS} characters)`);
  }
  if (storyStanceOf(world) === 'longform' && !season?.premise?.trim()) {
    missing.push('Write an opening premise (what this chapter is about)');
  }

  const player = characters.find((c) => c.isPlayer);
  if (!player) missing.push('Player character is missing');
  else if (!player.summary.trim() && !player.state.goal.trim()) {
    missing.push('Fill who you are (summary or current goal)');
  } else if (!player.appearance.trim() && !player.desires.trim()) {
    warnings.push('Player sheet is thin — appearance or desires help the opening');
  }

  const castIds = new Set(episode?.castIds ?? []);
  const sceneNpcs = characters.filter((c) => !c.isPlayer && castIds.has(c.id));
  const readyNpc = sceneNpcs.find(
    (c) => c.summary.trim() && c.speechStyle.trim() && c.anchors.some((a) => a.trim())
  );
  if (!readyNpc) {
    // Only a story's first page needs somebody on it. A later chapter or season may open with the player alone.
    if ((episode?.number ?? 1) <= 1 && (season?.number ?? 1) <= 1) {
      missing.push('Add at least one NPC to this chapter with voice, summary, and an anchor');
    }
  } else {
    if (!readyNpc.exampleLines.some((l) => l.trim())) {
      warnings.push('This NPC has no example lines — voice lands cleaner with 1–2 samples');
    }
    if (isVagueSpeechStyle(readyNpc.speechStyle)) {
      warnings.push('This NPC’s voice is vague — replace “normal/casual” with rhythm, diction, or tic');
    }
  }

  const epNum = episode?.number ?? 1;
  const openLoc = episode?.locationId
    ? locations.find((l) => l.id === episode.locationId)
    : undefined;
  if (!openLoc) {
    missing.push(
      epNum <= 1
        ? 'Pick where chapter 1 opens (a place)'
        : `Pick a place for chapter ${epNum}`
    );
  } else {
    if (!openLoc.atmosphere.trim()) {
      warnings.push(
        epNum <= 1
          ? 'Opening place has no atmosphere — sensory detail helps the narrator'
          : 'Place has no atmosphere — sensory detail helps the narrator'
      );
    }
    if (openLoc.rules.some(isGenericLocationRule)) {
      warnings.push('Replace the generic place rule with something specific to this location');
    }
  }

  if ((opts.continuityCount ?? 0) === 0) {
    warnings.push(
      epNum <= 1
        ? 'No opening continuity facts yet — seed memory before entering if you can'
        : 'No continuity facts yet — seed memory if the narrator needs prior beats'
    );
  }

  return { ok: missing.length === 0, missing, warnings };
}

/** Load world rows and evaluate write-readiness. */
export async function worldWriteReady(worldId: string): Promise<WorldWriteReadyResult> {
  const world = await db.worlds.get(worldId);
  if (!world) return { ok: false, missing: ['World not found'], warnings: [] };
  const season = world.activeSeasonId
    ? await db.seasons.get(world.activeSeasonId)
    : await db.seasons.where('worldId').equals(worldId).first();
  const episode = season
    ? await db.episodes.where('seasonId').equals(season.id).filter((e) => e.status === 'active').first()
      ?? await db.episodes.where('seasonId').equals(season.id).first()
    : undefined;
  const characters = await db.characters.where('worldId').equals(worldId).toArray();
  const locations = await db.locations.where('worldId').equals(worldId).toArray();
  const continuityCount = season
    ? await db.continuity.where('seasonId').equals(season.id).count()
    : 0;
  return evaluateWorldWriteReady({
    world, season, episode, characters, locations, continuityCount
  });
}

/** Highest-numbered ended episode in a season (wrap recovery when none is active). */
export function latestEndedEpisode(episodes: Episode[]): Episode | undefined {
  let best: Episode | undefined;
  for (const e of episodes) {
    if (e.status !== 'ended') continue;
    if (!best || e.number > best.number || (e.number === best.number && e.createdAt > best.createdAt)) {
      best = e;
    }
  }
  return best;
}

/** Prefer an already-open active episode over opening a duplicate (double-click recover). */
export function preferExistingActiveEpisode(
  seasonEpisodes: Episode[],
  endingId: string
): Episode | undefined {
  return seasonEpisodes.find((e) => e.status === 'active' && e.id !== endingId);
}

export interface NextEpisodeOpts {
  /** Story day the ending episode closed on; defaults to world.currentDay */
  storyDayEnd?: number;
  /**
   * Story day the next episode opens on.
   * When omitted, uses storyDayEnd + episodeAdvanceDays.
   */
  nextStoryDay?: number;
  /** The time it opens at, in minutes after midnight. Otherwise the same evening goes on, or a new day has yet to begin. */
  nextClock?: number;
  /** Free-text date note from wrap analysis */
  dateNote?: string | null;
  /** Plot targets for the next episode (Aim + carried pending). */
  plotTargets?: PlotTarget[];
  /**
   * Weather/time of day for the opening scene.
   * Omitted = inherit (unless days passed, then weather is dropped).
   * `null` or empty = open without a weather note.
   */
  atmosphereNote?: string | null;
  /** The author's directions still in force: they carry into the next chapter. */
  directions?: StoryDirection[];
  /** Walk-ons still in the scene when the chapter only turns a page. */
  guests?: EpisodeGuest[];
}

/**
 * Look and weather the next episode inherits, since it opens in the same place.
 * Resetting these made every episode start from a blank room even when the story
 * never left it.
 */
export function carryScenePresentation(current: Episode): Partial<Episode> {
  const carried: Partial<Episode> = { image: current.image ?? null };
  const note = current.atmosphereNote?.trim();
  if (note) carried.atmosphereNote = note;
  if (current.moodPinned) carried.moodPinned = true;
  return carried;
}

/**
 * Opening look for the next episode: same room, but weather does not survive a
 * time gap unless wrap supplied a fresh note.
 */
export function openingScenePresentation(
  current: Episode,
  opts: { gapDays: number; atmosphereNote?: string | null } = { gapDays: 0 }
): Partial<Episode> {
  const carried = carryScenePresentation(current);
  if (opts.atmosphereNote !== undefined) {
    const note = (opts.atmosphereNote ?? '').trim();
    if (note) carried.atmosphereNote = note;
    else delete carried.atmosphereNote;
  } else if (opts.gapDays > 0) {
    delete carried.atmosphereNote;
  }
  return carried;
}

/** Drop every live outfit in a world, so people are back in their usual clothes. */
export async function clearWearingForWorld(worldId: string): Promise<number> {
  const people = await db.characters.where('worldId').equals(worldId).toArray();
  const now = Date.now();
  let cleared = 0;
  for (const person of people) {
    if (!person.state?.wearing) continue;
    const { wearing: _gone, ...state } = person.state;
    void _gone;
    await db.characters.update(person.id, { state, updatedAt: now });
    cleared += 1;
  }
  return cleared;
}

/**
 * End the current episode and open the next one, carrying the scene cast forward.
 * If the season already has another active episode, ends `current` (when still active)
 * and returns that existing row instead of creating a second active episode.
 */
export async function nextEpisode(current: Episode, opts: NextEpisodeOpts = {}): Promise<Episode> {
  const world = await db.worlds.get(current.worldId);
  const cal = worldCalendar(world);
  const dayEnd = Math.max(
    current.storyDay ?? 1,
    opts.storyDayEnd ?? cal.currentDay
  );
  const given = opts.nextStoryDay != null && Number.isFinite(opts.nextStoryDay) ? Math.floor(opts.nextStoryDay) : null;
  // Up past midnight, the next morning is still the same date.
  const night = given == null && cal.episodeAdvanceDays > 0;
  const nextDay = Math.max(dayEnd, given ?? dayEnd + cal.episodeAdvanceDays - (night && pastMidnight(current.clock) ? 1 : 0));
  const goesOn = !night && nextDay === dayEnd;
  const clock = !goesOn ? opts.nextClock : opts.nextClock == null ? current.clock : Math.max(opts.nextClock, current.clock ?? 0);

  let created: Episode | null = null;
  let reused: Episode | null = null;

  await db.transaction('rw', [db.episodes, db.worlds], async () => {
    const siblings = await db.episodes.where('seasonId').equals(current.seasonId).toArray();
    const existing = preferExistingActiveEpisode(siblings, current.id);
    if (existing) {
      const liveCurrent = siblings.find((e) => e.id === current.id) ?? current;
      if (liveCurrent.status === 'active') {
        await db.episodes.update(current.id, {
          status: 'ended',
          storyDay: current.storyDay ?? dayEnd,
          storyDayEnd: dayEnd,
          ...(opts.dateNote != null ? { dateNote: opts.dateNote } : {}),
          updatedAt: Date.now()
        });
      }
      reused = existing;
      return;
    }

    const next: Episode = {
      id: uid(), seasonId: current.seasonId, worldId: current.worldId,
      number: current.number + 1, title: '', location: current.location,
      locationId: current.locationId ?? null,
      ...openingScenePresentation(current, {
        gapDays: goesOn ? 0 : Math.max(1, nextDay - dayEnd),
        ...(opts.atmosphereNote !== undefined ? { atmosphereNote: opts.atmosphereNote } : {})
      }),
      castIds: current.castIds,
      // No activeGuestIds: left out, everyone in guests is in the scene.
      guests: opts.guests ?? [],
      wrap: null,
      runningSummary: null,
      runningSummaryAtChars: 0,
      liveStateAtChars: 0,
      liveCanonAtChars: 0,
      storyDay: nextDay,
      storyDayEnd: null,
      ...(clock == null ? {} : { clock }),
      ...(goesOn ? {} : { afterGap: true }),
      dateNote: null,
      plotTargets: opts.plotTargets?.length ? opts.plotTargets : undefined,
      ...(opts.directions?.length ? { directions: opts.directions } : {}),
      status: 'active',
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    await db.episodes.update(current.id, {
      status: 'ended',
      storyDay: current.storyDay ?? dayEnd,
      storyDayEnd: dayEnd,
      ...(opts.dateNote != null ? { dateNote: opts.dateNote } : {}),
      updatedAt: Date.now()
    });
    await db.episodes.add(next);
    if (world) {
      const live = await db.worlds.get(world.id);
      await db.worlds.update(world.id, {
        calendar: calendarPatch(live ?? world, { currentDay: nextDay }),
        updatedAt: Date.now()
      });
    }
    created = next;
  });

  if (reused) return reused;

  // A new chapter opens in everyone's usual clothes.
  await clearWearingForWorld(current.worldId);

  // Activate calendar events entered between episode end and next open.
  await evaluateCalendarEvents({
    worldId: current.worldId,
    seasonId: current.seasonId,
    fromDay: dayEnd,
    toDay: nextDay,
    mode: 'advance',
    world
  });
  return created!;
}
