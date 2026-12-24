import { placeAncestors } from '../places';
import { isRoomName, readName } from '../placeNames';
import { buildingAt, planNewPlace, samePlace, sameRoom } from '../samePlace';
import type { Character, Location } from '../types';
import { rowList } from './modelShape';
import { hasWritingModel } from './models';
import { utilityCall } from './utilityCall';
import { loadWorldSnapshot, mergeChange, moveChange, type WorldChange, type WorldEditProposal } from './worldEdit';

/**
 * "Tidy up" on the Places screen: one place on two cards, and rooms lying outside the home they
 * belong to. The names tell some of it, and the AI reads the cards for the rest. It only proposes:
 * the person ticks what is right, and can undo it.
 */

export interface PlaceFixes {
  merge: Array<{ from: Location; into: Location }>;
  move: Array<{ place: Location; into: Location }>;
}

/** How much there is to a card. Of two for one place, the fuller stays. */
const weight = (p: Location, all: readonly Location[], hereId?: string | null) =>
  (p.id === hereId ? 8 : 0) + (p.portrait ? 4 : 0) + all.filter((q) => q.parentId === p.id).length * 2
  + (p.residentIds?.length ?? 0) * 2 + Number(!!p.summary.trim()) + Number(!!p.mapAt);
const fullest = (all: readonly Location[], hereId?: string | null) =>
  (a: Location, b: Location) => weight(b, all, hereId) - weight(a, all, hereId) || a.createdAt - b.createdAt;

/** What the names alone tell. */
export function foundFixes(places: readonly Location[], people: readonly Character[], hereId?: string | null): PlaceFixes {
  const goes = new Map<string, Location>();
  const stays = (p: Location | undefined) => (p ? goes.get(p.id) ?? p : undefined);
  const kept: Location[] = [];
  // Homes before their rooms: the kitchens of one flat on two cards are one kitchen.
  const order = [...places].filter((p) => p.name.trim())
    .sort((a, b) => Number(isRoomName(a.name)) - Number(isRoomName(b.name)) || fullest(places, hereId)(a, b));
  for (const p of order) {
    const said = readName(p.name);
    const home = stays(buildingAt(p, places));
    let twin = said.kind === 'room'
      ? kept.find((q) => home && isRoomName(q.name) && sameRoom(p.name, q.name, home, people) && stays(buildingAt(q, places))?.id === home.id)
      : samePlace(p.name, kept, { people });
    // Two streets can each have a café.
    if (twin && said.kind !== 'room' && !said.words && !said.of && twin.parentId !== p.parentId) twin = undefined;
    if (twin) goes.set(p.id, twin);
    else kept.push(p);
  }
  const move = kept.flatMap((place) => {
    const said = readName(place.name);
    if (said.kind !== 'room' || !said.of || buildingAt(place, places)) return [];
    const put = planNewPlace(place.name, kept.filter((p) => p.id !== place.id), { people });
    const into = put.home ? undefined : kept.find((p) => p.id === put.parentId);
    return into && buildingAt(into, places) && into.id !== place.parentId ? [{ place, into }] : [];
  });
  return { merge: [...goes].map(([id, into]) => ({ from: places.find((p) => p.id === id)!, into })), move };
}

const SHAPE = '{"same":[[<numbers of cards that are one and the same place>]],"inside":[{"n":<number of a room>,"in":<number of the home or building it is in>}],' +
  '"homes":[{"name":"<the home or building>","rooms":[<numbers of its rooms>]}]}';

const line = (p: Location, n: number, all: readonly Location[], people: readonly Character[]) => {
  const parent = all.findIndex((q) => q.id === p.parentId);
  const who = (p.residentIds ?? []).map((id) => people.find((c) => c.id === id)?.name.trim()).filter(Boolean).join(', ');
  const what = (p.summary || p.tagline || p.atmosphere).replace(/\s+/g, ' ').trim().slice(0, 180);
  return `${n + 1}. ${p.name.trim()}${parent >= 0 ? ` (inside ${parent + 1})` : ''}${who ? ` [${who}]` : ''}${what ? `: ${what}` : ''}`;
};

/** Everything there is to tidy, as changes to tick. Without an AI it is what the names tell. */
export async function proposeTidy(worldId: string, signal?: AbortSignal): Promise<WorldEditProposal> {
  const { world, characters, locations, episodes, season } = await loadWorldSnapshot(worldId);
  const hereId = episodes.filter((e) => e.seasonId === season.id).sort((a, b) => b.number - a.number)[0]?.locationId;
  const places = locations.filter((p) => p.name.trim()).sort((a, b) => a.createdAt - b.createdAt);
  const found = foundFixes(places, characters, hereId);
  let raw: unknown = null;
  if (places.length > 1 && hasWritingModel(world)) {
    try {
      raw = await utilityCall<unknown>({
        world,
        system:
          'You tidy the list of places of an interactive story. Reply with only a JSON object, with this shape:\n' + SHAPE + '\n' +
          'same: cards for one and the same place, made twice under different names. What they are and who belongs there must fit: two bars in one town are two bars.\n' +
          'inside: a room (a kitchen, a bedroom, a hallway, a garden) that is not inside the home or building it is part of. Leave out what already is, and places that stand on their own.\n' +
          'homes: rooms of one home or building that has no card yet.\n' +
          'Only what you are sure of. Empty lists when everything is in order.',
        user: `World: ${world.title}. ${world.line}\nPlaces [who lives or works there]:\n${places.map((p, i) => line(p, i, places, characters)).join('\n')}`,
        maxTokens: 900,
        signal
      });
    } catch (e) {
      // What the names tell still stands.
      if ((e as Error).name === 'AbortError' || found.merge.length + found.move.length === 0) throw e;
    }
  }
  return tidyChanges(raw, places, characters, found, hereId);
}

/** The AI's answer and what the names tell, as changes that name real places. Pure. */
export function tidyChanges(
  raw: unknown, places: Location[], people: readonly Character[], found: PlaceFixes, hereId?: string | null
): WorldEditProposal {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const at = (n: unknown) => places[Math.round(Number(n)) - 1] as Location | undefined;
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  const changes: Array<Omit<WorldChange, 'id' | 'ticked'>> = [];
  const taken = new Set<string>();
  const add = (id: string, change: Omit<WorldChange, 'id' | 'ticked'> | null) => {
    if (!change || taken.has(id)) return;
    taken.add(id);
    changes.push(change);
  };

  const merge = (from: Location, into: Location) => add(from.id, mergeChange(from, into, places));
  for (const { from, into } of found.merge) merge(from, into);
  const homeOf = (p: Location) => (isRoomName(p.name) ? buildingAt(p, places)?.id : undefined);
  for (const group of list(r.same).slice(0, 20)) {
    const cards = [...new Set(list(group).map(at))].filter((p): p is Location => !!p && !taken.has(p.id)).sort(fullest(places, hereId));
    for (const card of cards.slice(1)) {
      // A room is not its building, and two homes each have a kitchen.
      const alike = isRoomName(card.name) === isRoomName(cards[0].name) && (homeOf(card) ?? homeOf(cards[0])) === (homeOf(cards[0]) ?? homeOf(card));
      if (alike) merge(card, cards[0]);
    }
  }

  const move = (place: Location, into: Location | string) => add(place.id, moveChange(place, into, places));
  for (const { place, into } of found.move) move(place, into);
  for (const row of rowList<{ n?: unknown; in?: unknown }>(r.inside, 'in').slice(0, 40)) {
    const [place, into] = [at(row.n), at(row.in)];
    // Two rooms of a home that has no card yet are not in one another.
    const stray = into && isRoomName(into.name) && !buildingAt(into, places);
    if (place && into && !stray && !placeAncestors(place, places).includes(into)) move(place, into);
  }
  for (const row of rowList<{ name?: unknown; rooms?: unknown }>(r.homes, 'rooms').slice(0, 10)) {
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    const rooms = list(row.rooms).map(at).filter((p): p is Location => !!p && !taken.has(p.id) && !buildingAt(p, places));
    if (!name || rooms.length === 0) continue;
    const saved = samePlace(name, places.filter((p) => !rooms.includes(p)), { people });
    if (!saved) {
      changes.push({
        kind: 'new-place', name, label: `New place · ${name}`, before: '', why: '', origin: 'empty',
        after: `${name}, with ${rooms.map((p) => p.name.trim()).join(', ')} in it.`,
        inside: places.find((p) => p.id === rooms[0].parentId)?.name.trim()
      });
    }
    for (const room of rooms) move(room, saved ?? name);
  }

  const n = changes.length;
  return {
    request: 'Tidy up places', dropped: [], changes: changes.map((c, i) => ({ ...c, id: `t${i + 1}`, ticked: true })),
    reply: n > 0 ? '' : 'Nothing to tidy up: every place is there once, and the rooms are in their homes.'
  };
}
