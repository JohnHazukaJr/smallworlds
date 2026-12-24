import type { Location } from '../types';

/**
 * Where every place lies on the map of its world. Nobody has to draw it: a place inside another
 * lies close by it, a near one a little further off, and the rest where there is room. Places are
 * laid down in the order they were made, so a new one never moves the others. One that was dragged
 * stays where it was put. Rooms are not on the map: they go down last, close to their home, so that
 * nothing makes way for them, and are only there for which side of the scene they lie on.
 */

/** Shares of the map's width and height, from the top left. */
export interface MapPoint {
  x: number;
  y: number;
}

type Placed = Pick<Location, 'id' | 'parentId' | 'nearIds' | 'createdAt' | 'mapAt'>;

/** How wide the map is for its height. The same as its picture. */
export const MAP_WIDE = 16 / 9;
/** Free around the edge, for the names under the pins. */
const EDGE = { x: 0.07, y: 0.12 };
/** In map heights: no two places closer than this while there is room, and how far off each kind lies. */
const ROOM = 0.24;
const INSIDE = 0.26;
const NEAR = 0.42;
const ACROSS = 28;
const DOWN = 15;

const spread = (from: number, to: number, i: number, n: number) => from + ((to - from) * i) / (n - 1);
const SPOTS: MapPoint[] = Array.from({ length: ACROSS * DOWN }, (_, i) => ({
  x: spread(EDGE.x, 1 - EDGE.x, i % ACROSS, ACROSS), y: spread(EDGE.y, 1 - EDGE.y, Math.floor(i / ACROSS), DOWN)
}));

const far = (a: MapPoint, b: MapPoint) => Math.hypot((a.x - b.x) * MAP_WIDE, a.y - b.y);
const share = (n: unknown): n is number => typeof n === 'number' && n >= 0 && n <= 1;

/** A small number of a place's own, so worlds don't all come out the same. */
function whim(id: string, i: number): number {
  let n = i + 7;
  for (let k = 0; k < id.length; k++) n = (n * 31 + id.charCodeAt(k)) % 9973;
  return n / 9973;
}

export function mapLayout(places: readonly Placed[], rooms: ReadonlySet<string> = new Set()): Map<string, MapPoint> {
  const out = new Map<string, MapPoint>();
  const byId = new Map(places.map((p) => [p.id, p]));
  for (const p of places) if (!rooms.has(p.id) && p.mapAt && share(p.mapAt.x) && share(p.mapAt.y)) out.set(p.id, { x: p.mapAt.x, y: p.mapAt.y });

  /** What this one belongs beside, and how far from it. */
  const tiesOf = (p: Placed) => [
    ...(p.parentId ? [{ id: p.parentId, off: INSIDE }] : []),
    ...places.filter((q) => q.id !== p.id && (p.nearIds?.includes(q.id) || q.nearIds?.includes(p.id))).map((q) => ({ id: q.id, off: NEAR }))
  ];

  const lay = (p: Placed, above: ReadonlySet<string>) => {
    if (out.has(p.id)) return;
    // A place goes down before what is inside it. A loop in the tree is only followed once.
    const parent = p.parentId ? byId.get(p.parentId) : undefined;
    if (parent && !above.has(parent.id)) lay(parent, new Set([...above, p.id]));
    if (out.has(p.id)) return;
    const ties = tiesOf(p).flatMap((t) => { const at = out.get(t.id); return at ? [{ ...t, at }] : []; });
    const others = [...out.values()];
    let best = SPOTS[0];
    let least = Infinity;
    SPOTS.forEach((spot, i) => {
      const nearest = others.reduce((n, o) => Math.min(n, far(spot, o)), Infinity);
      let cost = Math.max(0, ROOM - nearest) * 12 + whim(p.id, i) * 0.06;
      if (ties.length > 0) {
        for (const t of ties) {
          cost += Math.abs(far(spot, t.at) - t.off) * (t.off === INSIDE ? 3 : 1.5) / ties.length;
          // The way there should be plainly left or right, and not where all the others are.
          const across = (spot.x - t.at.x) * MAP_WIDE;
          cost += Math.max(0, 0.14 - Math.abs(across));
          cost += others.filter((o) => o !== t.at && far(o, t.at) < NEAR * 1.3 && (o.x - t.at.x) * across > 0).length * 0.1;
        }
      } else {
        // With nothing to go by: the first in the middle, the next where there is most room.
        cost += others.length === 0 ? far(spot, { x: 0.5, y: 0.5 }) : Math.max(0, 0.6 - nearest) + far(spot, { x: 0.5, y: 0.5 }) * 0.25;
      }
      if (cost < least) {
        least = cost;
        best = spot;
      }
    });
    out.set(p.id, best);
  };
  [...places].sort((a, b) => Number(rooms.has(a.id)) - Number(rooms.has(b.id)) || a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    .forEach((p) => lay(p, new Set()));
  return out;
}

/** Which side of the scene you leave by to get there: the side it is on the map. */
export function sideOf(from: string, to: string, layout: ReadonlyMap<string, MapPoint>): 1 | -1 {
  const [a, b] = [layout.get(from), layout.get(to)];
  return a && b && b.x < a.x ? -1 : 1;
}

// ---------- drawing it ----------

/** The box the ways and height lines are drawn in. The same shape as the map. */
export const MAP_BOX = { w: 1600, h: 900 };
/** Two pins with their names under them need this much between them, on screen. */
const PIN_PX = 96;

/**
 * How big to draw the map in a window this size: the whole of it when the pins stay clear of each
 * other, else bigger than the window, to look around in.
 */
export function mapSize(view: { w: number; h: number }, layout: ReadonlyMap<string, MapPoint>): { w: number; h: number } {
  const at = [...layout.values()];
  const closest = at.reduce((least, a, i) => at.slice(i + 1).reduce((n, b) => Math.min(n, far(a, b)), least), Infinity);
  const clear = Math.min(1600, Math.max(300, PIN_PX / Math.max(closest, 0.01)));
  const whole = Math.min(view.h, view.w / MAP_WIDE);
  const h = Math.floor(whole >= clear ? whole : Math.max(clear, Math.min(view.h, 460)));
  return { w: Math.floor(h * MAP_WIDE), h };
}

/** The nearest spot on the map with room for a pin and its name. */
export function onMap({ x, y }: MapPoint): MapPoint {
  const within = (n: number, edge: number) => Math.round(Math.min(1 - edge, Math.max(edge, n)) * 1e4) / 1e4;
  return { x: within(x, 0.04), y: within(y, 0.08) };
}

/** The place you come to by going one way on the map: the nearest of those that lie mostly that way. */
export function placeToward(from: string, way: { x: number; y: number }, layout: ReadonlyMap<string, MapPoint>): string | null {
  const start = layout.get(from);
  if (!start) return null;
  let best: string | null = null;
  let least = Infinity;
  for (const [id, at] of layout) {
    const across = (at.x - start.x) * MAP_WIDE;
    const down = at.y - start.y;
    const ahead = across * way.x + down * way.y;
    const aside = Math.abs(across * way.y) + Math.abs(down * way.x);
    if (id === from || ahead <= 0 || aside > ahead * 1.05) continue;
    const cost = ahead + aside * 2;
    if (cost < least) {
      least = cost;
      best = id;
    }
  }
  return best;
}

/** Every two places with a way between them, each pair once. */
export function waysBetween(places: ReadonlyArray<Pick<Location, 'id' | 'parentId' | 'nearIds'>>): Array<{ a: string; b: string }> {
  const ids = new Set(places.map((p) => p.id));
  const out = new Map<string, { a: string; b: string }>();
  for (const p of places) {
    for (const to of [p.parentId, ...(p.nearIds ?? [])]) {
      if (to && to !== p.id && ids.has(to)) out.set([p.id, to].sort().join(' '), { a: p.id, b: to });
    }
  }
  return [...out.values()];
}

/** The way from one place to another as an SVG path in `MAP_BOX`, bent a little like a real one. */
export function wayPath(a: MapPoint, b: MapPoint): string {
  const [ax, ay, bx, by] = [a.x * MAP_BOX.w, a.y * MAP_BOX.h, b.x * MAP_BOX.w, b.y * MAP_BOX.h];
  const bend = a.x + a.y < b.x + b.y ? 0.14 : -0.14;
  const at = (n: number) => Math.round(n);
  return `M${at(ax)} ${at(ay)}Q${at((ax + bx) / 2 - (by - ay) * bend)} ${at((ay + by) / 2 + (bx - ax) * bend)} ${at(bx)} ${at(by)}`;
}

/** The grid the height lines are read from, and the heights they are drawn at. */
const GRID = { across: 100, down: 56 };
const HEIGHTS = [0.22, 0.36, 0.5, 0.64, 0.78, 0.92, 1.06, 1.2];

/** A smooth random hill and dale of the world's own, about 0 to 1. */
function rolling(seed: string): (x: number, y: number) => number {
  const corner = (i: number, j: number) => whim(seed, (i + 40) * 131 + (j + 40) * 17);
  const ease = (t: number) => t * t * (3 - 2 * t);
  const layer = (x: number, y: number) => {
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const [u, v] = [ease(x - i), ease(y - j)];
    const top = corner(i, j) * (1 - u) + corner(i + 1, j) * u;
    return top * (1 - v) + (corner(i, j + 1) * (1 - u) + corner(i + 1, j + 1) * u) * v;
  };
  return (x, y) => layer(x * 4, y * 4) * 0.7 + layer(x * 9 + 20, y * 9 + 20) * 0.3;
}

/**
 * Height lines for a map nobody has painted, as one SVG path in `MAP_BOX` for each height: hills
 * where the places are, and a lie of the land that is the world's own.
 */
export function heightLines(places: readonly MapPoint[], seed: string): string[] {
  const land = rolling(seed);
  const { across, down } = GRID;
  const height: number[] = [];
  for (let j = 0; j <= down; j++) {
    for (let i = 0; i <= across; i++) {
      const at = { x: i / across, y: j / down };
      const hill = places.reduce((n, p) => n + Math.exp(-(far(at, p) ** 2) / 0.03), 0);
      height.push(land(at.x * MAP_WIDE, at.y) + Math.min(1, hill) * 0.5);
    }
  }
  const px = (n: number) => Math.round(n * 10) / 10;
  return HEIGHTS.map((level) => {
    let d = '';
    for (let j = 0; j < down; j++) {
      for (let i = 0; i < across; i++) {
        // The corners of one square, clockwise, and where the line crosses its sides.
        const corners = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([x, y]) => ({ x, y, h: height[y * (across + 1) + x] - level }));
        const cross = corners.flatMap((a, k) => {
          const b = corners[(k + 1) % 4];
          if (a.h > 0 === b.h > 0) return [];
          const t = a.h / (a.h - b.h);
          return [`${px(((a.x + (b.x - a.x) * t) / across) * MAP_BOX.w)} ${px(((a.y + (b.y - a.y) * t) / down) * MAP_BOX.h)}`];
        });
        for (let k = 0; k + 1 < cross.length; k += 2) d += `M${cross[k]}L${cross[k + 1]}`;
      }
    }
    return d;
  });
}
