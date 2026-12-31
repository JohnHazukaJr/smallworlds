import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Episode, Season, World } from '../types';
import { DEFAULT_AI } from '../worldOps';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());

const model = vi.hoisted(() => ({ recap: '', filing: {} as Record<string, unknown>, asked: [] as Array<{ kind: string; system: string; user: string }> }));
vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  streamChat: async (req: { system: string; messages: Array<{ content: string }> }) => {
    model.asked.push({ kind: 'recap', system: req.system, user: req.messages.at(-1)!.content });
    return { text: model.recap };
  }
}));
vi.mock('./models', async (original) => ({
  ...(await original<typeof import('./models')>()),
  proseModelFor: () => ({ provider: { id: 'or', label: 'OR', kind: 'openai', baseUrl: '', apiKey: 'k' }, model: 'test/writer' }),
  utilityModelFor: () => ({ provider: { id: 'or', label: 'OR', kind: 'openai', baseUrl: '', apiKey: 'k' }, model: 'test/helper' })
}));
vi.mock('./utilityCall', async (original) => ({
  ...(await original<typeof import('./utilityCall')>()),
  utilityCall: async ({ system, user }: { system: string; user: string }) => {
    model.asked.push({ kind: 'filing', system, user });
    return model.filing;
  }
}));

import { resetFakeDb, tables } from '../test/fakeDb';
import { commitSoftEpisodeWrap, turnChapterOver } from './engine';

const world = {
  id: 'w', title: 'Harbour', ai: { ...DEFAULT_AI, offscreenLife: false }, activeSeasonId: 's',
  calendar: { currentDay: 12, system: '' }
} as unknown as World;
const season = { id: 's', worldId: 'w', number: 1, premise: '', plotTargets: [] } as unknown as Season;
const episode = {
  id: 'e', worldId: 'w', seasonId: 's', number: 4, title: '', location: 'Long Room', locationId: null,
  castIds: ['p'], guests: [], wrap: null, storyDay: 12, status: 'active', createdAt: 1, updatedAt: 1
} as unknown as Episode;

/** A chapter of `count` turns, each as long as an ordinary reply. */
const fill = async (count: number, chars: number, ending: string) => {
  for (let i = 0; i < count; i++) {
    const text = i === count - 1 ? ending : `Beat ${i}. ${'The rain keeps on. '.repeat(Math.ceil(chars / 19))}`.slice(0, chars);
    await tables.turns.add({ id: `t${i}`, worldId: 'w', episodeId: 'e', role: 'narrator', mode: null, text, createdAt: i } as never);
  }
};

beforeEach(async () => {
  resetFakeDb();
  Object.assign(model, { recap: 'It rained, and the lamp went out.', filing: {}, asked: [] });
  await tables.worlds.add(world as never);
  await tables.seasons.add(season as never);
  await tables.episodes.add(episode as never);
});

describe('closing a long chapter', () => {
  it('the recap and the filing both read how it ended', async () => {
    await fill(60, 1200, 'Ada pockets the ledger and the lamp goes out.');
    await commitSoftEpisodeWrap(world, season, episode);
    expect(model.asked.map((a) => a.kind).sort()).toEqual(['filing', 'recap']);
    for (const { kind, user } of model.asked) {
      // Not toContain: a failure would print the whole chapter.
      expect(user.includes('Ada pockets the ledger and the lamp goes out.'), kind).toBe(true);
      expect(user.includes('Beat 0.'), kind).toBe(true);
      // "Tomorrow" in a recap was still tomorrow a day later, so both know the date and name the day.
      expect(user, kind).toMatch(/It ends on \w+, \d+ \w+\./);
      expect(user.length, kind).toBeLessThan(16_000);
    }
  });
});

describe('what a chapter leaves open', () => {
  const thread = (id: string, text: string, over = {}) => tables.threads.add({ id, worldId: 'w', seasonId: 's', text, openedLabel: '', status: 'open', createdAt: 1, ...over } as never);
  const open = async () => (await tables.threads.toArray()).filter((t) => t.status === 'open').map((t) => t.text);

  it('is asked thread by thread, and the small ones close with the chapter', async () => {
    await fill(3, 200, 'Ada pockets the ledger and the lamp goes out.');
    await thread('a', 'Who will fetch the bread?', { createdAt: 1 });
    await thread('b', 'Who burned the mill?', { createdAt: 2 });
    await thread('c', 'Will Ada ever go home?', { createdAt: 3, source: 'manual' });
    await thread('d', 'The author watches this one.', { createdAt: 4, pinned: true });
    model.filing = { open: [{ n: 1, still: 'no' }, { n: 2, still: 'yes' }, { n: 3, still: 'no' }, { n: 9, still: 'no' }] };
    await commitSoftEpisodeWrap(world, season, episode);
    const { user, system } = model.asked.find((a) => a.kind === 'filing')!;
    expect(user).toContain('Open threads:\n1. Who will fetch the bread?\n2. Who burned the mill?\n');
    expect(user).not.toContain('Will Ada ever go home?');
    expect(system).toContain('open: one row for every number under Open threads.');
    expect(await open()).toEqual(['Who burned the mill?', 'Will Ada ever go home?', 'The author watches this one.']);
  });

  it('with nothing open, it is not asked', async () => {
    await fill(3, 200, 'Ada pockets the ledger and the lamp goes out.');
    await commitSoftEpisodeWrap(world, season, episode);
    expect(model.asked.find((a) => a.kind === 'filing')!.system).not.toContain('Open threads');
  });
});

describe('a closed chapter in the story so far', () => {
  const closed = async () => (await tables.episodes.get('e')) as unknown as Episode;
  const named = { title: '“The Lamp Goes Out”', line: 'Ada pockets the ledger while the lamp is out, and nobody sees but Sam.' };

  it('gets a title and a line of its own', async () => {
    await fill(3, 200, 'Ada pockets the ledger and the lamp goes out.');
    model.filing = named;
    const notices: string[] = [];
    const turned = await turnChapterOver(world, season, 'e', { automatic: true, onNotice: (n) => notices.push(n) });
    expect(await closed()).toMatchObject({ title: 'The Lamp Goes Out', wrap: { line: named.line, recap: 'It rained, and the lamp went out.' } });
    expect(notices[0]).toBe('Chapter 4, “The Lamp Goes Out”, closes here; the story goes on in chapter 5.');
    expect(turned?.next.title).toBe('');
  });

  it('a title that only names the place gives way, the author\'s own does not', async () => {
    await fill(3, 200, 'Ada pockets the ledger and the lamp goes out.');
    model.filing = named;
    await tables.episodes.update('e', { title: 'Long Room' });
    await commitSoftEpisodeWrap(world, season, (await closed()));
    expect((await closed()).title).toBe('The Lamp Goes Out');
    await tables.episodes.update('e', { title: 'What the Lamp Saw' });
    await commitSoftEpisodeWrap(world, season, (await closed()));
    expect((await closed()).title).toBe('What the Lamp Saw');
  });

  it('a filing that brings neither leaves both alone', async () => {
    await fill(3, 200, 'Ada pockets the ledger and the lamp goes out.');
    model.filing = { title: 7, line: null };
    await commitSoftEpisodeWrap(world, season, (await closed()));
    expect(await closed()).toMatchObject({ title: '' });
    expect((await closed()).wrap!.line).toBeUndefined();
  });
});
