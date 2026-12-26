/**
 * Rewind checkpoints. A reply's after-passes change more than the transcript: people's moods,
 * memories, scores and walls, the player's things, where the scene is, the chapter's currents,
 * auto-filed facts and threads, and the threads they closed or removed. Before those passes run, the state they may change is saved;
 * a rewind puts back the state from before the first removed reply, and its undo swaps back.
 */

import { db, guardStorage, uid } from './db';
import { titleAfterMove } from './places';
import { tombstoneFor } from './worldRows';
import { threadsToReopen, type ReopenedThread } from './threadPass';
import type { Character, ContinuityFact, Episode, InventoryItem, OpenThread } from './types';

/** Older checkpoints are dropped: a rewind further back falls back to forgetting memories by time. */
export const CHECKPOINTS_PER_EPISODE = 30;

const PERSON_FIELDS = ['state', 'memories', 'inventory', 'relationships', 'goals', 'mustNotKnow'] as const;
/** Changed while the reply is written (arrivals, staging, walk-ons): saved when the write starts. */
export const SCENE_FIELDS = ['castIds', 'guests', 'activeGuestIds'] as const;
/** Changed by the after-passes: saved when they are about to run. */
const STORY_FIELDS = [
  'location', 'locationId', 'sceneLedger', 'atmosphereNote', 'plotTargets', 'suggestions', 'currentsAt', 'directions', 'walkedFrom'
] as const;

type PersonField = typeof PERSON_FIELDS[number];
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
  createdAt: number;
}

/** What a rewind changed beyond the transcript, so its undo can put it back. */
export interface RewindEffects {
  after: StorySnapshot;
  facts: ContinuityFact[];
  threads: OpenThread[];
  /** Threads the rewind opened again, as they were just before. */
  reopened: ReopenedThread[];
}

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
  const row: TurnCheckpoint = {
    ...snap,
    episode: { ...snap.episode, ...scene },
    id: uid(),
    worldId,
    episodeId,
    at,
    createdAt: Date.now()
  };
  await guardStorage(() => db.transaction('rw', db.checkpoints, async () => {
    await db.checkpoints.add(row);
    const all = await db.checkpoints.where('episodeId').equals(episodeId).toArray();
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

const REWIND_TABLES = () => [db.characters, db.episodes, db.locations, db.continuity, db.threads, db.tombstones, db.checkpoints];

/**
 * Undo what the removed turns' after-passes did. Returns what undoing the rewind needs, or
 * null when no checkpoint reaches back that far (the caller then forgets memories by time).
 */
export async function rewindStory(worldId: string, episodeId: string, removed: Array<{ createdAt: number }>): Promise<RewindEffects | null> {
  return guardStorage(() => db.transaction('rw', REWIND_TABLES(), async () => {
    const checkpoint = checkpointForRewind(await db.checkpoints.where('episodeId').equals(episodeId).toArray(), removed);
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
    const stored = await db.threads.bulkGet(saved.map((t) => t.id));
    const reopened = threadsToReopen(saved, new Map(stored.filter((t): t is OpenThread => !!t).map((t) => [t.id, t])));
    if (reopened.length) {
      const ids = new Set(reopened.map((r) => r.id));
      await db.threads.bulkPut(saved.filter((t) => ids.has(t.id)).map((t) => ({ ...t, status: 'open' as const, updatedAt: now })));
      await db.tombstones.bulkDelete([...ids].map((id) => `threads:${id}`));
    }
    return { after, facts, threads, reopened };
  }));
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

/** Put back what rewindStory took away. */
export async function undoRewindStory(episodeId: string, effects: RewindEffects): Promise<void> {
  await guardStorage(() => db.transaction('rw', REWIND_TABLES(), async () => {
    await restoreStory(episodeId, effects.after);
    if (effects.facts.length) await db.continuity.bulkPut(effects.facts);
    if (effects.threads.length) await db.threads.bulkPut(effects.threads);
    const keys = [
      ...effects.facts.map((f) => `continuity:${f.id}`),
      ...effects.threads.map((t) => `threads:${t.id}`)
    ];
    if (keys.length) await db.tombstones.bulkDelete(keys);
    // Threads the rewind opened again go back to how they were: closed, or removed.
    const now = Date.now();
    for (const r of effects.reopened ?? []) {
      if (r.was) {
        await db.threads.put(r.was);
        continue;
      }
      const row = await db.threads.get(r.id);
      await db.threads.delete(r.id);
      if (row) await db.tombstones.put(tombstoneFor('threads', row, row.worldId, now));
    }
  }));
}
