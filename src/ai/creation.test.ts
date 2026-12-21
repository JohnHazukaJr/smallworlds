import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, ProviderConfig, Turn, World } from '../types';

const streamChat = vi.fn();
vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  streamChat: (req: unknown) => streamChat(req)
}));
const or = { id: 'or', label: 'OpenRouter', kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k' } as ProviderConfig;
vi.mock('./models', async (original) => ({
  ...(await original<typeof import('./models')>()),
  hasWritingModel: () => true,
  proseModelFor: () => ({ provider: or, model: 'test/writer' }),
  utilityModelFor: () => ({ provider: or, model: 'test/helper' })
}));

import { emptyCharacter, emptyLocation, DEFAULT_AI } from '../worldOps';
import { draftCharacter, draftLocation, fleshOutCharacter, fleshOutLocation, fleshOutNarratorRules, fleshOutPremise, fleshOutRelationships, fleshOutWorldLore, missingDepth, notYetSeen, planWorld, sceneVoiceFromCharacter } from './engine';
import { characterIntimacyLine } from './prompts';
import { authorWords, stockNamed } from './names';

const world = (mature: boolean, bible = 'A beach town in Florida.') =>
  ({ id: 'w', title: 'Palmetto', line: 'Summer.', bible, ai: { ...DEFAULT_AI, mature, contentNotes: 'no gore' } }) as unknown as World;
const person = (over: Partial<Character> = {}) => emptyCharacter('w', { name: 'Dana Pruitt', role: 'bartender', age: '34', ...over });
const reply = (o: unknown) => streamChat.mockResolvedValueOnce({ text: JSON.stringify(o) });
const systems = () => streamChat.mock.calls.map(([r]) => r.system as string);
const FULL = { name: 'X', role: 'r', appearance: 'Tall.', looks: { face: 'long', figure: 'curvy', intimate: 'details' }, summary: 's', intimacy: 'Flirts by arguing.', exampleLines: ['Hey.'] };

beforeEach(() => streamChat.mockReset());

describe('every step that writes a world', () => {
  const steps: Array<[string, (w: World) => Promise<unknown>]> = [
    ['world text', (w) => fleshOutWorldLore(w)],
    ['opening', (w) => fleshOutPremise(w, { number: 1, premise: '' } as never)],
    ['rules', (w) => fleshOutNarratorRules(w)],
    ['plan', (w) => planWorld(w, '', '', { characters: 1, locations: 0 }, { characters: [], locations: [] })],
    ['new person', (w) => draftCharacter(w, 'a bartender')],
    ['sheet', (w) => fleshOutCharacter(w, person(), [], { opening: '' })],
    ['ties', (w) => fleshOutRelationships(w, person(), [person({ name: 'Cole' })])],
    ['new place', (w) => draftLocation(w, 'a bar')],
    ['place', (w) => fleshOutLocation(w, emptyLocation('w', { name: 'Bar' }))]
  ];
  it.each(steps)('%s: the writing model, with the brief and the world\'s content setting', async (_name, run) => {
    for (const mature of [true, false]) {
      streamChat.mockReset();
      streamChat.mockResolvedValue({ text: '{"name":"Dana","setting":"Hot.","premise":"p","rules":["r"],"characters":[{"name":"Dana","description":"d"}]}' });
      await run(world(mature));
      const [req] = streamChat.mock.calls[0];
      expect(req.model).toBe('test/writer');
      expect(req.temperature).toBeGreaterThan(0.7);
      expect(req.system).toContain('The author\'s idea decides');
      expect(req.system).toContain('no gore');
      expect(req.system.includes('private adult world')).toBe(mature);
    }
  });
});

describe('love and sex on a sheet', () => {
  it('is drafted for an adult in an adult world', async () => {
    reply({ ...FULL, age: '34' });
    const c = await draftCharacter(world(true), 'a bartender');
    expect(systems()[0]).toContain('"intimacy"');
    expect(c.intimacy).toBe('Flirts by arguing.');
    expect(c.looks?.figure).toBe('curvy');
  });

  it('is never asked for in a general world, and dropped if it comes anyway', async () => {
    reply({ ...FULL, age: '34' });
    const c = await draftCharacter(world(false), 'a bartender');
    expect(systems()[0]).not.toContain('"intimacy"');
    expect(c.intimacy).toBeUndefined();
    expect(c.looks?.figure).toBeUndefined();
  });

  it('is never asked for, or kept, for anyone under 18', async () => {
    reply({ ...FULL, age: '19' });
    const described = await draftCharacter(world(true), 'Kayla, 16 years old, works at the snack bar');
    expect(systems()[0]).not.toMatch(/"intimacy"|"intimate"|"bust"/);
    expect(described.intimacy).toBeUndefined();
    expect(described.looks?.figure).toBeUndefined();

    reply({ ...FULL, age: '16' });
    const drafted = await draftCharacter(world(true), 'someone at the snack bar');
    expect(drafted.intimacy).toBeUndefined();
    expect(drafted.looks?.figure).toBeUndefined();

    reply({ ...FULL, age: '16' });
    const teen = person({ name: 'Kayla', age: '16', role: 'student', intimacy: 'old text' });
    const filled = await fleshOutCharacter(world(true), teen, [], { opening: '' });
    expect(systems()[2]).not.toMatch(/"intimacy"|"intimate"|"bust"/);
    expect(streamChat.mock.calls[2][0].messages[0].content).not.toContain('old text');
    expect(filled.intimacy).toBeUndefined();
    expect(characterIntimacyLine(world(true), teen)).toBe('');
  });

  it('reaches the story only for an adult in an adult world, and never speaks for the player', () => {
    const c = person({ intimacy: 'Flirts by arguing.' });
    expect(characterIntimacyLine(world(true), c)).toBe('Flirts by arguing.');
    expect(characterIntimacyLine(world(false), c)).toBe('');
    expect(characterIntimacyLine(world(true), { ...c, isPlayer: true })).toBe('');
  });
});

describe('sheets', () => {
  it('may leave a habit, a fear, and a secret empty', () => {
    const c = person({ looks: { face: 'long' }, backstory: 'Local.', lifeNow: 'A cold.', anchors: ['a', 'b'] });
    expect(missingDepth(c)).toEqual([]);
  });

  it('show the other people\'s lines, so nobody sounds the same', async () => {
    reply({ ...FULL, age: '34' });
    await fleshOutCharacter(world(true), person(), [person({ name: 'Cole Baker', exampleLines: ['Bro, no way.'] })], { opening: '' });
    expect(streamChat.mock.calls[0][0].messages[0].content).toContain('Bro, no way.');
  });
});

describe('a habit in play', () => {
  it('is on the card only until they have been seen in the chapter', () => {
    const c = person({ mannerisms: 'Snaps her gum.' });
    const turn = (episodeId: string, text: string, role = 'narrator') => ({ id: text, episodeId, role, text }) as unknown as Turn;
    const before = [turn('old', 'Dana waves.'), turn('now', 'Dana?', 'user'), turn('now', 'The bar is empty.')];
    expect(notYetSeen([c], before, 'now').has(c.id)).toBe(true);
    expect(notYetSeen([c], [...before, turn('now', 'Dana looks up.')], 'now').has(c.id)).toBe(false);
    expect(sceneVoiceFromCharacter(c, [], '', [], { habit: true }).personality).toContain('Snaps her gum');
    expect(sceneVoiceFromCharacter(c, []).personality ?? '').not.toContain('gum');
  });
});

describe('the cast plan', () => {
  const plan = (...names: string[]) => ({ characters: names.map((name) => ({ name, age: '30', description: 'd', line: 'l' })) });
  const run = (bible?: string) => planWorld(world(true, bible), '', '', { characters: 1, locations: 0 }, { characters: [], locations: [] });

  it('asks once more for a worn-out name', async () => {
    reply(plan('Kael Voss'));
    reply(plan('Cody Harmon'));
    expect((await run()).characters[0].name).toBe('Cody Harmon');
    expect(streamChat).toHaveBeenCalledTimes(2);
  });

  it('keeps such a name when the author chose it', async () => {
    reply(plan('Kael Voss'));
    expect((await run('My ex is called Kael Voss.')).characters[0].name).toBe('Kael Voss');
    expect(streamChat).toHaveBeenCalledTimes(1);
    expect(stockNamed(['Silas Reed', 'Dana Pruitt'], '')).toEqual(['Silas Reed']);
  });

  it('keeps what the author said about someone, and only what they said', async () => {
    const notes = 'My ex Cody tends bar at the Rusty Hook. He still has my dog.';
    reply({ characters: [{ name: 'Cody', age: 31, description: 'd', fromAuthor: 'My ex Cody tends bar at the Rusty Hook. He is secretly a spy.' }] });
    const [c] = (await run(notes)).characters;
    expect(c.fromAuthor).toBe('My ex Cody tends bar at the Rusty Hook.');
    expect(c.age).toBe('31');
    expect(authorWords('Totally made up line.', notes)).toBe('');
  });
});
