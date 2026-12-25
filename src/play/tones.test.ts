import { describe, expect, it } from 'vitest';
import type { Pixels } from './cutout';
import { offBy, tonesBetween } from './tones';

/** A picture with many colours in it. */
const picture = (): Pixels => {
  const data = new Uint8ClampedArray(20 * 20 * 4);
  for (let i = 0; i < 400; i++) data.set([(i * 37) % 200 + 20, (i * 91) % 190 + 30, (i * 53) % 180 + 40, 255], i * 4);
  return { data, width: 20, height: 20 };
};
const changed = (p: Pixels, by: (r: number, g: number, b: number) => [number, number, number]): Pixels => {
  const data = new Uint8ClampedArray(p.data);
  for (let i = 0; i < data.length; i += 4) data.set(by(p.data[i], p.data[i + 1], p.data[i + 2]), i);
  return { ...p, data };
};

describe('the colours of a clip', () => {
  it('are brought back to those of the picture it was made from', () => {
    const was = picture();
    const clip = changed(was, (r, g, b) => [r * 0.95 + g * 0.06 + 4, g * 0.86 + r * 0.05, b * 0.97 + g * 0.03 + 2]);
    expect(offBy(clip, was, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0])).toBeGreaterThan(5);
    const { tones, off } = tonesBetween(clip, was);
    expect(tones).toHaveLength(12);
    expect(off).toBeLessThan(1.5);
  });

  it('stay as they are when nothing changed', () => {
    const { tones, off } = tonesBetween(picture(), picture());
    [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0].forEach((n, i) => expect(tones[i]).toBeCloseTo(n, 2));
    expect(off).toBeLessThan(0.5);
  });

  it('say so when it is another picture', () => {
    const other = changed(picture(), (r, g, b) => [255 - g, (b * 3) % 255, (r * 7) % 255]);
    expect(tonesBetween(other, picture()).off).toBeGreaterThan(20);
  });
});
