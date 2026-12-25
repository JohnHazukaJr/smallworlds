import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SceneArt } from '../play/artRows';

const fake = vi.hoisted(() => {
  type Row = Record<string, unknown> & { id: string };
  class Table {
    rows = new Map<string, Row>();
    get = async (id: string) => this.rows.get(id);
    put = async (row: Row) => { this.rows.set(row.id, row); };
    bulkDelete = async (ids: string[]) => { for (const id of ids) this.rows.delete(id); };
    where = (field: string) => ({
      equals: (v: unknown) => {
        const query = (list: () => Row[]) => ({
          primaryKeys: async () => list().map((r) => r.id),
          toArray: async () => list(),
          first: async () => list()[0],
          filter: (fn: (r: Row) => boolean) => query(() => list().filter(fn))
        });
        return query(() => [...this.rows.values()].filter((r) => r[field] === v));
      }
    });
  }
  const db = {
    worlds: new Table(), characters: new Table(), locations: new Table(), sceneArt: new Table(),
    transaction: async (_mode: string, _tables: unknown, fn: () => Promise<unknown>) => fn()
  };
  /** Requests waiting for an answer, by what was asked for. */
  const open = new Map<string, { resolve: (v: unknown) => void; reject: (e: unknown) => void; opts: Record<string, unknown> }>();
  const ask = (name: string, opts: Record<string, unknown>) => new Promise((resolve, reject) => {
    open.set(name, { resolve, reject, opts });
    (opts.signal as AbortSignal | undefined)?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  });
  return { db, open, ask };
});

vi.mock('../db', () => ({ db: fake.db, guardStorage: (fn: () => Promise<unknown>) => fn(), blobToDataUrl: async (b: Blob) => `data:${b.type}` }));
vi.mock('../ai/portrait', () => ({ rememberedPortraitStyle: () => 'realistic' }));
vi.mock('../ai/sceneArt', () => {
  type Opts = Record<string, unknown> & { place?: { id: string }; character?: { id: string } };
  return {
    makePlaceArt: (o: Opts) => fake.ask(`place:${o.place!.id}`, o),
    makeNightArt: (o: Opts) => fake.ask(`night:${o.place!.id}`, o),
    makeFrontArt: (o: Opts) => fake.ask(`front:${o.place!.id}`, o),
    makePersonArt: (o: Opts) => fake.ask(`${o.view}:${o.character!.id}`, o),
    makeClipArt: (kind: string, o: Opts) => fake.ask(kind, o),
    makeMapArt: (o: Opts) => fake.ask('map', o)
  };
});

import { artJob, sceneJobs } from '../play/artNeeds';
import { deleteArt, dismissArt, keepArt, makeArt, stopArt, useArtDesk } from './artDesk';

const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const states = () => Object.fromEntries(useArtDesk.getState().jobs.map((j) => [j.id, j.state]));
const kept = () => [...fake.db.sceneArt.rows.keys()].sort();
const asked = () => [...fake.open.keys()];
const answer = async (name: string, extra: Record<string, unknown> = {}) => {
  const wait = fake.open.get(name);
  if (!wait) throw new Error(`${name} was never asked for: ${asked().join(', ')}`);
  fake.open.delete(name);
  wait.resolve({ blob: new Blob(['x'], { type: 'image/webp' }), model: 'm', cost: 0.02, ...extra });
  await settle();
};
const refuse = async (name: string, error: unknown) => {
  const wait = fake.open.get(name)!;
  fake.open.delete(name);
  wait.reject(error);
  await settle();
};

const quay = { id: 'q', name: 'The Quay' };
const mara = { id: 'm', name: 'Mara' };
const scene = sceneJobs({ place: quay, people: [mara], walks: true, faces: true, living: false, idles: false });

beforeEach(async () => {
  stopArt();
  dismissArt();
  await settle();
  fake.open.clear();
  for (const t of [fake.db.worlds, fake.db.characters, fake.db.locations, fake.db.sceneArt]) t.rows.clear();
  fake.db.worlds.rows.set('w', { id: 'w' });
  fake.db.locations.rows.set('q', { id: 'q', worldId: 'w', name: 'The Quay' });
  fake.db.characters.rows.set('m', { id: 'm', worldId: 'w', name: 'Mara', age: '34' });
  fake.db.characters.rows.set('p', { id: 'p', worldId: 'w', name: 'Rowan', isPlayer: true, appearance: '1.50 m tall' });
});

describe('making a scene\'s pictures', () => {
  it('makes them in order, each once what it is made from is there, and keeps them', async () => {
    await makeArt('w', scene);
    await settle();
    expect(asked()).toEqual(['place:q', 'standing:m']);
    await answer('place:q');
    // Three at most: the standing picture, and now the night and the foreground.
    expect(asked()).toEqual(['standing:m', 'night:q', 'front:q']);
    expect(fake.open.get('night:q')!.opts.day).toBe('data:image/webp');
    await answer('standing:m', { feet: { x: 0.5, w: 0.3, soles: [] } });
    expect(asked()).toEqual(['night:q', 'front:q', 'face:m']);
    // The same clothes in every picture of them.
    expect(fake.open.get('face:m')!.opts.standing).toBe('data:image/webp');
    await answer('night:q');
    await answer('front:q');
    await answer('face:m');
    await answer('side:m');
    await answer('walk', { backing: [0, 1, 0], body: { x: 0.5, top: 0.1, bottom: 0.9 } });
    expect(useArtDesk.getState().jobs).toEqual([]);
    expect(kept()).toEqual(['face:m', 'front:q', 'night:q', 'place:q', 'side:m', 'standing:m', 'walk:m']);
    expect(fake.db.sceneArt.rows.get('standing:m')).toMatchObject({ worldId: 'w', ownerId: 'm', kind: 'standing', cost: 0.02, feet: { x: 0.5 } });
  });

  it('paints the map from every place, and stopping it leaves the rest alone', async () => {
    const map = artJob('map', { id: 'w', name: 'Saltmere' });
    await makeArt('w', [map, ...scene.slice(0, 1)]);
    await settle();
    expect(asked()).toEqual(['map', 'place:q']);
    expect((fake.open.get('map')!.opts.places as Array<{ id: string }>).map((p) => p.id)).toEqual(['q']);
    stopArt('map:w');
    await settle();
    expect(states()).toEqual({ 'place:q': 'making' });
    await makeArt('w', [map]);
    await settle();
    await answer('map');
    expect(fake.db.sceneArt.rows.get('map:w')).toMatchObject({ kind: 'map', ownerId: 'w', worldId: 'w' });
  });

  it('looks from the player\'s own height', async () => {
    await makeArt('w', scene.slice(0, 1));
    await settle();
    expect(fake.open.get('place:q')!.opts.eyes).toBeCloseTo(1.4, 1);
  });

  it('is asked for once, however often the button is pressed', async () => {
    await makeArt('w', scene.slice(0, 1));
    await makeArt('w', scene.slice(0, 1));
    await settle();
    expect(useArtDesk.getState().jobs).toHaveLength(1);
  });
});

describe('when something goes wrong', () => {
  it('a failure takes what depended on it along, the rest goes on, and it can be tried again', async () => {
    await makeArt('w', scene);
    await settle();
    await refuse('standing:m', new Error('no'));
    expect(states()).toEqual({ 'place:q': 'making', 'standing:m': 'failed', 'night:q': 'waiting', 'front:q': 'waiting' });
    await makeArt('w', [scene[1]]);
    await settle();
    expect(states()['standing:m']).toBe('making');
  });

  it('an empty balance stops the rest instead of failing them one by one', async () => {
    await makeArt('w', scene);
    await settle();
    await refuse('place:q', Object.assign(new Error('Insufficient credits'), { status: 402 }));
    expect(states()).toEqual({ 'place:q': 'failed', 'standing:m': 'making' });
    dismissArt('place:q');
    expect(states()).toEqual({ 'standing:m': 'making' });
  });

  it('Stop ends everything quietly and keeps what is finished', async () => {
    await makeArt('w', scene);
    await settle();
    await answer('place:q');
    stopArt();
    await settle();
    expect(useArtDesk.getState().jobs).toEqual([]);
    expect(kept()).toEqual(['place:q']);
  });

  it('a picture of someone deleted meanwhile is not kept', async () => {
    await makeArt('w', [scene[1]]);
    await settle();
    fake.db.characters.rows.delete('m');
    await answer('standing:m');
    expect(kept()).toEqual([]);
  });
});

it('a new picture clears the ones made from the old one, and so does deleting it', async () => {
  const row = (kind: SceneArt['kind'], ownerId: string) => ({ worldId: 'w', ownerId, kind, blob: new Blob([]), model: 'm' });
  for (const kind of ['place', 'night', 'front'] as const) await keepArt(row(kind, 'q'));
  expect(kept()).toEqual(['front:q', 'night:q', 'place:q']);
  await keepArt(row('place', 'q'));
  expect(kept()).toEqual(['place:q']);
  for (const kind of ['standing', 'side', 'walk'] as const) await keepArt(row(kind, 'm'));
  await deleteArt('side', 'm');
  expect(kept()).toEqual(['place:q', 'standing:m']);
});
