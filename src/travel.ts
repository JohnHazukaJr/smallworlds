import { autoStagePool, importanceRank } from './ai/characterWeight';
import { ROOM_NAMED_CAP } from './ai/sceneFit';
import { pickFields } from './checkpoints';
import { db, guardStorage } from './db';
import { resolveScenePlace, setScenePlace, titleAfterMove } from './places';
import type { Character, Episode, EpisodeGuest, Location, Turn, WalkNote } from './types';
import { placeNamed, whoIsWhere } from './whoIsWhere';

/**
 * Play: the player walks to another place. The chapter goes with them, and so does whoever they ask
 * along. Everyone else stays, and is there when they come back. The walk itself writes nothing: a
 * note on the chapter tells the writer about it with the next reply.
 */

/** The ways out of a place: what it is in, what is in it, what is near, and what lies beside it. */
export function exitsFrom(here: Location, all: readonly Location[]): Location[] {
  const out = new Map<string, Location>();
  const add = (list: ReadonlyArray<Location | undefined>) => {
    for (const p of list) if (p && p.id !== here.id && p.name.trim()) out.set(p.id, p);
  };
  const parent = here.parentId ? all.find((p) => p.id === here.parentId) : undefined;
  add([parent]);
  add(all.filter((p) => p.parentId === here.id));
  add((here.nearIds ?? []).map((id) => all.find((p) => p.id === id)));
  add(all.filter((p) => p.nearIds?.includes(here.id)));
  // Places at the top of the tree lie beside each other too.
  add(all.filter((p) => (parent ? p.parentId === parent.id : !p.parentId || !all.some((q) => q.id === p.parentId))));
  return [...out.values()];
}

/** A note made between two lines, while the chapter's last line is still the one it was made after (or there is none yet, as then). */
export function freshNote<T extends { afterTurnId: string }>(
  note: T | undefined, turns: ReadonlyArray<Pick<Turn, 'id' | 'role'>>,
  /** The last line is the player's, and is being answered now. */
  answering = false
): T | undefined {
  const last = answering && turns.at(-1)?.role === 'user' ? turns.at(-2) : turns.at(-1);
  return note?.afterTurnId === (last?.id ?? '') ? note : undefined;
}

/** The chapter's note about a walk, while it is news. */
export function freshWalk(
  episode: Pick<Episode, 'walkedFrom'>, turns: ReadonlyArray<Pick<Turn, 'id' | 'role'>>, answering = false
): WalkNote | undefined {
  return freshNote(episode.walkedFrom, turns, answering);
}

/** What belongs to where a scene is, so it stays behind when the player goes. */
const SCENE_HERE = [
  'location', 'locationId', 'castIds', 'guests', 'activeGuestIds', 'sceneLedger', 'atmosphereNote', 'suggestions'
] as const;

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));
const activeIds = (e: Pick<Episode, 'guests' | 'activeGuestIds'>) =>
  (e.guests ?? []).map((g) => g.id).filter((id) => e.activeGuestIds?.includes(id) ?? true);

export interface WalkPlan {
  scene: Pick<Episode, 'castIds' | 'guests' | 'activeGuestIds' | 'sceneLedger' | 'atmosphereNote' | 'suggestions' | 'walkedFrom'>;
  /** Whereabouts to file: whoever is left stays where they are, and whoever comes is where you are. */
  people: WalkNote['people'];
  /** Who there is to walk in on, so the arrival is worth writing. */
  meets: string[];
}

/** What a walk changes. `lastTurnId` is the chapter's latest line, or null when it has none. */
export function planWalk({ episode, characters, places, to, withIds, lastTurnId }: {
  episode: Episode;
  characters: readonly Character[];
  places: readonly Location[];
  to: Location;
  withIds: readonly string[];
  lastTurnId: string | null;
}): WalkPlan {
  const here = resolveScenePlace(episode, [...places]);
  const from = here?.name.trim() || episode.location.trim();
  const inScene = characters.filter((c) => !c.isPlayer && episode.castIds.includes(c.id));
  const coming = inScene.filter((c) => withIds.includes(c.id));

  // Whoever was last seen there is there. Of those who only belong there, the ones who matter most.
  const at = (whoIsWhere(characters, places, { placeId: here?.id, castIds: episode.castIds }).get(to.id) ?? [])
    .filter(({ person }) => !episode.castIds.includes(person.id));
  const byWeight = (list: Character[]) => [...list].sort((a, b) => importanceRank(b) - importanceRank(a));
  const there = [
    ...byWeight(at.filter((p) => p.known).map((p) => p.person)),
    ...byWeight(autoStagePool(at.filter((p) => !p.known).map((p) => p.person)))
  ].slice(0, Math.max(0, ROOM_NAMED_CAP - coming.length));

  const isAt = (c: Character, place: Location | undefined) => !!place && placeNamed(c.state?.location ?? '', places, c)?.id === place.id;
  const moved = (list: Character[], place: Location | undefined, name: string) => list
    .filter((c) => name && !isAt(c, place))
    .map((c) => ({ id: c.id, was: c.state?.location ?? '', now: name }));
  const people = [
    ...moved(inScene.filter((c) => !coming.includes(c)), here, from),
    ...moved([...coming, ...there], to, to.name.trim())
  ];

  // Walk-ons have no card to keep where they are, so the chapter keeps it.
  const guests = episode.guests ?? [];
  const active = activeIds(episode);
  const guestThere = (g: EpisodeGuest) => (active.includes(g.id) ? withIds.includes(g.id) : g.placeId === to.id);
  const nextGuests = guests.map((g) => {
    const { placeId: _left, ...rest } = g;
    if (guestThere(g)) return rest;
    return active.includes(g.id) ? { ...rest, placeId: here?.id ?? null } : g;
  });

  const castIds = [
    ...characters.filter((c) => c.isPlayer && episode.castIds.includes(c.id)).map((c) => c.id),
    ...coming.map((c) => c.id), ...there.map((c) => c.id)
  ];
  const activeGuestIds = guests.filter(guestThere).map((g) => g.id);
  const scene = { castIds, ...(guests.length > 0 ? { guests: nextGuests, activeGuestIds } : {}) };
  // Nothing written yet: this only sets where the chapter begins.
  if (!lastTurnId) return { scene: { ...scene, sceneLedger: [] }, people, meets: [] };

  const old = episode.walkedFrom?.afterTurnId === lastTurnId ? episode.walkedFrom : undefined;
  const before = old?.before ?? pickFields(episode, SCENE_HERE);
  const back = !!before.locationId && before.locationId === to.id;
  const asItWas = { sceneLedger: before.sceneLedger, atmosphereNote: before.atmosphereNote, suggestions: before.suggestions };
  // Back where they were, with the same people: as far as the story knows, they never left.
  if (back && sameIds(castIds, before.castIds) && sameIds(activeGuestIds, activeIds(before))) {
    return { scene: { ...scene, ...asItWas, walkedFrom: undefined }, people, meets: [] };
  }
  // The first whereabouts are the ones to go back to, however many places they walked through.
  const moves = new Map((old?.people ?? []).map((p) => [p.id, p]));
  for (const p of people) moves.set(p.id, { ...p, was: moves.get(p.id)?.was ?? p.was });
  return {
    scene: {
      ...scene,
      ...(back ? asItWas : { sceneLedger: [], atmosphereNote: undefined, suggestions: undefined }),
      walkedFrom: {
        afterTurnId: lastTurnId, from: old && !back ? old.from : from,
        with: [...coming.map((c) => c.id), ...activeGuestIds.filter((id) => active.includes(id))],
        before, people: [...moves.values()]
      }
    },
    people,
    meets: [...there.map((c) => c.id), ...activeGuestIds.filter((id) => !active.includes(id))]
  };
}

/** Walk there. Says who there is to walk in on, or null when there is nowhere to go. */
export async function walkTo(episodeId: string, placeId: string, withIds: readonly string[]): Promise<string[] | null> {
  return guardStorage(() => db.transaction('rw', db.episodes, db.characters, db.locations, db.turns, async () => {
    const episode = await db.episodes.get(episodeId);
    if (!episode || episode.status === 'ended') return null;
    const [characters, places, turns] = await Promise.all([
      db.characters.where('worldId').equals(episode.worldId).toArray(),
      db.locations.where('worldId').equals(episode.worldId).toArray(),
      db.turns.where('episodeId').equals(episodeId).sortBy('createdAt')
    ]);
    const to = places.find((p) => p.id === placeId);
    if (!to || resolveScenePlace(episode, places)?.id === to.id) return null;
    const plan = planWalk({ episode, characters, places, to, withIds, lastTurnId: turns.at(-1)?.id ?? null });
    const updatedAt = Date.now();
    await setScenePlace(episodeId, to.id);
    await db.episodes.update(episodeId, { ...plan.scene, updatedAt });
    for (const p of plan.people) {
      const row = characters.find((c) => c.id === p.id);
      if (row) await db.characters.update(p.id, { state: { ...row.state, location: p.now }, updatedAt });
    }
    return plan.meets;
  }));
}

/** Rewinding to a line takes back a walk made after it too: everyone is where that line left them. */
export async function undoWalkAfter(episodeId: string, turnId: string): Promise<void> {
  await guardStorage(() => db.transaction('rw', db.episodes, db.characters, async () => {
    const episode = await db.episodes.get(episodeId);
    const walk = episode?.walkedFrom;
    if (!episode || walk?.afterTurnId !== turnId) return;
    const updatedAt = Date.now();
    // Through JSON a missing field stays missing, and has to be cleared all the same.
    const scene = Object.fromEntries(SCENE_HERE.map((key) => [key, walk.before[key]]));
    await db.episodes.update(episodeId, {
      ...scene, title: titleAfterMove(episode, walk.before.location), walkedFrom: undefined, updatedAt
    });
    for (const p of walk.people) {
      const row = await db.characters.get(p.id);
      // Someone who has moved since stays where they went.
      if (row && (row.state?.location ?? '') === p.now) await db.characters.update(p.id, { state: { ...row.state, location: p.was }, updatedAt });
    }
  }));
}
