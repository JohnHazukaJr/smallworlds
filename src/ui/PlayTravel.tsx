import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { waysOut, type Exit } from '../play/exits';
import { worldMap } from '../play/areaPlan';
import { sideOf, type MapPoint } from '../play/mapLayout';
import { placeTree } from '../places';
import { roomOf } from '../samePlace';
import type { Character, Episode, Location } from '../types';
import { whoIsWhere } from '../whoIsWhere';
import { Sheet } from './bits';
import { Face } from './Face';
import { Button, CheckIcon, ChevronLeftIcon, ChevronRightIcon, MapIcon } from './kit';
import type { StagePerson } from './StageView';

/** Going from place to place in Play: the ways out of the scene, and who comes along. */

/** What the scene does while the player leaves, as long as there is one. */
export interface Leaving {
  walkOff: (side: 1 | -1, ids: readonly string[]) => void;
  /** They couldn't go after all. */
  stay: () => void;
}

export interface Travel {
  places: readonly Location[];
  /** The ones on the map. The others are rooms, found in their home. */
  shown: readonly Location[];
  layout: ReadonlyMap<string, MapPoint>;
  /** Where the player is about to go, while they choose who comes along. */
  asking: Exit | null;
  /** On their way, or a reply is being written: nobody can go now. */
  busy: boolean;
  /** Everyone here who could come along. */
  company: StagePerson[];
  /** Who came along last time. */
  cameAlong: readonly string[];
  /** People the player has met who should be at a place. */
  foundAt: (placeId: string) => Character[];
  /** Go there, after asking who comes along when anyone is here. */
  pick: (to: Location) => void;
  go: (to: Location, withIds: readonly string[]) => void;
  cancel: () => void;
  scene: RefObject<Leaving | null>;
}

export function useTravel({ episode, here, places, cast, company, met, writing, onGo }: {
  episode: Episode;
  here: Location | undefined;
  places: readonly Location[];
  cast: readonly Character[];
  company: StagePerson[];
  met: ReadonlySet<string>;
  writing: boolean;
  /** Make the move. False when it couldn't be made. */
  onGo: (placeId: string, withIds: readonly string[]) => Promise<boolean>;
}): Travel {
  const { shown, layout } = useMemo(() => worldMap(places), [places]);
  const where = useMemo(
    () => whoIsWhere(cast, places, { placeId: here?.id, castIds: episode.castIds }),
    [cast, places, here?.id, episode.castIds]
  );
  const [asking, setAsking] = useState<Exit | null>(null);
  const [going, setGoing] = useState(false);
  const scene = useRef<Leaving | null>(null);
  // Somewhere else by now, or everyone has left: nothing to ask.
  useEffect(() => setAsking(null), [here?.id, company.length === 0]);
  const busy = writing || going;

  const go = (to: Location, withIds: readonly string[]) => {
    if (busy || !here) return;
    setAsking(null);
    setGoing(true);
    scene.current?.walkOff(sideOf(here.id, to.id, layout), withIds);
    void onGo(to.id, withIds).then((went) => {
      if (!went) scene.current?.stay();
      setGoing(false);
    });
  };
  return {
    places, shown, layout, asking, busy, company, scene, go,
    cameAlong: episode.walkedFrom?.with ?? [],
    foundAt: (placeId) => (where.get(placeId) ?? []).map((p) => p.person).filter((c) => met.has(c.id) && !episode.castIds.includes(c.id)),
    pick: (place) => {
      if (busy || !here) return;
      if (company.length === 0) go(place, []);
      else setAsking({ place, side: sideOf(here.id, place.id, layout) });
    },
    cancel: () => setAsking(null)
  };
}

/** The named ways out at the sides of the scene, at most so many on each. */
export function Exits({ here, travel, most }: { here: Location; travel: Travel; most: number }) {
  const exits = useMemo(() => waysOut(here, travel.places, travel.layout, most), [here, travel.places, travel.layout, most]);
  return ([-1, 1] as const).map((side) => {
    const list = exits.filter((e) => e.side === side);
    if (list.length === 0) return null;
    return (
      <div key={side} role="group" aria-label={side < 0 ? 'Ways out, left' : 'Ways out, right'} className="play-exits" data-side={side < 0 ? 'left' : 'right'} data-over>
        {list.map(({ place }) => (
          <button
            key={place.id} type="button" className="play-exit" data-exit={place.id} disabled={travel.busy}
            aria-label={`Go to ${place.name.trim()}`} onClick={() => travel.pick(place)}
          >
            <span>
              {side < 0 && <ChevronLeftIcon size={16} />}
              <b>{place.name.trim()}</b>
              {side > 0 && <ChevronRightIcon size={16} />}
            </span>
          </button>
        ))}
      </div>
    );
  });
}

/** Before setting off: what is there, who you may find, and who comes along. */
export function GoThere({ to, about, travel, drawn, onCancel }: {
  to: Location;
  /** A line about it, where there is room for one. */
  about?: string;
  travel: Travel;
  /** It has a picture, so Play can show it. */
  drawn: boolean;
  /** Without this there is no way back to offer: the map stays as it is. */
  onCancel?: () => void;
}) {
  const { company, foundAt } = travel;
  const [along, setAlong] = useState<ReadonlySet<string>>(() => new Set(company.map((p) => p.id).filter((id) => travel.cameAlong.includes(id))));
  const found = foundAt(to.id);
  const within = travel.places.find((p) => p.id === to.parentId)?.name.trim();
  const toggle = (id: string) => setAlong((was) => {
    const next = new Set(was);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  return (
    <>
      <div className="play-go-head">
        <strong>{to.name.trim()}</strong>
        {within && <span>{within}</span>}
      </div>
      {about && <p>{about}</p>}
      {found.length > 0 && <p>You may find {listed(found.map((c) => c.name.trim()))} there.</p>}
      {!drawn && <p>It has no pictures for Play yet, so the Stage shows there.</p>}
      {company.length > 0 && (
        <div role="group" aria-label="Who comes along?" className="play-along">
          <span className="play-along-title">Who comes along?</span>
          {company.map((p) => (
            <button key={p.id} type="button" className="play-chip" aria-pressed={along.has(p.id)} onClick={() => toggle(p.id)}>
              <Face hue={p.hue} size={28} portrait={p.photo ?? p.face} name={p.name} />
              {p.name}
              {along.has(p.id) && <CheckIcon size={14} />}
            </button>
          ))}
        </div>
      )}
      <div className="play-go-foot flex items-center justify-end gap-2">
        {onCancel && <Button variant="quiet" size="sm" onClick={onCancel}>Stay here</Button>}
        <Button variant="primary" size="sm" disabled={travel.busy} data-go onClick={() => travel.go(to, [...along])}>
          {along.size > 0 ? 'Go together' : company.length > 0 ? 'Go alone' : 'Go'}
        </Button>
      </div>
    </>
  );
}

const listed = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** The same, lying on the scene beside the way out. */
export function ExitPanel({ travel, drawn }: { travel: Travel; drawn: (placeId: string) => boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const { asking, cancel } = travel;
  const placeId = asking?.place.id;
  useEffect(() => {
    if (!placeId) return;
    const from = document.activeElement;
    ref.current?.querySelector<HTMLElement>('[data-go]')?.focus({ preventScroll: true });
    return () => { if (from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true }); };
  }, [placeId]);
  if (!asking) return null;
  return (
    <div
      ref={ref} role="dialog" aria-label={`Go to ${asking.place.name.trim()}`} className="play-panel play-go play-dark" data-over
      data-side={asking.side < 0 ? 'left' : 'right'} onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        cancel();
      }}
    >
      <GoThere key={asking.place.id} to={asking.place} travel={travel} drawn={drawn(asking.place.id)} onCancel={cancel} />
    </div>
  );
}

/** For a chapter that is in none of the saved places, which are all Play can draw: which one is it? */
export function WhereBar({ places, busy, onPick, onAdd }: {
  places: Location[];
  busy: boolean;
  onPick: (placeId: string) => void;
  onAdd: () => void;
}) {
  const named = placeTree(places).flatMap(({ place }) => (place.name.trim() ? [place] : []));
  const nameOf = (place: Location) => [place, roomOf(place, places)].flatMap((p) => (p ? [p.name.trim()] : [])).join(' · ');
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-surface px-4 py-2 text-sm text-fg">
      <span>
        Play draws the place you are in, and this chapter isn’t in {named.length > 0 ? 'one of your places yet. Where does it happen?' : 'a place yet.'}
      </span>
      <div role="group" aria-label="Where this happens" className="flex max-w-full items-center gap-2 overflow-x-auto">
        {named.map((place) => (
          <Button key={place.id} size="sm" className="shrink-0" disabled={busy} onClick={() => onPick(place.id)}>{nameOf(place)}</Button>
        ))}
        <Button size="sm" variant={named.length > 0 ? 'quiet' : 'primary'} className="shrink-0" onClick={onAdd}>Add a place…</Button>
      </div>
    </div>
  );
}

/** The ways out of a place that has no scene to show them in. */
export function WaysOutBar({ here, travel, narrow, drawn, onMap }: {
  here: Location;
  travel: Travel;
  narrow: boolean;
  drawn: (placeId: string) => boolean;
  onMap: () => void;
}) {
  const { asking, cancel } = travel;
  const exits = waysOut(here, travel.places, travel.layout);
  if (exits.length === 0) return null;
  return (
    <>
      <div role="group" aria-label="Ways out" className="flex items-center gap-2 overflow-x-auto border-b border-line bg-surface px-4 py-2 text-sm text-fg">
        <span className="shrink-0 text-fg-muted">Go to</span>
        {exits.map(({ place }) => (
          <Button key={place.id} size="sm" className="shrink-0" disabled={travel.busy} onClick={() => travel.pick(place)}>{place.name.trim()}</Button>
        ))}
        <Button size="sm" variant="quiet" className="shrink-0" onClick={onMap}><MapIcon size={16} />Map</Button>
      </div>
      <Sheet open={!!asking} onClose={cancel} narrow={narrow}>
        {asking && <GoThere key={asking.place.id} to={asking.place} travel={travel} drawn={drawn(asking.place.id)} onCancel={cancel} />}
      </Sheet>
    </>
  );
}
