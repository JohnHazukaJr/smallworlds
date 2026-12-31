/**
 * Background people: the shopkeeper, the classmate, the guard on the gate. A few lines each instead
 * of a sheet, and no pictures. In a chapter they are walk-ons (Episode.guests) under the same id;
 * when it closes, what happened with them is kept here, so they turn up again and remember.
 *
 * They live on the world's own row, which sync, backups, the app lock and deleting already cover.
 */
import { readAge, sceneNamesMinor } from './ai/ageRead';
import { findPerson } from './ai/nameMatch';
import { subjectAgeReading } from './ai/portrait';
import { db, guardStorage, uid } from './db';
import { placeAncestors } from './places';
import { roomOf } from './samePlace';
import type { Character, Episode, EpisodeGuest, Location, WalkOn, World } from './types';
import { clip } from './words';
import { emptyCharacter } from './worldOps';

/** Most a world keeps. Past it, the ones met once and longest ago go first. */
export const WALK_ON_CAP = 80;
/** What each one remembers of the player, newest kept. */
const PAST_LINES = 5;
/** Named beside a place: more than this and the writer hands out lines to use them up. */
const FOUND_HERE = 6;

const key = (name: string) => name.trim().toLowerCase();

// ---------- how old they are ----------

/** Somebody at school, when nothing says how old. */
const AT_SCHOOL = new RegExp(`\\b(?:${[
  'pupils?', 'students?', 'schoolmates?', 'classmates?', 'prefects?', 'head (?:boy|girl)', 'freshm[ae]n', 'sophomores?',
  '(?:first|second|third|fourth|fifth|sixth|seventh|eighth|[1-8](?:st|nd|rd|th))[- ]years?',
  '\\d{1,2}(?:st|nd|rd|th)[- ]grade(?:rs?)?', 'year (?:\\d{1,2}|seven|eight|nine|ten|eleven|twelve|thirteen)'
].join('|')})\\b`, 'i');

/**
 * A walk-on as the age checks read people (see ai/ageRead.ts). They have no card to correct, so a
 * pupil with no age counts as under 18 until their line says otherwise.
 */
export function walkOnSubject(g: EpisodeGuest): { name: string; age: string; role: string; appearance: string } {
  const role = g.role?.trim() ?? '';
  const stated = g.age?.trim() ?? '';
  const settled = readAge(`${stated}. ${role}. ${g.brief}`);
  const pupil = !settled.adult && !settled.minor && AT_SCHOOL.test(`${stated}. ${role}. ${g.brief}`);
  return { name: g.name, age: pupil ? 'under 18' : stated, role, appearance: g.brief };
}

/** Someone young without an age. "The girl at the bar" can be thirty, so on its own that says nothing. */
const YOUNG = /\b(?:small|young|little|tiny) (?:boys?|girls?|lads?|lass(?:es)?)\b|\b(?:news|paper|stable|altar|school|errand)[ -]?(?:boys?|girls?)\b|\b(?:urchins?|pupils?)\b/i;

/** Whether a text has somebody under 18 in it, by an age or by a word for them. */
export const someoneYoung = (text: string): boolean => sceneNamesMinor(text) || YOUNG.test(text);

/** Whether a background person may be under 18, by anything that is said of them. */
export const youngWalkOn = (g: EpisodeGuest): boolean =>
  subjectAgeReading(walkOnSubject(g)).minor || someoneYoung([g.name, g.role, g.brief].filter(Boolean).join('. '));

// ---------- who is where ----------

/** As a chapter holds them: what the world knows, without how it keeps them. */
export function asGuest({ by: _by, lastEpisodeId: _last, createdAt: _at, ...guest }: WalkOn): EpisodeGuest {
  return guest;
}

/** The world's background people who are not in this chapter yet, and have not become one of the cast. */
export function notInChapter(walkOns: readonly WalkOn[] | undefined, episode: Pick<Episode, 'guests'>, cast: readonly Character[]): EpisodeGuest[] {
  const taken = new Set([...(episode.guests ?? []).map((g) => g.id), ...cast.map((c) => c.id)]);
  return (walkOns ?? []).filter((w) => w.name.trim() && !taken.has(w.id)).map(asGuest);
}

/**
 * Who a place has of its own: people who belong to it first, then those of the building or grounds
 * around it, who could be in any of its rooms.
 */
export function foundAt<T extends EpisodeGuest>(place: Location | undefined, places: readonly Location[], people: readonly T[], limit = FOUND_HERE): T[] {
  if (!place) return [];
  const reach = [place, ...placeAncestors(place, [...places])].map((p) => p.id);
  // Somebody's kitchen is part of their home, not of the street their home stands in.
  const home = roomOf(place, places);
  const near = home ? [place.id, home.id] : reach;
  return people
    .filter((p) => p.placeId && near.includes(p.placeId) && p.name.trim())
    .sort((a, b) => near.indexOf(a.placeId!) - near.indexOf(b.placeId!))
    .slice(0, limit);
}

/** "Old Tom (barman, sixties)": who they are beside a place's name. */
export function walkOnTag(g: EpisodeGuest): string {
  const about = [clip(g.role, 60), clip(g.age, 20)].filter(Boolean).join(', ');
  return about ? `${g.name.trim()} (${about})` : g.name.trim();
}

// ---------- drafted by the AI ----------

export interface WalkOnDraft {
  name?: string; role?: string; age?: string; brief?: string; voice?: string; place?: string;
}

const text = (v: unknown, max: number) => clip(typeof v === 'string' || typeof v === 'number' ? String(v) : '', max);

/** How long each line of theirs may be. Models asked for 35 words write up to 45. */
export const WALK_ON_MAX = { name: 60, role: 90, age: 40, brief: 300, voice: 140 } as const;

/** What the AI sent as people the world can keep: named, new here, and at a place that exists. */
export function walkOnsFrom(
  rows: WalkOnDraft[],
  opts: { taken: ReadonlyArray<{ name: string; aliases?: string[] }>; placeId: (name: string) => string | undefined; by: WalkOn['by']; now: number; makeId?: () => string }
): WalkOn[] {
  const out: WalkOn[] = [];
  for (const row of rows) {
    const name = text(row.name, WALK_ON_MAX.name);
    const role = text(row.role, WALK_ON_MAX.role);
    const brief = text(row.brief, WALK_ON_MAX.brief);
    if (!name || !(role || brief)) continue;
    if (findPerson(opts.taken, name) || out.some((w) => key(w.name) === key(name))) continue;
    const age = text(row.age, WALK_ON_MAX.age);
    const voice = text(row.voice, WALK_ON_MAX.voice);
    const placeId = opts.placeId(text(row.place, 80));
    out.push({
      id: (opts.makeId ?? uid)(), name, brief, by: opts.by, createdAt: opts.now + out.length,
      ...(role ? { role } : {}), ...(age ? { age } : {}), ...(voice ? { voice } : {}), ...(placeId ? { placeId } : {})
    });
  }
  return out;
}

/** The walk-ons of a chapter, with whoever the last reply showed for the first time described. Null when it said nothing of them. */
export function describedGuests(guests: readonly EpisodeGuest[], rows: ReadonlyArray<{ name?: string; who?: unknown; age?: unknown }> | undefined): EpisodeGuest[] | null {
  const named = (rows ?? []).filter((r): r is { name: string; who?: unknown; age?: unknown } => typeof r.name === 'string' && !!text(r.who, 200));
  let changed = false;
  const next = guests.map((g) => {
    const row = g.brief.trim() || g.role?.trim() ? undefined : findPerson(named, g.name);
    if (!row) return g;
    changed = true;
    const age = text(row.age, 40);
    return { ...g, brief: text(row.who, 200), ...(age && !g.age?.trim() ? { age } : {}) };
  });
  return changed ? next : null;
}

// ---------- when a chapter closes ----------

/** What the filing at a chapter's close says of one walk-on who was in it. */
export interface WalkOnFiling extends WalkOnDraft {
  /** What happened between them and the player, in a line. */
  happened?: string;
  /** Yes for somebody with a reason to turn up again. */
  again?: unknown;
}

const returns = (row: WalkOnFiling | undefined) => /^(?:yes|true)\b/i.test(String(row?.again ?? '').trim());

/**
 * The world's list once a chapter has closed: everyone it already knew remembers what happened, and
 * whoever was new and may turn up again is added. Null when nothing changes.
 */
export function walkOnsAfterChapter(
  list: readonly WalkOn[],
  guests: readonly EpisodeGuest[],
  rows: WalkOnFiling[],
  opts: { episodeId: string; cast: ReadonlyArray<{ name: string; aliases?: string[] }>; placeId: (name: string) => string | undefined; now: number }
): WalkOn[] | null {
  const named = rows.filter((r): r is WalkOnFiling & { name: string } => typeof r.name === 'string' && !!r.name.trim());
  let next = [...list];
  let changed = false;
  for (const g of guests) {
    if (!g.name.trim()) continue;
    const row = findPerson(named, g.name);
    const happened = text(row?.happened, 200);
    const filled = {
      role: g.role?.trim() || text(row?.role, WALK_ON_MAX.role), brief: g.brief.trim() || text(row?.brief, WALK_ON_MAX.brief),
      age: g.age?.trim() || text(row?.age, WALK_ON_MAX.age), voice: g.voice?.trim() || text(row?.voice, WALK_ON_MAX.voice)
    };
    const known = next.find((w) => w.id === g.id) ?? next.find((w) => key(w.name) === key(g.name));
    if (known) {
      // One line a chapter: closing the same one again must not tell it twice.
      const past = happened && known.lastEpisodeId !== opts.episodeId ? [...(known.past ?? []), happened].slice(-PAST_LINES) : known.past;
      const updated: WalkOn = {
        ...known,
        ...Object.fromEntries((['role', 'brief', 'age', 'voice'] as const).filter((k) => !known[k]?.trim() && filled[k]).map((k) => [k, filled[k]])),
        ...(past ? { past } : {}), lastEpisodeId: opts.episodeId
      };
      next = next.map((w) => (w === known ? updated : w));
      changed = true;
      continue;
    }
    // Someone nobody can describe, or who was only passing, is not kept.
    if (!returns(row) || !(filled.role || filled.brief) || findPerson(opts.cast, g.name)) continue;
    const placeId = opts.placeId(text(row?.place, 80)) ?? g.placeId ?? undefined;
    next.push({
      id: g.id, name: g.name.trim(), brief: filled.brief, by: 'story', lastEpisodeId: opts.episodeId, createdAt: opts.now + next.length,
      ...(filled.role ? { role: filled.role } : {}), ...(filled.age ? { age: filled.age } : {}), ...(filled.voice ? { voice: filled.voice } : {}),
      ...(placeId ? { placeId } : {}), ...(happened ? { past: [happened] } : {})
    });
    changed = true;
  }
  return changed ? withinCap(next) : null;
}

/** The list within its cap. Only people the story added and met once make room, longest ago first. */
export function withinCap(list: WalkOn[], cap = WALK_ON_CAP): WalkOn[] {
  if (list.length <= cap) return list;
  const spare = list
    .filter((w) => w.by === 'story' && (w.past?.length ?? 0) < 2)
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(0, list.length - cap);
  return list.filter((w) => !spare.includes(w));
}

/** What a redraft may replace: the AI's own, whom the story has not met. */
export const untouchedWalkOn = (w: WalkOn): boolean => w.by === 'ai' && !w.lastEpisodeId && !w.past?.length;

// ---------- saving ----------

/** Change the world's list as it is stored now: a chapter may be closing while the author types. */
export async function changeWalkOns(worldId: string, change: (list: WalkOn[], world: World) => WalkOn[] | null): Promise<void> {
  await guardStorage(() => db.transaction('rw', db.worlds, async () => {
    const world = await db.worlds.get(worldId);
    if (!world) return;
    const next = change(world.walkOns ?? [], world);
    if (next) await db.worlds.update(worldId, { walkOns: next, updatedAt: Date.now() });
  }));
}

/** The chapter being played, changed when `patch` has something to change in it. */
async function changeLiveChapter(worldId: string, patch: (episode: Episode) => Partial<Episode> | null): Promise<void> {
  const live = await db.episodes.where('worldId').equals(worldId).filter((e) => e.status === 'active').toArray();
  for (const episode of live) {
    const next = patch(episode);
    if (next) await db.episodes.update(episode.id, { ...next, updatedAt: Date.now() });
  }
}

export type WalkOnEdit = Partial<Pick<WalkOn, 'name' | 'role' | 'brief' | 'age' | 'voice' | 'placeId' | 'past'>>;

/** The author's edit. It holds in the chapter they are in too, and from then on they are the author's. */
export async function editWalkOn(worldId: string, id: string, edit: WalkOnEdit): Promise<void> {
  await changeWalkOns(worldId, (list) => list.map((w) => (w.id === id ? { ...w, ...edit, by: 'author' as const } : w)));
  const { placeId: _usual, ...shown } = edit;
  if (Object.keys(shown).length === 0) return;
  await changeLiveChapter(worldId, (e) => (e.guests?.some((g) => g.id === id)
    ? { guests: e.guests.map((g) => (g.id === id ? { ...g, ...shown } : g)) } : null));
}

export const withoutGuest = (e: Pick<Episode, 'guests' | 'activeGuestIds'>, id: string): Partial<Episode> => ({
  guests: (e.guests ?? []).filter((g) => g.id !== id),
  ...(e.activeGuestIds ? { activeGuestIds: e.activeGuestIds.filter((x) => x !== id) } : {})
});

/**
 * Make a background person one of the cast. They keep their id, so everything they have said stays
 * theirs, and they stay in the scene they are in.
 */
export async function castWalkOn(worldId: string, walkOn: EpisodeGuest): Promise<Character> {
  const now = Date.now();
  const places = await db.locations.where('worldId').equals(worldId).toArray();
  const world = await db.worlds.get(worldId);
  const lived = world?.walkOns?.find((w) => w.id === walkOn.id);
  const g = lived ? { ...walkOn, ...asGuest(lived) } : walkOn;
  const past = g.past ?? [];
  const card = emptyCharacter(worldId, {
    id: g.id, name: g.name.trim(), role: g.role?.trim() ?? '', age: g.age?.trim() ?? '',
    summary: g.brief.trim(), speechStyle: g.voice?.trim() ?? '', importance: 'regular',
    state: { goal: '', emotion: '', condition: '', location: places.find((p) => p.id === g.placeId)?.name.trim() ?? '' },
    ...(past.length > 0 ? {
      memories: past.map((line, i) => ({
        id: uid(), text: line, salience: 2 as const, episodeId: lived?.lastEpisodeId ?? '', createdAt: now - (past.length - i)
      }))
    } : {})
  });
  await guardStorage(() => db.characters.put(card));
  await changeWalkOns(worldId, (list) => (list.some((w) => w.id === g.id) ? list.filter((w) => w.id !== g.id) : null));
  await changeLiveChapter(worldId, (e) => {
    if (!e.guests?.some((x) => x.id === g.id)) return null;
    const here = !e.activeGuestIds || e.activeGuestIds.includes(g.id);
    return { ...withoutGuest(e, g.id), ...(here && !e.castIds.includes(g.id) ? { castIds: [...e.castIds, g.id] } : {}) };
  });
  return card;
}
