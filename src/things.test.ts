import { describe, expect, it } from 'vitest';
import {
  keepsThings, settleThings, thingCalled, thingChanged, THINGS_CAP, thingLists, thingsBrief, thingsByName, thingsElsewhere, thingsLine, type ThingRow, type ThingsAround
} from './things';
import type { InventoryItem } from './types';
import { emptyCharacter, emptyLocation } from './worldOps';

const thing = (id: string, name: string, over: Partial<InventoryItem> = {}): InventoryItem => ({ id, name, qty: 1, ...over });
const rowan = emptyCharacter('w', { id: 'you', name: 'Rowan Marsh', isPlayer: true, inventory: [thing('t1', 'ash wand', { note: 'twelve inches, stubborn' }), thing('t2', 'silver coin', { qty: 5 })] });
const ada = emptyCharacter('w', { id: 'ada', name: 'Ada Vane', inventory: [thing('t3', 'north key')] });
const mira = emptyCharacter('w', { id: 'mira', name: 'Mira Holt', inventory: [thing('t4', 'diary', { note: 'her brother’s' })] });
const hall = emptyLocation('w', { id: 'hall', name: 'Great Hall', items: [thing('t5', 'lantern')] });
const tower = emptyLocation('w', { id: 'tower', name: 'North Tower', items: [thing('t6', 'tin box', { spot: 'under the stair', note: 'dented' })] });
const around: ThingsAround = {
  people: [rowan, ada, mira], places: [hall, tower], here: new Set(['you', 'ada']), place: hall,
  walkOns: [{ name: 'Old Tom', placeId: 'tower' }]
};

/** What everybody and every place has once the rows are settled, as lines. */
function after(rows: ThingRow[], over: Partial<ThingsAround> = {}) {
  const all = { ...around, ...over };
  const next = settleThings(rows, all, () => 'new');
  const line = (id: string, items?: InventoryItem[]) => thingsLine(next?.get(id) ?? items);
  return {
    changed: next ? [...next.keys()].sort() : [],
    rowan: line('you', all.people[0].inventory), ada: line('ada', all.people[1].inventory), mira: line('mira', all.people[2]?.inventory),
    hall: line('hall', all.places[0].items), tower: line('tower', all.places[1]?.items)
  };
}

describe('what a pass says about things', () => {
  it('moves a thing from hand to hand, by whatever the page calls it', () => {
    const got = after([{ name: 'the wand', where: 'Ada' }]);
    expect(got.changed).toEqual(['ada', 'you']);
    expect(got.ada).toBe('north key, ash wand (twelve inches, stubborn)');
    expect(got.rowan).toBe('silver coin ×5');
  });

  it('leaves it at a place, with the spot, and takes it up again without', () => {
    expect(after([{ name: 'ash wand', where: 'Great Hall, on the high table' }]).hall).toBe('lantern, ash wand (on the high table; twelve inches, stubborn)');
    expect(after([{ name: 'ash wand', where: 'here, on the high table' }]).hall).toContain('on the high table');
    expect(after([{ name: 'tin box', where: 'Rowan' }]).rowan).toContain('tin box (dented)');
  });

  it('does not put down what is only said to be here', () => {
    expect(after([{ name: 'ash wand', where: 'here' }]).rowan).toContain('ash wand');
    expect(after([{ name: 'a silver bell', where: 'here' }]).hall).toBe('lantern, silver bell');
  });

  it('adds something new with what it is, and drops what is gone', () => {
    const got = after([{ name: 'a sealed letter', where: 'the player', note: 'from the governors' }, { name: 'Lantern', where: 'gone' }, { name: 'a map', where: 'gone' }]);
    expect(got.rowan).toContain('sealed letter (from the governors)');
    expect(got.hall).toBe('');
  });

  it('counts by how many somebody has now, so the same page read twice changes nothing', () => {
    const rows = [{ name: 'silver coins', where: 'Ada', qty: 2 }, { name: 'silver coins', where: 'Rowan', qty: 3 }];
    const got = after(rows);
    expect([got.rowan, got.ada]).toEqual(['ash wand (twelve inches, stubborn), silver coin ×3', 'north key, silver coin ×2']);
    const next = settleThings(rows, around, () => 'new')!;
    const once = { ...around, people: around.people.map((p) => ({ ...p, inventory: next.get(p.id) ?? p.inventory })) };
    expect(settleThings(rows, once, () => 'newer')?.get('you')?.find((i) => i.name === 'silver coin')?.qty ?? 3).toBe(3);
    expect(after([{ name: 'silver coin', where: 'Rowan', qty: 1 }]).rowan).toContain('silver coin');
    expect(after([{ name: 'silver coin', where: 'gone', qty: 2 }]).rowan).toContain('silver coin ×3');
  });

  it('leaves things be when a name could be two of them', () => {
    const wands = [{ ...rowan, inventory: [thing('a', 'wand')] }, { ...ada, inventory: [thing('b', 'wand')] }];
    expect(after([{ name: 'wand', where: 'Great Hall' }], { people: wands }).changed).toEqual([]);
    const got = after([{ name: 'Ada’s wand', where: 'Rowan' }], { people: wands });
    expect([got.rowan, got.ada]).toEqual(['wand, Ada’s wand', '']);
  });

  it('knows a thing from far off only by a name nothing else has', () => {
    expect(after([{ name: 'tin box', where: 'Ada' }]).tower).toBe('');
    // A diary turns up here: not Mira's, who is not here.
    const got = after([{ name: 'diary', where: 'Ada' }]);
    expect([got.ada, got.mira]).toEqual(['north key, diary', 'diary (her brother’s)']);
  });

  it('leaves it with whoever has no card, where they are', () => {
    expect(after([{ name: 'ash wand', where: 'Old Tom' }]).hall).toContain('ash wand (with Old Tom; twelve inches, stubborn)');
    expect(after([{ name: 'ash wand', where: 'the porter' }]).hall).toContain('ash wand (the porter; twelve inches, stubborn)');
  });

  it('adds what became of a thing to what it was, once', () => {
    const snapped = after([{ name: 'ash wand', where: 'Rowan', note: 'snapped in two' }]);
    expect(snapped.rowan).toContain('ash wand (twelve inches, stubborn; snapped in two)');
    expect(after([{ name: 'ash wand', where: 'Rowan', note: 'a stubborn wand, twelve inches' }]).rowan).toContain('ash wand (twelve inches, stubborn)');
  });

  it('makes room by letting go of what nobody described', () => {
    const full = { ...rowan, inventory: [thing('old', 'oak wand', { note: 'hers' }), ...Array.from({ length: THINGS_CAP - 1 }, (_, i) => thing(`p${i}`, `pebble ${i}`))] };
    const next = settleThings([{ name: 'sealed letter', where: 'Rowan' }], { ...around, people: [full] }, () => 'new')!.get('you')!;
    expect(next).toHaveLength(THINGS_CAP);
    expect([next[0].name, next[1].name, next.at(-1)!.name]).toEqual(['oak wand', 'pebble 1', 'sealed letter']);
  });

  it('is nothing when nothing changed', () => {
    expect(settleThings([], around)).toBeNull();
    expect(settleThings([{ name: 'x', where: '' }, { where: 'Ada' }], around)).toBeNull();
  });
});

describe('the author changes a thing', () => {
  const pens = { ...ada, inventory: [thing('p1', 'pen'), thing('k', 'north key')] };
  const all = thingsByName([rowan, pens, { ...mira, inventory: [thing('p2', 'pen')] }], [tower]);

  it('two of one name are told apart by whose they are', () => {
    expect(all.map((t) => t.called)).toEqual(['ash wand', 'silver coin', 'Ada Vane’s pen', 'north key', 'Mira Holt’s pen', 'tin box']);
    expect(thingCalled(all, "Mira's pen")?.item.id).toBe('p2');
    expect(thingCalled(all, 'Ada Vane’s pen')?.item.id).toBe('p1');
    expect(thingCalled(all, 'the north key')?.item.id).toBe('k');
    expect(thingCalled(all, 'pen')).toBeUndefined();
  });

  it('is theirs from then on, and moves without its old spot', () => {
    const lists = thingLists([rowan], [hall, { ...tower, items: [thing('t6', 'tin box', { spot: 'under the stair', by: 'ai' })] }]);
    expect(thingChanged(lists, 't6', { note: 'dented' })).toEqual(new Map([['tower', [thing('t6', 'tin box', { spot: 'under the stair', note: 'dented' })]]]));
    expect(thingChanged(lists, 't6', {}, 'hall').get('hall')?.at(-1)).toEqual(thing('t6', 'tin box'));
    expect(thingChanged(lists, 't6', { spot: 'by the door' }, 'hall').get('hall')?.at(-1)).toEqual(thing('t6', 'tin box', { spot: 'by the door' }));
    expect(thingChanged(lists, 't6', null).get('tower')).toEqual([]);
  });

  it('stays where it is when whoever it goes to is not there', () => {
    expect(thingChanged(thingLists([rowan], [tower]), 't6', {}, 'nobody').size).toBe(0);
  });
});

describe('telling the writer', () => {
  it('names them all, and says what each is while there is room', () => {
    expect(thingsLine(rowan.inventory)).toBe('ash wand (twelve inches, stubborn), silver coin ×5');
    expect(thingsLine(rowan.inventory, 30)).toBe('ash wand, silver coin ×5');
    expect(thingsLine(undefined)).toBe('');
  });

  it('says where a thing is that a move is about and nobody here has', () => {
    const here = new Set(['you', 'ada', 'hall']);
    const all = [around.people, around.places, here] as const;
    expect(thingsElsewhere('I go back for the tin box.', ...all)).toEqual(['tin box (dented): at North Tower, under the stair']);
    expect(thingsElsewhere('"Where’s that diary?"', ...all)).toEqual(['diary (her brother’s): Mira Holt has it']);
    expect(thingsElsewhere('I light the lantern and show Ada my wand.', ...all)).toEqual([]);
    expect(thingsBrief(around.people, around.places)).toContain('- north key: Ada Vane has it');
  });

  it('keeps track once there is something to track, or when asked to', () => {
    const bare = emptyCharacter('w', { id: 'x', name: 'X' });
    expect(keepsThings({}, [bare], [])).toBe(false);
    expect(keepsThings({}, [bare, rowan], [])).toBe(true);
    expect(keepsThings({ things: false }, [rowan], [hall])).toBe(false);
    expect(keepsThings({ things: true }, [], [])).toBe(true);
    expect(keepsThings({ mechanics: { enabled: true, stats: [], difficulty: 'fair' } }, [bare], [])).toBe(true);
  });
});
