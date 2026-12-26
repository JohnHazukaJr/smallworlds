import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, Location, WalkOn } from './types';

vi.mock('./db', async () => (await import('./test/fakeDb')).fakeDbModule());

import { subjectAgeReading } from './ai/portrait';
import { resetFakeDb, tables } from './test/fakeDb';
import {
  castWalkOn, describedGuests, editWalkOn, foundAt, notInChapter, removeWalkOn, walkOnsAfterChapter, walkOnsFrom,
  walkOnSubject, walkOnTag, withinCap
} from './walkOns';
import { mergePlaceRows, removePlace } from './places';
import { emptyLocation } from './worldOps';

const someone = (id: string, name: string, over: Partial<WalkOn> = {}): WalkOn => ({ id, name, brief: 'Keeps to the corner.', by: 'ai', createdAt: 1, ...over });
const place = (id: string, name: string, parentId: string | null = null) => ({ ...emptyLocation('w', { name, parentId }), id }) as Location;
const castle = place('castle', 'Castle');
const hall = place('hall', 'Great Hall', 'castle');
const village = place('village', 'Village');
const places = [castle, hall, village];
const at = (name: string) => places.find((p) => p.name === name)?.id;
const close = { episodeId: 'e4', cast: [{ name: 'Ada' }], placeId: at, now: 100 };

describe('how old a background person is', () => {
  const minor = (over: Partial<WalkOn>) => subjectAgeReading(walkOnSubject(someone('x', 'Pell', over))).minor;

  it('a pupil with no age counts as under 18, a pupil who says otherwise does not', () => {
    expect(minor({ role: 'third-year Hufflepuff' })).toBe(true);
    expect(minor({ brief: 'A student with ink on his cuffs.' })).toBe(true);
    expect(minor({ role: 'student', age: '13' })).toBe(true);
    expect(minor({ role: 'student', age: '22' })).toBe(false);
    expect(minor({ role: 'student', brief: 'A man in his thirties back at night school.' })).toBe(false);
  });

  it('a grown-up job with no age stays as it was', () => {
    expect(minor({ role: 'barman', brief: 'A broad man with a limp.' })).toBe(false);
    expect(minor({ role: 'herbology teacher', age: 'fifties' })).toBe(false);
  });
});

describe('who a place has', () => {
  const people = [
    someone('tom', 'Old Tom', { placeId: 'village', role: 'barman', age: 'sixties' }),
    someone('filch', 'The Caretaker', { placeId: 'castle' }),
    someone('elf', 'Winky', { placeId: 'hall' }),
    someone('roamer', 'Pedlar')
  ];

  it('its own first, then those of what it stands in', () => {
    expect(foundAt(hall, places, people).map((p) => p.name)).toEqual(['Winky', 'The Caretaker']);
    expect(foundAt(castle, places, people).map((p) => p.name)).toEqual(['The Caretaker']);
    expect(foundAt(village, places, people).map((p) => p.name)).toEqual(['Old Tom']);
    expect(foundAt(undefined, places, people)).toEqual([]);
  });

  it('reads as a name with who they are', () => {
    expect(walkOnTag(people[0])).toBe('Old Tom (barman, sixties)');
    expect(walkOnTag(people[3])).toBe('Pedlar');
  });

  it('leaves out whoever is in the chapter already, or has become one of the cast', () => {
    const left = notInChapter(people, { guests: [{ id: 'tom', name: 'Old Tom', brief: '' }] }, [{ id: 'elf' } as Character]);
    expect(left.map((g) => g.name)).toEqual(['The Caretaker', 'Pedlar']);
    expect(left[0]).not.toHaveProperty('by');
  });
});

describe('what the AI drafts', () => {
  it('keeps people with a name, new here, at places that exist', () => {
    const made = walkOnsFrom([
      { name: 'Madam Pell', role: 'matron', age: 'fifties', brief: 'Starched apron, cold hands.', voice: 'Brisk.', place: 'Great Hall' },
      { name: 'Ada', role: 'barista' }, { name: 'Madam Pell', role: 'again' }, { name: 'Nobody' }, { role: 'nameless guard' },
      { name: 'Otto', role: 'ferryman', place: 'Nowhere' }
    ], { taken: [{ name: 'Ada Vey' }], placeId: at, by: 'ai', now: 5, makeId: () => 'id' });
    expect(made.map((w) => w.name)).toEqual(['Madam Pell', 'Otto']);
    expect(made[0]).toMatchObject({ role: 'matron', age: 'fifties', placeId: 'hall', by: 'ai' });
    expect(made[1]).not.toHaveProperty('placeId');
  });
});

describe('after a reply', () => {
  it('someone new gets the line the story showed of them, and nobody else is touched', () => {
    const guests = [{ id: 'p', name: 'Pell', brief: '' }, { id: 't', name: 'Old Tom', brief: 'Gruff.' }];
    const next = describedGuests(guests, [{ name: 'Pell', who: 'third-year, ink on his cuffs', age: 13 }, { name: 'Old Tom', who: 'somebody else' }]);
    expect(next).toEqual([{ id: 'p', name: 'Pell', brief: 'third-year, ink on his cuffs', age: '13' }, guests[1]]);
    expect(describedGuests(guests, [{ name: 'Pell' }])).toBeNull();
    expect(describedGuests(guests, undefined)).toBeNull();
  });
});

describe('when a chapter closes', () => {
  const tom = someone('tom', 'Old Tom', { role: 'barman', past: ['Poured Rowan a free one.'] });

  it('people the world knows remember, and somebody new is kept', () => {
    const next = walkOnsAfterChapter([tom], [
      { id: 'tom', name: 'Old Tom', brief: 'Gruff.' }, { id: 'pell', name: 'Pell', brief: 'third-year, ink on his cuffs', age: '13' }
    ], [
      { name: 'Old Tom', happened: 'Lied to the prefect for Rowan.', brief: 'Rewritten' },
      { name: 'Pell', role: 'third-year', voice: 'Too fast.', place: 'Castle', happened: 'Sold Rowan a cracked mirror.', again: true }
    ], close)!;
    expect(next[0]).toMatchObject({ brief: 'Keeps to the corner.', past: ['Poured Rowan a free one.', 'Lied to the prefect for Rowan.'], lastEpisodeId: 'e4', by: 'ai' });
    expect(next[1]).toMatchObject({ id: 'pell', age: '13', role: 'third-year', placeId: 'castle', past: ['Sold Rowan a cracked mirror.'], by: 'story' });
  });

  it('leaves out whoever was only passing, or whom nobody can describe, or who is one of the cast', () => {
    const next = walkOnsAfterChapter([], [
      { id: 'g', name: 'Guard', brief: 'A guard.' }, { id: 'v', name: 'Voice', brief: '' }, { id: 'a', name: 'Ada', brief: 'A barista.' }, { id: 'u', name: 'Unfiled', brief: 'A clerk.' }
    ], [{ name: 'Guard', again: 'false' }, { name: 'Voice' }, { name: 'Ada', again: true }], close);
    expect(next).toBeNull();
  });

  it('tells a chapter once, however often it is closed', () => {
    const once = walkOnsAfterChapter([tom], [{ id: 'tom', name: 'Old Tom', brief: '' }], [{ name: 'Old Tom', happened: 'Lied for Rowan.' }], close)!;
    const twice = walkOnsAfterChapter(once, [{ id: 'tom', name: 'Old Tom', brief: '' }], [{ name: 'Old Tom', happened: 'Lied to help Rowan.' }], close)!;
    expect(twice[0].past).toEqual(['Poured Rowan a free one.', 'Lied for Rowan.']);
  });

  it('a full world lets go of people met once, longest ago first, and never of the author’s', () => {
    const list = [someone('a', 'A', { by: 'author' }), someone('s1', 'S1', { by: 'story', createdAt: 1 }), someone('s2', 'S2', { by: 'story', createdAt: 2 }), someone('s3', 'S3', { by: 'story', createdAt: 3, past: ['x', 'y'] })];
    expect(withinCap(list, 3).map((w) => w.id)).toEqual(['a', 's2', 's3']);
    expect(withinCap(list, 1).map((w) => w.id)).toEqual(['a', 's3']);
  });
});

describe('changing them by hand', () => {
  const world = async () => (await tables.worlds.get('w')) as unknown as { walkOns: WalkOn[] };
  const chapter = async () => (await tables.episodes.get('e')) as unknown as { castIds: string[]; guests: Array<{ id: string; name: string }>; activeGuestIds?: string[] };
  const tom = someone('tom', 'Old Tom', { role: 'barman', age: 'sixties', voice: 'Grunts.', placeId: 'village', past: ['Poured Rowan a free one.'], lastEpisodeId: 'e1' });

  beforeEach(async () => {
    resetFakeDb();
    await tables.worlds.add({ id: 'w', walkOns: [tom, someone('elf', 'Winky')] } as never);
    await tables.locations.add(village as never);
    await tables.episodes.add({ id: 'e', worldId: 'w', status: 'active', castIds: ['p'], guests: [{ id: 'tom', name: 'Old Tom', brief: 'Gruff.' }], activeGuestIds: ['tom'] } as never);
  });

  it('an edit holds in the chapter too, and makes them the author’s', async () => {
    await editWalkOn('w', 'tom', { name: 'Young Tom', placeId: null });
    expect((await world()).walkOns[0]).toMatchObject({ name: 'Young Tom', by: 'author', placeId: null });
    expect((await chapter()).guests).toEqual([{ id: 'tom', name: 'Young Tom', brief: 'Gruff.' }]);
  });

  it('taken out, they leave the world and the scene', async () => {
    await removeWalkOn('w', 'tom');
    expect((await world()).walkOns.map((w) => w.id)).toEqual(['elf']);
    expect(await chapter()).toMatchObject({ guests: [], activeGuestIds: [] });
  });

  it('made one of the cast, they keep their id, what they know and their place in the scene', async () => {
    const card = await castWalkOn('w', { id: 'tom', name: 'Old Tom', brief: 'Gruff.' });
    expect(card).toMatchObject({ id: 'tom', name: 'Old Tom', role: 'barman', age: 'sixties', speechStyle: 'Grunts.', isPlayer: false });
    expect(card.state.location).toBe('Village');
    expect(card.memories?.map((m) => m.text)).toEqual(['Poured Rowan a free one.']);
    expect((await world()).walkOns.map((w) => w.id)).toEqual(['elf']);
    expect(await chapter()).toMatchObject({ castIds: ['p', 'tom'], guests: [], activeGuestIds: [] });
    expect(await tables.characters.count()).toBe(1);
  });

  it('someone who had already left the scene is not brought back into it', async () => {
    await tables.episodes.update('e', { activeGuestIds: [] });
    await castWalkOn('w', { id: 'tom', name: 'Old Tom', brief: 'Gruff.' });
    expect((await chapter()).castIds).toEqual(['p']);
  });
});

describe('when their usual place goes', () => {
  const holdsAt = async () => ((await tables.worlds.get('w')) as unknown as { walkOns: WalkOn[] }).walkOns.map((w) => w.placeId ?? null);

  beforeEach(async () => {
    resetFakeDb();
    await tables.worlds.add({ id: 'w', walkOns: [someone('elf', 'Winky', { placeId: 'hall' }), someone('tom', 'Old Tom', { placeId: 'village' }), someone('pedlar', 'Pedlar')] } as never);
    for (const p of places) await tables.locations.add(p as never);
  });

  it('removed, they move up a level with its rooms', async () => {
    await removePlace(hall);
    expect(await holdsAt()).toEqual(['castle', 'village', null]);
    await removePlace(village);
    expect(await holdsAt()).toEqual(['castle', null, null]);
  });

  it('merged, they are found at the one that stays, and the change can be undone', async () => {
    const logged: string[] = [];
    await mergePlaceRows(village, castle, (table, row, keys) => logged.push(`${table}:${row.id}:${keys.join()}`));
    expect(await holdsAt()).toEqual(['hall', 'castle', null]);
    expect(logged).toContain('worlds:w:walkOns');
  });
});
