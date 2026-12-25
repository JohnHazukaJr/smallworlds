import { describe, expect, it } from 'vitest';
import { soundsOf } from './soundscape';
import type { Sky } from './sky';

const DAY: Sky = { light: 'day', weather: 'clear' };
const NIGHT: Sky = { light: 'night', weather: 'clear' };
const at = (name: string, summary = '', sky: Sky = DAY, more: { indoors?: boolean; around?: { name: string } } = {}) => (
  soundsOf({ place: { name, summary }, around: more.around, sky, indoors: !!more.indoors })
);
const heard = (mix: object) => Object.keys(mix).sort().join(' ');

describe('what there is to hear at a place', () => {
  it('goes by the words for it', () => {
    expect(heard(at('The Quay', 'A cobbled quayside.'))).toBe('sea wind');
    expect(heard(at('Mill Lane', 'A lane along the river.'))).toBe('stream wind');
    expect(heard(at('The Clearing', 'A campfire under the trees.', NIGHT))).toBe('fire night wind');
    expect(heard(at('Market Square', 'A sea of people and a loading dock.'))).toBe('wind');
  });

  it('hears a fire only where one burns', () => {
    const inside = (summary: string) => heard(at('The Long Room', summary, DAY, { indoors: true }));
    expect(inside('A stove ticks in the corner.')).toBe('fire wind');
    expect(inside('A cold hearth and no fire.')).toBe('wind');
    expect(inside('The fire escape is chained shut, next to the fire alarm.')).toBe('wind');
    expect(inside('A stove, a fridge and a table for two.')).toBe('wind');
    expect(inside('A gas stove.')).toBe('wind');
  });

  it('goes by the weather and the hour', () => {
    expect(heard(at('Main Street', '', { light: 'day', weather: 'rain' }))).toBe('rain wind');
    expect(heard(at('Main Street', '', { light: 'night', weather: 'storm' }))).toBe('rain thunder wind');
    const [field, street] = [at('The Meadow', '', NIGHT), at('Main Street', '', NIGHT)];
    expect(field.night!).toBeGreaterThan(street.night!);
    expect(at('The Meadow').night).toBeUndefined();
    expect(at('The Meadow', 'Deep in snow.', NIGHT).night).toBeUndefined();
    expect(at('Cliff Top', '').wind!).toBeGreaterThan(at('Main Street', '').wind!);
  });

  it('lets less of it in through walls, and hears what lies around', () => {
    const rain: Sky = { light: 'day', weather: 'rain' };
    const office = at('The Office', 'A desk and two chairs.', rain, { indoors: true, around: { name: 'The Quay' } });
    expect(heard(office)).toBe('rain sea wind');
    expect(office.rain!).toBeLessThan(at('The Yard', '', rain).rain!);
    expect(office.sea!).toBeLessThan(at('The Quay', '', rain).sea!);
  });

  it('is silent below ground but for what is down there', () => {
    const storm: Sky = { light: 'night', weather: 'storm' };
    expect(at('The Crypt', '', storm, { indoors: true, around: { name: 'The Harbour' } })).toEqual({});
    expect(heard(at('The Cave', 'A fire by an underground stream.', storm))).toBe('fire stream');
  });
});
