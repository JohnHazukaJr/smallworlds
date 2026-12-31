import { isDeparted } from './ai/characterWeight';
import { locationsMatch, placeIsClosed, roleMatchesRoom } from './ai/sceneFit';
import { placeAncestors } from './places';
import { samePlace } from './samePlace';
import type { Character, Episode, Location, Turn } from './types';

/**
 * Who is at each place, so that walking in on someone finds them there. No AI call: it goes by what
 * play has already filed.
 */

/** The saved place these words about someone's whereabouts mean: by its name, or else the innermost one they mention. */
export function placeNamed(text: string, places: readonly Location[], who?: Character): Location | undefined {
  const all = [...places];
  // "At home", "her flat": their own.
  const said = text.trim().replace(/^(?:back )?(?:at|in|inside)\s+/i, '').replace(/^(?:her|his|their)\s+/i, 'my ');
  const named = samePlace(said, all, { people: who ? [{ ...who, isPlayer: true }] : [] });
  if (named) return named;
  const inside = (p: Location) => placeAncestors(p, all).length;
  return all
    .filter((p) => locationsMatch(text, p.name))
    .sort((a, b) => inside(b) - inside(a) || b.name.length - a.name.length)[0];
}

export interface Whereabouts {
  placeId: string;
  /** Their whereabouts were filed, or they are in the scene. Otherwise it is only where they belong. */
  known: boolean;
}

/**
 * Where one person is: in the scene, else where they were last said to be, else the place they
 * belong to. Null when nothing says.
 */
export function whereIs(
  person: Character, places: readonly Location[], scene?: { placeId: string | null | undefined; castIds: readonly string[] }
): Whereabouts | null {
  if (person.isPlayer || isDeparted(person)) return null;
  if (scene?.castIds.includes(person.id)) return scene.placeId ? { placeId: scene.placeId, known: true } : null;
  const said = placeNamed(person.state?.location ?? '', places, person);
  if (said) return { placeId: said.id, known: true };
  const home = places.find((p) => p.residentIds?.includes(person.id))
    ?? places.find((p) => placeIsClosed(p.inhabitants) && roleMatchesRoom(person, p.inhabitants));
  return home ? { placeId: home.id, known: false } : null;
}

/** People the player has met: they were in a scene, or spoke or were spoken to, in any chapter. */
export function metPeople(
  chapters: ReadonlyArray<Pick<Episode, 'castIds' | 'walkedFrom'>>, turns: ReadonlyArray<Pick<Turn, 'characterId' | 'toCharacterId' | 'beats'>>
): Set<string> {
  const met = new Set(chapters.flatMap((c) => [...c.castIds, ...(c.walkedFrom?.before.castIds ?? [])]));
  for (const turn of turns) {
    for (const id of [turn.characterId, turn.toCharacterId, ...(turn.beats ?? []).map((b) => (b.via ? undefined : b.speakerId))]) if (id) met.add(id);
  }
  return met;
}

/** Everyone who can be placed, by place. */
export function whoIsWhere(
  characters: readonly Character[], places: readonly Location[], scene?: { placeId: string | null | undefined; castIds: readonly string[] }
): Map<string, Array<{ person: Character; known: boolean }>> {
  const out = new Map<string, Array<{ person: Character; known: boolean }>>();
  for (const person of characters) {
    const at = whereIs(person, places, scene);
    if (at) out.set(at.placeId, [...(out.get(at.placeId) ?? []), { person, known: at.known }]);
  }
  return out;
}
