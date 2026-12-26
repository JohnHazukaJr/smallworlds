import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { World } from '../types';
import { DEFAULT_AI, emptyCharacter, emptyLocation } from '../worldOps';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());

const call = vi.hoisted(() => ({ system: '', user: '', create: '' as string | undefined, reply: {} as Record<string, unknown> }));
vi.mock('./utilityCall', async (original) => ({
  ...(await original<typeof import('./utilityCall')>()),
  utilityCall: async (opts: { system: string; user: string; create?: string }) => {
    Object.assign(call, { system: opts.system, user: opts.user, create: opts.create });
    return call.reply;
  }
}));

import { resetFakeDb, tables } from '../test/fakeDb';
import { draftBackground } from './background';

const people = async () => ((await tables.worlds.get('w')) as unknown as World).walkOns ?? [];

beforeEach(async () => {
  resetFakeDb();
  await tables.worlds.add({ id: 'w', title: 'Harbour', line: 'A harbour town.', bible: '', ai: DEFAULT_AI, activeSeasonId: 's' } as never);
  await tables.seasons.add({ id: 's', worldId: 'w', number: 1, premise: 'The ferry is late.' } as never);
  await tables.characters.add({ ...emptyCharacter('w', { name: 'Ada Vey', role: 'barista' }), id: 'ada' } as never);
  await tables.locations.add({ ...emptyLocation('w', { name: 'Long Room', summary: 'A bar on the quay.' }), id: 'bar' } as never);
});

describe('writing background people', () => {
  it('the writing model writes them from the whole world, and they are saved at their places', async () => {
    call.reply = { people: [
      { name: 'Old Tom', role: 'barman', age: 'sixties', brief: 'One glass, polished all night.', voice: 'Grunts.', place: 'the Long Room' },
      { name: 'Ada', role: 'somebody else' }, { name: '' }
    ] };
    const added = await draftBackground('w');
    expect(added.map((w) => w.name)).toEqual(['Old Tom']);
    expect(await people()).toMatchObject([{ name: 'Old Tom', placeId: 'bar', by: 'ai', age: 'sixties' }]);
    expect(call.create).toBe('write');
    expect(call.user).toContain('The ferry is late.');
    expect(call.user).toContain('- Ada Vey: barista');
    expect(call.user).toContain('- Long Room: A bar on the quay.');
    expect(call.user).toContain('Write as many as this world would have around its main cast');
    // The rules for a general-audience world, and for young people, come from the one creation brief.
    expect(call.system).toContain('## How to write it');
  });

  it('asked again, it writes others, and what the author asks for decides who', async () => {
    call.reply = { people: [{ name: 'Old Tom', role: 'barman' }] };
    await draftBackground('w');
    call.reply = { people: [{ name: 'Old Tom', role: 'barman' }, { name: 'Pru', role: 'ferry clerk', age: '30' }] };
    await draftBackground('w');
    expect(call.user).toContain('Background people already there:\n- Old Tom (barman)');
    expect(call.user).toContain('Write 4 more, unlike the ones already there.');
    expect((await people()).map((w) => w.name)).toEqual(['Old Tom', 'Pru']);
    call.reply = { people: [{ name: 'Coach Dunn', role: 'rowing coach', age: '50' }] };
    await draftBackground('w', { note: 'the rowing club' });
    expect(call.user).toContain('The author asks for: "the rowing club".');
  });

  it('says so when nobody new came back', async () => {
    call.reply = { people: [{ name: 'Ada Vey', role: 'barista' }] };
    await expect(draftBackground('w')).rejects.toThrow('Nobody new came back');
    expect(await people()).toEqual([]);
  });
});
