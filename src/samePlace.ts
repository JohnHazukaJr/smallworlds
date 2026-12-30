import { placeAncestors, placesAround, placeTree } from './places';
import {
  isHomeKind, isOpenKind, isOwnRoom, isRoomName, isVenueKind, kindFrom, kindsAgree, looseName, plainName, readName, roomKey, type NameSaid
} from './placeNames';
import { givenName } from './ai/nameMatch';
import { underRoof } from './play/sky';
import type { Character, Location } from './types';

/**
 * Rooms belong to a home or a building, and the story calls the same place many things. This finds
 * the saved place a name means, says which places are only rooms, and puts a new one where it
 * belongs. No AI call.
 */

type Person = Pick<Character, 'id' | 'name' | 'isPlayer' | 'aliases'>;

/** What else is known when a name comes up. */
export interface Around {
  /** Where the scene is: "the kitchen" is the one in this home. */
  here?: Location;
  people?: readonly Person[];
  /** What it was said to be in. */
  inside?: string;
}

const only = <T>(list: readonly T[]): T | undefined => (list.length === 1 ? list[0] : undefined);
/** Every name it goes by. */
const names = (place: Location) => [place.name, ...(place.aliases ?? [])].filter((n) => n.trim());
const parentOf = (place: Location, all: readonly Location[]) => all.find((p) => p.id === place.parentId && p.id !== place.id);

// ---------- rooms and what they are in ----------

/** Its name says best what kind of place it is, then what its card says. */
const kindOf = (place: Location): NameSaid['kind'] => readName(place.name).kind || kindFrom(place.tagline || place.summary);
const isHome = (place: Location) => isHomeKind(kindOf(place));

/** What a place is a room of: the home or building it is in. Nothing when it stands on its own. */
export function roomOf(place: Location, all: readonly Location[]): Location | undefined {
  const parent = parentOf(place, all);
  if (!parent) return undefined;
  const named = isRoomName(place.name);
  if (underRoof(parent)) return named || underRoof(place) ? parent : undefined;
  // The kitchen of a farm is a room of the farm, but a hallway in a town belongs to one of its houses.
  const town = isOpenKind(kindOf(parent))
    || all.some((q) => q.parentId === parent.id && !isRoomName(q.name) && (isHome(q) || isVenueKind(kindOf(q))));
  return named && !town ? parent : undefined;
}

/** A street or a town: other places lie in it, and not as its rooms. */
const holds = (place: Location, all: readonly Location[]) => all.some((q) => q.parentId === place.id && !roomOf(q, all));

/** What stands on the map for a place: itself, or the whole building when it is a room in one. */
export function standsAs(place: Location, all: readonly Location[]): Location {
  const seen = new Set([place.id]);
  let at = place;
  for (let up = roomOf(at, all); up && !seen.has(up.id); up = roomOf(at, all)) {
    seen.add(up.id);
    at = up;
  }
  return at;
}

/** Everything is in one building, so its rooms are the places there are. */
export function oneBuilding(all: readonly Location[]): boolean {
  const own = all.filter((p) => !roomOf(p, all));
  return all.length > 1 && (own.length === 1 || own.every((p) => isRoomName(p.name)));
}

/** What the map shows: every place that stands on its own. A room is found in its home. */
export const onTheMap = (all: readonly Location[]): Location[] =>
  (oneBuilding(all) ? [...all] : all.filter((p) => !roomOf(p, all)));

/** The rooms of every home or building that has any, in the order of the tree. */
export function roomsByHome(all: readonly Location[]): Map<string, Location[]> {
  const out = new Map<string, Location[]>();
  for (const { place } of placeTree([...all])) {
    const home = standsAs(place, all);
    if (home.id !== place.id) out.set(home.id, [...(out.get(home.id) ?? []), place]);
  }
  return out;
}

/** The home or building a scene is in: the place itself, or what its room is in. Nothing in the open. */
export function buildingAt(place: Location | undefined, all: readonly Location[]): Location | undefined {
  let at = place;
  const seen = new Set<string>();
  while (at && isRoomName(at.name) && !seen.has(at.id)) {
    seen.add(at.id);
    at = roomOf(at, all);
  }
  return at && !isRoomName(at.name) && (underRoof(at) || isHome(at) || all.some((p) => roomOf(p, all)?.id === at!.id)) ? at : undefined;
}

// ---------- finding the place a name means ----------

/** Who "Ada's", "the Vanes'" or "your" could mean. */
function whose(of: string, people: readonly Person[]): string[] {
  if (of === 'you') return people.filter((c) => c.isPlayer).map((c) => c.id);
  const said = of.split(' and ').map((one) => one.split(' ').filter((w) => w !== 'family').map(looseName).filter(Boolean)).filter((w) => w.length > 0);
  return people
    .filter((c) => [c.name, ...(c.aliases ?? [])].some((name) => {
      const own = plainName(name).split(' ').map(looseName);
      return said.some((words) => words.every((w) => own.includes(w)));
    }))
    .map((c) => c.id);
}

function sameOwner(a: string, b: string, people: readonly Person[]): boolean {
  if (looseName(a) === looseName(b)) return true;
  if (!a || !b) return false;
  const [one, two] = [whose(a, people), whose(b, people)];
  return one.length > 0 && one.length === two.length && one.every((id) => two.includes(id));
}

/** How much a place is somebody's: it has their name on it, they live or work there, or both. */
function theirs(place: Location, of: string, people: readonly Person[]): number {
  const ids = whose(of, people);
  const named = names(place).map(readName).some((its) => its.of && sameOwner(its.of, of, people));
  return Number(named) * 2 + Number(!!place.residentIds?.some((id) => ids.includes(id)));
}

/** Where someone lives, or their one other place when it isn't a home that is asked for. */
function theirPlace(of: string, all: readonly Location[], people: readonly Person[], fits: (p: Location) => boolean): Location | undefined {
  const own = all.filter((p) => !isRoomName(p.name) && fits(p) && theirs(p, of, people) > 0);
  // Of two homes, or one saved twice, the one that is theirs most plainly.
  return only(own) ?? (own.every(isHome)
    ? [...own].sort((a, b) => theirs(b, of, people) - theirs(a, of, people) || a.createdAt - b.createdAt)[0] : undefined);
}

/** The home or building a room was said to be in: "Ada" or "the Hook" for their kitchen. */
function buildingNamed(of: string, all: readonly Location[], around: Around, office: boolean): Location | undefined {
  const people = around.people ?? [];
  const named = samePlace(of, all.filter((p) => !isRoomName(p.name)), { people });
  return named ?? theirPlace(of, all, people, (p) => isHome(p) !== office) ?? theirPlace(of, all, people, () => true);
}

/** A name without that of the place it is in, for comparing. Empty when it does not start with that. */
function less(name: string, home: Location): string {
  const plain = plainName(name);
  const its = names(home).flatMap((n) => [`${plainName(n)} `, `${plainName(n)}'s `]).find((start) => plain.startsWith(start));
  return its ? looseName(plain.slice(its.length)) : '';
}

/** Several live there, so a bedroom in it is somebody's. */
const isShared = (home: Location, people: readonly Person[]) =>
  (home.residentIds?.length ?? 0) > 1 || whose(readName(home.name).of, people).length > 1;

/** Whether two rooms of one home are one: a home has one kitchen, but in a shared one everybody has a bedroom. */
export function sameRoom(a: string, b: string, home: Location, people: readonly Person[]): boolean {
  const [one, two] = [readName(a), readName(b)];
  return roomKey(one.words) === roomKey(two.words) && (!isOwnRoom(one.words) || !isShared(home, people) || sameOwner(one.of, two.of, people));
}

function roomNamed(said: NameSaid, all: readonly Location[], around: Around): Location | undefined {
  const key = roomKey(said.words);
  const rooms = all.filter((p) => names(p).map(readName).some((its) => its.kind === 'room' && roomKey(its.words) === key));
  if (rooms.length === 0) return undefined;
  const people = around.people ?? [];
  const inside = around.inside || said.of;
  const building = inside ? buildingNamed(inside, all, around, key === 'office') : buildingAt(around.here, all);
  const ownerOf = (p: Location) => readName(p.name).of;
  const isTheirs = (p: Location) => !!said.of && !!ownerOf(p) && sameOwner(said.of, ownerOf(p), people);
  // One whose home nobody has said may be any of them, as long as it is the only one.
  const lost = rooms.filter((p) => !buildingAt(p, all) && (!said.of || !ownerOf(p) || isTheirs(p)));
  if (building) {
    // Ada's bedroom is not Cole's, though both are in the one house.
    const elses = (p: Location) => isOwnRoom(said.words) && whose(said.of, people).length > 0 && whose(ownerOf(p), people).length > 0 && !isTheirs(p);
    const inIt = rooms.filter((p) => buildingAt(p, all)?.id === building.id && !elses(p));
    return inIt.find(isTheirs) ?? inIt.find((p) => !ownerOf(p)) ?? only(inIt) ?? only(lost);
  }
  if (said.of) return rooms.find(isTheirs);
  return inside ? undefined : only(rooms);
}

/**
 * The saved place this name is another name for: "Ada's apartment" for Ada's flat, "Hook bar" for
 * the Hook Tavern, "the kitchen" for the one in the home the scene is in. A name that could as well
 * be two places is not taken for one, but a place saved twice is still found.
 */
export function samePlace(name: string, all: readonly Location[], around: Around = {}): Location | undefined {
  const plain = plainName(name);
  if (!plain) return undefined;
  const people = around.people ?? [];
  const said = readName(name);
  if (said.kind === 'room') return roomNamed(said, all, around);

  // Of several that go by one name, the one inside what was said, else the one beside the scene.
  const best = (list: Location[]) => {
    const within = around.inside ? samePlace(around.inside, all, { people }) : undefined;
    return only(list) ?? list.find((p) => within && placeAncestors(p, [...all]).includes(within))
      ?? list.find((p) => p.parentId && p.parentId === around.here?.parentId) ?? list[0];
  };
  const exact = all.filter((p) => plainName(p.name) === plain);
  if (exact.length > 0) return best(exact);
  const loose = all.filter((p) => looseName(name).length > 2 && names(p).some((n) => looseName(n) === looseName(name)));
  if (loose.length > 0) return best(loose);
  // "Hillcrest library" is the library at Hillcrest, and "the boat shed" the one saved as the Hillcrest boat shed.
  const ofHome = all.filter((p) => placeAncestors(p, [...all]).some((home) =>
    names(p).some((n) => looseName(n) === less(name, home) || less(n, home) === looseName(name))));
  if (ofHome.length > 0) return best(ofHome);

  const isTheirs = !!said.of && !said.words && (isHomeKind(said.kind) || !said.kind);
  if (isTheirs || (plain === 'home' && !said.of)) {
    const home = theirPlace(said.of || 'you', all, people, (p) => isHome(p) && (!said.kind || kindsAgree(kindOf(p), said.kind)));
    if (home) return home;
  }
  const called = /^\s*the\s/i.test(name);
  const alike = all.filter((p) => names(p).map(readName).some((its) => {
    if (its.kind === 'room' || !(its.words || its.of) || !sameOwner(its.of, said.of, people)) return false;
    const kind = its.kind || kindFrom(p.tagline || p.summary);
    // "Fenn's sweet shop" is Fenn's, when that is a shop.
    if (looseName(its.words) !== looseName(said.words)) {
      return !its.kind && isVenueKind(kind) && kind === said.kind && (!its.words || said.words.startsWith(`${its.words} `));
    }
    // A village called Skerry is Skerry village, but Mill Lane is not Mill Street. "The Hook" is the Hook Tavern, but Saltmere is no inn.
    if (isOpenKind(said.kind)) return said.kind === 'area' && !its.kind && kind === 'area';
    if (!said.kind) return isVenueKind(its.kind) && (called || !!said.of);
    return kind ? kindsAgree(kind, said.kind) : isVenueKind(said.kind) && !holds(p, all);
  }));
  if (alike.length > 0) return alike.every((p) => kindsAgree(kindOf(p), kindOf(alike[0]))) ? best(alike) : undefined;

  // "The café at the harbour", "The Hook, Mill Street": what it is, and what it is in.
  const [, first, rest] = /^(.+?)(?:\s*[,(]\s*|\s+(?:at|in|on|by|near)\s+)(.+?)\)?$/i.exec(name.trim()) ?? [];
  if (!first || readName(first).kind === 'room') return undefined;
  const hit = samePlace(first, all, { ...around, inside: rest });
  const where = samePlace(rest, all, { people });
  return hit && (!where || placeAncestors(hit, [...all]).includes(where) || hit.nearIds?.includes(where.id)) ? hit : undefined;
}

/**
 * The same, when it is known to be one of the saved places. So the bare word will do: "the bar" for
 * the only one there is, "Hillcrest" for the school.
 */
export function placeMeant(name: string, all: readonly Location[], around: Around = {}): Location | undefined {
  const hit = samePlace(name, all, around);
  if (hit) return hit;
  const said = readName(name);
  const others = all.filter((p) => p.id !== around.here?.id && !isRoomName(p.name));
  if (said.kind === 'room' || said.of) return undefined;
  if (!said.words) return said.kind === 'home' ? undefined : only(others.filter((p) => kindOf(p) === said.kind));
  const words = plainName(name).split(' ');
  const having = others.filter((p) => {
    const its = new Set(names(p).flatMap((n) => plainName(n).split(' ')));
    return words.every((w) => its.has(w));
  });
  // The school, and not the boathouse in it that has its name.
  return only(having) ?? only(having.filter((p) => !placeAncestors(p, [...all]).some((a) => having.includes(a))));
}

// ---------- where a new one belongs ----------

/** What lies around a building: the street or the town it stands in. */
function outside(here: Location | undefined, all: readonly Location[]): string | null {
  if (here) {
    const stands = standsAs(here, all);
    return parentOf(stands, all)?.id ?? (holds(stands, all) ? stands.id : null);
  }
  // One town that everything is in holds the new place too.
  const top = only(all.filter((p) => !parentOf(p, all)));
  return top && holds(top, all) ? top.id : null;
}

export interface NewPlace {
  name: string;
  parentId: string | null;
  /** The home of a new room, when nobody has saved that yet. It is made first, and the room goes in it. */
  home?: { name: string; parentId: string | null; residentIds: string[] };
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Where a place nobody has saved goes: a room into its home, anything else out of the building you left. */
export function planNewPlace(name: string, all: readonly Location[], around: Around = {}): NewPlace {
  const people = around.people ?? [];
  const said = readName(name);
  const within = around.inside ? placeMeant(around.inside, all.filter((p) => p.id !== around.here?.id || !isRoomName(p.name)), { people }) : undefined;
  const open = underRoof({ name, summary: '', tagline: '', features: '' }) === false;
  if (said.kind !== 'room') {
    // A market is not in the room somebody left.
    const fits = within && !(open && underRoof(within));
    return { name: capital(name), parentId: fits ? within.id : outside(around.here, all) };
  }
  const office = roomKey(said.words) === 'office';
  const at = buildingAt(around.here, all);
  // Whoever leaves home for the office is not going to a room of the house.
  const building = (within && (buildingAt(within, all) ?? within))
    ?? (said.of ? buildingNamed(said.of, all, around, office) : around.inside || (office && at && isHome(at)) ? undefined : at);
  const room = capital(said.words);
  if (building) {
    const lives = sameOwner(said.of, readName(building.name).of, people) || building.residentIds?.some((id) => whose(said.of, people).includes(id));
    const plain = !said.of || (lives && !(isOwnRoom(said.words) && isShared(building, people)));
    return { name: plain ? room : capital(name), parentId: building.id };
  }
  const owners = whose(readName(around.inside ?? '').of || said.of, people);
  const theirs = owners.length === 1 ? people.find((c) => c.id === owners[0]) : undefined;
  const home = around.inside?.trim() || (theirs && !office ? `${givenName(theirs.name)}’s home` : '');
  if (home) return { name: room, parentId: null, home: { name: capital(home), parentId: outside(around.here, all), residentIds: owners } };
  return { name: capital(name), parentId: office ? outside(around.here, all) : around.here?.id ?? outside(undefined, all) };
}

/** Where the pass after a reply says the scene went. */
export interface MovedTo {
  /** One of the saved places. */
  place?: string;
  newPlace?: string;
  /** What it is in: the home of a room, the street of a shop. */
  inside?: string;
}

/** "Blue Door Café storeroom": the storeroom, in the saved Blue Door Café. */
function roomIn(name: string, all: readonly Location[]): { room: string; inside: string } | undefined {
  const plain = plainName(name);
  for (const place of all) {
    const own = names(place).map(plainName).find((n) => plain.startsWith(`${n} `) && isRoomName(plain.slice(n.length)));
    if (own && !isRoomName(own)) return { room: plain.slice(own.length + 1), inside: place.name };
  }
  return undefined;
}

/** The scene's next place: a saved one, or a new one and where that belongs. Null when it did not move. */
export function planSceneMove(
  moved: MovedTo | null | undefined, here: Location | undefined, all: readonly Location[], people: readonly Person[] = [],
  /** What the chapter calls its place, for one that was never saved. */
  called = ''
): { kind: 'saved'; place: Location } | ({ kind: 'new' } & NewPlace) | null {
  const [place, newPlace, within] = [moved?.place, moved?.newPlace, moved?.inside].map((text) => {
    const clean = (text ?? '').trim().replace(/[.]+$/, '');
    return /^(?:none|null|same|unchanged)$/i.test(clean) ? '' : clean;
  });
  if (!here && called.trim() && [place, newPlace].some((name) => plainName(name) === plainName(called))) return null;
  const go = (to: Location) => (to.id === here?.id ? null : { kind: 'saved' as const, place: to });
  const saved = place ? placeMeant(place, all, { here, people, inside: within }) : undefined;
  if (saved && !newPlace) return go(saved);

  const part = roomIn(newPlace || place, all);
  const name = part?.room ?? (newPlace || place);
  const said = readName(name);
  const isRoom = said.kind === 'room';
  // A room is in a building, whatever town that is said to be in, and a house is not in another or in the one left behind.
  const inside = [part?.inside, within, saved?.name].find((n) => {
    const at = n ? placeMeant(n, all, { people }) : undefined;
    return !!n && (!at || (isRoom ? !!buildingAt(at, all) : !buildingAt(at, all) || (n === within && at.id !== here?.id)));
  });
  const around = { here, people, inside };
  const same = samePlace(name, all, around) ?? (saved && placeMeant(name, [saved], { people }));
  if (same) return go(same);
  // Both named: the town, and what is new in it. With a building it is that one in other words, unless they say it is another.
  if (saved && !isRoom && saved.id !== here?.id && buildingAt(saved, all)) {
    const other = (said.of && !theirs(saved, said.of, people)) || (said.kind && !kindsAgree(said.kind, kindOf(saved)));
    if (!other) return go(saved);
  }
  return name && name.length <= 60 ? { kind: 'new', ...planNewPlace(name, all, around) } : null;
}

// ---------- telling the model ----------

/** Every saved place as a list, rooms under their home, with who belongs there. The nearest when there are too many. */
export function placeOutline(all: readonly Location[], people: readonly Person[], here?: Location, limit = 60): string {
  const named = all.filter((p) => p.name.trim());
  const near = named.length <= limit ? named : [...(here ? [here] : []), ...placesAround(here, named, limit)];
  const shown = new Set(near.flatMap((p) => [p.id, ...placeAncestors(p, named).map((a) => a.id)]));
  const who = new Map(people.map((c) => [c.id, c.name.trim()]));
  const rows = placeTree(named.filter((p) => shown.has(p.id))).map(({ place, depth }) => {
    const belong = (place.residentIds ?? []).map((id) => who.get(id)).filter(Boolean).slice(0, 5).join(', ');
    const also = names(place).slice(1, 4).join(', ');
    const more = [belong, also && `also called ${also}`].filter(Boolean).join('; ');
    return `${'  '.repeat(depth)}- ${place.name.trim()}${more ? ` (${more})` : ''}`;
  });
  const left = named.length - shown.size;
  return [...rows, ...(left > 0 ? [`(and ${left} more, further off)`] : [])].join('\n');
}
