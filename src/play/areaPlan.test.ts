import { describe, expect, it } from 'vitest';
import type { Location } from '../types';
import { emptyLocation } from '../worldOps';
import { areaPlan, whereabouts, worldMap } from './areaPlan';
import { mapLayout } from './mapLayout';

let made = 0;
const place = (id: string, name: string, over: Partial<Location> = {}) => emptyLocation('w', { id, name, createdAt: made++, ...over });

describe('what a painted map has to show', () => {
  const quay = place('quay', 'The Quay', { tagline: 'Where the boats tie up', hidden: 'A body under the slip.', currentState: 'Flooded.', nearIds: ['light'] });
  const inn = place('inn', 'The Long Room Inn', { parentId: 'quay', summary: 'A timbered inn. It has six rooms.' });
  const attic = place('attic', 'The Attic Room', { parentId: 'inn' });
  const light = place('light', 'Gannet Point', { summary: 'A white tower on the cliffs.' });

  it('has the places you could make out from the air, each where its pin is', () => {
    const plan = areaPlan([quay, inn, attic, light]);
    expect(plan.marks.map((m) => m.name)).toEqual(['The Quay', 'Gannet Point', 'The Long Room Inn']);
    expect(plan.marks.map((m) => m.n)).toEqual([1, 2, 3]);
    expect(plan.marks[0].at).toEqual(mapLayout([quay, inn, attic, light]).get('quay'));
    expect(plan.rooms).toBe(false);
    // The quay and the inn on it, and the quay and the point. The attic can't be seen.
    expect(plan.ways).toHaveLength(2);
  });

  it('says what a place looks like in a few words, and never what is hidden there', () => {
    const plan = areaPlan([quay, inn, light]);
    expect(plan.marks.map((m) => m.look)).toEqual(['Where the boats tie up', 'A white tower on the cliffs', 'A timbered inn']);
    expect(JSON.stringify(plan)).not.toMatch(/body|Flooded/);
  });

  it('is a building with its roof off when every place is a room', () => {
    const plan = areaPlan([place('k', 'The Kitchen'), place('h', 'The Hall'), place('b', 'The Blue Bedroom', { parentId: 'h' })]);
    expect(plan.rooms).toBe(true);
    expect(plan.marks).toHaveLength(3);
  });

  it('is not one building because every place has a roof', () => {
    const [flat, inn2] = [place('flat', 'Ada’s flat'), place('inn2', 'The Hook Tavern')];
    const map = worldMap([flat, inn2, place('k2', 'Kitchen', { parentId: 'flat' })]);
    expect(map.shown.map((p) => p.id)).toEqual(['flat', 'inn2']);
    expect(map.layout.size).toBe(3);
    expect(areaPlan([flat, inn2]).rooms).toBe(false);
  });

  it('leaves out places without a name, and stops at what a model can keep apart', () => {
    expect(areaPlan([place('x', '  ')]).marks).toHaveLength(0);
    expect(areaPlan(Array.from({ length: 30 }, (_, i) => place(`p${i}`, `Field ${i}`))).marks).toHaveLength(12);
  });

  it('says where a spot is in words', () => {
    expect(whereabouts({ x: 0.1, y: 0.1 })).toBe('in the top left');
    expect(whereabouts({ x: 0.5, y: 0.5 })).toBe('in the middle');
    expect(whereabouts({ x: 0.9, y: 0.5 })).toBe('on the right, halfway down');
    expect(whereabouts({ x: 0.5, y: 0.9 })).toBe('at the bottom, in the middle');
  });
});
