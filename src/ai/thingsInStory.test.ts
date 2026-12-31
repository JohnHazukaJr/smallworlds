import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, Episode, InventoryItem, Location, Season, World } from '../types';
import { DEFAULT_AI, emptyCharacter, emptyLocation } from '../worldOps';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());

const model = vi.hoisted(() => ({
  asked: [] as string[], kept: [] as string[], keeper: {} as Record<string, unknown>, draft: {} as Record<string, unknown>, wrote: { system: '', user: '', create: '' as string | undefined }
}));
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
  utilityCall: async (req: { tool?: { name: string }; system: string; user: string; create?: string }) => {
    if (req.create) {
      model.wrote = { system: req.system, user: req.user, create: req.create };
      return model.draft;
    }
    if (req.tool?.name !== 'keep_scene') return {};
    model.kept.push(`${req.system}\n${req.user}`);
    return model.keeper;
  }
}));

import { resetFakeDb, tables } from '../test/fakeDb';
import { addThing, changeThing, thingsLine } from '../things';
import { rewindTo, undoRewind, waitForPostTurn, writeTurn } from './engine';
import { draftThings } from './things';

const world = {
  id: 'w', title: 'Harbour', line: 'A harbour town.', bible: '', ai: { ...DEFAULT_AI, chapterCurrents: false, offscreenLife: false },
  activeSeasonId: 's', calendar: { currentDay: 12, system: '', episodeAdvanceDays: 1 }
} as unknown as World;
const season = { id: 's', worldId: 'w', number: 1, premise: 'The ferry is late.', plotTargets: [] } as unknown as Season;
const thing = (id: string, name: string, over: Partial<InventoryItem> = {}): InventoryItem => ({ id, name, qty: 1, ...over });
const chapter = async () => (await tables.episodes.get('e')) as unknown as Episode;
const has = async (id: string) => thingsLine(((await tables.characters.get(id)) as unknown as Character).inventory);
const lies = async (id: string) => thingsLine(((await tables.locations.get(id)) as unknown as Location).items);
const say = async (input: string, keeper: Record<string, unknown> = {}) => {
  model.keeper = keeper;
  await writeTurn({ world: (await tables.worlds.get('w')) as unknown as World, season, episode: await chapter(), mode: 'play', input, length: 'beat', onDelta: () => undefined });
  await waitForPostTurn();
};

beforeEach(async () => {
  resetFakeDb();
  Object.assign(model, { asked: [], kept: [], keeper: {}, draft: {} });
  await tables.worlds.add(world as never);
  await tables.seasons.add(season as never);
  await tables.episodes.add({
    id: 'e', worldId: 'w', seasonId: 's', number: 1, title: '', location: 'Long Room', locationId: 'bar', castIds: ['p', 'mara'],
    guests: [], storyDay: 12, status: 'active', createdAt: 1, updatedAt: 1
  } as never);
  await tables.characters.add(emptyCharacter('w', { id: 'p', name: 'Rowan', age: '30', isPlayer: true, inventory: [thing('t1', 'brass key', { note: 'opens the boathouse' })] }) as never);
  await tables.characters.add(emptyCharacter('w', { id: 'mara', name: 'Mara', age: '34', inventory: [thing('t2', 'flask', { by: 'ai' })] }) as never);
  await tables.locations.add(emptyLocation('w', { id: 'bar', name: 'Long Room' }) as never);
  await tables.locations.add(emptyLocation('w', { id: 'boat', name: 'Boathouse', items: [thing('t3', 'tin box', { spot: 'under the slip' })] }) as never);
});

describe('things in the story', () => {
  it('the writer knows who has what, and the pass after the reply is shown it', async () => {
    await say('I set the key on the bar.');
    expect(model.asked[0]).toContain('Rowan carries: brass key (opens the boathouse). Everyday things go without saying.');
    expect(model.asked[0]).toContain('Carries: flask');
    expect(model.asked[0]).toContain('What someone carries, others know of only if they have seen it.');
    expect(model.asked[0]).not.toContain('tin box');
    expect(model.kept[0]).toContain('Things:\n- Rowan: brass key (opens the boathouse)\n- Mara: flask\n');
    expect(model.kept[0]).toContain('things: only what changed hands');
  });

  it('what the page does with a thing holds from then on, and a rewind takes it back', async () => {
    await say('"Keep it," I say, and slide the key over.', { things: [{ name: 'the brass key', where: 'Mara' }, { name: 'a wet letter', where: 'Long Room, behind the till', note: 'addressed to nobody' }] });
    expect([await has('p'), await has('mara'), await lies('bar')]).toEqual(['', 'flask, brass key (opens the boathouse)', 'wet letter (behind the till; addressed to nobody)']);
    await say('I look around.');
    expect(model.asked[1]).toContain('Things here: wet letter (behind the till; addressed to nobody)');
    expect(model.asked[1]).not.toContain('Rowan carries');

    const turns = await tables.turns.where('episodeId').equals('e').sortBy('createdAt');
    const undo = await rewindTo(turns[0] as never);
    expect([await has('p'), await has('mara'), await lies('bar')]).toEqual(['brass key (opens the boathouse)', 'flask', '']);
    await undoRewind(undo as never);
    expect([await has('p'), await lies('bar')]).toEqual(['', 'wet letter (behind the till; addressed to nobody)']);
  });

  it('a move about something left elsewhere is told where it is', async () => {
    await say('"I still need that tin box," I say.');
    expect(model.asked[0]).toContain('## Not here\n- tin box: at Boathouse, under the slip');
    expect(model.kept[0]).toContain('- elsewhere: tin box: at Boathouse, under the slip');
  });

  it('in a world with nothing to track, neither is asked about any', async () => {
    for (const id of ['p', 'mara']) await tables.characters.update(id, { inventory: undefined });
    await tables.locations.update('boat', { items: undefined });
    await say('I sit down.', { things: [{ name: 'a coin', where: 'Rowan' }] });
    expect(model.asked[0]).not.toContain('carries');
    expect(model.kept[0]).not.toContain('things:');
    expect(await has('p')).toBe('');
    // The first one the author adds starts it.
    await addThing('w', 'p', 'a silver coin');
    await say('I flip it.', { things: [{ name: 'silver coin', where: 'gone' }] });
    expect(model.kept[1]).toContain('Things:\n- Rowan: a silver coin');
    expect(await has('p')).toBe('');
    // And it goes on once that one is spent.
    await say('I sit back.');
    expect(model.kept[2]).toContain('Things:\n(none yet)');
  });
});

describe('the author and things', () => {
  it('can say what one is and who has it now, or that it is gone', async () => {
    await changeThing('w', 't2', { note: 'dented, her father’s' });
    expect(((await tables.characters.get('mara')) as unknown as Character).inventory).toEqual([{ id: 't2', name: 'flask', qty: 1, note: 'dented, her father’s' }]);
    await changeThing('w', 't3', {}, 'p');
    expect([await has('p'), await lies('boat')]).toEqual(['brass key (opens the boathouse), tin box', '']);
    await changeThing('w', 't3', null);
    expect(await has('p')).toBe('brass key (opens the boathouse)');
  });

  it('the writing model thinks some up, for people and places that are there', async () => {
    model.draft = { things: [
      { name: 'the ferry timetable', note: 'a year out of date', who: 'the player' }, { name: 'ledger', note: 'two sets of figures', who: 'Mara' },
      { name: 'oar', place: 'the Boathouse', spot: 'by the door' }, { name: 'brass key', who: 'Rowan' }, { name: 'crown', who: 'The King' }, { name: '' }
    ] };
    const added = await draftThings('w');
    expect(added.map((i) => i.name)).toEqual(['ferry timetable', 'ledger', 'oar']);
    expect([await has('mara'), await lies('boat')]).toEqual(['flask, ledger (two sets of figures)', 'tin box (under the slip), oar (by the door)']);
    expect(model.wrote.create).toBe('write');
    expect(model.wrote.user).toContain('Things already there (write none of them again):\n- brass key (opens the boathouse): Rowan has it');
    expect(await tables.worlds.get('w')).toMatchObject({ things: true });
  });

  it('a fresh take lets go of the AI’s own that nobody has touched, and of nothing else', async () => {
    model.draft = { things: [{ name: 'pipe', note: 'never lit', who: 'Mara' }] };
    await draftThings('w', { anew: true });
    expect(model.wrote.user).not.toContain('flask');
    expect([await has('p'), await has('mara')]).toEqual(['brass key (opens the boathouse)', 'pipe (never lit)']);
    model.draft = { things: [] };
    await expect(draftThings('w', { anew: true })).rejects.toThrow('Nothing new came back');
    expect(await has('mara')).toBe('pipe (never lit)');
  });
});
