import { onTheMap, oneBuilding } from '../samePlace';
import type { Location } from '../types';
import { mapLayout, waysBetween, type MapPoint } from './mapLayout';

/** The map of a world: the places on it, and where everything lies, rooms too. */
export function worldMap(places: readonly Location[]): { shown: Location[]; layout: Map<string, MapPoint> } {
  const shown = onTheMap(places);
  const on = new Set(shown.map((p) => p.id));
  return { shown, layout: mapLayout(places, new Set(places.filter((p) => !on.has(p.id)).map((p) => p.id))) };
}

/**
 * What a painted map of the area has to show: the places you could make out from the air, where
 * they lie, and the ways between them.
 */
export interface AreaPlan {
  marks: Array<{ n: number; name: string; look: string; at: MapPoint }>;
  ways: Array<readonly [MapPoint, MapPoint]>;
  /** Every place is a room, so the building is shown with its roof off. */
  rooms: boolean;
}

/** More than this and a picture model loses track of which is which. */
const MOST = 12;

const short = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  const first = flat.split(/(?<=[.!?])\s/)[0].replace(/[.;,\s]+$/, '');
  return first.length > max ? `${first.slice(0, max - 1).trimEnd()}…` : first;
};

/** What each place looks like comes from its card. Its secrets stay out. */
export function areaPlan(places: readonly Location[]): AreaPlan {
  // A room in a building can't be seen from the air, but an office on a quay can.
  const { shown: onMap, layout } = worldMap(places);
  const shown = onMap.filter((p) => p.name.trim())
    .sort((a, b) => Number(!!a.parentId) - Number(!!b.parentId) || a.createdAt - b.createdAt)
    .slice(0, MOST);
  const ids = new Set(shown.map((p) => p.id));
  const at = (id: string) => layout.get(id) ?? { x: 0.5, y: 0.5 };
  return {
    marks: shown.map((p, i) => ({ n: i + 1, name: short(p.name, 60), look: short(p.tagline || p.summary, 120), at: at(p.id) })),
    ways: waysBetween(shown).filter((w) => ids.has(w.a) && ids.has(w.b)).map((w) => [at(w.a), at(w.b)] as const),
    rooms: oneBuilding(places)
  };
}

/** Where a spot is in the picture, in words. */
export function whereabouts({ x, y }: MapPoint): string {
  const across = x < 0.36 ? 'left' : x > 0.64 ? 'right' : '';
  const down = y < 0.36 ? 'top' : y > 0.64 ? 'bottom' : '';
  if (across && down) return `in the ${down} ${across}`;
  if (across) return `on the ${across}, halfway down`;
  return down ? `at the ${down}, in the middle` : 'in the middle';
}
