import { exitsFrom } from '../travel';
import type { Location } from '../types';
import { sideOf, type MapPoint } from './mapLayout';

/** A way out of the scene. */
export interface Exit {
  place: Location;
  /** Which side of the scene it leaves by. */
  side: 1 | -1;
}

/** The ways out to show, at most so many a side: each on the side it has on the map, and as high up. */
export function waysOut(here: Location, places: readonly Location[], layout: ReadonlyMap<string, MapPoint>, most = 3): Exit[] {
  const all = exitsFrom(here, places).map((place) => ({ place, side: sideOf(here.id, place.id, layout) }));
  const height = (e: Exit) => layout.get(e.place.id)?.y ?? 0;
  return ([-1, 1] as const).flatMap((side) => all.filter((e) => e.side === side).slice(0, most).sort((a, b) => height(a) - height(b)));
}
