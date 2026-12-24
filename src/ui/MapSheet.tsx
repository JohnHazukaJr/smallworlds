import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useMapPicture, type KeptArt } from '../components/PlayPictures';
import { artId } from '../play/artRows';
import { heightLines, MAP_BOX, mapSize, onMap, placeToward, waysBetween, wayPath, type MapPoint } from '../play/mapLayout';
import { layMapAgain, putPlaceOnMap } from '../places';
import { roomsByHome, standsAs } from '../samePlace';
import { artUrl } from '../store/artDesk';
import type { Character, Location, World } from '../types';
import { characterPortraits } from '../worldOps';
import { phoneChrome, tabBarInset, useViewport } from './bits';
import { Face } from './Face';
import { Button, CloseIcon, confirmDialog, IconButton, Menu, PlaceIcon, Spin, toast, type MenuItem } from './kit';
import { useReducedMotion } from './LivingClip';
import { useBox } from './playHooks';
import { GoThere, type Travel } from './PlayTravel';
import './map.css';

/** Which way each arrow key goes on the map. */
const WAYS: Record<string, { x: number; y: number }> = {
  ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 }
};
/** How far one press moves a place, as shares of the map. */
const NUDGE = { x: 0.015, y: 0.026 };
/** Faces on one pin before the rest become a number. */
const FACES = 3;
/** On a screen lower than this, wide or upright, painting the map is only offered in its menu. */
const ROOM_TO_OFFER = { wide: 480, upright: 700 };

/**
 * The map of the world: every place where it lies, and the people the player has met where they
 * should be. Pick a place to go there. A home or building is one pin, and its rooms are on its card.
 * Places can be moved, which also decides on which side of the scene the way there is.
 */
export function MapSheet({ world, here, travel: ways, kept, hasPicture, player, onClose }: {
  world: World;
  here: Location;
  travel: Travel;
  kept: KeptArt;
  hasPicture: (placeId: string) => boolean;
  player: Character | undefined;
  onClose: () => void;
}) {
  const { places, shown, company, foundAt } = ways;
  const layout = useMemo(() => new Map(shown.map((p) => [p.id, ways.layout.get(p.id) ?? { x: 0.5, y: 0.5 }])), [shown, ways.layout]);
  const rootRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const groundRef = useRef<HTMLDivElement>(null);
  const view = useBox(viewRef);
  const calm = useReducedMotion();
  const { band, keyboardOpen, width, height } = useViewport();
  const dock = tabBarInset(phoneChrome(band) && !keyboardOpen);
  const picture = useMapPicture(world, kept);
  const offers = !picture.url && !picture.blocked && height >= (width > height ? ROOM_TO_OFFER.wide : ROOM_TO_OFFER.upright);

  const [pickedId, setPickedId] = useState(here.id);
  const picked = places.find((p) => p.id === pickedId) ?? here;
  /** The pin a place is found at: its own, or its home's. */
  const pinOf = (p: Location) => (layout.has(p.id) ? p : standsAs(p, places));
  const home = pinOf(picked);
  const rooms = useMemo(() => (shown.length === places.length ? new Map<string, Location[]>() : roomsByHome(places)), [shown, places]);
  const inside = rooms.get(home.id) ?? [];
  const [moving, setMoving] = useState(false);
  /** The place being dragged, or just put down and not saved yet. */
  const [held, setHeld] = useState<{ id: string; at: MapPoint } | null>(null);
  const grip = useRef<{ id: string; dx: number; dy: number } | null>(null);
  useEffect(() => { if (!grip.current) setHeld(null); }, [layout]);
  const at = (id: string): MapPoint => (held?.id === id ? held.at : layout.get(id)) ?? { x: 0.5, y: 0.5 };

  // It keeps its size when the words under it need more room, and while places are moved, so
  // nothing jumps when one is picked or put down.
  const fitting = useMemo(() => mapSize(view, layout), [view, layout]);
  const steady = useRef({ size: fitting, on: '' });
  const on = `${width} ${height} ${view.w}`;
  if (steady.current.on !== on || (!moving && fitting.h > steady.current.size.h)) steady.current = { size: fitting, on };
  const { size } = steady.current;
  const lines = useMemo(() => (picture.url ? [] : heightLines([...layout.values()], world.id)), [picture.url, layout, world.id]);
  const paths = useMemo(() => waysBetween(shown), [shown]);

  // The picked place in the middle: at once when the map opens or changes size, else gliding there.
  const drawnAt = useRef('');
  useLayoutEffect(() => {
    const el = viewRef.current;
    const spot = layout.get(home.id);
    if (!el || !spot || view.w === 0 || grip.current) return;
    const as = `${view.w} ${view.h} ${size.w}`;
    const glide = drawnAt.current === as && !calm;
    drawnAt.current = as;
    el.scrollTo({ left: spot.x * size.w - view.w / 2, top: spot.y * size.h - view.h / 2, behavior: glide ? 'smooth' : 'instant' });
  }, [home.id, view.w, view.h, size.w, size.h]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- opening and closing ----------

  useEffect(() => {
    const from = document.activeElement;
    rootRef.current?.querySelector<HTMLElement>('.map-pin[data-here]')?.focus({ preventScroll: true });
    return () => { if (from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A menu or a question on top of the map has the keys first.
      if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (moving) setMoving(false);
        else onClose();
      } else if (e.key === 'Tab') keepInside(e, rootRef.current);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moving, onClose]);

  const travel: Travel = {
    ...ways,
    go: (to, withIds) => {
      onClose();
      ways.go(to, withIds);
    }
  };

  // ---------- moving places ----------

  const put = (id: string, spot: MapPoint) => {
    setHeld({ id, at: spot });
    void putPlaceOnMap(id, spot, layout).catch(() => {
      setHeld(null);
      toast('That couldn’t be saved.', { tone: 'danger' });
    });
  };
  const onGrab = (e: React.PointerEvent<HTMLElement>, id: string) => {
    const ground = groundRef.current?.getBoundingClientRect();
    if (!moving || !ground || e.button !== 0) return;
    const spot = at(id);
    e.currentTarget.setPointerCapture(e.pointerId);
    grip.current = { id, dx: e.clientX - ground.left - spot.x * ground.width, dy: e.clientY - ground.top - spot.y * ground.height };
  };
  const onDrag = (e: React.PointerEvent) => {
    const ground = groundRef.current?.getBoundingClientRect();
    if (!grip.current || !ground) return;
    const { id, dx, dy } = grip.current;
    setHeld({ id, at: onMap({ x: (e.clientX - ground.left - dx) / ground.width, y: (e.clientY - ground.top - dy) / ground.height }) });
  };
  const onDrop = () => {
    if (!grip.current) return;
    const { id } = grip.current;
    grip.current = null;
    const from = layout.get(id);
    if (held && from && Math.hypot(held.at.x - from.x, held.at.y - from.y) > 0.004) put(id, held.at);
    else setHeld(null);
  };
  const onPinKey = (e: React.KeyboardEvent, id: string) => {
    const way = WAYS[e.key];
    if (!way) return;
    e.preventDefault();
    if (moving) {
      const spot = at(id);
      return put(id, onMap({ x: spot.x + way.x * NUDGE.x, y: spot.y + way.y * NUDGE.y }));
    }
    const next = placeToward(id, way, layout);
    if (!next) return;
    setPickedId(next);
    groundRef.current?.querySelector<HTMLElement>(`[data-place="${next}"]`)?.focus({ preventScroll: true });
  };
  const pick = (id: string) => {
    if (id !== home.id) return setPickedId(id);
    // Pressing the one that is picked goes on to setting off.
    rootRef.current?.querySelector<HTMLElement>('.map-card [data-go]')?.focus({ preventScroll: true });
  };
  const again = async () => {
    const ok = await confirmDialog({ title: 'Put every place back?', body: 'The app lays the map out by itself again.', confirmLabel: 'Put them back' });
    if (ok) await layMapAgain(world.id);
  };

  // ---------- looking around with the mouse ----------

  const pan = useRef<{ x: number; y: number } | null>(null);
  const onPanStart = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button === 0 && !(e.target as Element).closest('button')) pan.current = { x: e.clientX, y: e.clientY };
  };
  const onPan = (e: React.PointerEvent) => {
    if (!pan.current) return;
    viewRef.current?.scrollBy({ left: pan.current.x - e.clientX, top: pan.current.y - e.clientY, behavior: 'instant' });
    pan.current = { x: e.clientX, y: e.clientY };
  };
  const onPanEnd = () => { pan.current = null; };

  const setGround = useCallback((el: HTMLDivElement | null) => {
    groundRef.current = el;
    if (!el) return;
    el.style.width = `${size.w}px`;
    el.style.height = `${size.h}px`;
  }, [size.w, size.h]);

  const moved = shown.some((p) => p.mapAt);
  const items: MenuItem[] = [
    { label: 'Move places…', onSelect: () => setMoving(true), disabled: moving },
    ...(moved ? [{ label: 'Put places back…', onSelect: () => void again() }] : []),
    ...(picture.blocked ? [] : [{
      label: `${picture.url ? 'Paint the map again' : 'Paint the map'} (${picture.price || 'no price known'})`, onSelect: picture.make, disabled: picture.making, separated: true
    }]),
    ...(picture.url ? [{ label: 'Delete the painted map', onSelect: () => void picture.remove(), danger: true, disabled: picture.making }] : [])
  ];
  const banner = photoOf(kept, picked.id) ?? picked.portrait ?? photoOf(kept, home.id) ?? home.portrait;
  const youAreHere = picked.id === here.id;

  return (
    <div
      ref={(el) => { rootRef.current = el; el?.style.setProperty('--dock', dock); }}
      role="dialog" aria-modal="true" aria-label="Map" className="map play-dark" data-moving={moving || undefined}
    >
      <header className="map-head">
        <h2>{world.title.trim() || 'Map'}</h2>
        <Menu label="Map options" items={items} />
        <IconButton label="Close the map" onClick={onClose}><CloseIcon /></IconButton>
      </header>
      <div className="map-main">
        {picture.url && <img src={picture.url} alt="" className="map-haze" />}
        <div
          ref={viewRef} className="map-view" onPointerDown={onPanStart} onPointerMove={onPan} onPointerUp={onPanEnd}
          onPointerCancel={onPanEnd} onPointerLeave={onPanEnd}
        >
          <div ref={setGround} className="map-ground" data-painted={picture.url ? '' : undefined}>
            {picture.url && <img src={picture.url} alt="" className="map-picture" draggable={false} />}
            <svg className="map-lines" viewBox={`0 0 ${MAP_BOX.w} ${MAP_BOX.h}`} aria-hidden="true">
              {lines.map((d, i) => <path key={i} className="map-height" d={d} />)}
              {paths.map((w) => <path key={`${w.a} ${w.b}`} className="map-way" d={wayPath(at(w.a), at(w.b))} />)}
            </svg>
            <div role="group" aria-label="Places">
              {shown.map((p) => (
                <Pin
                  key={p.id} place={p} at={at(p.id)} here={p.id === pinOf(here).id} picked={p.id === home.id} rooms={rooms.get(p.id)?.length ?? 0}
                  faces={p.id === pinOf(here).id ? (player ? [player] : []) : [p, ...(rooms.get(p.id) ?? [])].flatMap((r) => foundAt(r.id))}
                  photo={p.portrait ?? photoOf(kept, p.id)}
                  onPick={() => pick(p.id)} onGrab={(e) => onGrab(e, p.id)} onDrag={onDrag} onDrop={onDrop} onKey={(e) => onPinKey(e, p.id)}
                />
              ))}
            </div>
          </div>
        </div>
        <div className="map-note" role="status">
          {moving ? (
            <>
              <span>Drag a place to where it belongs<span className="map-keys">, or use the arrow keys</span>.</span>
              <Button size="sm" variant="primary" onClick={() => setMoving(false)}>Done</Button>
            </>
          ) : picture.making ? (
            <>
              <Spin />
              <span>Painting the map…</span>
              <Button size="sm" variant="quiet" onClick={picture.stop}>Stop</Button>
            </>
          ) : picture.problem ? (
            <>
              <span>The map couldn’t be painted. {picture.problem}</span>
              <Button size="sm" onClick={picture.make}>Try again</Button>
              <Button size="sm" variant="quiet" onClick={picture.dismiss}>Dismiss</Button>
            </>
          ) : offers && (
            <>
              <Button size="sm" onClick={picture.make}>Paint this area</Button>
              <span>{picture.price || picture.noPrice}</span>
            </>
          )}
        </div>
      </div>
      <section className="map-card" aria-label={picked.name.trim()} aria-live="polite">
        {banner && <img src={banner} alt="" className="map-banner" />}
        <div className="map-about">
          {inside.length > 0 && (
            <div role="group" aria-label={`Rooms in ${home.name.trim()}`} className="play-along map-rooms">
              {[home, ...inside].map((p) => (
                <button key={p.id} type="button" className="play-chip" data-room={p.id} aria-pressed={p.id === picked.id} onClick={() => setPickedId(p.id)}>
                  {p.id === here.id && <PlaceIcon size={14} />}
                  {p.name.trim()}
                </button>
              ))}
            </div>
          )}
          {youAreHere ? (
            <>
              <div className="play-go-head">
                <strong>{picked.name.trim()}</strong>
                <span>You are here</span>
              </div>
              {ownWords(picked) && <p>{ownWords(picked)}</p>}
              {company.length > 0 && (
                <ul className="map-company" aria-label="Here with you">
                  {company.map((p) => <li key={p.id}><Face hue={p.hue} size={28} portrait={p.photo ?? p.face} name={p.name} />{p.name}</li>)}
                </ul>
              )}
            </>
          ) : <GoThere key={picked.id} to={picked} about={ownWords(picked)} travel={travel} drawn={hasPicture(picked.id)} />}
        </div>
      </section>
    </div>
  );
}

const photoOf = (kept: KeptArt, placeId: string) => {
  const art = kept.get(artId('place', placeId));
  return art ? artUrl(art) : null;
};

/** What a place is, in a line from its card. */
function ownWords(place: Location): string {
  const text = (place.tagline || place.summary).replace(/\s+/g, ' ').trim();
  const first = text.split(/(?<=[.!?])\s/)[0];
  return first.length > 160 ? `${first.slice(0, 159).trimEnd()}…` : first;
}

function Pin({ place, at, here, picked, rooms, faces, photo, onPick, onGrab, onDrag, onDrop, onKey }: {
  place: Location;
  at: MapPoint;
  here: boolean;
  picked: boolean;
  /** How many rooms its card lists. */
  rooms: number;
  faces: Character[];
  photo: string | null;
  onPick: () => void;
  onGrab: (e: React.PointerEvent<HTMLElement>) => void;
  onDrag: (e: React.PointerEvent) => void;
  onDrop: () => void;
  onKey: (e: React.KeyboardEvent) => void;
}) {
  const name = place.name.trim() || 'Unnamed place';
  const who = faces.map((c) => c.name.trim()).filter(Boolean);
  const more = faces.length - FACES;
  const size = rooms > 0 ? `${rooms} ${rooms === 1 ? 'room' : 'rooms'}` : '';
  return (
    <button
      ref={(el) => {
        el?.style.setProperty('--x', `${at.x * 100}%`);
        el?.style.setProperty('--y', `${at.y * 100}%`);
        el?.style.setProperty('--hue', String(place.hue));
      }}
      type="button" className="map-pin" data-place={place.id} data-here={here || undefined} data-within={place.parentId ? '' : undefined}
      aria-pressed={picked} aria-label={`${name}${size && `, ${size}`}${here ? ', you are here' : who.length ? `, you may find ${who.join(', ')} there` : ''}`}
      onClick={onPick} onPointerDown={onGrab} onPointerMove={onDrag} onPointerUp={onDrop} onPointerCancel={onDrop} onKeyDown={onKey}
    >
      <span className="map-pin-photo">{photo ? <img src={photo} alt="" draggable={false} /> : <PlaceIcon size={20} />}</span>
      {faces.length > 0 && (
        <span className="map-pin-faces" aria-hidden="true">
          {faces.slice(0, FACES).map((c) => {
            const face = characterPortraits(c)[0];
            return <span key={c.id}>{face ? <img src={face} alt="" draggable={false} /> : <Face hue={c.hue} size={24} name={c.name} />}</span>;
          })}
          {more > 0 && <span className="map-pin-more">+{more}</span>}
        </span>
      )}
      <span className="map-pin-name">{name}{size && <small>{size}</small>}</span>
    </button>
  );
}

/** Tab goes round inside the map instead of on to what lies under it. */
function keepInside(e: KeyboardEvent, root: HTMLElement | null) {
  const all = [...(root?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input') ?? [])].filter((el) => el.offsetParent);
  if (!root || all.length === 0) return;
  const [first, last] = [all[0], all[all.length - 1]];
  const on = document.activeElement;
  if (!root.contains(on) || (e.shiftKey ? on === first : on === last)) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  }
}
