/**
 * Getting older between seasons. Only an age written as a number, or as a decade, moves on with the
 * years.
 *
 * Nobody is taken across 18 by the calendar. What may be written and pictured of a person turns on
 * that, and their sheet would still describe a child: growing up is for the author to write there.
 */
import { readAge } from './ai/ageRead';
import { yearLength, type ResolvedCalendar } from './worldOps';

/** A year that is this many days short of over counts: a school year opens on the first Monday, not on a date. */
const NEARLY = 45;

/**
 * The years people are older by, from one day of the story to a later one. They are counted from the
 * story's first day, so that two seasons of half a year are one year and not two.
 */
export function yearsGoneBy(cal: ResolvedCalendar, from: number, to: number): number {
  const years = (day: number) => Math.floor((day - 1 + NEARLY) / Math.max(1, yearLength(cal)));
  return Math.max(0, years(to) - years(from));
}

const DECADES = ['twenties', 'thirties', 'forties', 'fifties', 'sixties', 'seventies', 'eighties', 'nineties'];
/** The number is not how old they are: "born 1990", "year 9", "3rd form". */
const NOT_AN_AGE = /\b(?:born|since|class|grade|form|years? \d|\d+(?:st|nd|rd|th))\b/i;

function moved(age: string, years: number): string {
  const decades = Math.round(years / 10);
  const word = DECADES.findIndex((d) => new RegExp(`\\b${d}\\b`, 'i').test(age));
  if (word >= 0) return age.replace(new RegExp(`\\b${DECADES[word]}\\b`, 'i'), DECADES[Math.min(DECADES.length - 1, word + decades)]);
  const tens = /\b([2-9])0(?=['’]?s\b)/.exec(age);
  if (tens) return age.replace(tens[0], String(Math.min(9, Number(tens[1]) + decades) * 10));
  const [number, another] = age.match(/\d+/g) ?? [];
  if (!number || another || Number(number) > 120 || NOT_AN_AGE.test(age)) return age;
  return age.replace(number, String(Number(number) + years));
}

/** An age so many years on, or null when it stays as it is written. `grown`: they would turn 18, so it is not for us to change. */
export function yearsOn(age: string, years: number): { age: string; grown?: true } | null {
  const next = years > 0 ? moved(age, years) : age;
  if (next === age) return null;
  return readAge(age).minor && !readAge(next).minor ? { age: next, grown: true } : { age: next };
}
