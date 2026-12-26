import { subjectAgeReading } from './ai/portrait';
import { db, guardStorage, uid, type AvatarClip } from './db';
import { placeTree, removePlace, setScenePlace } from './places';
import { artId, type SceneArt } from './play/artRows';
import { normalizeRelationships } from './relationships';
import { roomOf, roomsByHome } from './samePlace';
import type { Character, Episode, Location, Relationship, World } from './types';
import { characterPortraits, deleteCharacter, emptyCharacter, emptyLocation, portraitKey } from './worldOps';

/**
 * People, places and their pictures, copied from one world into another. What is on the card goes
 * along. What happened in that story stays there: memories, chats, what they carry and wear, and
 * how things stand right now.
 */

/** Each part of a card, and whether it goes along. A new part has to be decided here, or this does not compile. */
const PERSON: Record<keyof Character, boolean> = {
  name: true, aliases: true, role: true, importance: true, hue: true, age: true, pronouns: true,
  appearance: true, looks: true, mannerisms: true, backstory: true, summary: true,
  speechStyle: true, exampleLines: true, voices: true, textVoice: true, textVoiceKept: true,
  traits: true, desires: true, lifeNow: true, intimacy: true, fears: true, flaws: true,
  secrets: true, mustNotKnow: true, anchors: true, customInstructions: true,
  portrait: true, portraits: true, portraitStyles: true, figures: true, expressions: true,
  // That story's own.
  state: false, memories: false, inventory: false, goals: false, inPhone: false, sexting: false,
  // Made for the new world. Copied on purpose, so none of it counts as the AI's to rewrite.
  id: false, worldId: false, isPlayer: false, selfTag: false, relationships: false, stats: false,
  avatarClipId: false, aiDraft: false, createdAt: false, updatedAt: false
};

const PLACE: Record<keyof Location, boolean> = {
  name: true, aliases: true, hue: true, portrait: true, summary: true, atmosphere: true, inhabitants: true,
  rules: true, hidden: true, customInstructions: true, tagline: true, features: true, history: true, secrets: true,
  currentState: false, items: false, mapAt: false,
  id: false, worldId: false, parentId: false, residentIds: false, nearIds: false, area: false, near: false,
  aiDraft: false, createdAt: false, updatedAt: false
};

/** What you bring of yourself: who you are to look at. Who you play is each story's own. */
const YOURS = ['age', 'pronouns', 'appearance', 'looks', 'mannerisms'] as const;

export interface Peopled {
  people: readonly Character[];
  places: readonly Location[];
}

export interface Picked {
  /** People and places by their id in the world they come from. A home comes with its rooms. */
  people: ReadonlySet<string>;
  places: ReadonlySet<string>;
  /** You too, where your own card there is still empty. */
  you?: boolean;
  /** They still know you. */
  knowYou?: boolean;
}

export interface CopyPlan {
  people: Character[];
  places: Location[];
  /** What changes on your own card. */
  you: Partial<Character> | null;
  /** Whose pictures go to whom: the old id and the new one. */
  ids: Map<string, string>;
}

const key = (name: string) => name.trim().toLowerCase().replace(/^the\s+/, '');
const you = (people: readonly Character[]) => people.find((c) => c.isPlayer);
/** A new world calls you "you" until you have a name. */
const yourName = (c: Character | undefined) => (c && key(c.name) !== 'you' ? c.name.trim() : '');

function along<T extends object>(row: T, parts: Record<keyof T, boolean>): Partial<T> {
  return Object.fromEntries(Object.entries(row).filter(([k, v]) => parts[k as keyof T] && v !== undefined)) as Partial<T>;
}

/** Someone by that name who is there already. */
export function personHere(person: Pick<Character, 'name'>, there: readonly Character[]): Character | undefined {
  const name = key(person.name);
  return name && name !== 'you' ? there.find((c) => key(c.name) === name) : undefined;
}

/** That place, there already. A kitchen is the same one only in the same home. */
export function placeHere(place: Location, from: readonly Location[], there: readonly Location[]): Location | undefined {
  const name = key(place.name);
  const home = key(roomOf(place, from)?.name ?? '');
  return name
    ? there.find((p) => [p.name, ...(p.aliases ?? [])].some((n) => key(n) === name) && key(roomOf(p, there)?.name ?? '') === home)
    : undefined;
}

/** The places to choose from: a home is one entry, with its rooms. */
export function placeChoices(all: readonly Location[]): Array<{ place: Location; depth: number; rooms: Location[] }> {
  const rooms = roomsByHome(all);
  return placeTree([...all]).filter((r) => !roomOf(r.place, all))
    .map(({ place, depth }) => ({ place, depth, rooms: rooms.get(place.id) ?? [] }));
}

/** In the order they were made, which puts those a story began with first. */
export const inOrder = <T extends { createdAt: number }>(rows: readonly T[]): T[] => [...rows].sort((a, b) => a.createdAt - b.createdAt);

/** What is still empty on your card there and written on the one you bring. */
export function yourCard(from: Peopled, into: Peopled): Partial<Character> {
  const mine = you(from.people);
  const there = you(into.people);
  const out: Partial<Character> = {};
  if (!mine) return out;
  if (yourName(mine) && !yourName(there)) out.name = yourName(mine);
  for (const part of YOURS) {
    if (part === 'looks') {
      const looks = { ...mine.looks, ...Object.fromEntries(Object.entries(there?.looks ?? {}).filter(([, v]) => v?.trim())) };
      if (Object.keys(looks).length > Object.keys(there?.looks ?? {}).length) out.looks = looks;
    } else if (mine[part]?.trim() && !there?.[part]?.trim()) out[part] = mine[part];
  }
  if (characterPortraits(mine).length > 0 && characterPortraits(there ?? {}).length === 0) {
    Object.assign(out, along({ portrait: mine.portrait, portraits: mine.portraits, portraitStyles: mine.portraitStyles }, PERSON));
  }
  if (mine.figures?.length && !there?.figures?.length) out.figures = mine.figures;
  if (mine.expressions && !Object.keys(there?.expressions ?? {}).length) out.expressions = mine.expressions;
  return out;
}

/**
 * The photos other people have for this person's card, without those on it already. Never between
 * an adult and someone who reads as under 18, whichever way.
 */
export function photosFor(who: Character, people: readonly Character[]) {
  const young = subjectAgeReading(who).minor;
  const has = new Set([...characterPortraits(who), ...(who.figures ?? [])]);
  return people.filter((c) => subjectAgeReading(c).minor === young).map((c) => ({
    id: c.id,
    name: c.name.trim() && c.name !== 'you' ? c.name.trim() : c.isPlayer ? 'You' : 'Unnamed',
    photos: [
      ...characterPortraits(c).map((url) => ({ url, figure: false, style: c.portraitStyles?.[portraitKey(url)] })),
      ...(c.figures ?? []).map((url) => ({ url, figure: true }))
    ].filter((p) => !has.has(p.url))
  })).filter((g) => g.photos.length > 0);
}

/**
 * The rows to add. Ties, homes and rooms lead to whoever is copied with them, or to someone or
 * somewhere by that name who is there already; the rest is left out.
 */
export function planCopy(from: Peopled, into: Peopled & { world: World }, picked: Picked, newId: () => string = uid): CopyPlan {
  const worldId = into.world.id;
  const mine = you(from.people);
  const me = you(into.people);
  const now = Date.now();
  const people = inOrder(from.people).filter((c) => !c.isPlayer && picked.people.has(c.id) && !personHere(c, into.people));
  const wanted = new Set(placeChoices(from.places).filter((c) => picked.places.has(c.place.id)).flatMap((c) => [c.place.id, ...c.rooms.map((r) => r.id)]));
  const places = placeTree([...from.places]).map((r) => r.place).filter((p) => wanted.has(p.id) && !placeHere(p, from.places, into.places));
  const ids = new Map([...people, ...places].map((row) => [row.id, newId()]));

  const personAt = (id: string): string | undefined => {
    if (ids.has(id)) return ids.get(id);
    if (id === mine?.id) return picked.knowYou ? me?.id : undefined;
    const was = from.people.find((c) => c.id === id);
    return was && personHere(was, into.people)?.id;
  };
  const placeAt = (id: string | null | undefined): string | undefined => {
    const was = from.places.find((p) => p.id === id);
    return was && (ids.get(was.id) ?? placeHere(was, from.places, into.places)?.id);
  };
  /** What it is in, or the nearest thing around that which is there too. */
  const inside = (place: Location): string | null => {
    const seen = new Set([place.id]);
    for (let up = place.parentId; up && !seen.has(up); up = from.places.find((p) => p.id === up)?.parentId) {
      seen.add(up);
      const at = placeAt(up);
      if (at) return at;
    }
    return null;
  };

  const castIds = [...into.people.map((c) => c.id), ...people.map((c) => ids.get(c.id)!)];
  const tiesOf = (c: Character, id: string): Relationship[] => normalizeRelationships(c.relationships.flatMap(({ marks: _marks, ...tie }) => {
    const targetId = personAt(tie.targetId);
    return targetId ? [{ ...tie, targetId }] : [];
  }), castIds, id);
  const known = new Set((into.world.mechanics?.stats ?? []).map((s) => s.key));
  const copies = people.map((c, i) => {
    const id = ids.get(c.id)!;
    const stats = Object.entries(c.stats ?? {}).filter(([k]) => known.has(k));
    return emptyCharacter(worldId, {
      ...along(c, PERSON), id, relationships: tiesOf(c, id), createdAt: now + i, ...(stats.length ? { stats: Object.fromEntries(stats) } : {})
    });
  });

  const yours = picked.you ? yourCard(from, into) : {};
  if (me && mine && picked.knowYou) {
    const ties = tiesOf(mine, me.id).filter((r) => copies.some((c) => c.id === r.targetId) && !me.relationships.some((t) => t.targetId === r.targetId));
    if (ties.length) yours.relationships = [...me.relationships, ...ties];
  }
  if (picked.you && me && mine) ids.set(mine.id, me.id);

  return {
    people: copies,
    places: places.map((p, i) => emptyLocation(worldId, {
      ...along(p, PLACE), id: ids.get(p.id)!, parentId: inside(p), createdAt: now + i,
      residentIds: (p.residentIds ?? []).flatMap((r) => personAt(r) ?? []),
      nearIds: (p.nearIds ?? []).flatMap((n) => placeAt(n) ?? [])
    })),
    you: Object.keys(yours).length ? yours : null,
    ids
  };
}

/** What was copied, so it can be taken back. */
export interface Copied {
  worldId: string;
  people: string[];
  places: string[];
  names: string[];
  you?: { id: string; before: Partial<Character>; art: string[]; clips: string[] };
}

async function peopled(worldId: string): Promise<{ people: Character[]; places: Location[] }> {
  const [people, places] = await Promise.all([
    db.characters.where('worldId').equals(worldId).toArray(),
    db.locations.where('worldId').equals(worldId).toArray()
  ]);
  return { people, places };
}

/** Copy what was picked, with every picture. All of it is saved, or nothing. */
export async function copyInto(fromId: string, intoId: string, picked: Picked): Promise<Copied> {
  const world = await db.worlds.get(intoId);
  if (!world) throw new Error('World not found.');
  const [from, into] = await Promise.all([peopled(fromId), peopled(intoId)]);
  const plan = planCopy(from, { ...into, world }, picked);
  const me = you(into.people);
  const owners = [...plan.ids.keys()];
  const [art, clips, taken] = await Promise.all([
    db.sceneArt.where('ownerId').anyOf(owners).toArray(),
    db.avatarClips.where('characterId').anyOf(owners).toArray(),
    me ? db.sceneArt.where('ownerId').equals(me.id).primaryKeys() : []
  ]);

  // A living avatar shows by its clip's id, so each clip gets a new one.
  const clipIds = new Map(clips.map((c) => [c.id, uid()]));
  const living = (c: Character | undefined) => clipIds.get(c?.avatarClipId ?? '');
  for (const person of plan.people) person.avatarClipId = living(from.people.find((c) => plan.ids.get(c.id) === person.id)) ?? null;
  const mine = living(you(from.people));
  const changes = mine && me && !me.avatarClipId ? { ...plan.you, avatarClipId: mine } : plan.you;
  const newClips: AvatarClip[] = clips.map((c) => ({ ...c, id: clipIds.get(c.id)!, worldId: intoId, characterId: plan.ids.get(c.characterId)! }));
  const newArt: SceneArt[] = art.map((a) => {
    const ownerId = plan.ids.get(a.ownerId)!;
    return { ...a, id: artId(a.kind, ownerId), ownerId, worldId: intoId };
  }).filter((a) => !(taken as string[]).includes(a.id));

  await guardStorage(() => db.transaction('rw', [db.characters, db.locations, db.sceneArt, db.avatarClips], async () => {
    await db.characters.bulkAdd(plan.people);
    await db.locations.bulkAdd(plan.places);
    if (me && changes) await db.characters.update(me.id, { ...changes, updatedAt: Date.now() });
    if (newArt.length) await db.sceneArt.bulkPut(newArt);
    if (newClips.length) await db.avatarClips.bulkAdd(newClips);
  }));
  await startWith(world, plan, me?.id);

  return {
    worldId: intoId,
    people: plan.people.map((c) => c.id),
    places: plan.places.map((p) => p.id),
    names: [...(picked.you && changes ? ['you'] : []), ...[...plan.people, ...plan.places.filter((p) => !roomOf(p, plan.places))].map((r) => r.name.trim() || 'someone')],
    ...(me && changes ? {
      you: {
        id: me.id, before: Object.fromEntries(Object.keys(changes).map((k) => [k, me[k as keyof Character]])),
        art: newArt.filter((a) => a.ownerId === me.id).map((a) => a.id), clips: newClips.filter((c) => c.characterId === me.id).map((c) => c.id)
      }
    } : {})
  };
}

/** In a chapter where nothing has happened yet, with nobody in it and nowhere to be, they are who and where it begins. */
async function startWith(world: World, plan: CopyPlan, meId: string | undefined): Promise<void> {
  const chapters = world.activeSeasonId ? await db.episodes.where('seasonId').equals(world.activeSeasonId).toArray() : [];
  const chapter: Episode | undefined = chapters.find((e) => e.status === 'active');
  if (!chapter || await db.turns.where('episodeId').equals(chapter.id).count()) return;
  if (plan.people.length && !chapter.castIds.some((id) => id !== meId)) {
    await db.episodes.update(chapter.id, { castIds: [...chapter.castIds, ...plan.people.slice(0, 2).map((c) => c.id)], updatedAt: Date.now() });
  }
  // While a new world is still being planned, the plan says where it opens.
  if (plan.places.length && !chapter.locationId && !chapter.location.trim() && world.creation?.step !== 'cast') {
    const choices = placeChoices(plan.places);
    const spot = choices.find((c, i) => (choices[i + 1]?.depth ?? 0) <= c.depth); // the inn, not the town it is in
    await setScenePlace(chapter.id, (spot?.place ?? plan.places[0]).id);
  }
}

/** Take a copy back. */
export async function undoCopy(copied: Copied): Promise<void> {
  const chapters = await db.episodes.where('worldId').equals(copied.worldId).toArray();
  for (const c of chapters) if (c.locationId && copied.places.includes(c.locationId)) await setScenePlace(c.id, null);
  for (const id of copied.people) await deleteCharacter(copied.worldId, id);
  for (const id of [...copied.places].reverse()) {
    const row = await db.locations.get(id);
    if (row) await removePlace(row);
  }
  if (!copied.you) return;
  await db.characters.update(copied.you.id, { ...copied.you.before, updatedAt: Date.now() });
  await db.sceneArt.bulkDelete(copied.you.art);
  await db.avatarClips.bulkDelete(copied.you.clips);
}
