import { describe, expect, it } from 'vitest';
import {
  agoPhrase, aheadPhrase, clockField, clockWords, isLater, minutesOn, planClock, readClock, sincePhrase, storyMovesOn, storyNow, timeOfDay
} from './storyClock';
import type { World } from './types';

const at = (day: number, hour: number, minute = 0) => ({ day, clock: hour * 60 + minute });
const LINE = 'She nods.';
const modern = { messaging: { style: 'phone' } } as unknown as World;

describe('reading a time', () => {
  it('takes it however it is written, and nothing that is not one', () => {
    expect(readClock('21:40')).toBe(21 * 60 + 40);
    expect(readClock('9:40 PM')).toBe(21 * 60 + 40);
    expect(readClock('about 9pm')).toBe(21 * 60);
    expect(readClock('12:05 a.m.')).toBe(5);
    expect(readClock('12 pm')).toBe(12 * 60);
    expect(readClock('24:00')).toBe(0);
    expect(readClock('midnight')).toBe(0);
    expect(readClock('noon')).toBe(12 * 60);
    for (const no of ['', 'late evening', '9', 'chapter 12', '25:10', '7:75', null, 940]) expect(readClock(no)).toBeUndefined();
  });

  it('knows about when a plan is', () => {
    const when = (said: string, what = '') => { const p = planClock(said, what); return p && [clockField(p.clock), p.exact]; };
    expect(when('Saturday at 8', 'dinner')).toEqual(['20:00', true]);
    expect(when('Saturday at 10')).toEqual(['10:00', true]);
    expect(when('tomorrow around 3')).toEqual(['15:00', true]);
    expect(when('Friday 8pm')).toEqual(['20:00', true]);
    expect(when('sunday 7:30', 'a run in the morning')).toEqual(['07:30', true]);
    expect(when('8ish', 'drinks')).toEqual(['20:00', true]);
    expect(when('tomorrow night')).toEqual(['21:00', false]);
    expect(when('Friday', 'lunch at the quay')).toEqual(['12:30', false]);
    expect(when('Saturday')).toBeNull();
    expect(when('on the 3rd')).toBeNull();
    expect(when('in 2 days')).toBeNull();
  });
});

describe('the story moving its clock', () => {
  it('talk takes minutes, and what the page says goes', () => {
    expect(storyMovesOn(at(3, 21), {}, LINE)).toEqual(at(3, 21, 1));
    expect(storyMovesOn(at(3, 21), {}, 'word '.repeat(520))).toEqual(at(3, 21, 4));
    expect(storyMovesOn(at(3, 21), { time: '22:15' }, LINE)).toEqual(at(3, 22, 15));
    // The hour is known from here on.
    expect(storyMovesOn({ day: 3 }, { time: '18:30' }, LINE)).toEqual(at(3, 18, 30));
    expect(storyMovesOn({ day: 3 }, {}, LINE)).toEqual({ day: 3 });
  });

  it('never runs backwards', () => {
    expect(storyMovesOn(at(3, 21), { time: '20:10' }, LINE)).toEqual(at(3, 21, 1));
    expect(storyMovesOn(at(3, 21), { time: '21:00' }, LINE)).toEqual(at(3, 21, 1));
    expect(storyMovesOn(at(3, 10), { time: '08:00' }, LINE)).toEqual(at(3, 10, 1));
    expect(storyMovesOn(at(3, 10), { daysLater: -2 }, LINE)).toEqual(at(3, 10, 1));
  });

  it('crosses midnight once', () => {
    expect(storyMovesOn(at(3, 23, 50), { time: '00:30' }, LINE)).toEqual(at(4, 0, 30));
    expect(storyMovesOn(at(3, 23, 50), { time: '00:30', daysLater: 1 }, LINE)).toEqual(at(4, 0, 30));
    expect(storyMovesOn(at(3, 23, 59), {}, LINE)).toEqual(at(4, 0, 0));
    // Up past midnight, the morning they wake to is still that date.
    expect(storyMovesOn(at(4, 1), { time: '08:00', daysLater: 1 }, LINE)).toEqual(at(4, 8));
    expect(storyMovesOn(at(4, 1), { time: '08:00' }, LINE)).toEqual(at(4, 8));
  });

  it('goes on by days, to the hour the page gives, or to no hour at all', () => {
    expect(storyMovesOn(at(3, 21), { time: '08:00', daysLater: 1 }, LINE)).toEqual(at(4, 8));
    expect(storyMovesOn(at(3, 21), { daysLater: 7 }, LINE)).toEqual({ day: 10 });
    expect(storyMovesOn(at(4, 1), { daysLater: 1 }, LINE)).toEqual({ day: 5 });
  });
});

describe('time in words', () => {
  it('is digits only where people have clocks', () => {
    expect(timeOfDay(21 * 60 + 40, modern)).toBe('9:40 PM');
    expect(timeOfDay(5, modern)).toBe('12:05 AM');
    expect(timeOfDay(12 * 60, modern)).toBe('12:00 PM');
    expect(timeOfDay(21 * 60 + 40, { messaging: { style: 'letter' } } as unknown as World)).toBe('late evening');
    expect(timeOfDay(8 * 60, {} as World)).toBe('morning');
    expect([0, 3 * 60, 6 * 60, 12 * 60 + 15, 17 * 60, 23 * 60 + 45].map(clockWords)).toEqual([
      'around midnight', 'past midnight', 'early morning', 'midday', 'late afternoon', 'around midnight'
    ]);
  });

  it('says how long ago, to the hour when it can', () => {
    const now = at(5, 21);
    expect(sincePhrase(now, at(5, 20, 57))).toBe('just now');
    expect(sincePhrase(now, at(5, 20, 38))).toBe('20 minutes ago');
    expect(sincePhrase(now, at(5, 20))).toBe('an hour ago');
    expect(sincePhrase(now, at(5, 14))).toBe('7 hours ago');
    expect(sincePhrase(now, at(4, 10))).toBe('yesterday');
    expect(sincePhrase(at(5, 9), at(4, 22))).toBe('last night');
    expect(sincePhrase(at(5, 0, 40), at(4, 23, 10))).toBe('2 hours ago');
    expect(sincePhrase(now, { day: 5 })).toBe('earlier today');
    expect(sincePhrase(now, at(2, 21))).toBe('3 days ago');
    expect(agoPhrase(10)).toBe('last week');
    expect([aheadPhrase(0), aheadPhrase(1), aheadPhrase(4)]).toEqual(['today', 'tomorrow', 'in 4 days']);
  });
});

describe('where a chapter has got to', () => {
  it('is its last day, and the hour once it has one', () => {
    const cal = { currentDay: 9 };
    expect(storyNow({ storyDay: 3, storyDayEnd: 5, clock: 600 }, cal)).toEqual({ day: 5, clock: 600 });
    expect(storyNow({ storyDay: 3, storyDayEnd: null }, cal)).toEqual({ day: 3 });
    expect(storyNow({}, cal)).toEqual({ day: 9 });
    expect(storyNow(null, cal)).toEqual({ day: 9 });
  });

  it('compares and adds', () => {
    expect(isLater(at(4, 1), at(3, 23))).toBe(true);
    expect(isLater(at(3, 9), at(3, 9))).toBe(false);
    expect(isLater({ day: 3 }, at(3, 9))).toBe(false);
    expect(minutesOn(at(3, 23, 30), 45)).toEqual(at(4, 0, 15));
    expect(minutesOn({ day: 3 }, 45)).toEqual({ day: 3 });
  });
});
