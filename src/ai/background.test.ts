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

  it('a build says how big the world is, and names whoever the notes named', async () => {
    call.reply = { people: [{ name: 'Old Tom', role: 'barman' }] };
    await draftBackground('w', { size: 'big', include: ['Old Tom: the barman'] });
    expect(call.user).toContain("The author's notes name these people, so each of them is in it, as the notes have them:\n- Old Tom: the barman");
    expect(call.user).toContain('Write 10 to 14, so that this world is full wherever its main cast goes. Those the author named come first.');
    await tables.worlds.update('w', { walkOns: [] });
    await draftBackground('w', { size: 'small', include: ['A', 'B', 'C', 'D', 'E'] });
    expect(call.user).toContain('Write 5: the faces around a story between a few people.');
  });

  it('a fresh take replaces only the AI\'s own whom the story has not met', async () => {
    const one = (id: string, name: string, over = {}) => ({ id, name, role: 'r', brief: '', voice: '', by: 'ai', createdAt: 1, ...over });
    await tables.worlds.update('w', { walkOns: [
      one('a', 'Old Tom'), one('b', 'Pru', { by: 'author' }), one('c', 'Coach Dunn', { lastEpisodeId: 'e' }), one('d', 'Mrs Hale')
    ] });
    await tables.episodes.add({ id: 'e2', worldId: 'w', number: 1, guests: [{ id: 'd', name: 'Mrs Hale' }] } as never);
    call.reply = { people: [{ name: 'Old Tom', role: 'harbour pilot' }, { name: 'Pru', role: 'again' }, { name: 'Wen', role: 'cook' }] };
    await draftBackground('w', { anew: true });
    expect(call.user).toContain('- Pru (r)');
    expect(call.user).toContain('- Mrs Hale (r)');
    expect(call.user).not.toContain('- Old Tom (r)');
    expect(call.user).toContain('Write 4, unlike the ones already there.');
    expect((await people()).map((w) => [w.name, w.role])).toEqual([['Pru', 'r'], ['Coach Dunn', 'r'], ['Mrs Hale', 'r'], ['Old Tom', 'harbour pilot'], ['Wen', 'cook']]);
  });

  it('knows where the player comes from, and that somebody is still there', async () => {
    await tables.characters.add({ ...emptyCharacter('w', { name: 'Sam', role: 'deckhand', isPlayer: true, summary: 'You are new here.', backstory: 'You grew up inland, with your grandmother Pearl.' }), id: 'you' } as never);
    call.reply = { people: [{ name: 'Pearl', role: 'Sam’s grandmother', age: '74', brief: 'Writes every Sunday.' }] };
    await draftBackground('w');
    expect(call.user).toContain('- Sam: the player, deckhand. You are new here. You grew up inland, with your grandmother Pearl.');
    expect(call.system).toContain("somebody from the player's home or life before this");
  });

  it('says so when nobody new came back', async () => {
    call.reply = { people: [{ name: 'Ada Vey', role: 'barista' }] };
    await expect(draftBackground('w')).rejects.toThrow('Nobody new came back');
    expect(await people()).toEqual([]);
  });
});
