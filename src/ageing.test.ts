import { describe, expect, it } from 'vitest';
import { yearsGoneBy, yearsOn } from './ageing';
import { dateNear, partsForDay, worldCalendar } from './worldOps';

const cal = worldCalendar(undefined);

describe('how many years older', () => {
  it('a school year is a year, even when the next one opens a week early', () => {
    expect(yearsGoneBy(cal, 1, 366)).toBe(1);
    expect(yearsGoneBy(cal, 1, 355)).toBe(1);
    expect(yearsGoneBy(cal, 1, 200)).toBe(0);
    expect(yearsGoneBy(cal, 1, 9500)).toBe(26);
  });

  it('two seasons of half a year are one year, and none is counted twice', () => {
    const opens = [1, 183, 366, 548, 731];
    expect(opens.slice(1).map((day, i) => yearsGoneBy(cal, opens[i], day))).toEqual([0, 1, 0, 1]);
  });
});

describe('the date a season opens on', () => {
  it('is the one nearest to the day the gap gives, and never before the last season ended', () => {
    // 20 June; a season on is 18 September, and term begins on the 1st.
    const [june, september] = [171, 8];
    expect(partsForDay(cal, june)).toMatchObject({ monthName: 'June', dayOfMonth: 20 });
    const near = (gap: number, month: number, date: number) => partsForDay(cal, dateNear(cal, june + gap, month, date, june + 1));
    expect(near(90, september, 1)).toMatchObject({ year: 1, monthName: 'September', dayOfMonth: 1 });
    expect(near(730, september, 1)).toMatchObject({ year: 3, monthName: 'September', dayOfMonth: 1 });
    expect(near(90, 5, 19)).toMatchObject({ year: 2, monthName: 'June', dayOfMonth: 19 });
  });
});

describe('an age some years on', () => {
  const on = (age: string, years: number) => yearsOn(age, years)?.age ?? null;

  it('moves on the number in it', () => {
    expect(on('34', 2)).toBe('36');
    expect(on('about 40', 1)).toBe('about 41');
    expect(on('11 years old', 1)).toBe('12 years old');
  });

  it('moves a decade on by decades', () => {
    expect(on('in her sixties', 2)).toBeNull();
    expect(on('in her sixties', 25)).toBe('in her nineties');
    expect(on('mid-30s', 1)).toBeNull();
    expect(on('mid-30s', 10)).toBe('mid-40s');
  });

  it('leaves alone what is no age, or none it can count', () => {
    for (const age of ['', 'ancient', 'born 1990', 'year 9', '1,200 years', '30 to 35', '3rd year']) expect(on(age, 2)).toBeNull();
    expect(on('34', 0)).toBeNull();
  });

  it('says so when somebody would turn 18', () => {
    expect(yearsOn('16', 1)).toEqual({ age: '17' });
    expect(yearsOn('17', 1)).toEqual({ age: '18', grown: true });
    expect(yearsOn('11', 25)).toEqual({ age: '36', grown: true });
    expect(yearsOn('19', 1)).toEqual({ age: '20' });
  });
});
