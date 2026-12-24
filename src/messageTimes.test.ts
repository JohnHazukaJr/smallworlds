import { describe, expect, it } from 'vitest';
import { dayLabel, listTime, planWhen, timeAbove } from './messageTimes';
import type { World } from './types';

/** Day 1 is Monday, 1 January. */
const world = { messaging: { style: 'phone' }, calendar: { currentDay: 12, system: '' } } as unknown as World;
const letters = { ...world, messaging: { style: 'letter' } } as unknown as World;
const sent = (storyDay: number, hour?: number, minute = 0) => ({ storyDay, ...(hour == null ? {} : { storyClock: hour * 60 + minute }) });

describe('when a message was sent, as a phone says it', () => {
  it('names the day by how far off it is', () => {
    expect([12, 11, 13, 9, 15].map((d) => dayLabel(world, d, 12))).toEqual(['Today', 'Yesterday', 'Tomorrow', 'Tuesday', 'Monday']);
    expect(dayLabel(world, 2, 12)).toBe('Tue 2 January');
    expect(dayLabel(world, 40, 12)).toBe('Fri 9 February');
  });

  it('gives the hour beside a chat only for today', () => {
    expect(listTime(world, sent(12, 21, 40), 12)).toMatch(/9:40|21:40/);
    expect(listTime(world, sent(11, 21, 40), 12)).toBe('Yesterday');
    expect(listTime(world, sent(12), 12)).toBe('Today');
    expect(listTime(letters, sent(12, 21, 40), 12)).toBe('late evening');
    expect(listTime(world, {}, 12)).toBe('');
  });

  it('breaks a chat for another day or an hour of quiet, and never says the same twice', () => {
    expect(timeAbove(world, sent(12, 21, 40), undefined, 12)).toMatch(/^Today, (9:40|21:40)/);
    expect(timeAbove(world, sent(12, 21, 50), sent(12, 21, 40), 12)).toBeNull();
    expect(timeAbove(world, sent(12, 22, 45), sent(12, 21, 40), 12)).toMatch(/^Today, (10:45|22:45)/);
    expect(timeAbove(world, sent(12, 0, 5), sent(11, 23, 58), 12)).toMatch(/^Today, /);
    // Messages from before the clock: the day, once.
    expect(timeAbove(world, sent(11), sent(9), 12)).toBe('Yesterday');
    expect(timeAbove(world, sent(11), sent(11), 12)).toBeNull();
    expect(timeAbove(world, {}, undefined, 12)).toBeNull();
    // A letter an hour later is still the same evening.
    expect(timeAbove(letters, sent(12, 20), sent(12, 18, 30), 12)).toBeNull();
  });

  it('says when a plan is', () => {
    const plan = (day: number, when: string, what = 'drinks') => planWhen(world, { day, when, what }, 12);
    expect(plan(12, 'tonight at 8')).toMatch(/^Today, (8:00|20:00)/);
    expect(plan(13, 'tomorrow')).toBe('Tomorrow');
    expect(plan(15, 'after the game')).toBe('Monday (after the game)');
    expect(plan(8, 'Monday')).toBe('Monday');
  });
});
