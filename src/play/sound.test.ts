import { describe, expect, it } from 'vitest';
import { talkingIn } from './sound';

const RATE = 24_000;
/** A tone for each stretch, as loud as it says. */
const recording = (...parts: Array<[seconds: number, loud: number]>) => Float32Array.from(
  parts.flatMap(([seconds, loud]) => Array.from({ length: Math.round(seconds * RATE) }, (_, i) => loud * Math.sin(i / 12)))
);
const near = (found: Array<[number, number]>, ...wanted: Array<[number, number]>) => {
  expect(found).toHaveLength(wanted.length);
  wanted.forEach(([from, to], i) => {
    expect(Math.abs(found[i][0] - from)).toBeLessThan(0.05);
    expect(Math.abs(found[i][1] - to)).toBeLessThan(0.05);
  });
};

describe('when there is talking in a recording', () => {
  it('leaves out the hush before, after and in the longer pauses', () => {
    near(talkingIn(recording([0.3, 0.001], [1, 0.4], [0.6, 0.002], [0.5, 0.2], [0.4, 0]), RATE), [0.3, 1.3], [1.9, 2.4]);
  });
  it('runs on through the gaps between words', () => {
    near(talkingIn(recording([0.5, 0.3], [0.15, 0], [0.5, 0.3]), RATE), [0, 1.15]);
  });
  it('is nowhere in silence, and in nothing', () => {
    expect(talkingIn(recording([1, 0]), RATE)).toEqual([]);
    expect(talkingIn(new Float32Array(0), RATE)).toEqual([]);
  });
});
