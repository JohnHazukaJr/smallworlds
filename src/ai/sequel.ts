/**
 * Start a sequel: the next season of this same world, planned from what was played.
 *
 * It reads the season's chapters (their recaps, or a summary when a chapter has none), plans the
 * next season, and proposes changes only where the story or the time gap changed something: a
 * person's sheet, state or ties, a place, a section of the world notes, an entry of the lorebook, a
 * background person, a thread now settled. Nothing is written until the person has reviewed the
 * changes (see sequelPatch.ts), and one Undo puts it all back.
 * Pictures, voices, names, looks and settings are never the sequel's to change.
 */
import { yearsGoneBy } from '../ageing';
import { db } from '../db';
import { logAppError } from '../errors';
import { loreFor, loreLines } from '../lore';
import { placeMeant } from '../samePlace';
import {
  agesChange, backgroundChanges, bibleChanges, changedPeople, loreChanges, personChanges, personPatch, placeChanges, placePatch,
  settledThreadIds, threadChanges, worldPatch, type SequelChange
} from '../sequelPatch';
import { earlierSeasons } from '../storySoFar';
import { LISTED_THREAD_CAP } from '../threadPass';
import type { BeatDisposition, CarriedBeat, Character, Episode, EpisodeGuest, Location, LoreEntry, Season, Turn, WalkOn, World } from '../types';
import { GAP_DAYS, GAP_EFFECTS, GAP_LABELS } from '../ui/theme';
import { walkOnTag } from '../walkOns';
import { dateNear, formatStoryDateLong, monthNamed, worldCalendar } from '../worldOps';
import { isContextOverflowError, streamChat } from './client';
import { openNextSeason } from './engine';
import { creationBrief } from './creationBrief';
import { rowList, textList } from './modelShape';
import { utilityModelFor } from './models';
import { isShortName, showsShortName } from './nameMatch';
import { playerMoveLabel } from './prompts';
import { snapshotWorld, undoRedraft, type RedraftUndo } from './redraft';
import { planSoFar } from './storyline';
import { utilityCall } from './utilityCall';
import { BIBLE_SECTIONS, sectionBody } from './worldBible';

export interface SequelPlan {
  premise: string;
  /** "Previously": what the writer reads before the new season. */
  recap: string;
  carried: CarriedBeat[];
  /** What this season works toward. */
  aims: string[];
  /** What changed while time passed. */
  offscreen: string;
  /** The season just ended in a sentence or two, for the seasons after the next. */
  inShort?: string;
  /** The day the next season opens on, and where. */
  openDay: number;
  placeId?: string;
}

/** A sequel ready to review. */
export interface SequelDraft {
  worldId: string;
  seasonId: string;
  /** Index into GAP_LABELS. */
  gap: number;
  /** The day the last season ended on. */
  today: number;
  plan: SequelPlan;
  changes: SequelChange[];
  /** No answer came for the background people and the lorebook, so they stay as they are. */
  widerMissed?: boolean;
}

/** From this gap on the next season may open on a day of its own. Shorter ones say to the day how long it is. */
export const GAP_WITH_A_DATE = 2;

export type SequelProgress = (label: string) => void;

const SEQUEL_TIMEOUT_MS = 90_000;
const SUMMARY_TIMEOUT_MS = 60_000;
const CHAPTER_DIRECT_CHARS = 6000;
const CHAPTERS_CAP = 40_000;
const PEOPLE_BATCH = 3;
const PLACE_BATCH = 4;

const KEEP = 'Keep proper nouns, debts, injuries, promises, and who knows what. Secrets stay secrets.';
const NO_INVENTING = `${KEEP} Do not invent people or places.`;

const PLAN_SYSTEM =
  'You plan the next season of a long interactive story from what has been played. ' + NO_INVENTING + '\n' +
  'recap: "previously" for the writer, 200-400 words, what happened and where things stand.\n' +
  'inShort: the season just ended in one or two sentences, for somebody who comes back to it years later.\n' +
  'premise: 2-4 sentences: where the story stands when the next season opens after the time gap, ending on an open question. Follow the author\'s note when there is one.\n' +
  'opens: the day and the place the premise begins on, where the story calls for one: the first day of term, the morning of the trial, the station. month by its name, date as a number, place by its exact name from Places. Leave out what is open.\n' +
  'aims: 2-5 things this season works toward, grown from what is unresolved.\n' +
  'carried: 3-8 events that still matter. weight: raise (drives this season), keep (remembered), soften (distant).\n' +
  'offscreen: what changed for named people during the time gap; empty when no real time passes.\n' +
  'settled: numbers of listed Open threads the story has settled, each with why.';

const PEOPLE_SYSTEM =
  'You update character sheets for the next season of a long interactive story. ' + NO_INVENTING + '\n' +
  'List only what the story, or the time gap, changed for each person. Most fields stay as they are: leave those out. ' +
  'Fields you may change: role, summary, backstory, lifeNow, traits, desires, fears, flaws, secrets, mustNotKnow, goal, emotion, location, condition. ' +
  'Write a changed field\'s full new text. A secret that came out leaves secrets or mustNotKnow. Never change voice, looks, name or age.\n' +
  'lifeNow, goal, emotion, location and condition are as they stood on the last season\'s last day. When time has passed, write each as it stands on the day the next season opens: what was coming up then is over.\n' +
  'ties: only a tie that changed, to someone in the cast list, as kind and a short note.\n' +
  'gone: why, only for someone who died, left for good, or is otherwise out of the story.\n' +
  'Nobody changed? Return them with no changes.';

const PLACES_SYSTEM =
  'You update places for the next season of a long interactive story. ' + NO_INVENTING + '\n' +
  'List only what the story, or the time gap, changed about each place. Fields you may change: ' +
  'summary (what it is), currentState (its condition now), atmosphere, inhabitants (who is usually here), hidden (its history and secrets). ' +
  'Write a changed field\'s full new text. currentState is how the place stood on the last season\'s last day: when time has passed, what was only there that day is gone. A place the story did not change gets no changes.';

const NOTES_SYSTEM =
  'You update a story world\'s notes for its next season. ' + NO_INVENTING + '\n' +
  'Return only the sections the story changed, each as its full new text. An unchanged section is left out. ' +
  'Usually: history (what was played becomes history), tensions (what is going on now), powers (who runs things). ' +
  'Only if the story did it: setting, life (daily life). ' +
  'Only if the story revealed or broke a rule, or clearly turned: laws (how the world works), tone.';

const WIDER_SYSTEM =
  'You bring the rest of a story world up to its next season: its background people, who have a few lines each and no sheet, and its lorebook, which is what everyone there knows. ' + KEEP + '\n' +
  'people: only those the story or the time gap changed. Fields: role (what they are here now), brief (who they are in one line, under 35 words), place (where they are usually found, by its exact name from Places). ' +
  'Write the field\'s full new text. A pupil moves up a year, an apprentice finishes, a shop changes hands. Leave their age alone: it is counted for you. ' +
  'gone: why, for someone who died, left for good, or finished what they were here for.\n' +
  'new: the faces a new season brings, 4 at most: who took over from somebody gone, who has just arrived. Only when real time has passed and this is a place people come to and leave. ' +
  'brief: what you notice first, how they are with people, and something going on in their own life. voice: how they talk, under 10 words.\n' +
  'entries: lorebook entries that stand differently as the season opens. now: that in one sentence. An entry that is as it was is left out.';

function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function labelTurn(t: Turn, characters: Character[], guests: EpisodeGuest[] = []): string {
  if (t.role === 'user') return `[${playerMoveLabel(t.mode, characters)}]: ${t.text}`;
  if (t.role === 'character') {
    const name = t.guestId
      ? (guests.find((g) => g.id === t.guestId)?.name ?? 'Walk-on')
      : (characters.find((c) => c.id === t.characterId)?.name ?? 'Someone');
    return `[${name}]: ${t.text}`;
  }
  return `[narrator]: ${t.text}`;
}

async function withOverflowRetry<T>(run: (tight: boolean) => Promise<T>): Promise<T> {
  try {
    return await run(false);
  } catch (e) {
    if ((e as Error).name === 'AbortError' || !isContextOverflowError(e)) throw e;
    return run(true);
  }
}

/** One chapter for the planner: its recap and beats when it has them, else its pages (summarised when long). */
async function chapterText(world: World, ep: Episode, characters: Character[], signal?: AbortSignal): Promise<string> {
  const heading = `Chapter ${ep.number}${ep.title?.trim() ? ` (${ep.title.trim()})` : ''}`;
  const recap = ep.wrap?.recap?.trim();
  if (recap) {
    const beats = (ep.wrap?.beats ?? []).map((b) => `- ${b.text}${b.consequence ? ` → ${b.consequence}` : ''}`).join('\n');
    return `${heading}:\n${recap}${beats ? `\n${beats}` : ''}`;
  }
  const turns = await db.turns.where('episodeId').equals(ep.id).sortBy('createdAt');
  if (turns.length === 0) return '';
  const text = turns.map((t) => labelTurn(t, characters, ep.guests ?? [])).join('\n\n');
  if (text.length < CHAPTER_DIRECT_CHARS) return `${heading}:\n${text}`;
  const { provider, model } = utilityModelFor(world);
  try {
    const { text: summary } = await streamChat({
      provider, model,
      system: 'Summarize this story chapter in 150-250 words, keeping every event that could matter later: ' +
        'decisions, revelations, injuries, promises, relationship shifts, proper nouns.',
      messages: [{ role: 'user', content: text.slice(0, 48_000) }],
      maxTokens: 800, temperature: 0.3, signal: signal ?? AbortSignal.timeout(SUMMARY_TIMEOUT_MS), job: 'wrap'
    });
    return `${heading} (summary):\n${summary.trim()}`;
  } catch (e) {
    if (isContextOverflowError(e)) return `${heading} (clipped):\n${text.slice(0, 4000)}`;
    throw e;
  }
}

function json<T>(world: World, system: string, user: string, maxTokens: number, signal?: AbortSignal): Promise<T> {
  return utilityCall<T>({ world, system, user, maxTokens, signal, timeoutMs: SEQUEL_TIMEOUT_MS, job: 'wrap' });
}

/** The season itself is written by the writing model, like everything else a world starts from. */
function writeJson<T>(world: World, system: string, user: string, maxTokens: number, signal?: AbortSignal): Promise<T> {
  return utilityCall<T>({ world, system: `${system}\n\n${creationBrief(world)}`, user, maxTokens, signal, timeoutMs: SEQUEL_TIMEOUT_MS, create: 'write' });
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const WEIGHTS: BeatDisposition[] = ['raise', 'keep', 'soften'];

/** Whose names the story mentions, as a cheap test for "was in it". */
export function mentioned(name: string, text: string): boolean {
  const n = name.trim();
  if (isShortName(n)) return showsShortName(text, n);
  if (n.length < 3) return false;
  return new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text);
}

/** Background people and lorebook entries for the wider step: everyone, and the entries the season touched or the story has changed before. */
function widerWorld(world: World, about: string, places: Location[]): { people: string; lore: string } {
  const line = (w: WalkOn) => {
    const at = places.find((p) => p.id === w.placeId)?.name.trim();
    return `- ${walkOnTag(w)}${at ? `, at ${at}` : ''}: ${w.brief.trim()}${w.past?.length ? ` With the player: ${w.past.slice(-3).join(' ')}` : ''}`;
  };
  const named = loreFor(world.lore, [about], 24);
  const changed = (world.lore ?? []).filter((e: LoreEntry) => e.now?.trim() && !named.includes(e));
  return {
    people: (world.walkOns ?? []).filter((w) => w.name.trim()).map(line).join('\n'),
    lore: loreLines([...changed, ...named], 7000, 260).map((l) => `- ${l}`).join('\n')
  };
}

/** Read the season and propose the sequel. Writes nothing. */
export async function draftSequel(
  world: World,
  season: Season,
  opts: { note?: string; gap: number; signal?: AbortSignal; onProgress?: SequelProgress }
): Promise<SequelDraft> {
  const progress = opts.onProgress ?? (() => {});
  const { signal } = opts;
  progress('Reading the chapters…');
  const [episodes, characters, locations, openThreads, seasons] = await Promise.all([
    db.episodes.where('seasonId').equals(season.id).sortBy('number'),
    db.characters.where('worldId').equals(world.id).toArray(),
    db.locations.where('worldId').equals(world.id).toArray(),
    db.threads.where('seasonId').equals(season.id).filter((t) => t.status === 'open').toArray(),
    db.seasons.where('worldId').equals(world.id).toArray()
  ]);
  const chapterParts: string[] = [];
  for (const ep of episodes) {
    const part = await chapterText(world, ep, characters, signal);
    if (part) chapterParts.push(part);
  }
  if (chapterParts.length === 0) throw new Error('Play a chapter first: a sequel is planned from what happened.');
  const chapters = clip(chapterParts.join('\n\n'), CHAPTERS_CAP);
  const listed = [...openThreads].sort((a, b) => a.createdAt - b.createdAt).slice(-LISTED_THREAD_CAP);
  const gapLabel = GAP_LABELS[opts.gap] ?? GAP_LABELS[0];
  const note = opts.note?.trim();
  const cal = worldCalendar(world);
  const today = cal.currentDay;
  const placeNames = locations.map((l) => l.name.trim()).filter(Boolean).join('; ');

  progress('Planning the next season…');
  const longAgo = earlierSeasons(seasons, season);
  const planRaw = await withOverflowRetry((tight) => writeJson<Record<string, unknown>>(
    world,
    PLAN_SYSTEM + '\nCall return_json with this shape:' +
      '\n{"recap":"","inShort":"","premise":"","opens":{"month":"","date":1,"place":""},"aims":[""],"offscreen":"","carried":[{"text":"","consequence":"","weight":"raise|keep|soften"}],"settled":[{"n":1,"why":""}]}',
    `World: ${world.title}\n` +
      `World notes:\n${clip(world.bible, tight ? 1500 : 3000) || '(none)'}\n\n` +
      `This season's premise: ${season.premise?.trim() || '(none)'}\n` +
      (longAgo.length > 0 ? `Long before:\n${longAgo.join('\n')}\n` : '') +
      (season.bible?.recap?.trim() ? `Before this season:\n${clip(season.bible.recap, 1200)}\n\n` : '\n') +
      `The season ends on ${formatStoryDateLong(cal, today)}. The months are ${cal.months.join(', ')}.\n` +
      `Time gap before the next season: ${gapLabel}. ${GAP_EFFECTS[opts.gap] ?? ''}\n` +
      (placeNames ? `Places: ${placeNames}\n` : '') +
      (note ? `Author's note for the sequel: ${note}\n` : '') +
      (season.storyline ? `\nThe season's plan, and how far its stories got:\n${planSoFar(season.storyline)}\n` : '') +
      `\nOpen threads:\n${listed.map((t, i) => `${i + 1}. ${t.text}`).join('\n') || '(none)'}\n\n` +
      `Chapters:\n${tight ? clip(chapters, 16_000) : chapters}`,
    3000,
    signal
  ));
  const opens = (planRaw.opens && typeof planRaw.opens === 'object' ? planRaw.opens : {}) as { month?: unknown; date?: unknown; place?: unknown };
  const month = monthNamed(cal, String(opens.month ?? ''));
  const date = Math.floor(Number(opens.date));
  const afterGap = today + (GAP_DAYS[opts.gap] ?? 0);
  const openPlace = placeMeant(String(opens.place ?? ''), locations, { people: characters });
  const plan: SequelPlan = {
    openDay: opts.gap >= GAP_WITH_A_DATE && month >= 0 && date >= 1 ? dateNear(cal, afterGap, month, date, today + 1) : afterGap,
    ...(openPlace ? { placeId: openPlace.id } : {}),
    recap: typeof planRaw.recap === 'string' ? planRaw.recap.trim() : '',
    premise: typeof planRaw.premise === 'string' ? planRaw.premise.trim() : '',
    aims: textList(planRaw.aims).slice(0, 5),
    offscreen: typeof planRaw.offscreen === 'string' ? planRaw.offscreen.trim() : '',
    inShort: typeof planRaw.inShort === 'string' ? clip(planRaw.inShort, 500) : '',
    carried: rowList<Record<string, unknown>>(planRaw.carried).flatMap((b) => {
      const text = typeof b.text === 'string' ? b.text.trim() : '';
      if (!text) return [];
      const weight = WEIGHTS.find((w) => w === b.weight) ?? 'keep';
      return [{ text, consequence: typeof b.consequence === 'string' ? b.consequence.trim() : '', disposition: weight }];
    }).slice(0, 8)
  };
  const when = plan.openDay > today
    ? `The last season ended on ${formatStoryDateLong(cal, today)}. The next one opens on ${formatStoryDateLong(cal, plan.openDay)}`
    : 'The next season goes straight on from the last';
  const brief = `${when}:\n${plan.premise}\n\nWhat changed in the gap:\n${plan.offscreen || '(nothing named)'}`;
  const story = (tight: boolean) => `${brief}\n\nChapters:\n${clip(chapters, tight ? 8000 : 16_000)}`;

  // People who were in this season: on stage in a chapter, or named in it.
  const castIds = new Set(episodes.flatMap((e) => e.castIds));
  const people = characters.filter((c) => c.isPlayer || castIds.has(c.id) || mentioned(c.name, chapters));
  const cast = characters.map((c) => c.name.trim()).filter(Boolean).join(', ');
  const changes: SequelChange[] = [];
  const peopleBatches = chunk(people, PEOPLE_BATCH);
  for (const [i, batch] of peopleBatches.entries()) {
    progress(`Seeing who changed (${i + 1}/${peopleBatches.length})…`);
    const payload = batch.map((c) => ({
      name: c.name, isPlayer: c.isPlayer, role: c.role, summary: c.summary, backstory: c.backstory, lifeNow: c.lifeNow ?? '',
      traits: c.traits, desires: c.desires, fears: c.fears, flaws: c.flaws, secrets: c.secrets, mustNotKnow: c.mustNotKnow,
      goal: c.state.goal, emotion: c.state.emotion, location: c.state.location, condition: c.state.condition,
      ties: c.relationships.map((r) => ({ to: characters.find((x) => x.id === r.targetId)?.name ?? '', kind: r.kind, note: r.note }))
        .filter((r) => r.to)
    }));
    const reply = await withOverflowRetry((tight) => json<Record<string, unknown>>(
      world,
      PEOPLE_SYSTEM + '\n{"people":[{"name":"<exact>","changes":[{"field":"","value":"","why":""}],"ties":[{"to":"","kind":"","note":"","why":""}],"gone":""}]}',
      `${story(tight)}\n\nCast: ${cast}\n\nPeople (update only these):\n${JSON.stringify(payload, null, 1)}`,
      3500,
      signal
    ));
    for (const row of rowList<Record<string, unknown>>(reply.people)) {
      const person = batch.find((c) => c.name.trim().toLowerCase() === String(row.name ?? '').trim().toLowerCase());
      if (person) changes.push(...personChanges(person, row, characters));
    }
  }

  // Places the season went to, or named.
  const visited = new Set(episodes.map((e) => e.locationId).filter((id): id is string => !!id));
  const places = locations.filter((l) => visited.has(l.id) || mentioned(l.name, chapters));
  const placeBatches = chunk(places, PLACE_BATCH);
  for (const [i, batch] of placeBatches.entries()) {
    progress(`Seeing which places changed (${i + 1}/${placeBatches.length})…`);
    const payload = batch.map((l) => ({
      name: l.name, summary: l.summary, currentState: l.currentState, atmosphere: l.atmosphere, inhabitants: l.inhabitants, hidden: l.hidden ?? ''
    }));
    const reply = await withOverflowRetry((tight) => json<Record<string, unknown>>(
      world,
      PLACES_SYSTEM + '\n{"places":[{"name":"<exact>","changes":[{"field":"","value":"","why":""}]}]}',
      `${story(tight)}\n\nPlaces (update only these):\n${JSON.stringify(payload, null, 1)}`,
      2500,
      signal
    ));
    for (const row of rowList<Record<string, unknown>>(reply.places)) {
      const place = batch.find((l) => l.name.trim().toLowerCase() === String(row.name ?? '').trim().toLowerCase());
      if (place) changes.push(...placeChanges(place, row));
    }
  }

  progress('Updating the world notes…');
  const sections = BIBLE_SECTIONS.map((s) => ({ section: s.key, title: s.title, text: sectionBody(world.bible, s.key) || '(empty)' }));
  const notes = await withOverflowRetry((tight) => json<Record<string, unknown>>(
    world,
    NOTES_SYSTEM + '\n{"sections":[{"section":"<key>","text":"","why":""}]}',
    `${story(tight)}\n\nWorld notes, by section:\n${JSON.stringify(sections, null, 1)}`,
    3000,
    signal
  ));
  changes.push(...bibleChanges(world.bible, notes.sections));

  // The rest of the world. A season can open without it, so no answer here does not cost the others.
  const wider = widerWorld(world, `${brief}\n${chapters}`, locations);
  let widerMissed = false;
  if (wider.people || wider.lore) {
    progress('Bringing the rest of the world along…');
    const reply = await withOverflowRetry((tight) => writeJson<Record<string, unknown>>(
      world,
      WIDER_SYSTEM + '\nCall return_json with this shape:' +
        '\n{"people":[{"name":"<exact>","changes":[{"field":"role|brief|place","value":"","why":""}],"gone":""}],' +
        '"new":[{"name":"","role":"","age":"","brief":"","voice":"","place":"","why":""}],"entries":[{"name":"<exact>","now":"","why":""}]}',
      `${story(tight)}\n\nTime gone by: ${gapLabel}. ${GAP_EFFECTS[opts.gap] ?? ''}\n\nMain cast, who are seen to already: ${cast}\nPlaces: ${placeNames || '(none)'}\n\n` +
        `Background people:\n${wider.people || '(none)'}\n\nLorebook:\n${wider.lore || '(nothing the season touched)'}`,
      3000,
      signal
    )).catch((e: unknown) => {
      if ((e as Error).name === 'AbortError') throw e;
      logAppError(e, 'sequel: background people and lorebook');
      widerMissed = true;
      return {} as Record<string, unknown>;
    });
    changes.push(...backgroundChanges(world, reply, { cast: characters, places: locations }), ...loreChanges(world.lore, reply.entries));
  }

  // How much older everyone is, by the calendar.
  const opened = Math.min(...episodes.map((e) => e.storyDay || today));
  const leaving = new Set(changes.flatMap((c) => (c.kind === 'gone' ? [c.personId] : c.kind === 'walkOnGone' ? [c.walkOnId] : [])));
  const ages = agesChange([...characters, ...(world.walkOns ?? [])].filter((p) => !leaving.has(p.id)), yearsGoneBy(cal, opened, plan.openDay));
  if (ages) changes.push(ages);
  changes.push(...threadChanges(listed, planRaw.settled));

  return { worldId: world.id, seasonId: season.id, gap: opts.gap, today, plan, changes, ...(widerMissed ? { widerMissed } : {}) };
}

/**
 * Write the reviewed sequel: the ticked changes, then season N+1. Returns what Undo needs.
 * Only the listed text fields are patched; pictures and settings are never part of a patch.
 */
export async function applySequel(draft: SequelDraft): Promise<RedraftUndo> {
  const undo = await snapshotWorld(draft.worldId, 'the sequel');
  const [world, season] = await Promise.all([db.worlds.get(draft.worldId), db.seasons.get(draft.seasonId)]);
  if (!world || !season || world.activeSeasonId !== season.id) throw new Error('This season has already moved on.');
  try {
    const now = Date.now();
    for (const id of changedPeople(draft.changes)) {
      const row = await db.characters.get(id);
      const patch = row ? personPatch(row, draft.changes) : null;
      if (patch) await db.characters.update(id, { ...patch, updatedAt: now });
    }
    const placeIds = new Set(draft.changes.flatMap((c) => (c.kind === 'place' && c.on ? [c.placeId] : [])));
    for (const id of placeIds) {
      const row: Location | undefined = await db.locations.get(id);
      const patch = row ? placePatch(row, draft.changes) : null;
      if (patch) await db.locations.update(id, { ...patch, updatedAt: now });
    }
    const around = {
      cast: await db.characters.where('worldId').equals(world.id).toArray(), places: await db.locations.where('worldId').equals(world.id).toArray(), now
    };
    const patch = worldPatch(world, draft.changes, around);
    if (patch) await db.worlds.update(world.id, { ...patch, updatedAt: now });
    const fresh = (await db.worlds.get(world.id)) ?? world;
    const { plan } = draft;
    await openNextSeason(fresh, season, {
      ...plan,
      premise: plan.premise.trim(),
      recap: plan.recap.trim(),
      offscreen: plan.offscreen.trim(),
      aims: plan.aims.map((a) => a.trim()).filter(Boolean),
      gap: draft.gap,
      settledThreadIds: settledThreadIds(draft.changes)
    });
  } catch (e) {
    // Half a sequel is worse than none.
    await undoRedraft(undo).catch(() => undefined);
    throw e;
  }
  return undo;
}
