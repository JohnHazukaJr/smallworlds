import type { Pixels } from './cutout';
import type { Rgb } from './sky';

/**
 * The light in a place's picture, and what it does to someone standing in it.
 *
 * People are pictured in plain, even light. What makes them belong to a scene is taking on its
 * brightness and colour where they stand: warm beside a lamp, cool and dim in the rain. All of it
 * is read from a small copy of the place's own picture.
 */
export interface LightMap {
  width: number;
  height: number;
  /** Real (linear) red, green and blue for each cell, softened. */
  cells: Float32Array;
  /** The whole picture's average. */
  mean: Rgb;
  /** The colour of its darkest parts. Haze lifts them, and lifts people standing in it. */
  black: Rgb;
  /** How strong its colours are, 0 to 1. A grey day has about 0.2, a sunny market 0.45. */
  vivid: number;
}

/** What a place's light does to one person. Multipliers for picture values as they are stored. */
export interface Shade {
  gain: Rgb;
  /** How much brighter their right side is than their left, -1 to 1. */
  lean: number;
  black: Rgb;
  /** How much of their own colour strength is left. */
  vivid: number;
}

const GAMMA = 2.2;
/** Average real brightness of an ordinary photo taken in daylight. */
const DAYLIGHT = 0.2;
const COLS = 42;

const linear = (v: number) => Math.pow(v / 255, GAMMA);
export const brightness = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Read a small copy of the picture (about 160 pixels wide is plenty). */
export function lightMapOf(p: Pixels): LightMap {
  const width = Math.min(COLS, p.width);
  const height = Math.max(1, Math.round((width * p.height) / p.width));
  const sums = new Float32Array(width * height * 3);
  const counts = new Uint32Array(width * height);
  const pixels: Array<readonly [number, Rgb]> = [];
  let strength = 0;
  let weight = 1e-6;
  for (let y = 0; y < p.height; y++) {
    const cy = Math.min(height - 1, Math.floor((y * height) / p.height));
    for (let x = 0; x < p.width; x++) {
      const i = (y * p.width + x) * 4;
      const most = Math.max(p.data[i], p.data[i + 1], p.data[i + 2]);
      strength += most - Math.min(p.data[i], p.data[i + 1], p.data[i + 2]);
      weight += most;
      const c: Rgb = [linear(p.data[i]), linear(p.data[i + 1]), linear(p.data[i + 2])];
      const cell = cy * width + Math.min(width - 1, Math.floor((x * width) / p.width));
      sums[cell * 3] += c[0];
      sums[cell * 3 + 1] += c[1];
      sums[cell * 3 + 2] += c[2];
      counts[cell]++;
      pixels.push([brightness(c), c]);
    }
  }
  for (let i = 0; i < counts.length; i++) {
    for (let k = 0; k < 3; k++) sums[i * 3 + k] /= Math.max(1, counts[i]);
  }
  const average = (list: ReadonlyArray<readonly [number, Rgb]>): Rgb => {
    const total = [0, 0, 0];
    for (const [, c] of list) for (let k = 0; k < 3; k++) total[k] += c[k];
    const n = Math.max(1, list.length);
    return [total[0] / n, total[1] / n, total[2] / n];
  };
  const mean = average(pixels);
  pixels.sort((a, b) => a[0] - b[0]);
  const black = average(pixels.slice(0, Math.max(1, Math.floor(pixels.length * 0.01))));
  return { width, height, cells: soften(soften(sums, width, height), width, height), mean, black, vivid: strength / weight };
}

/** Each cell averaged with its neighbours. */
function soften(cells: Float32Array, width: number, height: number): Float32Array {
  const out = new Float32Array(cells.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let k = 0; k < 3; k++) {
        let sum = 0;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            sum += cells[(ny * width + nx) * 3 + k];
            n++;
          }
        }
        out[(y * width + x) * 3 + k] = sum / n;
      }
    }
  }
  return out;
}

/** The average light in a box. All four are shares of the picture's width and height. */
function lightIn(map: LightMap, left: number, top: number, right: number, bottom: number): Rgb {
  const x0 = clamp(Math.floor(left * map.width), 0, map.width - 1);
  const x1 = clamp(Math.ceil(right * map.width), x0 + 1, map.width);
  const y0 = clamp(Math.floor(top * map.height), 0, map.height - 1);
  const y1 = clamp(Math.ceil(bottom * map.height), y0 + 1, map.height);
  const total = [0, 0, 0];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) for (let k = 0; k < 3; k++) total[k] += map.cells[(y * map.width + x) * 3 + k];
  }
  const n = (x1 - x0) * (y1 - y0);
  return [total[0] / n, total[1] / n, total[2] / n];
}

/**
 * The light on someone at `x` with their feet on `row`, looking `height` tall, in a picture that
 * is `width` picture-heights wide. About half comes from right around them, the rest from the
 * place as a whole, so they warm up beside a lamp without turning orange.
 */
export function shadeAt(map: LightMap, x: number, row: number, height: number, width: number): Shade {
  const reach = height * 0.55;
  const top = row - height * 1.15;
  const bottom = row + height * 0.05;
  const box = (from: number, to: number) => lightIn(map, from / width, top, to / width, bottom);
  const light = mixRgb(map.mean, box(x - reach, x + reach), 0.55);
  const luma = Math.max(1e-4, brightness(light));
  const exposure = clamp(Math.pow(luma / DAYLIGHT, luma < DAYLIGHT ? 0.58 : 0.5), 0.11, 1.25);
  const gain = light.map((c) => {
    const tint = clamp(1 + (c / luma - 1) * 0.55, 0.5, 1.7);
    return Math.pow(exposure * tint, 1 / GAMMA);
  }) as unknown as Rgb;
  const onLeft = brightness(box(x - reach * 1.8, x - reach * 0.2));
  const onRight = brightness(box(x + reach * 0.2, x + reach * 1.8));
  const lean = clamp((onRight - onLeft) / Math.max(1e-4, onRight + onLeft), -1, 1);
  // Only haze lifts the darks, and only a little: a picture with nothing black in it isn't foggy.
  const black = map.black.map((c) => Math.pow(clamp(c, 0, 0.02), 1 / GAMMA) * 0.5) as unknown as Rgb;
  // A yellow coat is duller on a grey day, and duller still in the dark.
  const vivid = clamp(0.7 + map.vivid * 0.9, 0.78, 1) * (0.82 + 0.18 * clamp(exposure * 1.6, 0, 1));
  return { gain, lean, black, vivid };
}

/** Between day and night. */
export function mixShade(a: Shade, b: Shade, t: number): Shade {
  return {
    gain: mixRgb(a.gain, b.gain, t), lean: mix(a.lean, b.lean, t), black: mixRgb(a.black, b.black, t), vivid: mix(a.vivid, b.vivid, t)
  };
}
