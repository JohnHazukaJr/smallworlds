import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { KeptArt } from '../components/PlayPictures';
import { db } from '../db';
import { artId } from '../play/artRows';
import { castOf, focusOf, type Cast, type PersonHere } from '../play/figures';
import { DEFAULT_FLOOR, eyesOf, NEAR_CAPTION, safeFloor, type Floor } from '../play/floor';
import { isIndoors, readSky, skyLook, skySources } from '../play/sky';
import { heightOf } from '../play/stature';
import { artUrl } from '../store/artDesk';
import type { Episode, Location, Turn } from '../types';
import { characterPortraits } from '../worldOps';
import { Face } from './Face';
import { Button, cx, Menu, Spin } from './kit';
import { LivingClip } from './LivingClip';
import { useBox, useReading, useScene, type PlayStream } from './playHooks';
import { speakerAt } from './presence';
import { HistorySheet, LineText, ProfileSheet, type StageProps } from './StageView';

/** What Play needs from the story screen beyond what the Stage gets. */
export interface PlayStory {
  episode: Episode;
  /** The chapter's turns, oldest first. */
  turns: Turn[];
  stream: PlayStream;
  /** What is going on before the first words arrive, such as "Writing…". */
  status: string | null;
  /** Play is drawn, or no longer is. */
  onScene: (shown: boolean) => void;
}

const NOBODY: Cast = { figures: [], seats: new Map(), apart: [] };
/** How long the scene takes to go dark before another place is shown. Matches play.css. */
const VEIL_MS = 260;
/**
 * A narrow or upright screen has room for the words under the scene. A short one doesn't, so there
 * they lie on it: a Fold's cover (416 by 657) and its open screen on its side (816 by 616).
 */
const stacks = ({ w, h }: { w: number; h: number }) => h >= 460 && (w < 640 || w < h * 1.1);

/**
 * The place you are in, drawn, with the people who are there. What they say is read a line at a
 * time from the first.
 */
export function PlayRoom({ stage, story, place, kept, missing, shell, onPictures, onLost }: {
  stage: StageProps;
  story: PlayStory;
  place: Location;
  kept: KeptArt;
  /** How many pictures this scene could still have. */
  missing: number;
  /** Where sheets go, clear of the header and the text box. */
  shell: Element | null;
  onPictures: () => void;
  onLost: () => void;
}) {
  const roomRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const box = useBox(roomRef);
  const stacked = stacks(box);
  /** Too narrow to take everyone in at once. */
  const narrow = box.w < box.h * 1.3;
  const scene = useScene(sceneRef, onLost);
  const reading = useReading(stage.lines, story.stream, stage.streaming);
  const { current, lines, at } = reading;
  const [historyOpen, setHistoryOpen] = useState(false);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  const closeHistory = useCallback(() => setHistoryOpen(false), []);
  const closeProfile = useCallback(() => setProfileId(null), []);

  // ---------- the place ----------

  const day = kept.get(artId('place', place.id));
  const night = kept.get(artId('night', place.id));
  const front = kept.get(artId('front', place.id));
  const urls = [day, night, front].map((row) => (row ? artUrl(row) : null));
  /** The place the scene shows now. Null while another one is on its way. */
  const [shown, setShown] = useState<string | null>(null);
  const seats = useRef<Cast['seats']>(new Map());
  const drawnPlace = useRef<string | null>(null);
  useEffect(() => {
    const [dayUrl, nightUrl, frontUrl] = urls;
    if (!scene || !dayUrl) return;
    let live = true;
    const moved = drawnPlace.current !== place.id;
    if (moved) setShown(null);
    // Going somewhere else, the old place goes dark first.
    const dark = moved && drawnPlace.current ? new Promise((r) => { window.setTimeout(r, VEIL_MS); }) : Promise.resolve();
    void dark.then(async () => {
      if (!live) return;
      const ok = await scene.setPlace({ day: dayUrl, night: nightUrl, front: frontUrl, floor: day?.floor });
      if (!live) return;
      if (!ok) return onLost();
      if (moved) {
        scene.clear();
        seats.current = new Map();
        drawnPlace.current = place.id;
      }
      setShown(place.id);
    });
    return () => { live = false; };
  }, [scene, place.id, ...urls]); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = !!scene && shown === place.id;

  const [draft, setDraft] = useState<Floor | null>(null);
  const floor = draft ?? safeFloor(day?.floor);
  useEffect(() => {
    if (ready) scene.setFloor(stacked ? floor : { ...floor, near: NEAR_CAPTION });
  }, [scene, ready, floor.horizon, floor.from, stacked, urls[0]]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- the people ----------

  const player = stage.cast.find((c) => c.isPlayer);
  const here = useMemo<PersonHere[]>(() => {
    const cards = new Map(stage.cast.map((c) => [c.id, c]));
    const walkOns = new Map((story.episode.guests ?? []).map((g) => [g.id, g]));
    return [
      ...(player ? [{ id: player.id, metres: heightOf(player), photo: characterPortraits(player)[0] ?? null, you: true }] : []),
      ...stage.people.map((p) => {
        const card = cards.get(p.id);
        return { id: p.id, metres: heightOf(card ?? { age: '', appearance: walkOns.get(p.id)?.brief ?? '' }), photo: p.photo ?? null };
      })
    ];
  }, [stage.cast, stage.people, story.episode.guests, player]);
  const [cast, setCast] = useState<Cast>(NOBODY);
  const hereKey = here.map((p) => `${p.id} ${p.metres} ${p.photo?.length ?? 0} ${p.photo?.slice(-24) ?? ''}`).join('|');
  useEffect(() => {
    if (!ready) return;
    const next = castOf(here, kept, artUrl, seats.current, scene.pictureWidth);
    seats.current = next.seats;
    scene.setPeople(next.figures);
    setCast(next);
  }, [scene, ready, hereKey, kept]); // eslint-disable-line react-hooks/exhaustive-deps
  const eyes = eyesOf(player && heightOf(player));
  useEffect(() => { scene?.setEyes(eyes); }, [scene, eyes]);

  // ---------- time and weather ----------

  const sky = useMemo(
    // The note is written by the pass that files what lasts, so that pass's mark says how old it is.
    () => readSky(skySources(story.turns, story.episode.atmosphereNote, story.episode.liveCanonAtChars ?? 0)),
    [story.turns, story.episode.atmosphereNote, story.episode.liveCanonAtChars]
  );
  const indoors = isIndoors(place);
  useEffect(() => {
    if (ready) scene.setSky(skyLook(sky, { indoors, hasNight: scene.hasNight }));
  }, [scene, ready, sky.light, sky.weather, indoors, urls[1]]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- who the view is on ----------

  const drawn = cast.figures.map((f) => f.id);
  const youId = player && drawn.includes(player.id) ? player.id : null;
  const focus = focusOf({ drawn, you: youId, talking: null, speaking: speakerAt(lines, at) ?? null, narrow });
  const focusKey = `${focus.close} ${focus.ids.join()}`;
  useEffect(() => { if (ready) scene.watch(focus.ids, focus.close); }, [scene, ready, focusKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Everyone's name, kept over their head as the view moves. */
  const tags = useRef(new Map<string, HTMLElement>());
  useLayoutEffect(() => {
    if (!scene) return;
    // Whole screen pixels only: between two, the browser draws the edge of a tag twice.
    const fine = window.devicePixelRatio || 1;
    const px = (n: number) => `${Math.round(n * fine) / fine}px`;
    const place = () => {
      const width = sceneRef.current?.clientWidth ?? 0;
      sceneRef.current?.toggleAttribute('data-ready', ready && scene.loaded);
      for (const [id, el] of tags.current) {
        const on = scene.screenOf(id);
        const seen = !!on?.shown && on.x + on.width / 2 > 0 && on.x - on.width / 2 < width;
        el.style.visibility = seen ? 'visible' : 'hidden';
        if (!on || !seen) continue;
        el.style.width = px(on.width);
        el.style.height = px(on.bottom - on.top);
        el.style.transform = `translate(${px(on.x - on.width / 2)}, ${px(on.top)})`;
      }
    };
    scene.onDraw = place;
    place();
    return () => { scene.onDraw = null; };
  });
  const keepTag = (id: string) => (el: HTMLElement | null) => {
    if (el) tags.current.set(id, el);
    else tags.current.delete(id);
  };

  // ---------- looking around ----------

  const hand = useRef<{ x: number; moved: number } | null>(null);
  const onDown = (e: React.PointerEvent) => { hand.current = { x: e.clientX, moved: 0 }; };
  const onMove = (e: React.PointerEvent<HTMLElement>) => {
    const grip = hand.current;
    if (!grip) {
      const edge = e.currentTarget.getBoundingClientRect();
      if (e.pointerType === 'mouse') scene?.glance(((e.clientX - edge.left) / edge.width) * 2 - 1);
      return;
    }
    const step = e.clientX - grip.x;
    grip.x = e.clientX;
    grip.moved += Math.abs(step);
    if (grip.moved > 8) scene?.drag(step);
  };
  const onUp = () => { hand.current = null; };

  // Space or Enter reads on, unless someone is typing or on a button.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName))) return;
      if (e.key !== ' ' && e.key !== 'Enter') return;
      e.preventDefault();
      reading.next();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const byId = new Map(stage.people.map((p) => [p.id, p]));
  const speaker = current?.speakerId ? byId.get(current.speakerId) : undefined;
  const waiting = stage.streaming && !reading.growing && !reading.hasNext ? story.status : null;

  return (
    <div ref={roomRef} className="play-room" data-stacked={stacked || undefined}>
      <div
        ref={sceneRef} className="play-scene" data-light={sky.light} data-weather={sky.weather}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={onUp}
      >
        <div className="play-veil" data-on={!ready || undefined} />
        <div role="list" aria-label="Here now">
          {youId && <div ref={keepTag(youId)} role="listitem" className="play-person" data-person={youId}><span className="play-name">You</span></div>}
          {cast.figures.map((f) => {
            const p = byId.get(f.id);
            if (!p) return null;
            return (
              <div key={f.id} role="listitem">
                <button
                  ref={keepTag(f.id)} type="button" className="play-person" data-person={f.id}
                  aria-label={`${p.name}${p.mood ? `, ${p.mood}` : ''}. Open their profile`} onClick={() => setProfileId(f.id)}
                >
                  <span className="play-name">{p.name}</span>
                  {!f.standing && !f.portrait && <span className="play-face"><Face hue={p.hue} size={56} name={p.name} /></span>}
                </button>
              </div>
            );
          })}
        </div>
        <div className="play-corner play-dark">
          {missing > 0 && box.w >= 640 && <Button size="sm" variant="quiet" data-chip onClick={onPictures}>{missing} {missing === 1 ? 'picture' : 'pictures'} missing</Button>}
          <span className="play-menu">
            <Menu
              label="Scene"
              items={[
                { label: missing > 0 ? `Pictures (${missing} missing)…` : 'Pictures…', onSelect: onPictures },
                { label: 'Adjust the view…', onSelect: () => setAdjusting(true) }
              ]}
            />
          </span>
        </div>
        {cast.apart.length > 0 && (
          <p className="play-apart">Also here: {cast.apart.map((id) => byId.get(id)?.name).filter(Boolean).join(', ')}</p>
        )}
        {adjusting && (
          <AdjustView
            floor={floor} onChange={setDraft}
            onDone={async (keep) => {
              if (keep && draft) await db.sceneArt.update(artId('place', place.id), { floor: draft });
              setDraft(null);
              setAdjusting(false);
            }}
          />
        )}
      </div>

      <section className={cx('play-text', !stacked && 'play-dark')} aria-label="The story">
        <div role="log" aria-live="polite" className="play-line" data-more={reading.hasNext || undefined} onClick={reading.next}>
          {!current && !stage.streaming && <p className="m-0 text-sm text-fg-muted">Nothing here yet. Write the first turn.</p>}
          {current && (
            <>
              {speaker && <Plate hue={speaker.hue} name={speaker.name} photo={speaker.photo ?? speaker.face} clipId={speaker.clipId} />}
              <p className="m-0 min-w-0 flex-1 text-base leading-relaxed text-fg">
                {current.speaker && <span className="play-speaker">{current.speaker}</span>}
                <LineText line={current} />
              </p>
            </>
          )}
        </div>
        <div className="flex items-center gap-1">
          {lines.length > 1 && <span className="text-xs text-fg-muted">{at + 1}/{lines.length}</span>}
          {waiting && <span role="status" className="flex items-center gap-2 text-xs text-fg-muted"><Spin /> {waiting}</span>}
          <span className="flex-1" />
          {at > 0 && <Button variant="quiet" size="sm" onClick={reading.back} aria-label="Previous line">◂ Back</Button>}
          <Button variant="quiet" size="sm" onClick={() => setHistoryOpen(true)}>History</Button>
          {!stage.streaming && current?.turnId && stage.toolsFor?.(current, { onPicked: closeHistory, above: true })}
          {reading.hasNext && <Button variant="secondary" size="sm" onClick={reading.next} aria-label="Next line">Next ▸</Button>}
        </div>
      </section>

      {shell && createPortal(<>
        <HistorySheet open={historyOpen} onClose={closeHistory} narrow={stage.narrow} history={stage.history} streaming={stage.streaming} toolsFor={stage.toolsFor} />
        <ProfileSheet id={profileId} onClose={closeProfile} narrow={stage.narrow} people={stage.people} cast={stage.cast} onEditPerson={stage.onEditPerson} />
      </>, shell)}
    </div>
  );
}

/** Whoever is speaking: their living portrait when they have one. */
function Plate({ hue, name, photo, clipId }: { hue: number; name: string; photo?: string | null; clipId?: string | null }) {
  if (!photo) return <Face hue={hue} size={48} name={name} />;
  return (
    <span className="play-plate">
      <img src={photo} alt="" />
      <LivingClip clipId={clipId} />
    </span>
  );
}

/** For a place whose picture came out higher or lower than asked, so people would look too big or small. */
function AdjustView({ floor, onChange, onDone }: { floor: Floor; onChange: (floor: Floor) => void; onDone: (keep: boolean) => void }) {
  const set = (change: Partial<Floor>) => onChange(safeFloor({ ...floor, ...change }));
  return (
    <div className="play-panel" role="group" aria-label="Adjust the view" onPointerDown={(e) => e.stopPropagation()}>
      <label>
        <span>How tall people look</span>
        <input type="range" min={-0.6} max={-0.2} step={0.005} value={-floor.horizon} onChange={(e) => set({ horizon: -Number(e.target.value) })} />
      </label>
      <label>
        <span>Where the ground starts</span>
        <input type="range" min={-0.85} max={-0.35} step={0.005} value={-floor.from} onChange={(e) => set({ from: -Number(e.target.value) })} />
      </label>
      <div className="flex items-center gap-2">
        <Button variant="quiet" size="sm" onClick={() => onChange(DEFAULT_FLOOR)}>Reset</Button>
        <span className="flex-1" />
        <Button variant="quiet" size="sm" onClick={() => onDone(false)}>Cancel</Button>
        <Button variant="primary" size="sm" onClick={() => onDone(true)}>Keep</Button>
      </div>
    </div>
  );
}
