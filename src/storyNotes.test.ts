import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Episode, Turn } from './types';

vi.mock('./db', async () => (await import('./test/fakeDb')).fakeDbModule());

import { forgetUntold } from './storyNotes';
import { resetFakeDb, tables } from './test/fakeDb';

const line = (id: string, createdAt: number, text: string): Turn => ({ id, worldId: 'w', episodeId: 'e', role: 'narrator', mode: null, text, createdAt });
const WAS = [
  line('t1', 10, 'Mara slid the ledger over the bar. "I forged the last page," she said.'),
  line('t2', 20, 'Rowan ordered the stew and asked after the ferry.'),
  line('t3', 30, 'Otto promised to mend the net before Saturday.')
];
const chapter = (over: Partial<Episode> = {}) => ({ id: 'e', worldId: 'w', seasonId: 's', number: 1, status: 'active', castIds: [], guests: [], createdAt: 1, ...over }) as unknown as Episode;
const texts = async (table: 'continuity' | 'threads') => (await tables[table].toArray()).map((r) => r.text);
const fact = (id: string, createdAt: number, text: string, over: Record<string, unknown> = {}) => ({ id, worldId: 'w', seasonId: 's', episodeId: 'e', source: 'auto', text, createdAt, ...over });
/** Take one line out, and look at what is left on file. */
const without = async (id: string, row = chapter()) => {
  await tables.episodes.put(row as never);
  const now = WAS.filter((t) => t.id !== id);
  await tables.turns.bulkPut(now as never[]);
  await forgetUntold(row, WAS, now);
};

beforeEach(async () => {
  resetFakeDb();
  await tables.worlds.add({ id: 'w', title: 'Harbour' });
  for (const [id, name] of [['mara', 'Mara'], ['otto', 'Otto'], ['p', 'Rowan']]) await tables.characters.add({ id, worldId: 'w', name, memories: [] });
});

describe('what only a removed line told', () => {
  it('goes from the facts and the threads; the rest stays', async () => {
    await tables.continuity.bulkAdd([
      fact('f1', 11, 'Mara forged the last page of the ledger.'),
      fact('f2', 21, 'Rowan asked about the ferry.'),
      fact('mine', 11, 'Mara forged the last page of the ledger.', { source: 'manual' }),
      fact('kept', 11, 'The forged page of the ledger matters.', { pinned: true })
    ]);
    await tables.threads.bulkAdd([
      { ...fact('th1', 12, 'Who paid for the forged page?'), status: 'open' }, { ...fact('th2', 31, 'Otto will mend the net before Saturday.'), status: 'open' }
    ]);
    await without('t1');
    expect((await tables.continuity.toArray()).map((f) => f.id)).toEqual(['f2', 'mine', 'kept']);
    expect(await texts('threads')).toEqual(['Otto will mend the net before Saturday.']);
  });

  it('goes from what people remember, and from the checkpoints a rewind goes back to', async () => {
    const told = { id: 'm1', episodeId: 'e', createdAt: 12, text: 'Told Rowan she forged the ledger page.' };
    const texted = { id: 'm2', episodeId: 'e', createdAt: 13, text: 'Wrote about the forged ledger page.', via: 'text' };
    const other = { id: 'm3', episodeId: 'older', createdAt: 2, text: 'The ledger page she forged was the first.' };
    await tables.characters.update('mara', { memories: [told, texted, other] });
    await tables.checkpoints.add({ id: 'c', worldId: 'w', episodeId: 'e', at: 25, people: [{ id: 'mara', memories: [told, other] }], episode: { runningSummary: 'She forged it.', castIds: [] }, places: [] });
    await without('t1');
    const kept = (await tables.characters.get('mara')) as unknown as { memories: Array<{ id: string }> };
    expect(kept.memories.map((m) => m.id)).toEqual(['m2', 'm3']);
    const point = (await tables.checkpoints.get('c')) as unknown as { people: Array<{ memories: Array<{ id: string }> }>; episode: Record<string, unknown> };
    expect(point.people[0].memories.map((m) => m.id)).toEqual(['m3']);
    expect(point.episode).toEqual({ castIds: [] });
  });

  it('a beat of the outline it had settled is ahead again', async () => {
    const beat = { id: 'b', text: 'Mara owns up to the ledger', status: 'done', note: 'Mara forged the page', settledBy: 't1' };
    const kept = { id: 'k', text: 'Otto promises the net', status: 'done', note: 'He promised to mend it', settledBy: 't3' };
    await without('t1', chapter({ plotTargets: [beat, kept] as never }));
    expect(((await tables.episodes.get('e')) as unknown as Episode).plotTargets).toEqual([{ id: 'b', text: 'Mara owns up to the ledger', status: 'pending' }, kept]);
  });

  it('goes from an ended chapter: its recap, its line, the lorebook, and a background person', async () => {
    await tables.worlds.update('w', {
      walkOns: [{ id: 'g', name: 'Ilse', lastEpisodeId: 'e', past: ['Sold them eels.', 'Heard Mara say she forged the page.'] }],
      lore: [
        { id: 'l1', name: 'The Forged Page', text: 'The last page of the harbour ledger, forged.', by: 'story', from: 'e' },
        { id: 'l2', name: 'The Ledger', text: 'The harbour keeps one.', now: 'Its last page is forged.', from: 'e' },
        { id: 'l3', name: 'Eel Night', text: 'Forged in winter, the last page of the year.' }
      ]
    });
    // Filed as the chapter closed, from all of it.
    await tables.continuity.add(fact('late', 40, 'Mara forged the last page of the ledger.'));
    await without('t1', chapter({
      status: 'ended', wrap: { recap: 'Mara admitted she forged the last page of the ledger. Rowan asked about the ferry.', line: 'Mara forged a page.', beats: [], guestEffects: [] }
    }));
    expect(((await tables.episodes.get('e')) as unknown as Episode).wrap).toEqual({ recap: 'Rowan asked about the ferry.', beats: [], guestEffects: [] });
    expect(await texts('continuity')).toEqual([]);
    const world = (await tables.worlds.get('w')) as unknown as { walkOns: Array<{ past: string[] }>; lore: unknown[] };
    expect(world.walkOns[0].past).toEqual(['Sold them eels.']);
    expect(world.lore).toEqual([{ id: 'l2', name: 'The Ledger', text: 'The harbour keeps one.' }, { id: 'l3', name: 'Eel Night', text: 'Forged in winter, the last page of the year.' }]);
  });

  it('a line put right takes nothing with it', async () => {
    await tables.continuity.add(fact('f1', 11, 'Mara forged the last page of the ledger.'));
    await tables.episodes.add(chapter() as never);
    const now = [{ ...WAS[0], text: WAS[0].text.replace('slid', 'pushed') }, ...WAS.slice(1)];
    await tables.turns.bulkAdd(now as never[]);
    await forgetUntold(chapter(), WAS, now);
    expect(await texts('continuity')).toHaveLength(1);
  });
});
