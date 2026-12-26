/**
 * The things that matter in a story: a wand, a letter, a key. Each is kept with whoever has it or
 * where it lies (Character.inventory, Location.items), so a rewind, a backup and a deleted world
 * cover them without anything of their own.
 *
 * What the pass after a reply says is how things stand, never a change to add up: the same page
 * read twice leaves them as they were.
 */
import { findPerson } from './ai/nameMatch';
import { db, guardStorage, uid } from './db';
import { activeMechanics } from './mechanics';
import { samePlace } from './samePlace';
import type { Character, InventoryItem, Location, World } from './types';
import { wordsIn } from './words';

/** Most one person or place keeps. */
export const THINGS_CAP = 24;
const NAME_MAX = 60;
const NOTE_MAX = 160;
const SPOT_MAX = 60;

const flat = (text: unknown) => (typeof text === 'string' || typeof text === 'number' ? String(text) : '').replace(/\s+/g, ' ').trim();
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const count = (n: unknown): number | undefined => {
  const v = Math.round(Number(n));
  return n != null && Number.isFinite(v) && v >= 1 ? Math.min(99, v) : undefined;
};

type HasThings = Pick<Character, 'id' | 'name' | 'isPlayer' | 'aliases' | 'inventory'>;
type Spot = Pick<Location, 'id' | 'name' | 'items'>;

/** Whether the story keeps track of who has what. Until somebody says, it does once there is something to track. */
export function keepsThings(
  world: Pick<World, 'things' | 'mechanics'>, people: ReadonlyArray<Pick<Character, 'inventory'>>, places: ReadonlyArray<Pick<Location, 'items'>>
): boolean {
  return world.things ?? (!!activeMechanics(world) || people.some((c) => !!c.inventory?.length) || places.some((p) => !!p.items?.length));
}

// ---------- names ----------

/** The words that say which thing it is: "the silver coins" is "silver coin". */
const nameWords = (name: string): string[] =>
  wordsIn(flat(name).replace(/^(?:an?|the|some|his|her|their|my|your|our|its|this|that|these|those)\s+/i, ''));
const thingKey = (name: string) => nameWords(name).join(' ');
/** "The wand" is the ash wand, when that is the only one there. */
const couldBe = (said: string[], full: string[]) => said.length > 0 && said.at(-1) === full.at(-1) && said.every((w) => full.includes(w));

// ---------- telling the writer ----------

/** "ash wand (twelve inches, stubborn), silver coin ×3". What each is goes first when it runs long. */
export function thingsLine(items: readonly InventoryItem[] | undefined, max = 400): string {
  const rows = (items ?? []).filter((i) => i.name.trim());
  const named = rows.map((i) => `${i.name.trim()}${i.qty > 1 ? ` ×${i.qty}` : ''}`);
  let left = max - named.join(', ').length;
  return rows.map((i, n) => {
    const about = [i.spot?.trim(), i.note?.trim()].filter(Boolean).join('; ');
    if (!about || (left -= about.length + 3) < 0) return named[n];
    return `${named[n]} (${about})`;
  }).join(', ');
}

/** Where a thing is, for a line about it: "Ada", "the lighthouse, under the stair". */
export interface Whereabouts { item: InventoryItem; with?: string; at?: string }

export function everyThing(people: readonly HasThings[], places: readonly Spot[]): Array<Whereabouts & { holderId: string }> {
  return [
    ...people.flatMap((c) => (c.inventory ?? []).map((item) => ({ item, holderId: c.id, with: c.name.trim() || (c.isPlayer ? 'you' : 'someone') }))),
    ...places.flatMap((p) => (p.items ?? []).map((item) => ({ item, holderId: p.id, at: p.name.trim() || 'a place' })))
  ];
}

/**
 * What a fresh take puts others in place of: what the AI wrote that nobody has come across. What
 * the player carries they have seen, once the story has begun.
 */
export function makesWay(t: { item: InventoryItem; holderId: string }, playerId: string | undefined, begun: boolean): boolean {
  return t.item.by === 'ai' && !(begun && t.holderId === playerId);
}

export const whereItIs = (w: Whereabouts) => (w.with ? (w.with === 'you' ? 'you have it' : `${w.with} has it`) : [`at ${w.at}`, w.item.spot?.trim()].filter(Boolean).join(', '));

/** "Ada's wand": whose, and what. */
const OWNED = /^([\p{L}\s-]{1,40})['’]s?\s+(\S.*)$/u;

/** Every thing under a name no other has: "Ada’s wand", where Rowan has one too. */
export function thingsByName(people: readonly HasThings[], places: readonly Spot[]): Array<Whereabouts & { holderId: string; called: string }> {
  const all = everyThing(people, places).filter((w) => w.item.name.trim());
  return all.map((w) => {
    const name = w.item.name.trim();
    const twin = all.some((x) => x !== w && thingKey(x.item.name) === thingKey(name));
    return { ...w, called: !twin ? name : w.with === 'you' ? `your ${name}` : `${w.with ?? w.at}’s ${name}` };
  });
}

/** The thing somebody means by a name from that list, or by its own where only one is called that. */
export function thingCalled<T extends Whereabouts & { called: string }>(all: readonly T[], name: string): T | undefined {
  const key = thingKey(name);
  if (!key) return undefined;
  const named = (said: string) => all.filter((w) => thingKey(w.item.name) === thingKey(said));
  const found = all.find((w) => thingKey(w.called) === key) ?? (named(name).length === 1 ? named(name)[0] : undefined);
  if (found) return found;
  // "Ben's pen", of Ben Hollis.
  const [, owner = '', rest = ''] = OWNED.exec(flat(name)) ?? [];
  return findPerson(named(rest).map((thing) => ({ name: thing.with ?? thing.at ?? '', thing })), owner)?.thing;
}

/** Things a text names that are not here: somebody elsewhere has them, or they were left somewhere. */
export function thingsElsewhere(text: string, people: readonly HasThings[], places: readonly Spot[], hereIds: ReadonlySet<string>, limit = 3): string[] {
  const said = new Set(wordsIn(text));
  return everyThing(people, places)
    .filter((w) => !hereIds.has(w.holderId))
    .filter((w) => { const words = nameWords(w.item.name); return words.length > 0 && words.every((x) => said.has(x)); })
    .slice(0, limit)
    .map((w) => `${w.item.name.trim()}${w.item.note?.trim() ? ` (${clip(w.item.note.trim(), 90)})` : ''}: ${whereItIs(w)}`);
}

/** Every thing that matters and where it is, for planning ahead. */
export function thingsBrief(people: readonly HasThings[], places: readonly Spot[], limit = 14): string {
  return everyThing(people, places).slice(0, limit)
    .map((w) => `- ${w.item.name.trim()}${w.item.note?.trim() ? ` (${clip(w.item.note.trim(), 90)})` : ''}: ${whereItIs(w)}`).join('\n');
}

// ---------- what the story did with them ----------

/** One row of the pass after a reply: a thing, and who has it or where it lies now. */
export interface ThingRow { name?: string; where?: string; note?: string; qty?: number }

export interface ThingsAround {
  people: readonly Character[];
  places: readonly Location[];
  /** Everyone of the cast in the scene, the player too. */
  here: ReadonlySet<string>;
  /** Where the beats happened. */
  place?: Location;
  /** People with no card to keep a thing on. It stays where they are found, with their name on it. */
  walkOns?: ReadonlyArray<{ name: string; placeId?: string | null }>;
}

const GONE = /^(?:it(?:'s| is) )?(?:gone|used up|destroyed|lost|spent|eaten|drunk|burn(?:ed|t)|nobody|no one|none|nowhere)\b/i;

/** Where a row says a thing is: with somebody, at a place, or gone. Null when it can't be told. */
export function whereNow(text: unknown, around: ThingsAround): { id: string; spot?: string; /** Only "here": in the scene, whoever holds it. */ about?: boolean } | 'gone' | null {
  const said = flat(text).replace(/[.]+$/, '');
  const { people, place, places } = around;
  if (!said) return null;
  if (GONE.test(said)) return 'gone';
  const here = /^(?:(?:left|still|lying) )?(?:here|this place)\b[\s,:;(–—-]*(.*?)\)?$/i.exec(said);
  if (here) return place ? { id: place.id, spot: here[1], about: !here[1] } : null;
  const player = people.find((c) => c.isPlayer);
  if (player && /^(?:you|me|(?:the )?player)$/i.test(said)) return { id: player.id };
  const [first, ...rest] = said.split(/\s*[,:;(–—]\s*/);
  const owner = said.replace(/['’]s\b.*$/, '');
  const person = findPerson(people, said) ?? findPerson(people, first) ?? findPerson(people, owner);
  if (person) return { id: person.id };
  const walkOn = findPerson(around.walkOns ?? [], first) ?? findPerson(around.walkOns ?? [], owner);
  if (walkOn) {
    const at = place ?? places.find((p) => p.id === walkOn.placeId);
    return at ? { id: at.id, spot: `with ${walkOn.name.trim()}` } : 'gone';
  }
  const at = samePlace(first, places, { here: place, people });
  if (at) return { id: at.id, spot: rest.join(', ').replace(/\)$/, '') };
  return place ? { id: place.id, spot: said } : null;
}

/** What is known of a thing, with what the story now adds. Said twice, it is kept once. */
function noted(old: string | undefined, added: string): string | undefined {
  const was = old?.trim() ?? '';
  if (!added) return was || undefined;
  if (!was) return clip(added, NOTE_MAX);
  const known = new Set(wordsIn(was));
  if (wordsIn(added).filter((w) => w.length > 2 && !known.has(w)).length < 2) return was;
  const more = clip(added, NOTE_MAX / 2);
  return `${clip(was, NOTE_MAX - more.length - 2)}; ${more}`;
}

/** Room for one more: what nobody described goes first, oldest first. */
export function withinCap(items: InventoryItem[]): InventoryItem[] {
  if (items.length <= THINGS_CAP) return items;
  const spare = items.slice(0, -1).find((i) => !i.note?.trim()) ?? items[0];
  return withinCap(items.filter((i) => i !== spare));
}

/**
 * The lists that change, by whose they are, after what a pass said. Null when none does. A name that
 * could be two things there says nothing: better a thing left where it was than the wrong one moved.
 */
export function settleThings(rows: readonly ThingRow[] | undefined, around: ThingsAround, makeId: () => string = uid): Map<string, InventoryItem[]> | null {
  const lists = thingLists(around.people, around.places);
  const before = new Map(lists);
  const put = (id: string, items: InventoryItem[]) => lists.set(id, items);
  const nameOf = (id: string) => around.people.find((c) => c.id === id)?.name.trim().split(/\s+/)[0] ?? '';

  const find = (name: string, to: string | undefined): { id: string; item: InventoryItem } | 'unsure' | undefined => {
    const all = [...lists].flatMap(([id, items]) => items.map((item) => ({ id, item })));
    const near = all.filter(({ id }) => around.here.has(id) || id === around.place?.id || id === to);
    const key = thingKey(name);
    const said = nameWords(name);
    const pick = (hits: typeof all) => (hits.length > 1 ? hits.find((h) => h.id === to) ?? 'unsure' : hits[0]);
    const same = near.filter(({ item }) => thingKey(item.name) === key);
    if (same.length > 0) return pick(same);
    // "Ada's wand", where Rowan has one too.
    const [, owner = '', rest = ''] = OWNED.exec(name) ?? [];
    const theirs = findPerson(around.people, owner)?.id;
    const own = theirs ? near.filter(({ id, item }) => id === theirs && couldBe(nameWords(rest), nameWords(item.name))) : [];
    if (own.length > 0) return pick(own);
    const loose = near.filter(({ item }) => couldBe(said, nameWords(item.name)));
    if (loose.length > 0) return pick(loose);
    // Far away, only a name nothing else would have: a letter is not the letter left at home.
    return said.length > 1 ? pick(all.filter(({ item }) => thingKey(item.name) === key)) : undefined;
  };

  for (const row of (rows ?? []).slice(0, 12)) {
    const name = clip(flat(row.name).replace(/^(?:an?|the|some) /i, ''), NAME_MAX);
    const said = name ? whereNow(row.where, around) : null;
    if (!said) continue;
    const found = find(name, said === 'gone' ? undefined : said.id);
    if (found === 'unsure') continue;
    // "Here" of something in somebody's hands: it is in the scene, not put down.
    const to = said !== 'gone' && said.about && found && around.here.has(found.id) ? { id: found.id } : said;
    const qty = count(row.qty);
    if (to === 'gone') {
      if (!found) continue;
      const left = qty ? found.item.qty - qty : 0;
      put(found.id, lists.get(found.id)!.flatMap((i) => (i !== found.item ? [i] : left > 0 ? [{ ...i, qty: left }] : [])));
      continue;
    }
    const spot = clip(flat(to.spot), SPOT_MAX);
    const there = lists.get(to.id) ?? [];
    const added = clip(flat(row.note), NOTE_MAX);
    if (!found) {
      put(to.id, withinCap([...there, { id: makeId(), name, ...(added ? { note: added } : {}), qty: qty ?? 1, ...(spot ? { spot } : {}) }]));
      continue;
    }
    const { spot: oldSpot, note: oldNote, by: _by, ...kept } = found.item;
    const note = noted(oldNote, added);
    const now = (at: string): InventoryItem => ({ ...kept, ...(note ? { note } : {}), ...(at ? { spot: at } : {}) });
    if (found.id === to.id) {
      put(to.id, there.map((i) => (i === found.item ? { ...now(spot || (oldSpot ?? '')), qty: qty ?? i.qty } : i)));
      continue;
    }
    const twin = there.find((i) => thingKey(i.name) === thingKey(found.item.name));
    const pile = twin && (twin.qty > 1 || found.item.qty > 1 || (qty ?? 1) > 1) ? twin : undefined;
    const has = pile ? qty ?? pile.qty + found.item.qty : qty ?? found.item.qty;
    const left = found.item.qty - (has - (pile?.qty ?? 0));
    const from = lists.get(found.id)!;
    put(found.id, from.flatMap((i) => (i !== found.item ? [i] : left > 0 ? [{ ...i, qty: Math.min(i.qty, left) }] : [])));
    if (pile) {
      put(to.id, there.map((i) => (i === pile ? { ...i, qty: has } : i)));
    } else {
      const whose = twin && nameOf(found.id);
      put(to.id, withinCap([...there, { ...now(spot), qty: has, ...(left > 0 ? { id: makeId() } : {}), ...(whose ? { name: `${whose}’s ${found.item.name}` } : {}) }]));
    }
  }

  const changed = [...lists].filter(([id, items]) => JSON.stringify(items) !== JSON.stringify(before.get(id)));
  return changed.length > 0 ? new Map(changed) : null;
}

// ---------- saving ----------

const both = () => [db.characters, db.locations];

async function save(lists: Map<string, InventoryItem[]>, people: ReadonlySet<string>): Promise<void> {
  const updatedAt = Date.now();
  for (const [id, items] of lists) {
    if (people.has(id)) await db.characters.update(id, { inventory: items, updatedAt });
    else await db.locations.update(id, { items, updatedAt });
  }
}

/** Save what a pass said. It goes by what is stored now: the author may have moved something meanwhile. */
export async function saveThings(
  worldId: string, rows: readonly ThingRow[] | undefined, around: Omit<ThingsAround, 'people' | 'places' | 'place'> & { placeId?: string }
): Promise<boolean> {
  if (!rows?.length) return false;
  return guardStorage(() => db.transaction('rw', both(), async () => {
    const [people, places] = await Promise.all([
      db.characters.where('worldId').equals(worldId).toArray(), db.locations.where('worldId').equals(worldId).toArray()
    ]);
    const next = settleThings(rows, { ...around, people, places, place: places.find((p) => p.id === around.placeId) });
    if (next) await save(next, new Set(people.map((c) => c.id)));
    return !!next;
  }));
}

/** Have the story keep track of things, or stop. */
export async function keepThings(worldId: string, on: boolean): Promise<void> {
  await guardStorage(() => db.worlds.update(worldId, { things: on, updatedAt: Date.now() }));
}

/** The author puts a thing with somebody or somewhere. */
export async function addThing(worldId: string, holderId: string, name: string): Promise<InventoryItem | null> {
  const item: InventoryItem = { id: uid(), name: clip(flat(name), NAME_MAX), qty: 1 };
  if (!item.name) return null;
  return guardStorage(() => db.transaction('rw', [db.worlds, ...both()], async () => {
    const [person, place, world] = await Promise.all([db.characters.get(holderId), db.locations.get(holderId), db.worlds.get(worldId)]);
    if (!person && !place) return null;
    await save(new Map([[holderId, withinCap([...(person?.inventory ?? place?.items ?? []), item])]]), new Set(person ? [holderId] : []));
    if (world && !world.things) await db.worlds.update(worldId, { things: true, updatedAt: Date.now() });
    return item;
  }));
}

/**
 * Things the AI thought up, each with its person or place. `anew` lets go of those it thought up
 * before that nobody has touched. Gives back what was added.
 */
export async function addDrafted(
  worldId: string, drafts: ReadonlyArray<{ holderId: string; thing: Omit<InventoryItem, 'id' | 'by'> }>,
  /** A fresh take: which of those there make way for it. */
  goes: (item: InventoryItem, holderId: string) => boolean = () => false
): Promise<InventoryItem[]> {
  return guardStorage(() => db.transaction('rw', [db.worlds, ...both()], async () => {
    const people = await db.characters.where('worldId').equals(worldId).toArray();
    const places = await db.locations.where('worldId').equals(worldId).toArray();
    const lists = thingLists(people, places);
    const before = new Map(lists);
    const added: InventoryItem[] = [];
    for (const { holderId, thing } of drafts) {
      const list = lists.get(holderId)?.filter((i) => added.includes(i) || !goes(i, holderId));
      if (!list || list.length >= THINGS_CAP || list.some((i) => thingKey(i.name) === thingKey(thing.name))) continue;
      const item: InventoryItem = { ...thing, id: uid(), by: 'ai' };
      added.push(item);
      lists.set(holderId, [...list, item]);
    }
    if (added.length === 0) return added;
    for (const [id, items] of lists) lists.set(id, items.filter((i) => added.includes(i) || !goes(i, id)));
    await save(new Map([...lists].filter(([id, items]) => items.length !== before.get(id)!.length || items.some((i) => added.includes(i)))), new Set(people.map((c) => c.id)));
    await db.worlds.update(worldId, { things: true, updatedAt: Date.now() });
    return added;
  }));
}

/** What each person and place keeps, by whose it is. */
export const thingLists = (people: ReadonlyArray<Pick<Character, 'id' | 'inventory'>>, places: ReadonlyArray<Pick<Location, 'id' | 'items'>>): Map<string, InventoryItem[]> =>
  new Map([...people.map((c) => [c.id, c.inventory ?? []] as const), ...places.map((p) => [p.id, p.items ?? []] as const)]);

/**
 * The lists the author's change to one thing leaves different: what it is, who has it now (`to`),
 * or null for gone. From then on it is theirs. A thing that moves leaves its spot behind, unless
 * the change says where it lies now.
 */
export function thingChanged(lists: ReadonlyMap<string, InventoryItem[]>, id: string, edit: Partial<InventoryItem> | null, to?: string): Map<string, InventoryItem[]> {
  const changed = new Map<string, InventoryItem[]>();
  const [holderId, items] = [...lists].find(([, list]) => list.some((i) => i.id === id)) ?? [];
  // Handed to somebody who is not there by now, it stays where it is.
  if (!holderId || !items || (edit && to && !lists.has(to))) return changed;
  const { by: _by, ...old } = items.find((i) => i.id === id)!;
  if (edit && (!to || to === holderId)) return changed.set(holderId, items.map((i) => (i.id === id ? { ...old, ...edit, id } : i)));
  changed.set(holderId, items.filter((i) => i.id !== id));
  const { spot: _spot, ...moved } = old;
  if (edit && to) changed.set(to, withinCap([...lists.get(to)!, { ...moved, ...edit, id }]));
  return changed;
}

/** The author's change to one thing (see thingChanged). */
export async function changeThing(worldId: string, id: string, edit: Partial<InventoryItem> | null, to?: string): Promise<void> {
  await guardStorage(() => db.transaction('rw', both(), async () => {
    const people = await db.characters.where('worldId').equals(worldId).toArray();
    const places = await db.locations.where('worldId').equals(worldId).toArray();
    await save(thingChanged(thingLists(people, places), id, edit, to), new Set(people.map((c) => c.id)));
  }));
}
