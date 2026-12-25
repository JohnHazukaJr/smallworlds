import type { Pixels } from './cutout';

/**
 * Clip models give a picture back in slightly other colours: its greens duller, its skin redder. Laid
 * over the picture it was made from, a clip would show as a patch. The first frame of a clip is that
 * picture again, so the two say what changed, and one sum for every pixel undoes it.
 */

/** Three rows of four: what red, green and blue become, from red, green, blue and one. */
export type Tones = readonly number[];

/** What brings the colours of `clip` back to those of `picture`, two pictures of the same thing, and how far off it stays (0 to 255). */
export function tonesBetween(clip: Pixels, picture: Pixels): { tones: Tones; off: number } {
  const n = Math.min(clip.data.length, picture.data.length) / 4;
  const at = (p: Pixels, i: number, k: number) => (k === 3 ? 1 : p.data[i * 4 + k] / 255);
  // Least squares. It leans a little towards no change, for colours neither picture has.
  const lean = n * 0.0005;
  const rows = Array.from({ length: 4 }, (_, a) => Array.from({ length: 7 }, (_, b) => (b === a || (b === a + 4 && a < 3) ? lean : 0)));
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < 4; a++) {
      const from = at(clip, i, a);
      for (let b = 0; b < 4; b++) rows[a][b] += from * at(clip, i, b);
      for (let k = 0; k < 3; k++) rows[a][4 + k] += from * at(picture, i, k);
    }
  }
  for (let c = 0; c < 4; c++) {
    const best = rows.slice(c).reduce((top, row, i) => (Math.abs(row[c]) > Math.abs(rows[top][c]) ? c + i : top), c);
    [rows[c], rows[best]] = [rows[best], rows[c]];
    for (let r = 0; r < 4; r++) {
      if (r === c) continue;
      const times = rows[r][c] / rows[c][c];
      for (let k = c; k < 7; k++) rows[r][k] -= times * rows[c][k];
    }
  }
  const tones = [0, 1, 2].flatMap((k) => rows.map((row, a) => row[4 + k] / row[a]));
  return { tones, off: offBy(clip, picture, tones) };
}

/** How far apart the two are once the clip's colours are brought back, 0 to 255. */
export function offBy(clip: Pixels, picture: Pixels, tones: Tones): number {
  const n = Math.min(clip.data.length, picture.data.length) / 4;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const [r, g, b] = [clip.data[i * 4], clip.data[i * 4 + 1], clip.data[i * 4 + 2]];
    for (let k = 0; k < 3; k++) {
      const [x, y, z, one] = tones.slice(k * 4, k * 4 + 4);
      sum += (r * x + g * y + b * z + 255 * one - picture.data[i * 4 + k]) ** 2;
    }
  }
  return Math.sqrt(sum / Math.max(1, n * 3));
}
