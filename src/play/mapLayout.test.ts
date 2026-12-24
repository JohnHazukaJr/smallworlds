import { describe, expect, it } from 'vitest';
import type { Location } from '../types';
import {
  heightLines, MAP_BOX, MAP_WIDE, mapLayout, mapSize, onMap, placeToward, sideOf, waysBetween, wayPath
} from './mapLayout';

type Placed = Pick<Location, 'id' | 'parentId' | 'nearIds' | 'createdAt' | 'mapAt'>;
const place = (id: string, createdAt: number, over: Partial<Placed> = {}): Placed => ({ id, createdAt, parentId: null, ...over });
const quay = place('quay', 1, { nearIds: ['light'] });
const office = place('office', 2, { parentId: 'quay' });
const light = place('light', 3);
const market = place('market', 4);
const far = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot((a.x - b.x) * MAP_WIDE, a.y - b.y);

describe('the map of a world', () => {
  it('puts what is inside a place closest to it, and what is near closer than the rest', () => {
    const at = mapLayout([quay, office, light, market]);
    const from = (id: string) => far(at.get('quay')!, at.get(id)!);
    expect(from('office')).toBeLessThan(from('light'));
    expect(from('light')).toBeLessThan(from('market'));
  });

  it('moves nothing when a place is added', () => {
    const before = mapLayout([quay, office, light]);
    const after = mapLayout([place('new', 9, { parentId: 'light' }), market, light, quay, office]);
    for (const id of ['quay', 'office', 'light']) expect(after.get(id)).toEqual(before.get(id));
  });

  it('keeps a dragged place where it was put, and lays its neighbours around it', () => {
    const at = mapLayout([{ ...quay, mapAt: { x: 0.9, y: 0.2 } }, office]);
    expect(at.get('quay')).toEqual({ x: 0.9, y: 0.2 });
    expect(far(at.get('quay')!, at.get('office')!)).toBeLessThan(0.4);
    // Something else entirely in a file is not a spot.
    expect(mapLayout([{ ...quay, mapAt: { x: 7, y: Number.NaN } }]).get('quay')!.x).toBeLessThan(1);
  });

  it('leaves room for the pins and their names, and stays on the map', () => {
    const many = Array.from({ length: 18 }, (_, i) => place(`p${i}`, i, i % 3 ? { parentId: `p${i - (i % 3)}` } : {}));
    const at = [...mapLayout(many).values()];
    expect(at).toHaveLength(18);
    for (const p of at) expect(p.x > 0.05 && p.x < 0.95 && p.y > 0.1 && p.y < 0.9).toBe(true);
    const closest = Math.min(...at.flatMap((a, i) => at.slice(i + 1).map((b) => far(a, b))));
    expect(closest).toBeGreaterThan(0.15);
  });

  it('has ways out on both sides of a place with several', () => {
    const hub = place('hub', 1);
    const rooms = ['a', 'b', 'c', 'd'].map((id, i) => place(id, i + 2, { parentId: 'hub' }));
    const at = mapLayout([hub, ...rooms]);
    const sides = rooms.map((r) => sideOf('hub', r.id, at));
    expect(sides.filter((s) => s === 1)).toHaveLength(2);
    // The way back is on the other side.
    for (const r of rooms) expect(sideOf(r.id, 'hub', at)).toBe(-sideOf('hub', r.id, at));
  });

  it('makes no room for what is only a room', () => {
    const at = mapLayout([quay, place('kitchen', 2, { parentId: 'quay', mapAt: { x: 0.9, y: 0.9 } }), light, market], new Set(['kitchen']));
    const without = mapLayout([quay, light, market]);
    for (const id of ['quay', 'light', 'market']) expect(at.get(id)).toEqual(without.get(id));
    expect(far(at.get('quay')!, at.get('kitchen')!)).toBeLessThan(0.45);
  });

  it('survives places that are inside each other', () => {
    expect(mapLayout([place('a', 1, { parentId: 'b' }), place('b', 2, { parentId: 'a' })]).size).toBe(2);
  });
});

describe('drawing the map', () => {
  const at = new Map([['mid', { x: 0.5, y: 0.5 }], ['left', { x: 0.3, y: 0.52 }], ['up', { x: 0.52, y: 0.2 }], ['corner', { x: 0.9, y: 0.85 }]]);

  it('shows all of it where the names stay apart, and is bigger than a small screen', () => {
    const wide = mapSize({ w: 1000, h: 800 }, at);
    expect(wide.w).toBeLessThanOrEqual(1000);
    expect(wide.w / wide.h).toBeCloseTo(MAP_WIDE, 1);
    const phone = mapSize({ w: 390, h: 620 }, at);
    expect(phone.w).toBeGreaterThan(390);
    expect(phone.h).toBeLessThanOrEqual(620);
    // Two places almost on top of each other don't make it endless.
    expect(mapSize({ w: 390, h: 620 }, new Map([['a', { x: 0.5, y: 0.5 }], ['b', { x: 0.5, y: 0.5 }]])).h).toBeLessThanOrEqual(1600);
    expect(mapSize({ w: 1000, h: 800 }, new Map()).w).toBeLessThanOrEqual(1000);
  });

  it('goes with the arrow keys to the place that lies that way', () => {
    expect(placeToward('mid', { x: -1, y: 0 }, at)).toBe('left');
    expect(placeToward('mid', { x: 0, y: -1 }, at)).toBe('up');
    expect(placeToward('mid', { x: 1, y: 0 }, at)).toBe('corner');
    expect(placeToward('corner', { x: 1, y: 0 }, at)).toBe(null);
    expect(placeToward('nowhere', { x: 1, y: 0 }, at)).toBe(null);
    // Down goes to what lies below, not to something nearer that is mostly to the right.
    const near = new Map([['here', { x: 0.5, y: 0.4 }], ['right', { x: 0.58, y: 0.46 }], ['below', { x: 0.52, y: 0.8 }]]);
    expect(placeToward('here', { x: 0, y: 1 }, near)).toBe('below');
    expect(placeToward('here', { x: 1, y: 0 }, near)).toBe('right');
  });

  it('keeps a dragged place on the map with room for its name', () => {
    expect(onMap({ x: -3, y: 9 })).toEqual({ x: 0.04, y: 0.92 });
    expect(onMap({ x: 0.123456, y: 0.5 })).toEqual({ x: 0.1235, y: 0.5 });
  });

  it('draws each way once, whoever names it, and none to a place that is gone', () => {
    const pairs = waysBetween([{ id: 'a', nearIds: ['b', 'gone'] }, { id: 'b', nearIds: ['a'] }, { id: 'c', parentId: 'a' }, { id: 'd', parentId: 'd' }]);
    expect(pairs.map((p) => [p.a, p.b].sort().join(''))).toEqual(['ab', 'ac']);
    // The same line from either end, so it doesn't flip when a place is dragged past.
    expect(wayPath({ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.5 })).toMatch(/^M160 90Q.* 800 450$/);
  });

  it('has height lines of its own for every world, and stays inside its box', () => {
    const spots = [...at.values()];
    const lines = heightLines(spots, 'world-1');
    expect(lines.join('').length).toBeGreaterThan(2000);
    expect(lines).toEqual(heightLines(spots, 'world-1'));
    expect(lines).not.toEqual(heightLines(spots, 'world-2'));
    const numbers = lines.join(' ').match(/-?[\d.]+/g)!.map(Number);
    expect(Math.min(...numbers)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...numbers)).toBeLessThanOrEqual(MAP_BOX.w);
  });
});
