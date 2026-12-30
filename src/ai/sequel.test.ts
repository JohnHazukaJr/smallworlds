import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, Episode, ProviderConfig, Season, World } from '../types';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());

type Req = { system: string; messages: Array<{ content: string }> };
const sent = vi.hoisted(() => ({ calls: [] as Array<{ step: string; system: string; user: string }>, says: {} as Record<string, unknown> }));
/** What each step's prompt opens with. */
const STEPS: Array<[step: string, opening: string]> = [
  ['plan', 'You plan the next season'], ['people', 'You update character sheets'], ['places', 'You update places'],
  ['notes', "You update a story world's notes"], ['wider', 'You bring the rest of a story world'], ['opening', 'You write the opening narrator beat']
];
vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  streamChat: async (req: Req) => {
    const step = STEPS.find(([, opening]) => req.system.includes(opening))?.[0] ?? '?';
    sent.calls.push({ step, system: req.system, user: req.messages.map((m) => m.content).join('\n') });
    return { text: JSON.stringify(sent.says[step] ?? { nothing: [] }) };
  }
}));
const or = { id: 'or', label: 'OpenRouter', kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k' } as ProviderConfig;
vi.mock('./models', async (original) => ({
  ...(await original<typeof import('./models')>()),
  hasWritingModel: () => true,
  proseModelFor: () => ({ provider: or, model: 'test/writer' }),
  utilityModelFor: () => ({ provider: or, model: 'test/helper' })
}));

import { draftColdOpenNarration } from './engine';
import { undoRedraft } from './redraft';
import { applySequel, draftSequel } from './sequel';
import { resetFakeDb, tables } from '../test/fakeDb';
import { DEFAULT_AI, emptyCharacter, emptyLocation, formatStoryDateLong, startDatePatch, worldCalendar } from '../worldOps';

const at = async <T,>(table: keyof typeof tables, id: string): Promise<T> => (await tables[table].get(id)) as unknown as T;
const world = () => at<World>('worlds', 'w');

/** A school year from 1 September to 20 June: Rowan and Mira are eleven, and so was everyone in their class. */
beforeEach(async () => {
  resetFakeDb();
  sent.calls = [];
  const calendar = { ...startDatePatch(worldCalendar(undefined), { year: 2017, monthIndex: 8, dayOfMonth: 1 }), currentDay: 293 };
  await tables.worlds.add({
    id: 'w', title: 'The Castle', line: 'A school by a lake.', bible: '## Setting\nA school by a lake.', activeSeasonId: 's', calendar, ai: { ...DEFAULT_AI, narratorRules: [] },
    lore: [
      { id: 'cup', name: 'Tide Cup', also: ['the Cup'], text: 'Four houses row for it every spring.', by: 'ai' },
      { id: 'lantern', name: 'Lantern Night', text: 'Boats with candles, on the last day of October.', now: 'Cancelled since the drowning.' },
      { id: 'quiet', name: 'The Quiet Hour', text: 'Nobody speaks between four and five.' }
    ],
    walkOns: [
      { id: 'tom', name: 'Old Tom', role: 'ferryman', age: 'sixties', brief: 'Smells of tar.', by: 'ai', createdAt: 1 },
      { id: 'finn', name: 'Finn Marsh', role: 'second-year', age: '12', brief: 'Always hungry.', placeId: 'castle', by: 'story', past: ['Shared a pie with Rowan.'], lastEpisodeId: 'e1', createdAt: 2 },
      { id: 'gale', name: 'Mrs Gale', role: 'librarian', age: '64', brief: 'Counts the books aloud.', placeId: 'castle', by: 'ai', createdAt: 3 }
    ]
  } as never);
  await tables.seasons.add({ id: 's', worldId: 'w', number: 1, title: 'First Year', premise: 'The boats leave at dusk.', status: 'active', createdAt: 1 } as never);
  const person = (id: string, name: string, age: string, over: Partial<Character> = {}) =>
    tables.characters.add({ ...emptyCharacter('w', { name, age, ...over }), id } as never);
  await person('rowan', 'Rowan', '11', { isPlayer: true });
  await person('mira', 'Mira Holt', '11', { role: 'first-year' });
  await person('vane', 'Professor Vane', '41', { role: 'teaches tides' });
  await person('pell', 'Pell', '17', { role: 'seventh-year' });
  for (const [id, name] of [['castle', 'The Castle'], ['station', 'The Station']]) await tables.locations.add({ ...emptyLocation('w', { name }), id } as never);
  const chapter = (id: string, number: number, over: Partial<Episode>) =>
    tables.episodes.add({ id, worldId: 'w', seasonId: 's', number, title: '', castIds: ['rowan', 'mira', 'vane', 'pell'], locationId: 'castle', location: 'The Castle', status: 'ended', createdAt: number, ...over } as never);
  await chapter('e1', 1, { storyDay: 1, wrap: { recap: 'Rowan rows for the Tide Cup and loses.', beats: [] } as never });
  await chapter('e2', 2, { storyDay: 290, status: 'active', wrap: { recap: 'Term ends. The Cup goes to the wrong house.', beats: [] } as never });
  sent.says = {
    plan: {
      recap: 'They lost the Cup.', inShort: 'Rowan’s first year, and a lost race.', premise: 'The train is late, and somebody is in their compartment.',
      opens: { month: 'September', date: 1, place: 'The Station' }, aims: ['Win it back.'], offscreen: 'Mira spent the summer on the water.'
    },
    people: { people: [{ name: 'Mira Holt', changes: [{ field: 'role', value: 'second-year', why: 'a year on' }, { field: 'age', value: '30' }] }] },
    wider: {
      people: [
        { name: 'Finn Marsh', changes: [{ field: 'role', value: 'third-year', why: 'moved up' }, { field: 'age', value: '19' }, { field: 'voice', value: 'Deep.' }, { field: 'place', value: 'the station' }] },
        { name: 'Mrs Gale', gone: 'She retired to her sister’s.' }, { name: 'Nobody', changes: [{ field: 'role', value: 'x' }] }
      ],
      new: [
        { name: 'Mr Pike', role: 'librarian', age: '29', brief: 'Shelves by colour.', voice: 'Whispers.', place: 'The Castle', why: 'after Mrs Gale' },
        { name: 'Mira', role: 'again', brief: 'Already in it.' }
      ],
      entries: [{ name: 'the Cup', now: 'Held by the wrong house.', why: 'the race' }, { name: 'Lantern Night', now: 'Held again, with ropes.' }, { name: 'Skerry', now: 'No such entry.' }]
    }
  };
});

const draft = async (gap: number) => draftSequel(await world(), await at<Season>('seasons', 's'), { gap });
const row = (changes: Awaited<ReturnType<typeof draft>>['changes'], id: string) => changes.find((c) => c.id === id);
const call = (step: string) => sent.calls.find((c) => c.step === step)!;

describe('the next season is planned from the whole world', () => {
  it('opens on the day and at the place the plan names, nearest to the gap', async () => {
    const { plan, today } = await draft(2);
    expect(call('plan').user).toContain('The season ends on Wednesday, 20 June 2018.');
    expect(call('plan').user).toContain('Places: The Castle; The Station');
    expect(today).toBe(293);
    expect(formatStoryDateLong(worldCalendar(await world()), plan.openDay)).toBe('Saturday, 1 September 2018');
    expect(plan.placeId).toBe('station');
    for (const step of ['people', 'places', 'notes', 'wider']) {
      expect(call(step).user).toContain('The last season ended on Wednesday, 20 June 2018. The next one opens on Saturday, 1 September 2018:');
    }
    expect(formatStoryDateLong(worldCalendar(await world()), (await draft(3)).plan.openDay)).toMatch(/, 1 September 2020$/);
  });

  it('goes straight on when no time passes', async () => {
    await draft(0);
    expect(call('people').user).toMatch(/^The next season goes straight on from the last:\n/);
  });

  it('opens exactly as long after as a short gap says', async () => {
    expect((await draft(1)).plan).toMatchObject({ openDay: 296, placeId: 'station' });
    sent.says.plan = { premise: 'Later.', opens: { month: 'Never', date: 'soon', place: 'Mars' } };
    const { plan } = await draft(2);
    expect(plan).toMatchObject({ openDay: 383 });
    expect(plan.placeId).toBeUndefined();
  });

  it('counts everyone a year older, and leaves turning 18 to the author', async () => {
    const { changes } = await draft(2);
    expect(row(changes, 'ages')).toMatchObject({
      fieldLabel: 'A year older', after: 'Rowan, 12; Mira Holt, 12; Professor Vane, 42; Finn Marsh, 13', reason: 'Not changed: Pell. Turning 18 is yours to write on their sheet.'
    });
    // No model says how old anybody is.
    expect(changes.some((c) => c.fieldLabel === 'Age' || c.after === '30' || c.after === '19')).toBe(false);
    expect(row((await draft(1)).changes, 'ages')).toBeUndefined();
  });

  it('brings background people and the lorebook along, with a few new faces', async () => {
    const { changes } = await draft(2);
    const { user } = call('wider');
    expect(user).toContain('- Finn Marsh (second-year, 12), at The Castle: Always hungry. With the player: Shared a pie with Rowan.');
    // What the season spoke of, and what the story had changed before. The rest is not sent along.
    expect(user).toContain('- Tide Cup: Four houses row for it every spring.');
    expect(user).toContain('- Lantern Night: Boats with candles, on the last day of October. Now: Cancelled since the drowning.');
    expect(user).not.toContain('The Quiet Hour');
    expect(changes.filter((c) => ['walkOn', 'walkOnGone', 'walkOnNew', 'lore'].includes(c.kind)).map((c) => [c.label, c.fieldLabel, c.after])).toEqual([
      ['Finn Marsh', 'Role', 'third-year'], ['Finn Marsh', 'Usually at', 'The Station'], ['Mrs Gale', 'Leaves the story', 'Gone this season'],
      ['Mr Pike (librarian, 29)', 'New this season', 'Shelves by colour. Usually at The Castle.'],
      ['Tide Cup', 'As it stands now', 'Held by the wrong house.'], ['Lantern Night', 'As it stands now', 'Held again, with ropes.']
    ]);
  });

  it('still has a season to open when no answer comes for them', async () => {
    sent.says.wider = {};
    const { changes, plan, widerMissed } = await draft(2);
    expect(widerMissed).toBe(true);
    expect(plan.premise).toContain('The train is late');
    expect(changes.map((c) => c.kind)).toEqual(['sheet', 'ages']);
  });

  it('asks nothing about them in a world that has neither', async () => {
    await tables.worlds.update('w', { lore: undefined, walkOns: undefined });
    await draft(2);
    expect(sent.calls.map((c) => c.step)).not.toContain('wider');
  });
});

describe('the reviewed season is written', () => {
  it('with what was ticked, and one Undo puts it all back', async () => {
    const before = await Promise.all((['worlds', 'seasons', 'characters', 'episodes'] as const).map((t) => tables[t].toArray()));
    const ready = await draft(2);
    ready.changes.find((c) => c.id === 'finn:place')!.on = false;
    const undo = await applySequel(ready);

    const w = await world();
    expect(w.walkOns?.map((x) => [x.name, x.role, x.age, x.placeId, x.by])).toEqual([
      ['Old Tom', 'ferryman', 'sixties', undefined, 'ai'], ['Finn Marsh', 'third-year', '13', 'castle', 'story'], ['Mr Pike', 'librarian', '29', 'castle', 'ai']
    ]);
    expect(w.lore?.map((e) => e.now)).toEqual(['Held by the wrong house.', 'Held again, with ropes.', undefined]);
    expect(await at<Character>('characters', 'mira')).toMatchObject({ role: 'second-year', age: '12' });
    expect((await at<Character>('characters', 'rowan')).age).toBe('12');
    expect((await at<Character>('characters', 'pell')).age).toBe('17');
    const first = (await tables.episodes.toArray()).find((e) => e.seasonId === w.activeSeasonId);
    expect(first).toMatchObject({ number: 1, storyDay: 366, locationId: 'station', location: 'The Station' });
    expect(worldCalendar(w).currentDay).toBe(366);

    await undoRedraft(undo);
    const after = await Promise.all((['worlds', 'seasons', 'characters', 'episodes'] as const).map((t) => tables[t].toArray()));
    const plain = (all: object[][]) => all.map((rows) => rows.map((r) => ({ ...r, updatedAt: 0 })));
    expect(plain(after)).toEqual(plain(before));
  });

  it('and its first page knows what came before, and what the place is like', async () => {
    await tables.locations.update('station', { summary: 'One platform.', currentState: 'The roof leaks.', hidden: 'Somebody died here.' });
    await applySequel(await draft(2));
    const w = await world();
    const first = (await tables.episodes.toArray()).find((e) => e.seasonId === w.activeSeasonId) as unknown as Episode;
    await draftColdOpenNarration(w, await at<Season>('seasons', w.activeSeasonId!), first);
    const { user } = call('opening');
    expect(user).toContain('Before this season:\nThey lost the Cup.');
    expect(user).toContain('While time passed:\nMira spent the summer on the water.');
    expect(user).toContain('Opening location: The Station. One platform. The roof leaks.\n');
    expect(user).not.toContain('Somebody died here');
  });

  it('opens where the last one ended when no place was picked', async () => {
    const ready = await draft(2);
    await applySequel({ ...ready, plan: { ...ready.plan, placeId: undefined } });
    const first = (await tables.episodes.toArray()).find((e) => e.seasonId !== 's');
    expect(first?.locationId).toBe('castle');
  });
});
