import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./db', async () => (await import('./test/fakeDb')).fakeDbModule());

import { rowChange, undoDiff, whatChanged, withoutChats } from './storyDiff';
import { resetFakeDb, tables } from './test/fakeDb';

const person = async () => (await tables.characters.get('mara')) as unknown as Record<string, unknown>;
const memory = (id: string, over: Record<string, unknown> = {}) => ({ id, text: id, ...over });

beforeEach(async () => {
  resetFakeDb();
  await tables.worlds.add({ id: 'w', title: 'Harbour', updatedAt: 1 });
  await tables.characters.add({ id: 'mara', worldId: 'w', name: 'Mara', memories: [memory('a')], state: { emotion: 'calm' }, updatedAt: 1 });
  await tables.turns.add({ id: 't1', worldId: 'w', episodeId: 'e', text: 'Rain.', createdAt: 5 });
  await tables.threads.add({ id: 'th', worldId: 'w', text: 'The ledger.', status: 'open' });
});

describe('a change to the story, undone', () => {
  it('puts back rows it took out, takes out rows it made, and resets the fields it changed', async () => {
    const { diff } = await whatChanged('w', ['e'], async () => {
      await tables.turns.delete('t1');
      await tables.threads.add({ id: 'new', worldId: 'w', text: 'Who rang?', status: 'open' });
      await tables.characters.update('mara', { state: { emotion: 'angry' }, goal: 'leave', updatedAt: 9 });
    });
    expect(diff.gone.map((g) => [g.table, g.row.id])).toEqual([['turns', 't1']]);
    expect(diff.added).toEqual([{ table: 'threads', id: 'new' }]);
    expect(diff.changed).toEqual([{ table: 'characters', id: 'mara', fields: ['state', 'goal'], before: { state: { emotion: 'calm' } }, after: { state: { emotion: 'angry' }, goal: 'leave' } }]);

    await undoDiff(diff);
    expect(await tables.turns.get('t1')).toMatchObject({ text: 'Rain.', createdAt: 5 });
    expect(await tables.threads.get('new')).toBeUndefined();
    expect(await person()).toMatchObject({ state: { emotion: 'calm' } });
    expect('goal' in (await person())).toBe(false);
  });

  it('leaves alone what the player has done since', async () => {
    const { diff } = await whatChanged('w', ['e'], () => tables.characters.update('mara', { memories: [], state: { emotion: 'angry' } }));
    // Since then: her card was edited, and she got a text.
    await tables.characters.update('mara', { name: 'Mara Vey', memories: [memory('chat')] });
    await undoDiff(diff);
    expect(await person()).toMatchObject({ name: 'Mara Vey', state: { emotion: 'calm' } });
    expect(((await person()).memories as Array<{ id: string }>).map((m) => m.id)).toEqual(['a', 'chat']);
  });

  it('can be stored: it survives JSON', async () => {
    const { diff } = await whatChanged('w', ['e'], () => tables.characters.update('mara', { goal: 'leave' }));
    await undoDiff(JSON.parse(JSON.stringify(diff)));
    expect('goal' in (await person())).toBe(false);
  });

  it('a row is changed only when something in it is', () => {
    const row = { id: 'x', list: [{ id: '1', n: 1 }], updatedAt: 1 };
    expect(rowChange('turns', row, { ...structuredClone(row), updatedAt: 2 } as never)).toBeNull();
    expect(rowChange('turns', row, { ...row, gone: undefined } as never)).toBeNull();
    expect(rowChange('turns', row, { ...row, list: [{ id: '1', n: 2 }] } as never)?.fields).toEqual(['list']);
  });

  it('a chat that went on during a page turn is not part of it', async () => {
    const { diff } = await whatChanged('w', [], async () => {
      await tables.messages.add({ id: 'm', worldId: 'w', text: 'hey' });
      await tables.characters.update('mara', { memories: [memory('a'), memory('close'), memory('chat', { via: 'text' })] });
    });
    await undoDiff(withoutChats(diff));
    expect(await tables.messages.get('m')).toBeTruthy();
    expect(((await person()).memories as Array<{ id: string }>).map((m) => m.id)).toEqual(['a', 'chat']);
  });
});
