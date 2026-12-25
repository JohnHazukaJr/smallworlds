import { describe, expect, it } from 'vitest';
import { dataUrlToBlob, prepareImport, type WorldExport } from '../db';
import { artFromFile, artId, madeFrom, readNotes, type SceneArtExport } from './artRows';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const MP4 = 'data:video/mp4;base64,AAAAIGZ0eXA=';
const feet = { x: 0.5, w: 0.3, soles: [{ x: 0.4, w: 0.1, up: 0 }] };
const read = (raw: unknown) => artFromFile('w', raw, dataUrlToBlob);

describe('a picture from a world file', () => {
  it('comes back as the row it was saved from', () => {
    const row = read({ kind: 'standing', ownerId: 'mara', data: PNG, model: 'm', cost: 0.03, createdAt: 5, feet });
    expect(row).toMatchObject({ id: artId('standing', 'mara'), worldId: 'w', ownerId: 'mara', kind: 'standing', model: 'm', cost: 0.03, createdAt: 5, feet });
    expect(row?.blob.type).toBe('image/png');
  });

  it('keeps what a walking clip and an adjusted place need', () => {
    const walk = { kind: 'walk', ownerId: 'mara', data: MP4, backing: [0, 1, 0], body: { x: 0.5, top: 0.1, bottom: 0.9 }, pace: 0.4 };
    expect(read(walk)).toMatchObject({ backing: [0, 1, 0], body: { x: 0.5, top: 0.1, bottom: 0.9 }, pace: 0.4 });
    expect(read({ kind: 'place', ownerId: 'quay', data: PNG, floor: { horizon: 0.4, from: 0.6 } })?.floor).toEqual({ horizon: 0.4, from: 0.6 });
  });

  it('keeps where a clip of a face goes on their picture', () => {
    const tones = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
    const talk = { kind: 'talk', ownerId: 'mara', data: MP4, backing: [0, 1, 0], laid: { x: -0.1, y: 0.09, w: 1.2, h: 1.1 }, tones, open: true };
    expect(read(talk)).toMatchObject({ kind: 'talk', laid: { x: -0.1, y: 0.09, w: 1.2, h: 1.1 }, tones, open: true });
    expect(read({ ...talk, tones: [1, 0], open: 'yes' })).not.toHaveProperty('tones');
    for (const bad of [{ ...talk, laid: undefined }, { ...talk, laid: { x: 0, y: 0, w: 0, h: 1 } }, { ...talk, backing: null }, { ...talk, data: PNG }]) {
      expect(read(bad)).toBeNull();
    }
  });

  it('is left out when Play could not draw it', () => {
    const good = { kind: 'place', ownerId: 'quay', data: PNG };
    expect(read(good)).not.toBeNull();
    for (const bad of [
      null, 'x', { ...good, kind: 'poster' }, { ...good, ownerId: '' }, { ...good, data: 'https://example.com/a.png' },
      { ...good, data: 'data:image/svg+xml;base64,PHN2Zz4=' }, { ...good, data: 'data:text/html;base64,PGI+' }, { ...good, data: MP4 },
      { ...good, kind: 'standing' }, { ...good, kind: 'walk', data: MP4 }, { ...good, kind: 'walk', data: PNG, backing: [0, 1, 0], body: { x: 0, top: 0, bottom: 1 } }
    ]) expect(read(bad)).toBeNull();
  });

  it('drops notes that make no sense and keeps the rest', () => {
    expect(readNotes({ feet: { x: 'a', w: 1, soles: [] }, backing: [1, 2], body: { x: 1, top: 1, bottom: 0 }, pace: -1, floor: { horizon: 1 } })).toEqual({});
    expect(readNotes({ feet: { ...feet, soles: [...feet.soles, { x: 1 }] }, cost: 9 })).toEqual({ feet });
  });
});

describe('importing a world with pictures', () => {
  const world = (sceneArt?: unknown) => ({
    format: 'small-worlds-world', version: 1, exportedAt: 0,
    world: { id: 'w', title: 'Harbour', line: '', bible: '', ai: {}, activeSeasonId: 's' },
    seasons: [{ id: 's', worldId: 'w', number: 1, plotTargets: [], bible: null }],
    episodes: [], turns: [], characters: [], locations: [], continuity: [], threads: [], wraps: [],
    ...(sceneArt === undefined ? {} : { sceneArt })
  }) as unknown as WorldExport;

  it('reads the good ones, and a file without any is fine', async () => {
    const art: SceneArtExport = { kind: 'place', ownerId: 'quay', data: PNG, model: 'm', createdAt: 1 };
    const ids = async (list?: unknown) => (await prepareImport(world(list))).sceneArt.map((a) => a.id);
    expect(await ids([art, { ...art, kind: 'nonsense' }])).toEqual(['place:quay']);
    expect(await ids()).toEqual([]);
    expect(await ids('nope')).toEqual([]);
  });
});

it('a new place picture makes the night and front ones out of date, and new clothes the walk', () => {
  expect(madeFrom('place')).toEqual(['night', 'front']);
  expect(madeFrom('standing')).toEqual(['face', 'side', 'idle', 'walk', 'listen', 'talk']);
  expect(madeFrom('face')).toEqual(['listen', 'talk']);
  expect(madeFrom('walk')).toEqual([]);
});
