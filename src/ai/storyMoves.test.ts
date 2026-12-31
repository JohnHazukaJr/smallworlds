import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarEvent, Character, Episode, Season, Turn, World } from '../types';
import { DEFAULT_AI, worldCalendar } from '../worldOps';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());

const model = vi.hoisted(() => ({ asked: [] as string[], kept: [] as string[], keeper: {} as Record<string, unknown> }));
vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  streamChat: async (req: { system: string; messages: { content: string }[] }) => {
    model.asked.push([req.system, ...req.messages.map((m) => m.content)].join('\n'));
    return { text: '@narration\nRain on the glass.\n@Mara\n"You came."' };
  }
}));
vi.mock('./models', async (original) => ({
  ...(await original<typeof import('./models')>()),
  proseModelFor: () => ({ provider: { id: 'or', label: 'OR', kind: 'openai', baseUrl: '', apiKey: 'k' }, model: 'test/writer' }),
  utilityModelFor: () => ({ provider: { id: 'or', label: 'OR', kind: 'openai', baseUrl: '', apiKey: 'k' }, model: 'test/helper' })
}));
vi.mock('./utilityCall', async (original) => ({
  ...(await original<typeof import('./utilityCall')>()),
  utilityCall: async (req: { tool?: { name: string }; system: string; user: string }) => {
    if (req.tool?.name !== 'keep_scene') return {};
    model.kept.push(`${req.system}\n${req.user}`);
    return model.keeper;
  }
}));

import { setStoryTime } from '../storyTime';
import { resetFakeDb, tables } from '../test/fakeDb';
import { rewindTo, turnChapterOver, undoRewind, waitForPostTurn, writeTurn } from './engine';

const world = {
  id: 'w', title: 'Harbour', line: 'A harbour town.', bible: '', ai: { ...DEFAULT_AI, chapterCurrents: false, offscreenLife: false },
  activeSeasonId: 's', messaging: { name: 'Messages', verb: 'text', style: 'phone', note: '' }, calendar: { currentDay: 12, system: '', episodeAdvanceDays: 1 }
} as unknown as World;
const season = { id: 's', worldId: 'w', number: 1, premise: '', plotTargets: [] } as unknown as Season;
const person = (id: string, name: string, over: Partial<Character> = {}) => ({
  id, worldId: 'w', name, isPlayer: false, age: '30', role: '', summary: '', backstory: '', traits: '', desires: '', fears: '', flaws: '',
  secrets: '', mustNotKnow: '', speechStyle: '', memories: [], relationships: [], hue: 1,
  state: { goal: '', emotion: '', location: '', condition: '' }, ...over
}) as unknown as Character;

const chapter = async (id = 'e') => (await tables.episodes.get(id)) as unknown as Episode;
const turns = async () => (await tables.turns.where('episodeId').equals('e').sortBy('createdAt')) as unknown as Turn[];
const today = async () => worldCalendar((await tables.worlds.get('w')) as unknown as World).currentDay;
const say = async (input: string, keeper: Record<string, unknown> = {}, mode: 'play' | 'continue' = 'play') => {
  model.keeper = keeper;
  await writeTurn({ world: (await tables.worlds.get('w')) as unknown as World, season, episode: await chapter(), mode, input, length: 'beat', onDelta: () => undefined });
  await waitForPostTurn();
  return turns();
};

beforeEach(async () => {
  resetFakeDb();
  Object.assign(model, { asked: [], kept: [], keeper: {} });
  await tables.worlds.add(world as never);
  await tables.seasons.add(season as never);
  await tables.episodes.add({
    id: 'e', worldId: 'w', seasonId: 's', number: 1, title: '', location: 'Long Room', locationId: null, castIds: ['p', 'mara'],
    guests: [], storyDay: 12, status: 'active', createdAt: 1, updatedAt: 1
  } as never);
  for (const c of [person('p', 'Rowan', { isPlayer: true }), person('mara', 'Mara')]) await tables.characters.add(c as never);
});

describe('the clock follows the story', () => {
  it('starts when a reply first says the hour, and the writer is told it from then on', async () => {
    const [mine, reply] = await say('I sit down.', { time: '18:30' });
    expect(model.asked[0]).toContain('It is Friday, 12 January');
    expect(model.kept[0]).toContain('Now has no hour yet');
    expect([mine.at, reply.at]).toEqual([{ day: 12 }, { day: 12, clock: 18 * 60 + 30 }]);

    const lines = await say('I order the stew.', { time: '19:20' });
    expect(model.asked[1]).toContain('It is 6:30 PM on Friday, 12 January');
    expect(model.kept[1]).toContain('Now: Friday, 12 January, 18:30');
    expect(lines.slice(2).map((t) => t.at?.clock)).toEqual([18 * 60 + 30, 19 * 60 + 20]);
    // A pass that says nothing still lets a minute go by.
    await say('I nod.');
    expect((await chapter()).clock).toBe(19 * 60 + 21);
  });

  it('a night takes the night: the date moves, the calendar with it, and the day brings what it holds', async () => {
    await tables.calendarEvents.add({
      id: 'fair', worldId: 'w', seasonId: 's', title: 'The fair', summary: 'Stalls on the quay.', kind: 'festival', scale: 'small', storyDay: 13,
      visibility: 'title', promptPolicy: 'hard', status: 'scheduled', source: 'manual', createdAt: 1, updatedAt: 1
    } as unknown as CalendarEvent as never);
    await say('I stay the night.', { time: '08:15', daysLater: 1 });
    expect(await chapter()).toMatchObject({ storyDay: 12, storyDayEnd: 13, clock: 8 * 60 + 15 });
    expect(await today()).toBe(13);
    await say('I look out of the window.');
    expect(model.asked[1]).toContain('It is 8:15 AM on Saturday, 13 January');
    expect(model.asked[1]).toContain('Today, and it touches this scene: The fair');
  });

  it('set by hand, the next reply is told once that the story has moved on', async () => {
    await say('I sit down.', { time: '14:00' });
    await setStoryTime('w', 'e', { day: 12, clock: 21 * 60 }, true);
    await say('I knock on her door.');
    const told = 'the story has moved on from Friday, 12 January, 2:00 PM, to Friday, 12 January, 9:00 PM';
    expect(model.asked[1]).toContain(told);
    expect(model.asked[1]).not.toContain('Pick it up then');
    await say('"It is me."');
    expect(model.asked[2]).not.toContain(told);
  });

  it('and pressing Continue picks it up then', async () => {
    await say('I sit down.', { time: '14:00' });
    await setStoryTime('w', 'e', { day: 14, clock: 8 * 60 }, true);
    await say('', {}, 'continue');
    expect(model.asked[1]).toContain('Pick it up then');
    expect(await chapter()).toMatchObject({ storyDay: 12, storyDayEnd: 14, clock: 8 * 60 + 1 });
  });

  it('a rewind takes the time back, and its undo returns it', async () => {
    const [, first] = await say('I sit down.', { time: '21:00' });
    await say('I stay the night.', { time: '08:00', daysLater: 1 });
    const undo = await rewindTo(first);
    expect(await chapter()).toMatchObject({ storyDay: 12, storyDayEnd: null, clock: 21 * 60 });
    expect(await today()).toBe(12);
    await undoRewind(undo!);
    expect(await chapter()).toMatchObject({ storyDayEnd: 13, clock: 8 * 60 });
    expect(await today()).toBe(13);
  });
});

describe('from one chapter to the next', () => {
  it('a page turn goes on at the same hour; ending the chapter by hand lets the night pass', async () => {
    await say('I sit down.', { time: '22:10' });
    const on = await turnChapterOver(world, season, 'e', { automatic: true });
    expect(on?.next).toMatchObject({ storyDay: 12, clock: 22 * 60 + 10 });
    expect(on?.next.afterGap).toBeUndefined();
    const later = await turnChapterOver((await tables.worlds.get('w')) as unknown as World, season, on!.next.id);
    expect(later?.next).toMatchObject({ storyDay: 13, afterGap: true });
    expect(later?.next.clock).toBeUndefined();
    expect(await today()).toBe(13);
  });

  it('after midnight, the next day is the one they are already in', async () => {
    await say('I sit down.', { time: '23:50' });
    await say('We talk.', { time: '01:10' });
    expect((await turnChapterOver(world, season, 'e'))?.next.storyDay).toBe(13);
  });

  const inNext = async (episodeId: string, input: string) => {
    model.asked.length = 0;
    await writeTurn({ world, season, episode: await chapter(episodeId), mode: 'play', input, length: 'beat', onDelta: () => undefined });
    await waitForPostTurn();
    return model.asked[0];
  };

  it('the first replies of a new chapter still see the end of the one before', async () => {
    await say('I sit down by the *green* stove.', { time: '22:10' });
    const on = await turnChapterOver(world, season, 'e', { automatic: true });
    const first = await inNext(on!.next.id, 'I pour us both a glass.');
    expect(first).toContain('I sit down by the *green* stove.');
    expect(first).toContain('"You came."');
    expect(first).toContain('(Chapter 2 begins here, and the scene goes straight on.)');
    expect(first.indexOf('green')).toBeLessThan(first.indexOf('Chapter 2 begins here'));
    for (let i = 0; i < 3; i++) await inNext(on!.next.id, 'I drink.');
    // By now the chapter stands on its own pages.
    expect(await inNext(on!.next.id, 'I drink again.')).not.toContain('green');
  });

  it('after a night, they are told that time has passed since', async () => {
    await say('I sit down.', { time: '22:10' });
    const on = await turnChapterOver(world, season, 'e');
    expect(await inNext(on!.next.id, 'I knock.')).toContain('(Chapter 2 begins here. Time has passed since.)');
  });

  it('a plan opens it at its hour', async () => {
    await say('I sit down.', { time: '15:00' });
    const met = await turnChapterOver(world, season, 'e', { nextDay: 12, nextClock: 20 * 60 });
    expect(met?.next).toMatchObject({ storyDay: 12, clock: 20 * 60 });
  });
});
