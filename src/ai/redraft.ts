/**
 * Redraft: a new AI draft of part of a world, steered by an optional note from the author.
 *
 * Only what the AI wrote and nobody has edited is replaced (see provenance.ts). Text the author
 * wrote or changed is sent along as canon and kept, so the new draft fits around it. Names are
 * never redrafted: other sheets, the bible, and the story refer to people and places by name.
 *
 * Every redraft can be undone in one step: take a snapshot of the world first
 * (snapshotWorld), and undoRedraft puts back exactly what changed since.
 */
import { db, guardStorage } from '../db';
import { deleteCharacter, pictureFieldsOf } from '../worldOps';
import { removePlace } from '../places';
import { normalizeRelationships } from '../relationships';
import { untouchedLore } from '../lore';
import { everyThing, keepsThings, makesWay } from '../things';
import { untouchedWalkOn } from '../walkOns';
import { tombstoneFor } from '../worldRows';
import {
  CHARACTER_TEXT_FIELDS, PLACE_TEXT_FIELDS, characterTexts, listText, originOf, placeTexts, premiseMarks,
  rulesMarks, tieIsDrafted, withCharacterMarks, withPlaceMarks
} from '../provenance';
import { BIBLE_SECTIONS, sectionBody, withSection, type BibleSectionKey } from './worldBible';
import { draftBackground } from './background';
import { currentsOn } from './currents';
import {
  draftChapterCurrents, fleshOutCharacter, fleshOutLocation, fleshOutNarratorRules, fleshOutPremise, fleshOutRelationships, opensAt,
  fleshOutWorldEverything, fleshOutWorldLore, lorePatch, runLimited, seedOpeningMemory, type CreateCall
} from './engine';
import { draftLore } from './lore';
import { planSeason } from './storyline';
import { draftThings } from './things';
import { suggestWorldLook } from './worldLook';
import type { Character, Episode, Location, Season, World } from '../types';

// ---------------------------------------------------------------------------
// Undo

const SNAPSHOT_TABLES = ['worlds', 'seasons', 'episodes', 'characters', 'locations', 'continuity', 'threads', 'calendarEvents'] as const;
type SnapshotTable = typeof SNAPSHOT_TABLES[number];
type Row = { id: string; updatedAt?: number } & Record<string, unknown>;

/** The world as it was before a redraft. */
export interface RedraftUndo {
  worldId: string;
  /** What was redrafted, for the Undo button: "Ada's sheet", "the whole world". */
  label: string;
  rows: Record<SnapshotTable, Row[]>;
}

async function rowsOf(table: SnapshotTable, worldId: string): Promise<Row[]> {
  if (table === 'worlds') {
    const world = await db.worlds.get(worldId);
    return world ? [world as unknown as Row] : [];
  }
  return (await db.table(table).where('worldId').equals(worldId).toArray()) as Row[];
}

export async function snapshotWorld(worldId: string, label: string): Promise<RedraftUndo> {
  const rows = {} as Record<SnapshotTable, Row[]>;
  for (const table of SNAPSHOT_TABLES) rows[table] = await rowsOf(table, worldId);
  return { worldId, label, rows };
}

/** Rows to put back and rows to remove so the world matches the snapshot again. */
export function undoPlan(before: Row[], now: Row[]): { restore: Row[]; remove: Row[] } {
  const was = new Map(before.map((row) => [row.id, row]));
  const is = new Map(now.map((row) => [row.id, row]));
  return {
    restore: before.filter((row) => {
      const cur = is.get(row.id);
      return !cur || cur.updatedAt !== row.updatedAt;
    }),
    remove: now.filter((row) => !was.has(row.id))
  };
}

/**
 * Put the world back as it was in the snapshot: rows the redraft changed or removed come back,
 * rows it made are removed. Rows nobody touched are left alone.
 */
export async function undoRedraft(undo: RedraftUndo): Promise<void> {
  const now = Date.now();
  const tables = [...SNAPSHOT_TABLES.map((t) => db.table(t)), db.turns, db.tombstones];
  await guardStorage(() => db.transaction('rw', tables, async () => {
    for (const table of SNAPSHOT_TABLES) {
      const current = await rowsOf(table, undo.worldId);
      const byId = new Map(current.map((row) => [row.id, row]));
      const { restore, remove } = undoPlan(undo.rows[table], current);
      for (const row of remove) {
        await db.table(table).delete(row.id);
        if (table !== 'worlds') await db.tombstones.put(tombstoneFor(table, row, undo.worldId, now));
        if (table === 'episodes') {
          // A chapter the undo takes away takes its pages with it.
          const turns = await db.turns.where('episodeId').equals(row.id).toArray();
          for (const turn of turns) await db.tombstones.put(tombstoneFor('turns', turn, undo.worldId, now));
          await db.turns.bulkDelete(turns.map((t) => t.id));
        }
      }
      for (const row of restore) {
        await db.table(table).put({ ...keepPictures(table, row, byId.get(row.id)), updatedAt: now });
        await db.tombstones.delete(`${table}:${row.id}`);
      }
    }
  }));
}

/**
 * Pictures are never part of a redraft or a sequel, so an undo keeps the ones there now:
 * a photo made after the change survives undoing it.
 */
export function keepPictures(table: SnapshotTable, row: Row, current: Row | undefined): Row {
  if (!current) return row;
  if (table === 'characters') return { ...row, ...pictureFieldsOf(current as unknown as Character) } as Row;
  if (table === 'locations') return { ...row, portrait: current.portrait };
  return row;
}

// ---------------------------------------------------------------------------
// What a redraft may replace (pure)

/** Bible sections still exactly as the AI wrote them. */
export function draftedBibleSections(world: Pick<World, 'bible' | 'aiDraft'>): BibleSectionKey[] {
  return BIBLE_SECTIONS
    .map((d) => d.key)
    .filter((key) => originOf(world.aiDraft, `bible:${key}`, sectionBody(world.bible, key)) === 'drafted');
}

/** The sheet with every field the AI wrote (and nobody edited) emptied, the name kept. */
export function blankDraftedCharacter(c: Character): { blank: Character; fields: string[] } {
  const texts = characterTexts(c);
  const blank = { ...c } as Character;
  const set = blank as unknown as Record<string, unknown>;
  const fields: string[] = [];
  for (const key of CHARACTER_TEXT_FIELDS) {
    if (key === 'name' || originOf(c.aiDraft, key, texts[key]) !== 'drafted') continue;
    set[key] = Array.isArray(c[key]) ? [] : '';
    fields.push(key);
  }
  return { blank, fields };
}

/** As blankDraftedCharacter, for a place. Its name and where it sits are kept. */
export function blankDraftedPlace(l: Location): { blank: Location; fields: string[] } {
  const texts = placeTexts(l);
  const blank = { ...l } as Location;
  const set = blank as unknown as Record<string, unknown>;
  const fields: string[] = [];
  for (const key of PLACE_TEXT_FIELDS) {
    if (key === 'name' || originOf(l.aiDraft, key, texts[key]) !== 'drafted') continue;
    set[key] = Array.isArray(l[key]) ? [] : '';
    fields.push(key);
  }
  return { blank, fields };
}

/**
 * A new sheet less any field the author wrote while it was being drafted: those are the author's
 * now, and a redraft never writes over the author.
 */
export function withoutAuthorEdits<T extends object>(
  sheet: Partial<T>, marks: Record<string, string> | undefined, texts: Record<string, string>
): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(sheet)) {
    if (key in texts && originOf(marks, key, texts[key]) === 'author') continue;
    out[key] = value;
  }
  return out as Partial<T>;
}

/** Nothing on this person is the author's: every field empty or still the AI's, and no picture. */
export function aiMadeCharacter(c: Character): boolean {
  if (c.isPlayer || c.portrait || (c.portraits ?? []).length > 0) return false;
  const texts = characterTexts(c);
  return CHARACTER_TEXT_FIELDS.every((key) => originOf(c.aiDraft, key, texts[key]) !== 'author');
}

/** Nothing on this place is the author's: every field empty or still the AI's, and no picture. */
export function aiMadePlace(l: Location): boolean {
  if (l.portrait) return false;
  const texts = placeTexts(l);
  return PLACE_TEXT_FIELDS.every((key) => originOf(l.aiDraft, key, texts[key]) !== 'author');
}

// ---------------------------------------------------------------------------
// One part at a time. Each returns true when it wrote something, false when there was nothing
// the AI may replace (it is all the author's own text).

export interface RedraftOpts {
  note?: string;
  signal?: AbortSignal;
}

const callOf = (opts: RedraftOpts): CreateCall => ({ signal: opts.signal, note: opts.note });

async function worldRow(worldId: string): Promise<World> {
  const world = await db.worlds.get(worldId);
  if (!world) throw new Error('World not found.');
  return world;
}

/** Every bible section the AI wrote, written again. The author's notes and sections stay. */
export async function redraftBible(worldId: string, opts: RedraftOpts = {}): Promise<boolean> {
  const world = await worldRow(worldId);
  const drafted = draftedBibleSections(world);
  if (drafted.length === 0) return false;
  let stripped = world.bible;
  for (const key of drafted) stripped = withSection(stripped, key, '');
  const lore = await fleshOutWorldLore({ ...world, bible: stripped }, callOf(opts));
  const fresh = await worldRow(worldId);
  const patch = lorePatch(fresh, lore);
  await guardStorage(() => db.worlds.update(worldId, { bible: patch.bible, aiDraft: patch.aiDraft, updatedAt: Date.now() }));
  return true;
}

/** A new opening, when the one there is the AI's. */
export async function redraftOpening(worldId: string, seasonId: string, opts: RedraftOpts = {}): Promise<boolean> {
  const world = await worldRow(worldId);
  const season = await db.seasons.get(seasonId);
  if (!season || originOf(season.aiDraft, 'premise', season.premise) === 'author') return false;
  const [first] = await db.episodes.where('seasonId').equals(seasonId).sortBy('number');
  // The chapter's place follows the story: once it has begun, this is no longer where it opened.
  const begun = !first || (await db.turns.where('episodeId').equals(first.id).count()) > 0;
  const premise = await fleshOutPremise(world, { ...season, premise: '' }, { ...callOf(opts), context: begun ? '' : opensAt(first.location) });
  if (!premise.trim()) return false;
  // Typed over while it was drafting: the author's text stands.
  const fresh = (await db.seasons.get(seasonId)) ?? season;
  if (originOf(fresh.aiDraft, 'premise', fresh.premise) === 'author') return false;
  await guardStorage(() => db.seasons.update(seasonId, { premise, aiDraft: premiseMarks(fresh, premise), updatedAt: Date.now() }));
  return true;
}

/** New narrator rules, when the list there is the AI's. */
export async function redraftRules(worldId: string, opts: RedraftOpts = {}): Promise<boolean> {
  const world = await worldRow(worldId);
  if (originOf(world.aiDraft, 'rules', listText(world.ai.narratorRules)) === 'author') return false;
  const rules = await fleshOutNarratorRules({ ...world, ai: { ...world.ai, narratorRules: [] } }, callOf(opts));
  if (rules.length === 0) return false;
  const fresh = await worldRow(worldId);
  if (originOf(fresh.aiDraft, 'rules', listText(fresh.ai.narratorRules)) === 'author') return false;
  await guardStorage(() => db.worlds.update(worldId, {
    ai: { ...fresh.ai, narratorRules: rules }, aiDraft: rulesMarks(fresh, rules), updatedAt: Date.now()
  }));
  return true;
}

/** A person's sheet (the player's too): every field the AI wrote, written again. */
export async function redraftCharacter(worldId: string, characterId: string, opts: RedraftOpts = {}): Promise<boolean> {
  const world = await worldRow(worldId);
  const c = await db.characters.get(characterId);
  if (!c) return false;
  const { blank, fields } = blankDraftedCharacter(c);
  if (fields.length === 0) return false;
  const cast = await db.characters.where('worldId').equals(worldId).toArray();
  const sheet = await fleshOutCharacter(world, blank, cast, callOf(opts));
  const { name: _name, ...rest } = sheet;
  // Marks are taken against the sheet as it was, so a field the AI rewrote stays the AI's.
  const fresh = (await db.characters.get(characterId)) ?? c;
  const keep = withoutAuthorEdits<Character>(rest, fresh.aiDraft, characterTexts(fresh));
  await guardStorage(() => db.characters.update(characterId, {
    ...withCharacterMarks(fresh, { ...keep, relationships: fresh.relationships }),
    ...(c.isPlayer ? { isPlayer: true } : {}),
    updatedAt: Date.now()
  }));
  return true;
}

/** A place's sheet: every field the AI wrote, written again. Name and where it sits are kept. */
export async function redraftPlace(worldId: string, placeId: string, opts: RedraftOpts = {}): Promise<boolean> {
  const world = await worldRow(worldId);
  const l = await db.locations.get(placeId);
  if (!l) return false;
  const { blank, fields } = blankDraftedPlace(l);
  if (fields.length === 0) return false;
  const [cast, places] = await Promise.all([
    db.characters.where('worldId').equals(worldId).toArray(),
    db.locations.where('worldId').equals(worldId).toArray()
  ]);
  const sheet = await fleshOutLocation(world, blank, {
    cast, places: places.map((p) => ({ id: p.id, name: p.name }))
  }, callOf(opts));
  const { name: _name, parentId: _parent, residentIds: _residents, ...rest } = sheet;
  const fresh = (await db.locations.get(placeId)) ?? l;
  const keep = withoutAuthorEdits<Location>(rest, fresh.aiDraft, placeTexts(fresh));
  await guardStorage(() => db.locations.update(placeId, { ...withPlaceMarks(fresh, keep), updatedAt: Date.now() }));
  return true;
}

/**
 * Ties drawn again, for one person or everyone (the player included). A tie the author wrote
 * or edited, or one carrying a score, stays; the AI's are replaced.
 */
export async function redraftTies(worldId: string, characterId: string | null, opts: RedraftOpts = {}): Promise<boolean> {
  const world = await worldRow(worldId);
  const cast = await db.characters.where('worldId').equals(worldId).toArray();
  if (cast.length < 2) return false;
  const ids = cast.map((c) => c.id);
  const people = characterId ? cast.filter((c) => c.id === characterId) : cast;
  const done = await runLimited(people, 4, async (c) => {
    const kept = c.relationships.filter((r) => !tieIsDrafted(c, r));
    const next = await fleshOutRelationships(world, { ...c, relationships: kept }, cast, callOf(opts));
    const fresh = (await db.characters.get(c.id)) ?? c;
    await guardStorage(() => db.characters.update(c.id, {
      ...withCharacterMarks(fresh, { relationships: normalizeRelationships(next, ids, c.id) }),
      updatedAt: Date.now()
    }));
    return true;
  });
  return done.some(Boolean);
}

async function storyBegun(worldId: string): Promise<boolean> {
  return (await db.turns.where('worldId').equals(worldId).count()) > 0;
}

/**
 * New opening memory (what is already true, what is unresolved), before the story begins.
 * Facts and threads the author wrote stay.
 */
export async function redraftOpeningMemory(worldId: string, seasonId: string, opts: RedraftOpts = {}): Promise<boolean> {
  if (await storyBegun(worldId)) return false;
  const world = await worldRow(worldId);
  const season = await db.seasons.get(seasonId);
  const episode = await db.episodes.where('seasonId').equals(seasonId).first();
  if (!season || !episode) return false;
  const now = Date.now();
  await guardStorage(() => db.transaction('rw', db.continuity, db.threads, db.tombstones, async () => {
    const facts = await db.continuity.where('seasonId').equals(seasonId).filter((f) => f.source === 'auto').toArray();
    const threads = await db.threads.where('seasonId').equals(seasonId).filter((t) => t.source !== 'manual').toArray();
    await db.continuity.bulkDelete(facts.map((f) => f.id));
    await db.threads.bulkDelete(threads.map((t) => t.id));
    await db.tombstones.bulkPut([
      ...facts.map((f) => tombstoneFor('continuity', f, worldId, now)),
      ...threads.map((t) => tombstoneFor('threads', t, worldId, now))
    ]);
  }));
  const cast = await db.characters.where('worldId').equals(worldId).toArray();
  await seedOpeningMemory(world, season, episode, cast, callOf(opts), { redraft: true });
  return true;
}

/** New entries in place of those the AI wrote that nobody has changed. */
export async function redraftLorebook(worldId: string, opts: RedraftOpts = {}): Promise<boolean> {
  if (!(await worldRow(worldId)).lore?.some(untouchedLore)) return false;
  return (await draftLore(worldId, { ...opts, anew: true })).length > 0;
}

/** Others in place of the background people the AI wrote whom the story has not met. */
export async function redraftBackground(worldId: string, opts: RedraftOpts = {}): Promise<boolean> {
  if (!(await worldRow(worldId)).walkOns?.some(untouchedWalkOn)) return false;
  return (await draftBackground(worldId, { ...opts, anew: true })).length > 0;
}

/** Whether there are things a fresh take would put others in place of. */
async function hasDraftedThings(worldId: string): Promise<boolean> {
  const [people, places, begun] = await Promise.all([
    db.characters.where('worldId').equals(worldId).toArray(), db.locations.where('worldId').equals(worldId).toArray(), storyBegun(worldId)
  ]);
  return everyThing(people, places).some((t) => makesWay(t, people.find((c) => c.isPlayer)?.id, begun));
}

/** Others in place of the things the AI wrote that nobody has come across. */
export async function redraftThings(worldId: string, opts: RedraftOpts = {}): Promise<boolean> {
  if (!(await hasDraftedThings(worldId))) return false;
  return (await draftThings(worldId, { ...opts, anew: true })).length > 0;
}

/**
 * What is ahead of a season planned again, and the chapter in play outlined from it. What happened
 * and what the author wrote themselves stays. `anew`: not reading what the last plan had ahead.
 */
export async function redraftSeason(worldId: string, seasonId: string, opts: RedraftOpts & { anew?: boolean } = {}): Promise<boolean> {
  await planSeason(worldId, seasonId, opts);
  const [world, season, chapters] = await Promise.all([
    worldRow(worldId), db.seasons.get(seasonId), db.episodes.where('seasonId').equals(seasonId).toArray()
  ]);
  const chapter = chapters.find((e) => e.status === 'active');
  if (season && chapter?.currentsAt && currentsOn(world)) await draftChapterCurrents(world, season, chapter.id, { force: true, signal: opts.signal });
  return true;
}

/** A new look, unless the author chose this one. */
export async function redraftLook(worldId: string, opts: RedraftOpts = {}): Promise<boolean> {
  const world = await worldRow(worldId);
  if (world.look?.source === 'user') return false;
  const look = await suggestWorldLook(world, opts.signal, opts.note);
  await guardStorage(() => db.worlds.update(worldId, { look, updatedAt: Date.now() }));
  return true;
}

// ---------------------------------------------------------------------------
// The whole world

export type RedraftPart = 'bible' | 'opening' | 'rules' | 'you' | 'people' | 'places' | 'ties' | 'lorebook' | 'background' | 'things' | 'memory' | 'season' | 'look';

export const REDRAFT_PARTS: ReadonlyArray<{ id: RedraftPart; label: string }> = [
  { id: 'bible', label: 'The world bible' },
  { id: 'opening', label: 'The opening' },
  { id: 'rules', label: 'Narrator rules' },
  { id: 'you', label: 'You' },
  { id: 'people', label: 'The people' },
  { id: 'places', label: 'The places' },
  { id: 'ties', label: 'How they know each other' },
  { id: 'lorebook', label: 'The lorebook' },
  { id: 'background', label: 'Background people' },
  { id: 'things', label: 'Things' },
  { id: 'memory', label: 'What is already true' },
  { id: 'season', label: 'The season’s plan' },
  { id: 'look', label: 'Its look' }
];

/** The parts there are to redraft in this world: what is already true only until its story begins, and nothing it does without. */
export async function redraftableParts(worldId: string): Promise<RedraftPart[]> {
  const world = await db.worlds.get(worldId);
  if (!world) return [];
  const [begun, season, people, places] = await Promise.all([
    storyBegun(worldId), world.activeSeasonId ? db.seasons.get(world.activeSeasonId) : undefined,
    db.characters.where('worldId').equals(worldId).toArray(), db.locations.where('worldId').equals(worldId).toArray()
  ]);
  const there: Partial<Record<RedraftPart, boolean>> = {
    lorebook: !!world.lore?.length, background: !!world.walkOns?.length, things: keepsThings(world, people, places),
    memory: !begun, season: !!season?.storyline
  };
  return REDRAFT_PARTS.map((p) => p.id).filter((id) => there[id] ?? true);
}

export interface RedraftWorldResult {
  /** Parts that got a new draft. */
  redrafted: RedraftPart[];
  /** Parts with nothing the AI may replace: all the author's own text. */
  untouched: RedraftPart[];
  /** Steps that failed; the rest was kept. */
  missed: string[];
}

const labelOf = (id: RedraftPart) => REDRAFT_PARTS.find((p) => p.id === id)?.label.toLowerCase() ?? id;

/** One line saying what happened to each ticked part. */
export function redraftSummary(r: RedraftWorldResult): string {
  const bits: string[] = [];
  if (r.redrafted.length) bits.push(`Redrafted ${r.redrafted.map(labelOf).join(', ')}.`);
  if (r.untouched.length) bits.push(`Left as you wrote it: ${r.untouched.map(labelOf).join(', ')}.`);
  if (r.missed.length) bits.push(`Did not finish: ${r.missed.join(', ')}; press Redraft again to retry.`);
  return bits.join(' ') || 'Nothing was ticked.';
}

/**
 * Redraft the parts ticked, in the order each needs the last. Before the story begins, ticked
 * people and places the AI made (nobody edited them, no picture) are replaced by a fresh plan of
 * the same size, fitted around the ones the author made or edited; after it begins, people and
 * places keep who they are and get new sheets.
 */
export async function redraftWorld(
  worldId: string,
  parts: RedraftPart[],
  opts: RedraftOpts & { onProgress?: (label: string) => void } = {}
): Promise<RedraftWorldResult> {
  const want = new Set(parts);
  const progress = opts.onProgress ?? (() => {});
  const result: RedraftWorldResult = { redrafted: [], untouched: [], missed: [] };
  const world = await worldRow(worldId);
  const seasonId = world.activeSeasonId;
  const season = seasonId ? await db.seasons.get(seasonId) : undefined;
  /** Asked before anybody goes, and takes what they carry along. */
  const drafted = want.has('things') && await hasDraftedThings(worldId);
  const run = async (part: RedraftPart, label: string, job: () => Promise<boolean>) => {
    if (!want.has(part)) return;
    progress(label);
    try {
      (await job()) ? result.redrafted.push(part) : result.untouched.push(part);
    } catch (e) {
      if (opts.signal?.aborted || (e as Error)?.name === 'AbortError') throw e;
      result.missed.push(REDRAFT_PARTS.find((p) => p.id === part)?.label.toLowerCase() ?? part);
    }
  };

  await run('bible', 'Redrafting the world bible…', () => redraftBible(worldId, opts));
  await run('opening', 'Redrafting the opening…', async () => (season ? redraftOpening(worldId, season.id, opts) : false));
  await run('rules', 'Redrafting the narrator rules…', () => redraftRules(worldId, opts));
  await run('you', 'Redrafting you…', async () => {
    const player = (await db.characters.where('worldId').equals(worldId).toArray()).find((c) => c.isPlayer);
    return player ? redraftCharacter(worldId, player.id, opts) : false;
  });

  if (want.has('people') || want.has('places')) {
    if (!(await storyBegun(worldId)) && season) {
      await run(want.has('people') ? 'people' : 'places', 'Making new people and places…', () =>
        replaceRoster(worldId, season, { people: want.has('people'), places: want.has('places') }, opts));
      // replaceRoster covers both ticks in one plan.
      if (want.has('people') && want.has('places')) {
        const last = result.redrafted.includes('people') ? result.redrafted : result.untouched;
        last.push('places');
      }
    } else {
      await run('people', 'Redrafting the people…', async () => {
        const npcs = (await db.characters.where('worldId').equals(worldId).toArray()).filter((c) => !c.isPlayer);
        const done = await runLimited(npcs, 4, (c) => redraftCharacter(worldId, c.id, opts).catch(() => false));
        return done.some(Boolean);
      });
      await run('places', 'Redrafting the places…', async () => {
        const places = await db.locations.where('worldId').equals(worldId).toArray();
        const done = await runLimited(places, 4, (l) => redraftPlace(worldId, l.id, opts).catch(() => false));
        return done.some(Boolean);
      });
    }
  }

  await run('ties', 'Drawing the ties again…', () => redraftTies(worldId, null, opts));
  await run('lorebook', 'Writing the lorebook again…', () => redraftLorebook(worldId, opts));
  await run('background', 'Finding other background people…', () => redraftBackground(worldId, opts));
  await run('things', 'Choosing other things…', async () => drafted && (await draftThings(worldId, { ...opts, anew: true })).length > 0);
  await run('memory', 'Writing what is already true…', async () => (season ? redraftOpeningMemory(worldId, season.id, opts) : false));
  await run('season', 'Planning the season again…', async () => (season?.storyline ? redraftSeason(worldId, season.id, { ...opts, anew: true }) : false));
  await run('look', 'Choosing a new look…', () => redraftLook(worldId, opts));
  return result;
}

/** Swap the AI-made people and/or places for a fresh plan of the same size. */
async function replaceRoster(
  worldId: string,
  season: Season,
  which: { people: boolean; places: boolean },
  opts: RedraftOpts & { onProgress?: (label: string) => void }
): Promise<boolean> {
  const [cast, places] = await Promise.all([
    db.characters.where('worldId').equals(worldId).toArray(),
    db.locations.where('worldId').equals(worldId).toArray()
  ]);
  const npcs = cast.filter((c) => !c.isPlayer);
  const goPeople = which.people ? npcs.filter(aiMadeCharacter) : [];
  const goPlaces = which.places ? places.filter(aiMadePlace) : [];
  if (goPeople.length === 0 && goPlaces.length === 0) return false;
  for (const c of goPeople) await deleteCharacter(worldId, c.id);
  for (const l of goPlaces) await removePlace(l);
  // The opening place may have been one of them: the build links the new one.
  const episode = await db.episodes.where('seasonId').equals(season.id).first() as Episode | undefined;
  if (episode && goPlaces.some((l) => l.id === episode.locationId)) {
    await guardStorage(() => db.episodes.update(episode.id, { locationId: null, location: '', updatedAt: Date.now() }));
  }
  const world = await worldRow(worldId);
  const freshSeason = (await db.seasons.get(season.id)) ?? season;
  const freshEpisode = episode ? await db.episodes.get(episode.id) : undefined;
  if (!freshEpisode) return false;
  const built = await fleshOutWorldEverything(world, freshSeason, freshEpisode, {
    targetCharacters: npcs.length,
    targetLocations: places.length,
    bare: true,
    signal: opts.signal,
    onProgress: opts.onProgress,
    hints: { answers: opts.note?.trim() ? `The author asks for this new draft: ${opts.note.trim()}` : '' }
  });
  return built.characterIds.length + built.locationIds.length > 0;
}
