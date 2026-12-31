import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Episode, LoreEntry, Season, World } from '../types';
import { DEFAULT_AI, emptyCharacter, emptyLocation } from '../worldOps';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());

const model = vi.hoisted(() => ({
  asked: [] as string[], filed: [] as string[], filing: {} as Record<string, unknown>, draft: {} as Record<string, unknown>,
  reply: '', wrote: { system: '', user: '', create: '' as string | undefined }
}));
vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  streamChat: async (req: { system: string; messages: { content: string }[] }) => {
    model.asked.push([req.system, ...req.messages.map((m) => m.content)].join('\n'));
    return { text: model.reply };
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
    if (req.tool) return {};
    model.filed.push(`${req.system}\n${req.user}`);
    return model.filing;
  }
}));

import { resetFakeDb, tables } from '../test/fakeDb';
import { addLore, editLore, removeLore } from '../lore';
import { commitSoftEpisodeWrap, waitForPostTurn, writeTurn } from './engine';
import { draftLore, writeLore } from './lore';

const court: LoreEntry = { id: 'l1', name: 'Tide Court', also: ['the Court'], text: 'The Tide Court settles quarrels between boats. It sits on the first Monday, in the net loft.' };
const skerry: LoreEntry = { id: 'l2', name: 'Skerry', text: 'A game with six flat stones and a chalk line. Loser buys.', by: 'ai' };
const world = {
  id: 'w', title: 'Harbour', line: 'A harbour town.', bible: '', ai: { ...DEFAULT_AI, chapterCurrents: false, offscreenLife: false },
  activeSeasonId: 's', calendar: { currentDay: 12, system: '', episodeAdvanceDays: 1 }, lore: [court, skerry]
} as unknown as World;
const season = { id: 's', worldId: 'w', number: 1, premise: 'The ferry is late.', plotTargets: [] } as unknown as Season;
const stored = async () => ((await tables.worlds.get('w')) as unknown as World).lore ?? [];
const chapter = async () => (await tables.episodes.get('e')) as unknown as Episode;
const say = async (input: string, reply = '@narration\nRain on the glass.\n@Mara\n"You came."') => {
  model.reply = reply;
  await writeTurn({ world: (await tables.worlds.get('w')) as unknown as World, season, episode: await chapter(), mode: 'play', input, length: 'beat', onDelta: () => undefined });
  await waitForPostTurn();
};

beforeEach(async () => {
  resetFakeDb();
  Object.assign(model, { asked: [], filed: [], filing: {}, draft: {}, reply: '' });
  await tables.worlds.add(world as never);
  await tables.seasons.add(season as never);
  await tables.episodes.add({
    id: 'e', worldId: 'w', seasonId: 's', number: 1, title: '', location: 'Long Room', locationId: 'bar', castIds: ['p', 'mara'],
    guests: [], storyDay: 12, status: 'active', createdAt: 1, updatedAt: 1
  } as never);
  await tables.characters.add(emptyCharacter('w', { id: 'p', name: 'Rowan', age: '30', isPlayer: true }) as never);
  await tables.characters.add(emptyCharacter('w', { id: 'mara', name: 'Mara', age: '34' }) as never);
  await tables.locations.add(emptyLocation('w', { id: 'bar', name: 'Long Room' }) as never);
});

const HEAD = '## The world, where it touches this moment\n';

describe('the lorebook in play', () => {
  it('the writer reads an entry when the player brings it up, and not before', async () => {
    await say('I sit down.');
    expect(model.asked[0]).not.toContain(HEAD);
    await say('"What did the Court decide?"');
    expect(model.asked[1]).toContain(`${HEAD}- Tide Court: ${court.text}`);
    expect(model.asked[1]).not.toContain('chalk line');
  });

  it('and when the story does', async () => {
    await say('I sit down.', '@narration\nTwo old men are bent over a game of skerry by the window.');
    await say('I watch them.');
    expect(model.asked[1]).toContain(`${HEAD}- Skerry: ${skerry.text}`);
  });

  it('a closing chapter adds what it showed of the world, and says how something stands now', async () => {
    await say('"What did the Court decide?"');
    model.filing = { lore: [
      { name: 'the Court', now: 'It has moved to the chapel since the fire.' },
      { name: 'Lamplighters', text: 'A guild of six who keep the harbour lamps lit, paid by the Court.' },
      { name: 'Mara', text: 'She keeps the books at the Long Room and will not lend a penny.' }
    ] };
    await commitSoftEpisodeWrap(world, season, await chapter());
    const asked = model.filed.find((f) => f.includes('continuity editor'))!;
    expect(asked).toContain(`Lorebook:\n- Tide Court: ${court.text}\n- Skerry: A game with six flat stones and a chalk line.`);
    // What a chapter filed says which chapter it was, so it can go when that chapter is taken back.
    expect(await stored()).toEqual([
      { ...court, now: 'It has moved to the chapel since the fire.', from: 'e' }, skerry,
      expect.objectContaining({ name: 'Lamplighters', by: 'story', from: 'e' })
    ]);
  });

  it('a world without one is not asked for any', async () => {
    await tables.worlds.update('w', { lore: undefined });
    model.filing = { lore: [{ name: 'Lamplighters', text: 'A guild of six who keep the harbour lamps lit.' }] };
    await say('I sit down.');
    await commitSoftEpisodeWrap(world, season, await chapter());
    expect(model.filed.join('\n')).not.toMatch(/lore/i);
    expect(await stored()).toEqual([]);
  });
});

describe('writing it', () => {
  it('the author adds one by name, once, and an edit makes it theirs', async () => {
    const id = await addLore('w', '  The Lamplighters ');
    expect(await addLore('w', 'lamplighters')).toBe(id);
    expect(await addLore('w', 'the court')).toBe('l1');
    expect(await addLore('w', ' ')).toBeNull();
    await editLore('w', id!, { text: 'Six of them.', also: ['lampmen'] });
    await editLore('w', 'l2', { text: 'A drinking game.', now: '' });
    await removeLore('w', 'l1');
    expect(await stored()).toEqual([{ id: 'l2', name: 'Skerry', text: 'A drinking game.' }, { id, name: 'The Lamplighters', text: 'Six of them.', also: ['lampmen'] }]);
  });

  it('the writing model writes some, none of them twice and none for a person or place', async () => {
    model.draft = { entries: [
      { name: 'Harbour dues', also: ['the tenth', 'the Court'], text: 'Every boat pays a tenth of its catch at the steps.' },
      { name: 'Tide Court', text: 'Again.' }, { name: 'Mara', text: 'A person.' }, { name: 'Long Room', text: 'A place.' }, { name: 'Empty', text: '' }
    ] };
    const added = await draftLore('w', { note: 'money' });
    expect(added).toEqual([{ id: expect.any(String), name: 'Harbour dues', also: ['the tenth'], text: 'Every boat pays a tenth of its catch at the steps.', by: 'ai' }]);
    expect(model.wrote.create).toBe('write');
    expect(model.wrote.user).toContain('Already in the lorebook (write none of it again):\n- Tide Court');
    expect(model.wrote.user).toContain('The author asks for: "money"');
    expect(await stored()).toHaveLength(3);
  });

  it('one the author has only named is written for them, unless they got there first', async () => {
    const id = (await addLore('w', 'Smoke Night'))!;
    model.draft = { entries: [{ name: 'The Smoke Night', also: ['the fires'], text: 'Fires along the shore on the shortest day.' }] };
    await writeLore('w', { id, name: 'Smoke Night' });
    expect(model.wrote.user).toContain('Write one entry: "Smoke Night".');
    expect((await stored()).at(-1)).toEqual({ id, name: 'Smoke Night', also: ['the fires'], text: 'Fires along the shore on the shortest day.', by: 'ai' });
    await editLore('w', id, { text: 'Mine.' });
    await writeLore('w', { id, name: 'Smoke Night' });
    expect((await stored()).at(-1)!.text).toBe('Mine.');
  });

  it('a fresh take lets go of the AI’s own that nobody has touched, and of nothing else', async () => {
    model.draft = { entries: [{ name: 'Smoke Night', text: 'Fires along the shore on the shortest day.' }] };
    await draftLore('w', { anew: true });
    expect(model.wrote.user).not.toContain('Skerry');
    expect((await stored()).map((e) => e.name)).toEqual(['Tide Court', 'Smoke Night']);
    model.draft = { entries: [] };
    await expect(draftLore('w', { anew: true })).rejects.toThrow('Nothing new came back');
    expect(await stored()).toHaveLength(2);
  });
});
