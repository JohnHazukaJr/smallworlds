/**
 * Where people stand in a Play scene, how big they look there, and what the view shows.
 *
 * Everything is measured on the place's picture. Its height is 1, so a 21:9 picture is 2.33 wide.
 * x runs left to right and rows run down, as in the picture. No drawing here, so it can be tested.
 */

/** The ground in a place's picture. */
export interface Floor {
  /** The horizon row. In a photo taken at eye level, the viewer's own eyes are at this height. */
  horizon: number;
  /** The row where the open ground begins. Everything above it is background. */
  from: number;
  /** Feet of someone standing closest to us. Further up when words lie over the bottom of the scene. */
  near?: number;
}

/** What the place pictures are asked for. Adjust changes it for one that came out differently. */
export const DEFAULT_FLOOR: Floor = { horizon: 0.42, from: 0.64 };

/** Eye level when nobody's own is known: an average adult's, in metres. */
export const DEFAULT_EYES = 1.6;
/** The closest feet, unless a floor says otherwise. Just above the bottom edge, so shoes and shadow show. */
const NEAREST_ROW = 0.95;
/** The same with a caption over the bottom of the scene. */
export const NEAR_CAPTION = 0.87;
/** People further back stay at least this big beside someone at the front. */
const FARTHEST_SIZE = 0.72;
/** How much faster the closest ground slides than the background when the view moves sideways. */
export const PAN = 0.22;

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** A floor that can be stood on, whatever was saved. */
export function safeFloor(floor: Partial<Floor> | null | undefined): Floor {
  const read = (n: number | undefined, fallback: number) => (typeof n === 'number' && Number.isFinite(n) ? n : fallback);
  const horizon = clamp(read(floor?.horizon, DEFAULT_FLOOR.horizon), 0.1, 0.7);
  const near = clamp(read(floor?.near, NEAREST_ROW), 0.8, NEAREST_ROW);
  return { horizon, from: clamp(read(floor?.from, DEFAULT_FLOOR.from), horizon + 0.05, near - 0.08), ...(near < NEAREST_ROW ? { near } : {}) };
}

/**
 * How high the view sits: the player's own eyes. Someone taller than them rises above the
 * horizon and someone shorter stays below it. Kept to heights a room still looks right from.
 */
export function eyesOf(metres: number | null | undefined): number {
  return metres ? clamp(metres * 0.935, 1, 1.9) : DEFAULT_EYES;
}

/** The row someone's feet are on. Depth 0 is closest to us, 1 is as far back as people stand. */
export function rowAt(depth: number, floor: Floor): number {
  const near = floor.near ?? NEAREST_ROW;
  const bySize = floor.horizon + (near - floor.horizon) * FARTHEST_SIZE;
  const farthest = Math.min(near - 0.02, Math.max(floor.from + 0.02, bySize));
  return near + (farthest - near) * clamp(depth, 0, 1);
}

/** The depth whose row is nearest to this one: where a tap on the ground lands. */
export function depthAt(row: number, floor: Floor): number {
  const near = rowAt(0, floor);
  return clamp((near - row) / (near - rowAt(1, floor)), 0, 1);
}

/**
 * How tall someone looks with their feet on this row, seen from `eyes` metres up. A person as
 * tall as that reaches the horizon exactly, however far away they stand.
 */
export function figureHeight(feetRow: number, floor: Floor, metres: number, eyes = DEFAULT_EYES): number {
  return Math.max(0, feetRow - floor.horizon) * (metres / eyes);
}

/** How close a row of ground is: 0 for the background, 1 at the bottom edge. */
export function nearness(row: number, floor: Floor): number {
  return clamp((row - floor.from) / (1 - floor.from), 0, 1.4);
}

/** How far something standing on this row slides sideways when the view is centred on `viewX`. */
export function slideAt(row: number, viewX: number, width: number, floor: Floor): number {
  return -(viewX - width / 2) * PAN * nearness(row, floor);
}

// ---------- the view ----------

/** What the screen shows: the middle of the view, and how far in it is. */
export interface View {
  x: number;
  y: number;
  zoom: number;
}

/** The part of the picture that fits the screen. `aspect` is the screen area's width over its height. */
export function viewSize(zoom: number, aspect: number, width: number): { w: number; h: number } {
  const h = Math.min(1, width / aspect) / Math.max(1, zoom);
  return { w: h * aspect, h };
}

/**
 * How far right the middle of a view this wide can go. The ground slides further than the rest, so
 * it sets the limit. Left is the same distance the other way.
 */
function furthestRight(viewWidth: number, width: number): number {
  return Math.max(width / 2, (width - viewWidth / 2 + (width * PAN) / 2) / (1 + PAN));
}

/** Keep the view on the picture. */
export function clampView(view: View, aspect: number, width: number): View {
  const zoom = clamp(view.zoom, 1, 2.2);
  const { w, h } = viewSize(zoom, aspect, width);
  const right = furthestRight(w, width);
  return { x: clamp(view.x, width - right, right), y: clamp(view.y, h / 2, 1 - h / 2), zoom };
}

/**
 * Where to draw what stands closest to us in one bottom corner. It belongs to that end of the
 * place: all of it shows when the view is there, and it has slid out of sight by the middle. A
 * screen wide enough for the whole place keeps both corners.
 *
 * `piece` is its own size and `view` the middle and width of what the screen shows. Gives back how
 * much to scale it, and where its outer edge goes.
 */
export function cornerAt(side: 1 | -1, piece: { w: number; h: number }, view: { x: number; w: number }, width: number): { scale: number; edge: number } {
  const scale = Math.min(1.1, (view.w * 0.3) / Math.max(0.01, piece.w), 0.3 / Math.max(0.01, piece.h));
  const reach = furthestRight(view.w, width) - width / 2;
  const slide = clamp((piece.w * scale + 0.03) / Math.max(0.001, reach) - 1, 0.35, 1.3);
  const away = reach - (view.x - width / 2) * side;
  return { scale, edge: view.x + side * (view.w / 2 + 0.01 + away * (1 + slide)) };
}

/** A person as the view sees them: where they stand and how tall they look. */
export interface Standing {
  x: number;
  row: number;
  height: number;
}

/**
 * The view that takes these people in, with room beside and above them. `close` leans in on them,
 * for talking. `above` is how much of the screen to leave free over their heads, as a share of it.
 */
export function viewOf(people: Standing[], aspect: number, width: number, opts: { close?: boolean; above?: number } = {}): View {
  if (people.length === 0) return clampView({ x: width / 2, y: 0.5, zoom: 1 }, aspect, width);
  const half = (p: Standing) => p.height * 0.24;
  const left = Math.min(...people.map((p) => p.x - half(p)));
  const right = Math.max(...people.map((p) => p.x + half(p)));
  const top = Math.min(...people.map((p) => p.row - p.height));
  const bottom = Math.max(...people.map((p) => p.row));
  const whole = viewSize(1, aspect, width);
  const roomX = opts.close ? 0.1 : 0.24;
  const roomTop = opts.close ? 0.12 : 0.2;
  const zoomX = whole.w / (right - left + roomX * 2);
  // Close up, shoes may leave the bottom of the screen. Faces never leave the top.
  const zoomY = whole.h / (bottom - top + roomTop + (opts.close ? -0.14 : 0.05));
  const zoom = clamp(Math.min(zoomX, zoomY), 1, opts.close ? 1.7 : 1.25);
  const { h } = viewSize(zoom, aspect, width);
  return clampView({ x: (left + right) / 2, y: top - Math.max(roomTop, (opts.above ?? 0) * h) + h / 2, zoom }, aspect, width);
}

// ---------- spots ----------

export interface Spot {
  x: number;
  depth: number;
}

/** Spots beside the middle of the scene, best first. Neighbours differ in depth, so nobody is hidden. */
const SPOTS: ReadonlyArray<{ dx: number; depth: number }> = [
  { dx: 0.17, depth: 0.1 },
  { dx: 0.5, depth: 0.55 },
  { dx: -0.52, depth: 0.5 },
  { dx: 0.8, depth: 0.15 },
  { dx: -0.84, depth: 0.2 },
  { dx: 0.02, depth: 1 },
  { dx: 1.02, depth: 0.8 },
  { dx: -1.02, depth: 0.85 }
];
const PLAYER_SPOT = { dx: -0.17, depth: 0 };
/** Nobody stands closer to the picture's side edges than this. */
const EDGE = 0.12;

/** Most people drawn at once. The rest of a crowd is in the story, not on the floor. */
export const SPOTS_MAX = SPOTS.length;

/** The player's own starting spot: left of the middle, at the front. */
export function playerSpot(width: number): Spot {
  return { x: width / 2 + PLAYER_SPOT.dx, depth: PLAYER_SPOT.depth };
}

/**
 * Give everyone a spot. People keep the one they had while they stay, so nobody jumps when
 * someone arrives or leaves; newcomers take the best one left.
 */
export function seatPeople(ids: readonly string[], had: ReadonlyMap<string, number>): Map<string, number> {
  const out = new Map<string, number>();
  const taken = new Set<number>();
  for (const id of ids) {
    const spot = had.get(id);
    if (spot === undefined || spot >= SPOTS.length || taken.has(spot)) continue;
    out.set(id, spot);
    taken.add(spot);
  }
  for (const id of ids) {
    if (out.has(id)) continue;
    const free = SPOTS.findIndex((_, i) => !taken.has(i));
    if (free < 0) break;
    out.set(id, free);
    taken.add(free);
  }
  return out;
}

export function spotAt(index: number, width: number): Spot {
  const s = SPOTS[clamp(Math.round(index), 0, SPOTS.length - 1)];
  return { x: clamp(width / 2 + s.dx, EDGE, width - EDGE), depth: s.depth };
}

/**
 * Where to stand to talk to someone: at arm's length, a step nearer us, on the side you came from.
 * The other side when that one is off the picture, or when someone else is standing there.
 */
export function besideSpot(who: Spot, from: Spot, height: number, width: number, others: readonly Spot[] = []): Spot {
  const gap = Math.max(0.2, height * 0.56);
  const depth = clamp(who.depth - 0.08, 0, 1);
  const mine = from.x <= who.x ? -1 : 1;
  const trouble = (side: number) => {
    const x = who.x + side * gap;
    const taken = others.some((o) => Math.abs(o.x - x) < gap * 0.6 && Math.abs(o.depth - depth) < 0.4);
    return (x < EDGE || x > width - EDGE ? 4 : 0) + (taken ? 2 : 0) + (side === mine ? 0 : 1);
  };
  const side = trouble(-1) <= trouble(1) ? -1 : 1;
  return { x: clamp(who.x + side * gap, EDGE, width - EDGE), depth };
}

// ---------- walking ----------

/** Walking pace, in body heights a second. An adult covers about four fifths of their height. */
export const PACE = 0.8;

/**
 * How fast someone walks in a clip, in body heights a second. `spreads` is how far apart their
 * feet are at even moments through it, in body heights: it swings once for every step. Null when
 * no steps can be made out.
 */
export function paceOf(spreads: readonly number[], seconds: number): number | null {
  const n = spreads.length;
  if (n < 8 || !(seconds > 0)) return null;
  const range = (list: readonly number[]) => {
    const sorted = [...list].sort((a, b) => a - b);
    return { least: sorted[Math.floor(n * 0.1)], most: sorted[Math.floor(n * 0.92)] };
  };
  const { least, most } = range(spreads);
  // Feet that never part are not walking, or can't be told from what they stand on.
  if (most - least < 0.08) return null;
  // Steps are counted on smoothed values, so one odd frame isn't a step. The clip loops, so its
  // ends are neighbours.
  const smooth = spreads.map((v, i) => (spreads[(i + n - 1) % n] + v * 2 + spreads[(i + 1) % n]) / 4);
  const even = range(smooth);
  const high = even.least + (even.most - even.least) * 0.6;
  const low = even.least + (even.most - even.least) * 0.4;
  let steps = 0;
  let up = smooth[n - 1] > high;
  for (const v of smooth) {
    if (!up && v > high) {
      steps++;
      up = true;
    } else if (up && v < low) up = false;
  }
  return steps > 0 ? clamp((steps * (most - least)) / seconds, 0.15, 2) : null;
}

/** Seconds to walk between two spots, for someone who looks this tall. */
export function walkSeconds(from: Spot, to: Spot, height: number): number {
  const across = Math.abs(to.x - from.x);
  const back = Math.abs(to.depth - from.depth) * 0.35;
  return clamp(Math.hypot(across, back) / Math.max(0.05, height * PACE), 0.25, 6);
}
