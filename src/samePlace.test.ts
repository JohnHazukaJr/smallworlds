import { describe, expect, it } from 'vitest';
import { isRoomName, kindFrom, otherNames, readName, roomKey } from './placeNames';
import { buildingAt, placeMeant, placeOutline, planNewPlace, planSceneMove, roomOf, roomsByHome, samePlace, standsAs } from './samePlace';
import type { Location } from './types';
import { emptyCharacter, emptyLocation } from './worldOps';

const place = (id: string, name: string, patch: Partial<Location> = {}): Location =>
  emptyLocation('w', { id, name, hue: 10, createdAt: 1, ...patch });
const person = (id: string, name: string, isPlayer = false) => emptyCharacter('w', { id, name, isPlayer });

const people = [person('rowan', 'Rowan Hale', true), person('ada', 'Ada Vane'), person('ben', 'Ben Okafor'), person('mrs', 'Ingrid Vane')];
const town = place('town', 'Saltmere', { summary: 'A fog harbour where every debt is written down.' });
const harbour = place('harbour', 'Harbour', { parentId: 'town' });
const hook = place('hook', 'The Hook Tavern', { parentId: 'harbour' });
const flat = place('flat', 'Ada’s flat', { parentId: 'town', residentIds: ['ada'] });
const kitchen = place('kitchen', 'Kitchen', { parentId: 'flat' });
const bens = place('bens', 'Flat 4B', { parentId: 'town', residentIds: ['ben'], summary: 'Two rooms over the bakery.' });
const mill = place('mill', 'Mill Street', { parentId: 'town' });
const cafe = place('cafe', 'Blue Door Café', { parentId: 'mill' });
const all = [town, harbour, hook, flat, kitchen, bens, mill, cafe];

const same = (name: string, around: Parameters<typeof samePlace>[2] = {}) => samePlace(name, all, { people, ...around })?.id;
const meant = (name: string, around: Parameters<typeof samePlace>[2] = {}) => placeMeant(name, all, { people, ...around })?.id;

describe('what a name says', () => {
  it('knows a room from a place that only has the word in it', () => {
    for (const name of ['Kitchen', 'the back room', 'Upstairs bathroom', 'Room 12', 'Second-floor landing', 'Kids’ bedroom', 'Lounge', 'Classroom']) {
      expect([name, isRoomName(name)]).toEqual([name, true]);
    }
    for (const name of ['The Long Room', 'Town Hall', 'The Mushroom', 'Taproom', 'Rooftop Bar', 'Mill Street', 'Store', 'Ada’s flat', '']) {
      expect([name, isRoomName(name)]).toEqual([name, false]);
    }
  });

  it('takes a name apart into whose it is and what it is', () => {
    expect(readName('Ada’s kitchen')).toEqual({ of: 'ada', words: 'kitchen', kind: 'room' });
    expect(readName('the kitchen at the Hook')).toEqual({ of: 'hook', words: 'kitchen', kind: 'room' });
    expect(readName('Kitchen (Ada’s house)')).toEqual({ of: 'ada\'s house', words: 'kitchen', kind: 'room' });
    expect(readName('The Vanes’ house')).toEqual({ of: 'vanes', words: '', kind: 'house' });
    expect(readName('Your place')).toEqual({ of: 'you', words: '', kind: 'home' });
    expect(readName('Blue Door Café')).toEqual({ of: '', words: 'blue door', kind: 'food' });
  });

  it('knows what a few words about a place make it', () => {
    expect(kindFrom('A narrow house over the bakery.')).toBe('house');
    expect(kindFrom('Two rooms over the bakery.')).toBe('');
    expect(kindFrom('The place where the ferrymen drink, a bar with low beams.')).toBe('pub');
    expect(kindFrom('Home to forty gulls.')).toBe('');
  });

  it('has one name for a room that goes by several', () => {
    expect(new Set(['Lounge', 'Living room', 'the sitting room', 'Parlour'].map(roomKey)).size).toBe(1);
    expect(roomKey('Room')).toBe(roomKey('Bedroom'));
    expect(roomKey('Guest bedroom')).not.toBe(roomKey('Bedroom'));
  });
});

describe('the same place under another name', () => {
  it('finds it by its name, however it is written', () => {
    expect(same('the harbor')).toBe('harbour');
    expect(same('hook tavern')).toBe('hook');
    expect(same('The Blue Door Cafe')).toBe('cafe');
  });

  it('knows a flat is an apartment, and a bar a tavern', () => {
    expect(same('Ada’s apartment')).toBe('flat');
    expect(same('Ada Vane’s place')).toBe('flat');
    expect(same('Ada’s')).toBe('flat');
    expect(same('The Hook bar')).toBe('hook');
    expect(same('The Hook')).toBe('hook');
    expect(same('The Hook, Harbour')).toBe('hook');
  });

  it('finds a home by who lives there', () => {
    expect(same('Ben’s apartment')).toBe('bens');
    expect(same('Ben’s place')).toBe('bens');
    const own = place('own', 'The Old Mill House', { residentIds: ['rowan'] });
    expect(samePlace('home', [...all, own], { people })?.id).toBe('own');
    expect(samePlace('Your house', [...all, own], { people })?.id).toBe('own');
  });

  it('leaves two places two', () => {
    for (const name of ['Ada’s office', 'Ingrid’s flat', 'Ben’s house', 'Hook Street', 'Mill Lane', 'Mill', 'Red Door Café', 'home', 'The Fish Market', 'Saltmere Inn', 'Flat 5B']) {
      expect([name, same(name)]).toEqual([name, undefined]);
    }
  });

  it('finds a place that is there twice already, and makes no third', () => {
    const again = place('again', 'Ada’s apartment', { parentId: 'town' });
    const kitchens = [again, ...all, place('k2', 'The kitchen', { parentId: 'flat' })];
    expect(samePlace('Ada Vane’s place', kitchens, { people })?.id).toBe('flat');
    expect(samePlace('Ada’s', kitchens, { people })?.id).toBe('flat');
    expect(samePlace('Ada’s apt', kitchens, { people })?.id).toBe('flat');
    expect(['kitchen', 'k2']).toContain(samePlace('the kitchen', kitchens, { people, here: flat })?.id);
    const hooks = [...all, place('hook2', 'Hook Pub', { parentId: 'town' })];
    expect(['hook', 'hook2']).toContain(samePlace('The Hook', hooks, { people })?.id);
    // A bar and a café of one name are two places, and nobody has said which.
    expect(samePlace('The Hook', [...all, place('hook3', 'Hook Café', { parentId: 'town' })], { people })).toBeUndefined();
  });

  it('knows it by the other names on its card', () => {
    const [bar, home] = [{ ...hook, aliases: ['Old Tom’s'] }, { ...flat, aliases: ['The Nest'] }];
    const known = all.map((p) => (p.id === 'hook' ? bar : p.id === 'flat' ? home : p));
    expect(samePlace('old toms', known, { people })?.id).toBe('hook');
    expect(samePlace('the nest', known, { people })?.id).toBe('flat');
    expect(samePlace('Kitchen', known, { people, inside: 'The Nest' })?.id).toBe('kitchen');
    expect(placeOutline(known, people, hook)).toContain('- The Hook Tavern (also called Old Tom’s)');
    expect(placeOutline(known, people, hook)).toContain('- Ada’s flat (Ada Vane; also called The Nest)');
  });

  it('knows the places of a school by what everybody calls them', () => {
    const school = place('school', 'Hillcrest Academy of Music and Drama', { aliases: ['Hillcrest', 'the castle'], summary: 'A boarding school on a cliff.' });
    const grounds = [
      school, place('shed', 'Hillcrest boat shed', { parentId: 'school' }), place('library', 'Library', { parentId: 'school' }),
      place('hall', 'Great Hall', { parentId: 'school' }), place('three', 'Greenhouse Three', { parentId: 'school' }),
      place('skerry', 'Skerry', { summary: 'A small fishing village under the cliff.' }), place('fenns', 'Fenn’s', { parentId: 'skerry', summary: 'A sweet shop with a bell.' })
    ];
    const at = (name: string) => samePlace(name, grounds, { people, here: grounds[4] })?.id;
    expect(['Hillcrest', 'the castle', 'Hillcrest library', 'Hillcrest’s library', 'Hillcrest Great Hall', 'the boat shed', 'Greenhouse 3', 'Skerry village', 'Fenn’s sweet shop'].map(at))
      .toEqual(['school', 'school', 'library', 'library', 'hall', 'shed', 'three', 'skerry', 'fenns']);
    expect(['Skerry harbour', 'Skerry Inn', 'Greenhouse 4', 'Hillcrest chapel', 'Fenn’s bakery'].map(at)).toEqual([undefined, undefined, undefined, undefined, undefined]);
    // Known to be one of them, its first word will do, also when a place inside it has that name.
    const unnamed = grounds.map((p) => (p === school ? { ...school, aliases: [] } : p));
    expect(placeMeant('Hillcrest', unnamed, { people })?.id).toBe('school');
    expect(samePlace('Hillcrest', unnamed, { people })).toBeUndefined();
  });

  it('keeps the other names a card is given, unless they are somewhere else\'s or could be anywhere', () => {
    expect(otherNames(['the Castle', 'castle', 'Hillcrest', 'home', 'the kitchen', '', 'The Lamp'], 'Hillcrest Academy', ['The Lamp'])).toEqual(['the Castle', 'Hillcrest']);
    expect(otherNames(['the common room'], 'Hillcrest common room', [])).toEqual(['the common room']);
  });

  it('keeps the bedrooms of a shared home apart, and its kitchen one', () => {
    const house = place('house', 'Vane House', { parentId: 'town', residentIds: ['ben', 'mrs'] });
    const rooms = [town, house, place('b1', 'Ben’s bedroom', { parentId: 'house' }), place('hk', 'Kitchen', { parentId: 'house' })];
    const at = (name: string) => samePlace(name, rooms, { people, here: house })?.id;
    expect(at('Ben’s room')).toBe('b1');
    expect(at('the bedroom')).toBe('b1');
    expect(at('Ingrid’s bedroom')).toBeUndefined();
    expect(at('Ingrid’s kitchen')).toBe('hk');
    expect(planNewPlace('Ingrid’s bedroom', rooms, { people, here: house })).toEqual({ name: 'Ingrid’s bedroom', parentId: 'house' });
    expect(planNewPlace('Ingrid’s bathroom', rooms, { people, here: house })).toEqual({ name: 'Bathroom', parentId: 'house' });
  });

  it('takes the bare word only when it is said to be one of them', () => {
    expect(same('the bar')).toBeUndefined();
    expect(meant('the bar')).toBe('hook');
    expect(meant('the café')).toBe('cafe');
    expect(meant('Blue Door')).toBe('cafe');
    expect(meant('the bar', { here: hook })).toBeUndefined();
    expect(placeMeant('the bar', [...all, place('bar2', 'Dockside Bar')], { people })).toBeUndefined();
  });

  it('finds a room only in its own home', () => {
    expect(same('the kitchen', { here: flat })).toBe('kitchen');
    expect(same('Kitchen', { here: bens })).toBeUndefined();
    expect(same('Ada’s kitchen', { here: mill })).toBe('kitchen');
    expect(same('Kitchen', { here: bens, inside: 'Ada’s flat' })).toBe('kitchen');
    expect(same('Ben’s kitchen', { here: flat })).toBeUndefined();
    const two = [...all, place('k2', 'Kitchen', { parentId: 'bens' })];
    expect(samePlace('Kitchen', two, { here: bens })?.id).toBe('k2');
    expect(samePlace('Kitchen', two, { here: mill })).toBeUndefined();
  });

  it('takes a room whose home nobody has said for the one meant', () => {
    const lost = place('lost', 'Bathroom', { parentId: 'town' });
    expect(samePlace('the bathroom', [...all, lost], { people, here: flat })?.id).toBe('lost');
  });
});

describe('rooms', () => {
  const office = place('office', 'Harbour Office', { parentId: 'harbour' });
  const closet = place('closet', 'Closet', { parentId: 'bedroom' });
  const bedroom = place('bedroom', 'Bedroom', { parentId: 'flat' });
  const rooms = [...all, office, bedroom, closet];

  it('belong to a home or building, and an office on a quay stands on its own', () => {
    expect(roomOf(kitchen, rooms)?.id).toBe('flat');
    expect(roomOf(office, rooms)).toBeUndefined();
    expect(roomOf(flat, rooms)).toBeUndefined();
    expect(standsAs(closet, rooms).id).toBe('flat');
    expect(standsAs(hook, rooms).id).toBe('hook');
    expect(buildingAt(closet, rooms)?.id).toBe('flat');
    expect(buildingAt(mill, rooms)).toBeUndefined();
  });

  it('are listed under their home, the ones inside another after it', () => {
    expect([...roomsByHome(rooms)].map(([home, list]) => [home, list.map((r) => r.id)])).toEqual([['flat', ['bedroom', 'closet', 'kitchen']]]);
  });

  it('are quick to tell apart, however many places a world has', () => {
    const many = Array.from({ length: 120 }, (_, i) => (i % 6
      ? place(`p${i}`, ['Kitchen', 'Bedroom', 'Hallway', 'Bathroom', 'Garden'][i % 5], { parentId: `p${i - (i % 6)}`, summary: 'A room with a view of the harbour and the street.' })
      : place(`p${i}`, `House ${i}`, { parentId: 'town', summary: 'A house.' })));
    const start = performance.now();
    expect(roomsByHome([town, ...many]).size).toBe(20);
    expect(performance.now() - start).toBeLessThan(150);
  });

  it('survives a loop in the tree', () => {
    const a = place('a', 'Kitchen', { parentId: 'b' });
    const b = place('b', 'Bedroom', { parentId: 'a' });
    expect(['a', 'b']).toContain(standsAs(a, [a, b]).id);
    expect(buildingAt(a, [a, b])).toBeUndefined();
  });
});

describe('where a new place belongs', () => {
  const put = (name: string, here?: Location, inside?: string) => planNewPlace(name, all, { here, people, inside });

  it('puts a room in the home it is said to be in, or the one the scene is in', () => {
    expect(put('Bathroom', flat)).toEqual({ name: 'Bathroom', parentId: 'flat' });
    expect(put('the hallway', kitchen)).toEqual({ name: 'Hallway', parentId: 'flat' });
    expect(put('Ada’s bedroom', mill)).toEqual({ name: 'Bedroom', parentId: 'flat' });
    expect(put('Back room', mill, 'The Hook Tavern')).toEqual({ name: 'Back room', parentId: 'hook' });
    expect(put('Bathroom', flat, 'Kitchen')).toEqual({ name: 'Bathroom', parentId: 'flat' });
  });

  it('puts anything else outside the building left behind', () => {
    expect(put('The Fish Market', hook)).toEqual({ name: 'The Fish Market', parentId: 'harbour' });
    expect(put('Fish market', kitchen)).toEqual({ name: 'Fish market', parentId: 'town' });
    expect(put('Fish market', kitchen, 'Ada’s flat')).toEqual({ name: 'Fish market', parentId: 'town' });
    expect(put('Pawn shop', flat, 'Mill Street')).toEqual({ name: 'Pawn shop', parentId: 'mill' });
    expect(put('Pawn shop', town)).toEqual({ name: 'Pawn shop', parentId: 'town' });
    expect(put('Pawn shop')).toEqual({ name: 'Pawn shop', parentId: 'town' });
  });

  it('makes a home that is not saved yet around its first room', () => {
    expect(put('Ingrid’s kitchen', mill)).toEqual({
      name: 'Kitchen', parentId: null, home: { name: 'Ingrid’s home', parentId: 'town', residentIds: ['mrs'] }
    });
    expect(put('Kitchen', mill, 'Ingrid’s house')).toEqual({
      name: 'Kitchen', parentId: null, home: { name: 'Ingrid’s house', parentId: 'town', residentIds: ['mrs'] }
    });
  });

  it('does not make the office a room of the house you left for it', () => {
    expect(put('Office', flat)).toEqual({ name: 'Office', parentId: 'town' });
    expect(put('Office', hook)).toEqual({ name: 'Office', parentId: 'hook' });
  });
});

describe('scene moves', () => {
  const move = (moved: Parameters<typeof planSceneMove>[0], here: Location = hook) => planSceneMove(moved, here, all, people);

  it('goes to the saved place, whatever it was called', () => {
    expect(move({ place: 'Mill Street' })).toEqual({ kind: 'saved', place: mill });
    expect(move({ newPlace: 'Ada’s apartment' })).toEqual({ kind: 'saved', place: flat });
    expect(move({ place: 'Kitchen', inside: 'Ada’s flat' })).toEqual({ kind: 'saved', place: kitchen });
    expect(move({ place: 'the café' })).toEqual({ kind: 'saved', place: cafe });
  });

  it('stays where the scene already is', () => {
    expect(move({ place: 'The Hook Tavern' })).toBeNull();
    expect(move({ newPlace: 'The Hook' })).toBeNull();
    expect(move({ place: 'none', newPlace: '' })).toBeNull();
    expect(move(null)).toBeNull();
    expect(move({ newPlace: 'x'.repeat(80) })).toBeNull();
  });

  it('makes a new place where it belongs', () => {
    expect(move({ newPlace: 'The Fish Market' })).toEqual({ kind: 'new', name: 'The Fish Market', parentId: 'harbour' });
    expect(move({ place: 'Cellar' })).toEqual({ kind: 'new', name: 'Cellar', parentId: 'hook' });
  });

  it('takes the new one when the place around it is named too', () => {
    expect(move({ place: 'Saltmere', newPlace: 'Fish market', inside: 'Harbour' })).toEqual({ kind: 'new', name: 'Fish market', parentId: 'harbour' });
    expect(move({ place: 'Mill Street', newPlace: 'Pawn shop' })).toEqual({ kind: 'new', name: 'Pawn shop', parentId: 'mill' });
    expect(move({ place: 'Saltmere', newPlace: 'Ingrid Vane’s house', inside: 'Saltmere' })).toEqual({ kind: 'new', name: 'Ingrid Vane’s house', parentId: 'town' });
    // Where the scene was is not what the shop is in, and a house is not in somebody else's flat.
    expect(move({ place: 'The Hook Tavern', newPlace: 'Pawn shop' })).toEqual({ kind: 'new', name: 'Pawn shop', parentId: 'harbour' });
    expect(move({ place: 'Ada’s flat', newPlace: 'Ingrid Vane’s house', inside: 'Mill Street' }, mill)).toEqual({ kind: 'new', name: 'Ingrid Vane’s house', parentId: 'mill' });
    expect(move({ place: 'Ada’s flat', newPlace: 'Ingrid’s place' }, mill)).toEqual({ kind: 'new', name: 'Ingrid’s place', parentId: 'town' });
  });

  it('takes the saved one when the other name is only what the story calls it', () => {
    expect(move({ place: 'The Hook Tavern', newPlace: 'the bar' }, mill)).toEqual({ kind: 'saved', place: hook });
    expect(move({ place: 'The Hook Tavern', newPlace: 'Smoky den of thieves' }, mill)).toEqual({ kind: 'saved', place: hook });
    expect(move({ place: 'Ada’s flat', newPlace: 'Ada Vane’s apartment', inside: 'Saltmere' })).toEqual({ kind: 'saved', place: flat });
  });

  it('puts a room in its building, whatever town that is in', () => {
    expect(move({ place: 'Blue Door Café', newPlace: 'Blue Door Café storeroom', inside: 'Mill Street' }, cafe)).toEqual({ kind: 'new', name: 'Storeroom', parentId: 'cafe' });
    expect(move({ newPlace: 'Bathroom', inside: 'Saltmere' }, kitchen)).toEqual({ kind: 'new', name: 'Bathroom', parentId: 'flat' });
    expect(move({ place: 'Ada’s flat', newPlace: 'Living room' }, kitchen)).toEqual({ kind: 'new', name: 'Living room', parentId: 'flat' });
    expect(move({ place: 'Ada’s flat kitchen' }, mill)).toEqual({ kind: 'saved', place: kitchen });
  });
});

describe('the list the model reads', () => {
  it('has rooms under their home, and who lives there', () => {
    expect(placeOutline(all, people, hook)).toBe([
      '- Saltmere', '  - Ada’s flat (Ada Vane)', '    - Kitchen', '  - Flat 4B (Ben Okafor)', '  - Harbour', '    - The Hook Tavern',
      '  - Mill Street', '    - Blue Door Café'
    ].join('\n'));
  });

  it('keeps the nearest ones and what they are in when there are too many', () => {
    const text = placeOutline(all, people, hook, 2);
    expect(text).toContain('    - The Hook Tavern');
    expect(text).toMatch(/\(and \d more, further off\)$/);
  });
});
