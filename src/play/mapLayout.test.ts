import { describe, expect, it } from 'vitest';
import type { Location } from '../types';
import { MAP_WIDE, mapLayout, sideOf } from './mapLayout';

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

  it('survives places that are inside each other', () => {
    expect(mapLayout([place('a', 1, { parentId: 'b' }), place('b', 2, { parentId: 'a' })]).size).toBe(2);
  });
});
