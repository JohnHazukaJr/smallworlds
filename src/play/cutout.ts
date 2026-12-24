import type { Rgb } from './sky';

/**
 * Reading a cut-out picture's pixels: whether the background really is gone, where the person is
 * in it, and where their feet touch the ground. Plain arrays, so it can be tested without a browser.
 */
export interface Pixels {
  /** Red, green, blue, alpha, 0 to 255, row by row. */
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const alphaAt = (p: Pixels, x: number, y: number) => p.data[(y * p.width + x) * 4 + 3];

/**
 * True when the background is really gone. A model that ignores the setting sends back an
 * ordinary picture, so the top and side edges are checked. Shoes may touch the bottom one.
 */
export function isSeeThrough(p: Pixels): boolean {
  let clear = 0;
  let seen = 0;
  const look = (x: number, y: number) => {
    seen++;
    if (alphaAt(p, x, y) < 24) clear++;
  };
  for (let x = 0; x < p.width; x++) look(x, 0);
  for (let y = 1; y < p.height * 0.8; y++) {
    look(0, y);
    look(p.width - 1, y);
  }
  if (seen === 0 || clear / seen < 0.8) return false;
  let solid = 0;
  const step = Math.max(1, Math.floor((p.width * p.height) / 20_000));
  let counted = 0;
  for (let i = 0; i < p.width * p.height; i += step) {
    counted++;
    if (p.data[i * 4 + 3] > 200) solid++;
  }
  return solid / counted > 0.02;
}

/** The part of the picture the person fills. Stray specks don't count. Null when nobody is there. */
export function figureBox(p: Pixels): Box | null {
  const cols = new Uint32Array(p.width);
  const rows = new Uint32Array(p.height);
  for (let y = 0; y < p.height; y++) {
    for (let x = 0; x < p.width; x++) {
      if (alphaAt(p, x, y) > 60) {
        cols[x]++;
        rows[y]++;
      }
    }
  }
  const span = (counts: Uint32Array, least: number): [number, number] | null => {
    let from = 0;
    let to = counts.length - 1;
    while (from <= to && counts[from] < least) from++;
    while (to >= from && counts[to] < least) to--;
    return from > to ? null : [from, to];
  };
  const across = span(cols, Math.max(2, p.height * 0.006));
  const down = span(rows, Math.max(2, p.width * 0.006));
  if (!across || !down) return null;
  return { x: across[0], y: down[0], w: across[1] - across[0] + 1, h: down[1] - down[0] + 1 };
}

/** Where one shoe meets the ground. */
export interface Sole {
  /** Its middle and width, as shares of the person's picture width. */
  x: number;
  w: number;
  /** How far it is above the lowest point, as a share of their height: the back foot stands higher up. */
  up: number;
}

export interface Feet {
  /** The middle and width of everything on the ground, as shares of the picture's width. */
  x: number;
  w: number;
  soles: Sole[];
}

/** What touches the ground, shoe by shoe, so each gets its own shadow. */
export function feetOf(p: Pixels, box: Box): Feet {
  const floor = box.y + box.h - 1;
  const highest = floor - Math.max(2, Math.round(box.h * 0.13));
  /** The lowest solid pixel of each column, or -1 when there is only air near the ground. */
  const lowest = Array.from({ length: box.w }, (_, i) => {
    let y = floor;
    while (y > highest && alphaAt(p, box.x + i, y) <= 128) y--;
    return y > highest ? y : -1;
  });
  const soles: Sole[] = [];
  const add = (from: number, to: number) => {
    const low = Math.max(...lowest.slice(from, to));
    const near = box.h * 0.02;
    let first = from;
    let last = to - 1;
    while (first < last && lowest[first] < low - near) first++;
    while (last > first && lowest[last] < low - near) last--;
    if (last - first + 1 < box.w * 0.06) return;
    soles.push({ x: (first + last + 1) / 2 / box.w, w: (last - first + 1) / box.w, up: (floor - low) / box.h });
  };
  let from = -1;
  for (let i = 0; i <= lowest.length; i++) {
    const on = i < lowest.length && lowest[i] >= 0;
    // A step in the outline is where one shoe is in front of the other.
    const step = on && from >= 0 && Math.abs(lowest[i] - lowest[i - 1]) > box.h * 0.015;
    if (from >= 0 && (!on || step)) {
      add(from, i);
      from = -1;
    }
    if (on && from < 0) from = i;
  }
  if (soles.length === 0) return { x: 0.5, w: 0.5, soles: [{ x: 0.5, w: 0.5, up: 0 }] };
  const kept = soles.sort((a, b) => b.w - a.w).slice(0, 3).sort((a, b) => a.x - b.x);
  const left = Math.min(...kept.map((s) => s.x - s.w / 2));
  const right = Math.max(...kept.map((s) => s.x + s.w / 2));
  return { x: (left + right) / 2, w: right - left, soles: kept };
}

/** Where a head is in a picture with nothing behind it, as shares of the picture. */
export interface HeadMarks {
  /** The middle of the head, across. */
  x: number;
  /** The top of it, hair and hat included, and the row where the shoulders are nearly at their widest. */
  top: number;
  shoulders: number;
}

/**
 * Read from the outline alone. The same marks are found in every picture of someone in the same
 * clothes, so one can be laid over another. `upTo` is how much of the picture to go by, from the top.
 */
export function headMarks(p: Pixels, upTo = 1): HeadMarks | null {
  const rows = Math.max(1, Math.round(p.height * upTo));
  const count = new Uint32Array(rows);
  const middle = new Float64Array(rows);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < p.width; x++) {
      if (alphaAt(p, x, y) <= 128) continue;
      count[y]++;
      middle[y] += x + 0.5;
    }
  }
  const widest = [...count].sort((a, b) => b - a)[Math.floor(rows * 0.04)];
  const top = count.findIndex((n) => n >= Math.max(2, widest * 0.04));
  if (top < 0) return null;
  // A stray lock of hair or a collar is not a shoulder: it has to stay that wide.
  const stays = Math.max(1, Math.round(rows * 0.03));
  let shoulders = top;
  while (shoulders < rows && !(count[shoulders] >= widest * 0.62 && count[Math.min(rows - 1, shoulders + stays)] >= widest * 0.62)) shoulders++;
  if (shoulders <= top || shoulders >= rows) return null;
  let sum = 0;
  let n = 0;
  for (let y = Math.round(top + (shoulders - top) * 0.15); y < top + (shoulders - top) * 0.7; y++) {
    sum += middle[y];
    n += count[y];
  }
  return n === 0 ? null : { x: sum / n / p.width, top: top / p.height, shoulders: shoulders / p.height };
}

/** How far apart their feet are on the ground, as a share of `height`. A lifted foot doesn't count. */
export function footSpread(p: Pixels, box: Box, height: number): number {
  let from = Infinity;
  let to = -Infinity;
  for (let y = Math.floor(box.y + box.h * 0.92); y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) {
      if (alphaAt(p, x, y) <= 128) continue;
      from = Math.min(from, x);
      to = Math.max(to, x);
    }
  }
  return to < from ? 0 : (to - from + 1) / height;
}

/**
 * Only what reaches the bottom edge, for the layer that stands in front of a scene. Asked for a
 * crate and a railing, a model may draw the whole place behind them as well.
 */
export function groundedOnly(p: Pixels): Pixels {
  const { width, height } = p;
  const keep = new Uint8Array(width * height);
  const queue: number[] = [];
  const visit = (i: number) => {
    if (keep[i] || p.data[i * 4 + 3] <= 40) return;
    keep[i] = 1;
    queue.push(i);
  };
  for (let x = 0; x < width; x++) visit((height - 1) * width + x);
  for (let n = 0; n < queue.length; n++) {
    const i = queue[n];
    const x = i % width;
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < width * (height - 1)) visit(i + width);
  }
  const data = new Uint8ClampedArray(p.data);
  for (let i = 0; i < keep.length; i++) if (!keep[i]) data[i * 4 + 3] = 0;
  return { data, width, height };
}

/** How far what stands in the two bottom corners reaches, as shares of the picture. Null for an empty corner. */
export function cornersOf(p: Pixels): { left: { w: number; h: number } | null; right: { w: number; h: number } | null } {
  const half = Math.floor(p.width / 2);
  const reach = (from: number, to: number, outer: number) => {
    let w = 0;
    let top = p.height;
    for (let y = 0; y < p.height; y++) {
      for (let x = from; x < to; x++) {
        if (alphaAt(p, x, y) <= 128) continue;
        w = Math.max(w, Math.abs(x + 0.5 - outer) + 0.5);
        top = Math.min(top, y);
      }
    }
    return w > 0 ? { w: w / p.width, h: (p.height - top) / p.height } : null;
  };
  return { left: reach(0, half, 0), right: reach(half, p.width, p.width) };
}

/** Whether the middle, where people stand, is free of what stands in front of them. */
export function middleIsClear(p: Pixels): boolean {
  let covered = 0;
  let seen = 0;
  for (let y = Math.floor(p.height * 0.3); y < p.height * 0.8; y += 2) {
    for (let x = Math.floor(p.width * 0.3); x < p.width * 0.7; x += 2) {
      seen++;
      if (alphaAt(p, x, y) > 128) covered++;
    }
  }
  return covered < seen * 0.04;
}

// ---------- the backing colour behind a clip ----------

/** Flat backing colours a person can be cut away from as a clip plays. */
export const BACKINGS: ReadonlyArray<{ name: string; colour: Rgb }> = [
  { name: 'green', colour: [0, 0.694, 0.251] },
  { name: 'blue', colour: [0.05, 0.3, 0.86] },
  { name: 'magenta', colour: [0.86, 0.1, 0.72] }
];

/** Hue and strength of a colour, without its brightness. The same sums the scene's shader uses. */
export function chroma(r: number, g: number, b: number): [number, number] {
  return [-0.168736 * r - 0.331264 * g + 0.5 * b, 0.5 * r - 0.418688 * g - 0.081312 * b];
}

/** The backing least like anything the person is wearing: green, unless they wear green. */
export function backingFor(p: Pixels): { name: string; colour: Rgb } {
  const keys = BACKINGS.map((b) => chroma(...b.colour));
  const near = BACKINGS.map(() => 0);
  let seen = 0;
  const step = Math.max(1, Math.floor((p.width * p.height) / 30_000));
  for (let i = 0; i < p.width * p.height; i += step) {
    if (p.data[i * 4 + 3] < 200) continue;
    seen++;
    const c = chroma(p.data[i * 4] / 255, p.data[i * 4 + 1] / 255, p.data[i * 4 + 2] / 255);
    keys.forEach((k, n) => {
      if (Math.hypot(c[0] - k[0], c[1] - k[1]) < 0.26) near[n]++;
    });
  }
  if (seen === 0) return BACKINGS[0];
  // Green is what clip models hold steadiest, so another colour has to be clearly safer.
  const share = near.map((n, i) => n / seen + (i === 0 ? 0 : 0.004));
  return BACKINGS[share.indexOf(Math.min(...share))];
}
