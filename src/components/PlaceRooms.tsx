import { buildingAt, roomsByHome, standsAs } from '../samePlace';
import type { Location } from '../types';
import { Button } from '../ui/kit';

/** The rooms of the home or building a place is, or is in: to go from one to the next, and to add one. Nothing for a street or a town. */
export function PlaceRooms({ place, places, onOpen, onAdd }: {
  place: Location;
  places: Location[];
  onOpen: (id: string) => void;
  /** Add a room to this home. */
  onAdd: (homeId: string) => void;
}) {
  const whole = standsAs(place, places);
  const rooms = roomsByHome(places).get(whole.id) ?? [];
  const home = buildingAt(place, places) ?? (rooms.length > 0 ? whole : undefined);
  if (!home) return null;
  return (
    <div role="group" aria-label={`Rooms in ${whole.name.trim()}`} className="mt-3 flex flex-wrap items-center gap-2">
      {rooms.length > 0 && [whole, ...rooms].map((p) => (
        <Button key={p.id} size="sm" variant={p.id === place.id ? 'primary' : 'secondary'} aria-pressed={p.id === place.id} onClick={() => onOpen(p.id)}>
          {p.name.trim() || 'Unnamed place'}
        </Button>
      ))}
      <Button size="sm" variant="quiet" onClick={() => onAdd(home.id)}>+ room</Button>
    </div>
  );
}
