import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sameDice } from './test/dice';
import { comeIn, dotsTime, drawFor, lookTime, reactionKey, typingTime, typistOf } from './textPace';

const person = (id: string, age = '30') => ({ id, age });
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const many = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);

beforeEach(() => { vi.spyOn(Math, 'random').mockImplementation(sameDice()); });

describe('everyone has a pace of their own', () => {
  it('the same person is the same every day, and two people are not alike', () => {
    expect(typistOf(person('mara'))).toEqual(typistOf(person('mara')));
    expect(new Set(many(50, (i) => typistOf(person(`p${i}`)).speed)).size).toBe(50);
  });

  it('older people type slower, on the whole', () => {
    const speed = (age: string) => mean(many(200, (i) => typistOf(person(`p${i}`, age)).speed));
    expect(speed('16')).toBeGreaterThan(speed('35'));
    expect(speed('35')).toBeGreaterThan(speed('58'));
    expect(speed('in her fifties')).toBeCloseTo(speed('52'));
    expect(speed('')).toBeCloseTo(speed('35'));
  });

  it('a draw is spread evenly and stays the same', () => {
    const draws = many(2000, (i) => drawFor(`a${i}`));
    expect(mean(draws)).toBeGreaterThan(0.47);
    expect(mean(draws)).toBeLessThan(0.53);
    expect(draws.every((d) => d >= 0 && d < 1)).toBe(true);
    expect(drawFor('a7')).toBe(draws[7]);
  });
});

describe('no two waits are the same', () => {
  const mara = typistOf(person('mara'));

  it('the same message never takes the same time twice, and is never capped', () => {
    const times = many(300, () => typingTime(mara, { text: 'x'.repeat(120) }));
    expect(new Set(times.map(Math.round)).size).toBeGreaterThan(250);
    expect(sorted(times)[270]).toBeGreaterThan(sorted(times)[30] * 1.6);
    const at = (n: number) => mean(many(300, () => typingTime(mara, { text: 'x'.repeat(n) })));
    expect(at(5)).toBeLessThan(at(60));
    expect(at(90)).toBeLessThan(at(200));
    expect(at(200)).toBeLessThan(at(500));
  });

  it('stays a matter of seconds', () => {
    const of = (n: number) => sorted(many(400, (i) => typingTime(typistOf(person(`p${i}`)), { text: 'x'.repeat(n) })));
    expect(of(8)[200]).toBeGreaterThan(900);
    expect(of(8)[200]).toBeLessThan(2000);
    expect(of(60)[200]).toBeGreaterThan(2500);
    expect(of(60)[200]).toBeLessThan(4500);
    expect(of(200)[380]).toBeLessThan(14_000);
  });

  it('mid-chat they look sooner', () => {
    const looks = (chatting: boolean) => many(300, () => lookTime(mara, 40, chatting).notice);
    expect(mean(looks(true))).toBeLessThan(mean(looks(false)) / 2);
    expect(dotsTime(mara).on).toBeGreaterThan(0);
  });
});

describe('an answer coming in', () => {
  const row = (id: string, text: string, senderId?: string) => ({ id, characterId: 'mara', text, ...(senderId ? { senderId } : {}) });
  const typist = (id: string) => typistOf(person(id));

  it('every message lands in order, with its writer typing until it does', () => {
    for (let round = 0; round < 60; round++) {
      const rows = [row('a', 'ok'), row('b', 'so the mill flooded again and we lost the whole of the lower floor, can you believe it'), row('c', 'lol')];
      const steps = comeIn(rows, typist, 900);
      expect(steps.filter((s) => s.lands).map((s) => s.lands)).toEqual(['a', 'b', 'c']);
      expect(steps.every((s) => s.wait >= 0)).toBe(true);
      steps.forEach((s, i) => { if (s.lands) expect(steps[i - 1].typing).toContain('mara'); });
      expect(steps.at(-1)!.typing).toEqual([]);
    }
  });

  it('the dots that showed already count', () => {
    const first = (typed: number) => mean(many(200, () => {
      const steps = comeIn([row('a', 'x'.repeat(80))], typist, typed);
      return steps.reduce((n, s) => n + s.wait, 0);
    }));
    expect(first(20_000)).toBeLessThan(1500);
    expect(first(0)).toBeGreaterThan(2500);
  });

  it('now and then they stop typing and start again', () => {
    const stops = many(200, () => comeIn([row('a', 'x'.repeat(150))], typist, 0).filter((s) => !s.lands && !s.typing.length).length);
    const share = stops.filter(Boolean).length / 200;
    expect(share).toBeGreaterThan(0.15);
    expect(share).toBeLessThan(0.6);
  });

  it('one they take back stays long enough to be read, and a voice message takes as long as saying it', () => {
    const rows = [{ ...row('a', 'i miss you'), unsent: { seen: false } }, row('b', 'nvm')];
    for (let round = 0; round < 60; round++) {
      const steps = comeIn(rows, typist, 900);
      const at = (key: 'lands' | 'goes', id: string) => steps.slice(0, steps.findIndex((s) => s[key] === id) + 1).reduce((n, s) => n + s.wait, 0);
      expect(at('goes', 'a') - at('lands', 'a')).toBeGreaterThan(1450);
      expect(at('goes', 'a') - at('lands', 'a')).toBeLessThan(7000);
      expect(steps.filter((s) => s.lands).map((s) => s.lands)).toEqual(['a', 'b']);
    }
    const spoken = (seconds: number) => mean(many(300, () => typingTime(typist('mara'), { text: '', voice: { seconds } })));
    expect(spoken(20)).toBeGreaterThan(spoken(4));
  });

  it('a reaction to a message comes a moment after it', () => {
    const steps = comeIn([{ ...row('a', 'i can drive', 'mara'), reactions: [{ by: 'jo', emoji: '🎉' }] }], typist, 0);
    expect(steps.filter((s) => s.lands).map((s) => s.lands)).toEqual(['a', reactionKey('a', 'jo')]);
  });

  it('in a group two can be typing at once, and they still land in order', () => {
    let both = 0;
    for (let round = 0; round < 200; round++) {
      const steps = comeIn([row('a', 'who is driving saturday then', 'mara'), row('b', 'not me, my car is dead', 'jo'), row('c', 'ugh. fine', 'ada')], typist, 0);
      expect(steps.filter((s) => s.lands).map((s) => s.lands)).toEqual(['a', 'b', 'c']);
      if (steps.some((s) => s.typing.length > 1)) both++;
    }
    expect(both).toBeGreaterThan(60);
  });
});
