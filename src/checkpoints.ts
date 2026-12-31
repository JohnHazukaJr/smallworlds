/**
 * Rewind checkpoints. A reply's after-passes change more than the transcript: people's moods,
 * memories, scores and walls, the player's things, where the scene is, the chapter's currents,
 * auto-filed facts and threads, and the threads they closed or removed. Before those passes run, the state they may change is saved;
 * a rewind puts back the state from before the first removed reply (storyDiff.ts undoes the rewind).
 */

import { db, guardStorage, uid } from './db';
import { keepOut } from './leaving';
import { titleAfterMove } from './places';
import type { StoryDiff } from './storyDiff';
import { tombstoneFor } from './worldRows';
import { threadsToReopen } from './threadPass';
import type { Character, ContinuityFact, Episode, InventoryItem, Location, OpenThread } from './types';

/** Older checkpoints are dropped: a rewind further back falls back to forgetting memories by time. */
export const CHECKPOINTS_PER_EPISODE = 30;

const PERSON_FIELDS = ['state', 'memories', 'inventory', 'relationships', 'goals', 'mustNotKnow'] as const;
/** Changed while the reply is written (arrivals, staging, walk-ons): saved when the write starts. */
export const SCENE_FIELDS = ['castIds', 'guests', 'activeGuestIds'] as const;
/** What the passes keep of the lines themselves: how far they have read, and what they made of it. */
export const DIGEST_FIELDS = ['sceneLedger', 'runningSummary', 'runningSummaryAtChars', 'liveStateAtChars', 'liveCanonAtChars'] as const;
/** Changed by the after-passes: saved when they are about to run. */
const STORY_FIELDS = [
  ...DIGEST_FIELDS,
  'location', 'locationId', 'atmosphereNote', 'plotTargets', 'suggestions', 'currentsAt', 'directions', 'walkedFrom', 'phoneUse'
] as const;
/** How late it was. Only a reply written again starts from it: after a rewind it is as late as the last line left says. */
const TIME_FIELDS = ['storyDay', 'storyDayEnd', 'clock', 'timeMoved'] as const;

type PersonField = typeof PERSON_FIELDS[number];
export type ChapterTime = Pick<Episode, typeof TIME_FIELDS[number]>;
type EpisodeField = typeof SCENE_FIELDS[number] | typeof STORY_FIELDS[number];

export type PersonSnapshot = { id: string } & Partial<Pick<Character, PersonField>>;
export type EpisodeSnapshot = Partial<Pick<Episode, EpisodeField>>;
export type SceneSnapshot = Partial<Pick<Episode, typeof SCENE_FIELDS[number]>>;

export interface StorySnapshot {
  people: PersonSnapshot[];
  episode: EpisodeSnapshot;
  places: Array<{ id: string; currentState: string; /** What lay there. Missing on older checkpoints. */ items?: InventoryItem[] }>;
  /** The season's open threads: a pass may close one or remove a repeat. Missing on older checkpoints. */
  openThreads?: OpenThread[];
}

export interface TurnCheckpoint extends StorySnapshot {
  id: string;
  worldId: string;
  episodeId: string;
  /** When the write began: every turn it wrote was created at or after this. */
  at: number;
  /** Missing on older checkpoints. */
  time?: ChapterTime;
  /** Not a reply's: what closing the chapter did, and the chapter it opened. Kept while that one is empty. */
  closing?: { diff: StoryDiff; nextId: string };
  createdAt: number;
}

const checkpointsOf = async (episodeId: string): Promise<TurnCheckpoint[]> =>
  (await db.checkpoints.where('episodeId').equals(episodeId).toArray()).filter((row) => !row.closing);

/** Copy the named fields. A missing field is kept as undefined, so restoring clears it. */
export function pickFields<T extends object, K extends keyof T>(row: T, keys: readonly K[]): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const key of keys) out[key] = structuredClone(row[key]);
  return out;
}

/**
 * The checkpoint to restore for a rewind: the one taken by the write that produced the
 * first removed turn, which is the latest one that began at or before that turn.
 */
export function checkpointForRewind<T extends { at: number }>(checkpoints: T[], removed: Array<{ createdAt: number }>): T | null {
  if (!removed.length) return null;
  const first = Math.min(...removed.map((t) => t.createdAt));
  let best: T | null = null;
  for (const c of checkpoints) {
    if (c.at <= first && (!best || c.at > best.at)) best = c;
  }
  return best;
}

/**
 * The same, from what is stored. Checkpoints stay on the device a reply was written on, so with a
 * reply from another one in between, the latest here is from before that one, and no good.
 */
async function checkpointBefore(episodeId: string, lines: Array<{ createdAt: number }>): Promise<TurnCheckpoint | null> {
  const found = checkpointForRewind(await checkpointsOf(episodeId), lines);
  if (!found) return null;
  const first = Math.min(...lines.map((t) => t.createdAt));
  const between = await db.turns.where('episodeId').equals(episodeId).filter((t) => t.role !== 'user' && t.createdAt >= found.at && t.createdAt < first).count();
  return between > 0 ? null : found;
}

/** Filed by an after-pass at or after the checkpoint: a rewind past it takes the row away. */
export function filedSince(row: { source?: string; createdAt: number; fromChat?: string[] }, at: number): boolean {
  // A chat is not part of the turns taken back.
  return row.source === 'auto' && row.createdAt >= at && !row.fromChat?.length;
}

async function captureStory(worldId: string, episodeId: string): Promise<StorySnapshot | null> {
  const [episode, people, places] = await Promise.all([
    db.episodes.get(episodeId),
    db.characters.where('worldId').equals(worldId).toArray(),
    db.locations.where('worldId').equals(worldId).toArray()
  ]);
  if (!episode) return null;
  const openThreads = await db.threads.where('seasonId').equals(episode.seasonId).filter((t) => t.status === 'open').toArray();
  return {
    people: people.map((p) => ({ id: p.id, ...pickFields(p, PERSON_FIELDS) })),
    episode: pickFields(episode, [...SCENE_FIELDS, ...STORY_FIELDS]),
    places: places.map((l) => ({ id: l.id, currentState: l.currentState, items: l.items ?? [] })),
    openThreads
  };
}

/**
 * Save the state a write's after-passes may change. Run it as the first after-pass task, so
 * it sees every earlier pass; `scene` is who was in the room when the write began.
 */
export async function saveCheckpoint(worldId: string, episodeId: string, at: number, scene: SceneSnapshot): Promise<void> {
  const snap = await captureStory(worldId, episodeId);
  if (!snap) return;
  const chapter = await db.episodes.get(episodeId);
  const row: TurnCheckpoint = {
    ...snap,
    episode: { ...snap.episode, ...scene },
    ...(chapter ? { time: pickFields(chapter, TIME_FIELDS) } : {}),
    id: uid(),
    worldId,
    episodeId,
    at,
    createdAt: Date.now()
  };
  await guardStorage(() => db.transaction('rw', db.checkpoints, async () => {
    await db.checkpoints.add(row);
    const all = await checkpointsOf(episodeId);
    const stale = all.sort((a, b) => b.at - a.at).slice(CHECKPOINTS_PER_EPISODE).map((c) => c.id);
    if (stale.length) await db.checkpoints.bulkDelete(stale);
  }));
}

/**
 * Every listed field, present or not: a sealed row comes back through JSON, which drops
 * undefined, and a field that was empty then must be cleared now.
 */
export function restorePatch<T extends object, K extends keyof T>(saved: Partial<T>, keys: readonly K[]): Pick<Partial<T>, K> {
  const out = {} as Pick<Partial<T>, K>;
  for (const key of keys) out[key] = saved[key];
  return out;
}

async function restoreStory(episodeId: string, snap: StorySnapshot): Promise<void> {
  const now = Date.now();
  for (const person of snap.people) {
    await db.characters.update(person.id, { ...restorePatch<Character, PersonField>(person, PERSON_FIELDS), updatedAt: now });
  }
  const row = await db.episodes.get(episodeId);
  const place = snap.episode.location ?? '';
  await db.episodes.update(episodeId, {
    ...restorePatch<Episode, EpisodeField>(snap.episode, [...SCENE_FIELDS, ...STORY_FIELDS]),
    ...(row && row.location !== place ? { title: titleAfterMove(row, place) } : {}),
    updatedAt: now
  });
  for (const place of snap.places) {
    await db.locations.update(place.id, { currentState: place.currentState, ...(place.items ? { items: place.items } : {}), updatedAt: now });
  }
}

const REWIND_TABLES = () => [db.characters, db.episodes, db.locations, db.continuity, db.threads, db.tombstones, db.checkpoints, db.turns];

/**
 * Undo what the removed turns' after-passes did. Returns the checkpoint it went back to, or
 * null when none reaches back that far (the caller then forgets memories by time).
 */
export async function rewindStory(worldId: string, episodeId: string, removed: Array<{ createdAt: number }>): Promise<TurnCheckpoint | null> {
  const back = await guardStorage(() => db.transaction('rw', REWIND_TABLES(), async () => {
    const checkpoint = await checkpointBefore(episodeId, removed);
    if (!checkpoint) return null;
    const after = await captureStory(worldId, episodeId);
    if (!after) return null;
    const [facts, threads] = await Promise.all([
      db.continuity.where('worldId').equals(worldId).filter((f) => filedSince(f, checkpoint.at)).toArray(),
      db.threads.where('worldId').equals(worldId).filter((t) => filedSince(t, checkpoint.at)).toArray()
    ]);
    const now = Date.now();
    if (facts.length) {
      await db.continuity.bulkDelete(facts.map((f) => f.id));
      await db.tombstones.bulkPut(facts.map((f) => tombstoneFor('continuity', f, worldId, now)));
    }
    if (threads.length) {
      await db.threads.bulkDelete(threads.map((t) => t.id));
      await db.tombstones.bulkPut(threads.map((t) => tombstoneFor('threads', t, worldId, now)));
    }
    await restoreStory(episodeId, checkpoint);
    await keepChatMemories(after, checkpoint.at, now);
    // Threads open then that a pass has since closed or removed as a repeat: open again.
    const saved = checkpoint.openThreads ?? [];
    const again = threadsToReopen(saved, await db.threads.bulkGet(saved.map((t) => t.id)));
    if (again.length) {
      await db.threads.bulkPut(again.map((t) => ({ ...t, status: 'open' as const, updatedAt: now })));
      await db.tombstones.bulkDelete(again.map((t) => `threads:${t.id}`));
    }
    return checkpoint;
  }));
  if (back) await keepOut(worldId, episodeId);
  return back;
}

/** How things stood when a line was about to be written. */
export function storyBefore(episodeId: string, turn: { createdAt: number }): Promise<TurnCheckpoint | null> {
  return checkpointBefore(episodeId, [turn]);
}

/** Those rows as they were at a checkpoint. Nothing stored is changed. */
export function asItWas<T extends {
  episode: Episode; characters: Character[]; locations: Location[]; continuity: ContinuityFact[]; threads: OpenThread[];
}>(rows: T, then: TurnCheckpoint): T {
  const people = new Map(then.people.map((p) => [p.id, p]));
  const places = new Map(then.places.map((p) => [p.id, p]));
  return {
    ...rows,
    episode: {
      ...rows.episode,
      ...restorePatch<Episode, EpisodeField>(then.episode, [...SCENE_FIELDS, ...STORY_FIELDS]),
      ...(then.time ? restorePatch<Episode, typeof TIME_FIELDS[number]>(then.time, TIME_FIELDS) : {})
    },
    characters: rows.characters.map((c) => {
      const was = people.get(c.id);
      return was ? { ...c, ...restorePatch<Character, PersonField>(was, PERSON_FIELDS) } : c;
    }),
    locations: rows.locations.map((l) => {
      const was = places.get(l.id);
      return was ? { ...l, currentState: was.currentState, ...(was.items ? { items: was.items } : {}) } : l;
    }),
    continuity: rows.continuity.filter((f) => !filedSince(f, then.at)),
    threads: then.openThreads ?? rows.threads.filter((t) => !filedSince(t, then.at))
  };
}

/**
 * Something was deleted that a chapter's checkpoints still hold: a later rewind must not bring it
 * back. `lines`: the chapter's own, so what the passes made of them goes too.
 */
export async function forgetInCheckpoints(
  episodeId: string, gone: { memories: ReadonlySet<string>; threads: ReadonlySet<string> }, { lines = true } = {}
): Promise<void> {
  const rows = (await checkpointsOf(episodeId)).map((row) => {
    const episode = { ...row.episode };
    if (lines) for (const key of DIGEST_FIELDS) delete episode[key];
    return {
      ...row, episode,
      people: row.people.map((p) => (p.memories?.some((m) => gone.memories.has(m.id)) ? { ...p, memories: p.memories.filter((m) => !gone.memories.has(m.id)) } : p)),
      ...(row.openThreads ? { openThreads: row.openThreads.filter((t) => !gone.threads.has(t.id)) } : {})
    };
  });
  await guardStorage(() => db.checkpoints.bulkPut(rows));
}

/** Remember what turning a page did. It matters until something is written on the new one, so a world has one of these at most. */
export async function keepClosing(worldId: string, episodeId: string, closing: NonNullable<TurnCheckpoint['closing']>): Promise<void> {
  const now = Date.now();
  await guardStorage(async () => {
    await db.checkpoints.where('worldId').equals(worldId).filter((row) => !!row.closing).delete();
    await db.checkpoints.add({ id: uid(), worldId, episodeId, people: [], episode: {}, places: [], closing, at: now, createdAt: now });
  });
}

/** The page turned at the end of this chapter, while it can still be turned back. */
export async function closingOf(episodeId: string): Promise<TurnCheckpoint | undefined> {
  return (await db.checkpoints.where('episodeId').equals(episodeId).toArray()).find((row) => row.closing);
}

/** The chapter whose page turned to this one, while it can still be turned back. */
export async function turnedFrom(worldId: string, episodeId: string): Promise<string | undefined> {
  return (await db.checkpoints.where('worldId').equals(worldId).toArray()).find((row) => row.closing?.nextId === episodeId)?.episodeId;
}

/** Memories a chat left since the checkpoint: the chat still happened, so they stay. */
async function keepChatMemories(after: StorySnapshot, at: number, now: number): Promise<void> {
  for (const p of after.people) {
    const chat = (p.memories ?? []).filter((m) => m.via === 'text' && m.createdAt >= at);
    if (!chat.length) continue;
    const row = await db.characters.get(p.id);
    if (!row) continue;
    const have = new Set((row.memories ?? []).map((m) => m.id));
    const back = chat.filter((m) => !have.has(m.id));
    if (back.length) await db.characters.update(p.id, { memories: [...(row.memories ?? []), ...back], updatedAt: now });
  }
}
