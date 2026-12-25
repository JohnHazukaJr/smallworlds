import { describe, expect, it } from 'vitest';
import { BEDS, makeBed } from './beds';

const highest = (ear: Float32Array) => ear.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
const loudness = (part: Float32Array) => Math.sqrt(part.reduce((sum, x) => sum + x * x, 0) / part.length);
/** How loud it is in each stretch of this many seconds. */
const over = (ear: Float32Array, rate: number, seconds: number) => (
  Array.from({ length: Math.floor(ear.length / rate / seconds) }, (_, i) => loudness(ear.subarray(i * seconds * rate, (i + 1) * seconds * rate)))
);
/** How often it changes direction: more for a hiss than for a rumble. */
const bright = (ear: Float32Array, rate: number) => ear.reduce((n, x, i) => n + (i && x > 0 !== ear[i - 1] > 0 ? 1 : 0), 0) / (ear.length / rate);

describe('the sounds of places', () => {
  const sounds = Object.fromEntries(BEDS.map((bed) => [bed, makeBed(bed)]));

  it('are quiet enough to talk over, and go round without a click', () => {
    for (const [bed, { ears }] of Object.entries(sounds)) {
      for (const ear of ears) {
        expect(highest(ear), bed).toBeLessThanOrEqual(0.8);
        expect(loudness(ear), bed).toBeGreaterThan(0.005);
        expect(loudness(ear), bed).toBeLessThan(0.09);
        const step = ear.reduce((sum, x, i) => sum + (i ? Math.abs(x - ear[i - 1]) : 0), 0) / ear.length;
        expect(Math.abs(ear[0] - ear[ear.length - 1]), bed).toBeLessThan(step * 6);
      }
      expect(ears[0].findIndex((x, i) => x !== ears[1][i]), bed).toBeGreaterThanOrEqual(0);
    }
  });

  it('are like what they are called', () => {
    const { rain, wind, sea, fire, night, thunder } = sounds;
    const [left] = sea.ears;
    expect(bright(rain.ears[0], rain.rate)).toBeGreaterThan(3 * bright(wind.ears[0], wind.rate));
    // Rain is even. The sea swells and draws back, and thunder is mostly the silence between.
    const spread = (ear: Float32Array, rate: number) => { const all = over(ear, rate, 1); return Math.max(...all) / Math.min(...all); };
    expect(spread(rain.ears[0], rain.rate)).toBeLessThan(1.5);
    expect(spread(left, sea.rate)).toBeGreaterThan(3);
    expect(over(thunder.ears[0], thunder.rate, 1).filter((l) => l < 0.005).length).toBeGreaterThan(20);
    // Crackles stick out of a fire's roar, and crickets sing high.
    expect(highest(fire.ears[0]) / loudness(fire.ears[0])).toBeGreaterThan(6);
    expect(bright(night.ears[0], night.rate) / 2).toBeGreaterThan(3500);
  });

  it('are the same every time', () => {
    const again = makeBed('night');
    expect(again.ears[0].findIndex((x, i) => x !== sounds.night.ears[0][i])).toBe(-1);
  });
});
