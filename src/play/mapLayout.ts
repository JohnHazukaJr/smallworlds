import type { Location } from '../types';

/**
 * Where every place lies on the map of its world. Nobody has to draw it: a place inside another
 * lies close by it, a near one a little further off, and the rest where there is room. Places are
 * laid down in the order they were made, so a new one never moves the others. One that was dragged
 * stays where it was put.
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

export function mapLayout(places: readonly Placed[]): Map<string, MapPoint> {
  const out = new Map<string, MapPoint>();
  const byId = new Map(places.map((p) => [p.id, p]));
  for (const p of places) if (p.mapAt && share(p.mapAt.x) && share(p.mapAt.y)) out.set(p.id, { x: p.mapAt.x, y: p.mapAt.y });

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
  [...places].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)).forEach((p) => lay(p, new Set()));
  return out;
}

/** Which side of the scene you leave by to get there: the side it is on the map. */
export function sideOf(from: string, to: string, layout: ReadonlyMap<string, MapPoint>): 1 | -1 {
  const [a, b] = [layout.get(from), layout.get(to)];
  return a && b && b.x < a.x ? -1 : 1;
}
