/**
 * How long people take over a message: to look, read, type, and stop to think. Everyone has a speed
 * of their own, and no two gaps are the same. Pure: the text desk plays it out.
 */
import type { Character, TextMessage } from './types';

/** Chance, from 0 up to 1. A test can load it. */
export type Dice = () => number;

/** The same number, from 0 up to 1, for the same words every time. */
export function drawFor(words: string): number {
  let h = 2166136261;
  for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
}

/** One person's way with a phone. */
export interface Typist {
  /** Characters a second. */
  speed: number;
  /** How long they take to look and to think, around 1. */
  lag: number;
}

/** Characters a second on a phone, by age: teenagers near 40 words a minute, people in their fifties 26. */
const SPEEDS: ReadonlyArray<readonly [under: number, speed: number]> = [
  [20, 3.6], [30, 3.4], [40, 2.9], [50, 2.7], [60, 2.4], [Infinity, 1.9]
];
const DECADES = ['twenties', 'thirties', 'forties', 'fifties', 'sixties', 'seventies', 'eighties', 'nineties'];

function yearsOld(age: string): number {
  const said = /\d{1,3}/.exec(age);
  if (said) return Number(said[0]);
  if (/teen/i.test(age)) return 17;
  const decade = DECADES.findIndex((d) => age.toLowerCase().includes(d));
  return decade < 0 ? 35 : 25 + decade * 10;
}

/** The same person is the same every day: as fast as their age, and themselves. */
export function typistOf(person: Pick<Character, 'id'> & { age?: string }): Typist {
  const age = yearsOld(person.age ?? '');
  return {
    speed: SPEEDS.find(([under]) => age < under)![1] * Math.exp((drawFor(`speed ${person.id}`) - 0.5) * 0.7),
    lag: Math.exp(drawFor(`lag ${person.id}`) - 0.5)
  };
}

/** Around 1: mostly near it, and now and then far above. */
function around(dice: Dice, much: number): number {
  return Math.exp(Math.sqrt(-2 * Math.log(1 - dice())) * Math.cos(2 * Math.PI * dice()) * much);
}

/** To see that something came, and to read it. In the middle of a chat they are looking already. */
export function lookTime(t: Typist, length: number, chatting: boolean, dice: Dice = Math.random): { notice: number; read: number } {
  return {
    notice: (chatting ? 500 : 1700) * t.lag * around(dice, 0.65),
    read: (350 + 90 * Math.sqrt(length)) * around(dice, 0.4)
  };
}

/** To type a message, or to say it: longer for more, but never as long as it really takes. */
export function typingTime(t: Typist, m: Pick<TextMessage, 'text' | 'photo' | 'voice'>, dice: Dice = Math.random): number {
  const real = (m.voice ? m.voice.seconds : m.text.length / t.speed) + (m.photo ? 6 : 0);
  return (300 + 600 * real ** 0.58) * around(dice, 0.28);
}

/** How long the dots show before they stop to think, and how long they stop. */
export function dotsTime(t: Typist, dice: Dice = Math.random): { on: number; off: number } {
  return { on: 2600 * around(dice, 0.6), off: 900 * t.lag * around(dice, 0.5) };
}

/** After so long, who is typing, and what has come in or was taken back. */
export interface Step {
  wait: number;
  typing: string[];
  /** A message, or someone's reaction to one (reactionKey). */
  lands?: string;
  goes?: string;
}

const writerOf = (m: Pick<TextMessage, 'characterId' | 'senderId'>) => m.senderId ?? m.characterId;

/** Someone's reaction to a message, among what is still on its way. */
export const reactionKey = (messageId: string, by: string): string => `${messageId} ${by}`;

/**
 * An answer coming in, message by message. `typed` is how long the dots have shown already. In a
 * group, someone may be typing before the one ahead of them has sent.
 */
export function comeIn(
  rows: Pick<TextMessage, 'id' | 'characterId' | 'senderId' | 'text' | 'photo' | 'voice' | 'unsent' | 'reactions'>[],
  typist: (id: string) => Typist,
  typed: number,
  dice: Dice = Math.random
): Step[] {
  const events: { at: number; who: string; typing?: boolean; lands?: string; goes?: string }[] = [];
  const done = new Map<string, number>();
  let last = 0;
  rows.forEach((row, i) => {
    const who = writerOf(row);
    const t = typist(who);
    const takes = i ? typingTime(t, row, dice) : Math.max(300 + 500 * dice(), typingTime(t, row, dice) - typed);
    // Now and then they think of one more thing.
    const between = i ? 450 * t.lag * around(dice, 0.7) + (dice() < 0.12 ? 1500 + 3000 * dice() : 0) : 0;
    const early = i && who !== writerOf(rows[i - 1]) ? takes * 0.8 * dice() : 0;
    const from = Math.max(done.get(who) ?? 0, last + between - early);
    let lands = Math.max(from + takes, last + 250);
    events.push({ at: from, who, typing: true });
    if (takes > 2500 && dice() < 0.35) {
      const stops = from + takes * (0.3 + 0.4 * dice());
      const thinks = 700 * t.lag * around(dice, 0.5);
      events.push({ at: stops, who, typing: false }, { at: stops + thinks, who, typing: true });
      lands += thinks;
    }
    events.push({ at: lands, who, typing: false, lands: row.id });
    // Long enough to be read, if anyone is looking.
    if (row.unsent) events.push({ at: lands + 1200 + 25 * row.text.length + 1400 * around(dice, 0.5), who, goes: row.id });
    for (const { by } of row.reactions ?? []) events.push({ at: lands + 1300 * typist(by).lag * around(dice, 0.6), who: by, lands: reactionKey(row.id, by) });
    done.set(who, lands);
    last = lands;
  });
  const typing = new Set<string>();
  let now = 0;
  return events.sort((a, b) => a.at - b.at).map((e) => {
    if (e.typing) typing.add(e.who);
    else if (e.typing === false) typing.delete(e.who);
    const wait = e.at - now;
    now = e.at;
    return { wait, typing: [...typing], ...(e.lands ? { lands: e.lands } : {}), ...(e.goes ? { goes: e.goes } : {}) };
  });
}
