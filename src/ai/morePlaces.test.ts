import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Location } from '../types';
import { DEFAULT_AI, emptyCharacter, emptyLocation } from '../worldOps';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());

const call = vi.hoisted(() => ({ system: '', user: '', create: '' as string | undefined, reply: {} as Record<string, unknown>, meanwhile: null as (() => Promise<unknown>) | null }));
vi.mock('./utilityCall', async (original) => ({
  ...(await original<typeof import('./utilityCall')>()),
  utilityCall: async (opts: { system: string; user: string; create?: string }) => {
    Object.assign(call, { system: opts.system, user: opts.user, create: opts.create });
    await call.meanwhile?.();
    return call.reply;
  }
}));

import { resetFakeDb, tables } from '../test/fakeDb';
import { draftPlaces } from './morePlaces';

const places = async () => (await tables.locations.toArray()) as unknown as Location[];
const inside = async () => {
  const all = await places();
  return Object.fromEntries(all.map((p) => [p.name, all.find((q) => q.id === p.parentId)?.name ?? '']));
};

beforeEach(async () => {
  resetFakeDb();
  call.meanwhile = null;
  await tables.worlds.add({
    id: 'w', title: 'Hillcrest', line: 'A school on a cliff.', bible: '', ai: DEFAULT_AI, activeSeasonId: 's',
    walkOns: [{ id: 'oake', name: 'Mrs Oake', role: 'librarian', brief: '', by: 'ai', createdAt: 1 }]
  } as never);
  await tables.seasons.add({ id: 's', worldId: 'w', number: 1, premise: 'Term starts in the rain.' } as never);
  await tables.characters.add({ ...emptyCharacter('w', { name: 'Ada Vey', role: 'music teacher' }), id: 'ada' } as never);
  await tables.locations.add({ ...emptyLocation('w', { name: 'Hillcrest Academy', summary: 'A boarding school on a cliff.' }), id: 'school' } as never);
});

const library = { name: 'The library', also: ['the stacks', 'home'], inside: 'Hillcrest Academy', summary: 'Two floors of books. People revise here.', atmosphere: 'Dust and radiators.', inhabitants: 'Mrs Oake, until nine.', people: [], hidden: '' };

describe('the rest of the map', () => {
  it('several places at once, each inside the one it is in, with who is there', async () => {
    call.reply = { places: [
      { name: 'The back stair', inside: 'the library', summary: 'A stair nobody sweeps. It comes out by the kitchens.', hidden: 'The bottom step lifts.' }, library,
      { name: 'Skerry', inside: '', summary: 'The village under the cliff. The school goes there on Saturdays.' },
      { name: 'Music room', inside: 'Hillcrest', summary: 'Two pianos, one in tune.', people: ['Ada Vey', 'Nobody Known'] }
    ] };
    const added = await draftPlaces('w', { whole: true });
    expect(added.map((p) => p.name)).toEqual(['The back stair', 'The library', 'Skerry', 'Music room']);
    expect(await inside()).toEqual({ 'Hillcrest Academy': '', 'The back stair': 'The library', 'The library': 'Hillcrest Academy', Skerry: '', 'Music room': 'Hillcrest Academy' });
    expect(added[1]).toMatchObject({ aliases: ['the stacks'], atmosphere: 'Dust and radiators.', inhabitants: 'Mrs Oake, until nine.' });
    expect(added[3].residentIds).toEqual(['ada']);
    // The AI's words, so Redraft may replace them.
    expect(Object.keys(added[1].aiDraft ?? {}).sort()).toEqual(['atmosphere', 'inhabitants', 'name', 'summary']);
    expect(call.create).toBe('write');
    for (const part of ['Term starts in the rain.', '- Ada Vey: music teacher', 'Background people: Mrs Oake (librarian)', '- Hillcrest Academy: A boarding school on a cliff.', 'Write about 15: with the ones already there']) {
      expect(call.user).toContain(part);
    }
    expect(call.system).toContain('## How to write it');
  });

  it('what the author asks for decides which, and none is written twice', async () => {
    call.reply = { places: [library, { ...library, name: 'Library' }, { name: 'Hillcrest Academy', summary: 'Again.' }, { name: 'Nothing said' }] };
    expect((await draftPlaces('w', { note: 'somewhere to read' })).map((p) => p.name)).toEqual(['The library']);
    expect(call.user).toContain('The author asks for: "somewhere to read".');
    call.reply = { places: [{ name: 'Boat shed', summary: 'Six boats, five oars.' }] };
    await draftPlaces('w');
    expect(call.user).toContain('- The library (in Hillcrest Academy): Two floors of books.');
    expect(call.user).toContain('Write 4 more, unlike the ones already there.');
  });

  it('a place the story found meanwhile is not made a second time, nor any in a world that is gone', async () => {
    call.reply = { places: [library] };
    call.meanwhile = () => tables.locations.add({ ...emptyLocation('w', { name: 'Library', parentId: 'school' }), id: 'found' } as never);
    await expect(draftPlaces('w')).rejects.toThrow('No new place came back');
    call.reply = { places: [{ name: 'Boat shed', summary: 'Six boats.' }] };
    call.meanwhile = () => tables.worlds.delete('w');
    await expect(draftPlaces('w')).rejects.toThrow();
    expect((await places()).map((p) => p.name)).toEqual(['Hillcrest Academy', 'Library']);
  });
});
