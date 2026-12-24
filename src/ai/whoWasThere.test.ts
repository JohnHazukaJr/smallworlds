import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, ContinuityFact, Episode, Season, Turn, World } from '../types';
import { DEFAULT_AI } from '../worldOps';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());

const model = vi.hoisted(() => ({ scene: '', keeper: {} as Record<string, unknown>, archivist: {} as Record<string, unknown>, wrap: {} as Record<string, unknown> }));
vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  streamChat: async () => ({ text: model.scene })
}));
vi.mock('./models', async (original) => ({
  ...(await original<typeof import('./models')>()),
  proseModelFor: () => ({ provider: { id: 'or', label: 'OR', kind: 'openai', baseUrl: '', apiKey: 'k' }, model: 'test/writer' }),
  utilityModelFor: () => ({ provider: { id: 'or', label: 'OR', kind: 'openai', baseUrl: '', apiKey: 'k' }, model: 'test/helper' })
}));
vi.mock('./utilityCall', async (original) => ({
  ...(await original<typeof import('./utilityCall')>()),
  utilityCall: async (req: { tool?: { name: string } }) =>
    (req.tool?.name === 'keep_scene' ? model.keeper : req.tool?.name === 'file_canon' ? model.archivist : model.wrap)
}));

import { resetFakeDb, tables } from '../test/fakeDb';
import { commitSoftEpisodeWrap, waitForPostTurn, writeTurn } from './engine';

const world = {
  id: 'w', title: 'Harbour', line: 'A harbour town.', bible: '', ai: { ...DEFAULT_AI, chapterCurrents: false, offscreenLife: false },
  activeSeasonId: 's', calendar: { currentDay: 12, system: '' }
} as unknown as World;
const season = { id: 's', worldId: 'w', number: 1, premise: '', plotTargets: [] } as unknown as Season;
const episode = {
  id: 'e', worldId: 'w', seasonId: 's', number: 1, title: '', location: 'Long Room', locationId: null, castIds: ['p', 'mara'],
  guests: [], storyDay: 12, status: 'active', createdAt: 1, updatedAt: 1
} as unknown as Episode;
const person = (id: string, name: string, over: Partial<Character> = {}) => ({
  id, worldId: 'w', name, isPlayer: false, age: '30', role: '', summary: '', backstory: '', traits: '', desires: '', fears: '', flaws: '',
  secrets: '', mustNotKnow: '', speechStyle: '', memories: [], relationships: [], hue: 1,
  state: { goal: '', emotion: '', location: '', condition: '' }, ...over
}) as unknown as Character;

const say = async (input: string) => {
  await writeTurn({ world, season, episode, mode: 'play', input, length: 'beat', onDelta: () => undefined });
  await waitForPostTurn();
  return (await tables.turns.where('episodeId').equals('e').sortBy('createdAt')) as unknown as Turn[];
};

beforeEach(async () => {
  resetFakeDb();
  Object.assign(model, { scene: '@narration\nRain on the glass.\n@Mara\n"You came."', keeper: {}, archivist: {}, wrap: {} });
  await tables.worlds.add(world as never);
  await tables.seasons.add(season as never);
  await tables.episodes.add(episode as never);
  for (const c of [person('p', 'Rowan', { isPlayer: true }), person('mara', 'Mara'), person('ada', 'Ada')]) await tables.characters.add(c as never);
});

describe('who was there is kept as the story is written', () => {
  it('on every line, and not by someone it only names', async () => {
    const [mine, reply] = await say('I sit down.');
    expect(mine.seenBy).toEqual(['p', 'mara']);
    expect(reply.seenBy).toEqual(['p', 'mara']);
    const lines = await say('"Don\'t tell Ada."');
    expect(lines[2].seenBy).toEqual(['p', 'mara']);
    expect(lines[3].seenBy).toEqual(['p', 'mara']);
  });

  it('counts someone from elsewhere who was given a line', async () => {
    model.scene = '@Ada\n"Room for one more?"';
    const lines = await say('I sit down.');
    expect(lines[0].seenBy).toEqual(['p', 'mara']);
    expect(lines[1].seenBy).toEqual(['p', 'mara', 'ada']);
  });

  it('a fact is known by whoever saw all it came from and is still there', async () => {
    model.archivist = { facts: ['Rowan pawned the silver compass.'], threads: ['The Council wants the silver compass back.'] };
    model.keeper = { people: [{ name: 'Mara', now: 'away' }] };
    await say('I put the compass on the table.');
    const [fact] = (await tables.continuity.toArray()) as unknown as ContinuityFact[];
    expect(fact).toMatchObject({ text: 'Rowan pawned the silver compass.', knownBy: ['p'] });
    expect((await tables.threads.toArray())[0]).toMatchObject({ knownBy: ['p'] });
    expect((await tables.episodes.get('e')) as unknown as Episode).toMatchObject({ castIds: ['p'] });
  });

  it('what is filed at the end of a chapter is for those there nearly throughout', async () => {
    await say('I sit down.');
    await say('I pour two cups.');
    model.wrap = { facts: ['The mill reopens in spring.'] };
    await commitSoftEpisodeWrap(world, season, (await tables.episodes.get('e')) as unknown as Episode);
    const facts = (await tables.continuity.toArray()) as unknown as ContinuityFact[];
    expect(facts.find((f) => f.text.startsWith('The mill'))?.knownBy).toEqual(['p', 'mara']);
  });
});
