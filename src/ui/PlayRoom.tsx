import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { KeptArt } from '../components/PlayPictures';
import { db } from '../db';
import { artId } from '../play/artRows';
import { bubbleAt, bubbleOn, type BubblePlace } from '../play/bubble';
import { castOf, facedAt, focusOf, type Arrival, type Cast, type PersonHere } from '../play/figures';
import { eyesOf, NEAR_CAPTION, safeFloor, type Floor, type Spot } from '../play/floor';
import { spokenIn } from '../play/pace';
import { isIndoors, readSky, skyLook, skySources } from '../play/sky';
import { soundsOf } from '../play/soundscape';
import { heightOf } from '../play/stature';
import type { LostWhy } from '../play/scene';
import { artUrl } from '../store/artDesk';
import { useSettings } from '../store/settings';
import { storyNow } from '../storyClock';
import type { Episode, Location, Turn, World } from '../types';
import { characterPortraits, worldCalendar } from '../worldOps';
import { Face } from './Face';
import { Button, CloseIcon, cx, IconButton, MapIcon, Menu, PauseIcon, PlayIcon, Spin } from './kit';
import { CloseUp, CloseUpMaking, useCloseUp } from './PlayCloseUp';
import { keysTaken, useFeet } from './playFeet';
import { useAwake, useBox, useInView, usePlaceSound, useReading, useReadsOn, useSaying, useScene, type PlayStream } from './playHooks';
import { AdjustView, TalkingTo, Words } from './PlayParts';
import { usePhotos } from './PlayPhoto';
import { useVoice } from './playVoice';
import { ExitPanel, Exits, type Travel } from './PlayTravel';
import { speakerAt } from './presence';
import { HistorySheet, ProfileSheet, type StageLine, type StageProps } from './StageView';

/** What Play needs from the story screen beyond what the Stage gets. */
export interface PlayStory {
  episode: Episode;
  /** The chapter's turns, oldest first. */
  turns: Turn[];
  stream: PlayStream;
  /** What is going on before the first words arrive, such as "Writing…". */
  status: string | null;
  /** Play is drawn, has the Stage stand in for it, or is gone (null). */
  onScene: (drawn: boolean | null) => void;
  /** Whom the player is talking to: what they say next is said to them. */
  talking: string | null;
  onTalk: (id: string | null) => void;
  /** Whether the reply has been read to its end, so it is the player's turn. */
  onRead: (all: boolean) => void;
  /** Everyone the player has met, by id. */
  met: ReadonlySet<string>;
  /** Walk to another place with these people. False when that couldn't be done. */
  onGo: (placeId: string, withIds: readonly string[]) => Promise<boolean>;
  /** Say where the chapter happens, while it is in no saved place. */
  onSettle: (placeId: string) => void;
  /** Open the list of places. */
  onPlaces: () => void;
  /** Picture the intimate moment the scene is in. */
  onCloseUp: () => void;
}

const NOBODY: Cast = { figures: [], seats: new Map(), apart: [] };
/** How long the scene takes to go dark before another place is shown. Matches play.css. */
const VEIL_MS = 260;
/** They are seen walking off for at most this long before that. */
const WALK_OFF_MS = 1400;
const wait = (ms: number) => new Promise<void>((done) => { window.setTimeout(done, ms); });
/**
 * A narrow or upright screen has room for the words under the scene. A short one doesn't, so there
 * they lie on it: a Fold's cover (416 by 657) and its open screen on its side (816 by 616).
 */
const stacks = ({ w, h }: { w: number; h: number }) => h >= 460 && (w < 640 || w < h * 1.1);
/** What lies along the bottom of the scene and, while you talk, the top. Bubbles keep clear of both. */
const CONTROLS_PX = 60;
const CHIP_PX = 66;
/** Kept free over the heads of two people talking: a bubble of a few lines, or else only their names. */
const BUBBLE_PX = 144;
const NAME_PX = 32;
/** Heads lower than this share of the scene would leave too little of the people. */
const HEADROOM_MOST = 0.42;
/**
 * Whether speech goes in a bubble by whoever says it: with room for one over their head. A smaller
 * scene, such as an open Fold's, always has the words along the bottom.
 */
const hasBubbles = ({ w, h }: { w: number; h: number }) => !stacks({ w, h }) && w >= 640 && h * HEADROOM_MOST >= CHIP_PX + BUBBLE_PX;
/** A bubble taller than this share of the scene would hide it, so those words go along the bottom. */
const BUBBLE_MOST = 0.5;
/** How far to the side somebody at the edge of the scene is heard: 2 would be from that side only. */
const SIDEWAYS = 1.2;
/** The chip in the corner reaches the middle of a scene narrower than this, where the face is. */
const CHIP_REACHES = 760;
/**
 * How much of the scene the words along its bottom lie over, in steps: a line more or less doesn't
 * move the view. The shade above them runs out softly, so half of it doesn't count.
 */
const wordsOver = (words: number, scene: number) => (
  Math.min(0.6, Math.max(0.2, Math.ceil(((words - Math.min(28, scene * 0.045)) / Math.max(1, scene)) * 10) / 10))
);

/**
 * The place you are in, drawn, with the people who are there. What they say is read a line at a
 * time from the first.
 */
export function PlayRoom({ stage, story, world, place, around, kept, missing, shell, travel, hasPicture, onPictures, onSound, onMap, onLost }: {
  stage: StageProps;
  story: PlayStory;
  world: World;
  place: Location;
  /** The place it lies in. */
  around: Location | undefined;
  kept: KeptArt;
  travel: Travel;
  hasPicture: (placeId: string) => boolean;
  /** How many pictures this scene could still have. */
  missing: number;
  /** Where sheets go, clear of the header and the text box. */
  shell: Element | null;
  onPictures: () => void;
  onSound: () => void;
  /** Open the map. Missing when there is only one place. */
  onMap?: () => void;
  onLost: (why: LostWhy, error?: unknown) => void;
}) {
  const roomRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const wordsRef = useRef<HTMLElement>(null);
  const box = useBox(roomRef);
  const wordsBox = useBox(wordsRef);
  const stacked = stacks(box);
  /** Too narrow to take everyone in at once. */
  const narrow = box.w < box.h * 1.3;
  const scene = useScene(sceneRef, onLost);
  const reading = useReading(stage.lines, story.stream, stage.streaming);
  const { current, lines, at } = reading;
  const { talking, onTalk, onRead } = story;
  useEffect(() => { onRead(!reading.hasNext); }, [reading.hasNext, onRead]);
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
  /** The place the scene shows. */
  const [shown, setShown] = useState<string | null>(null);
  /** It is dark: a place is on its way. */
  const [dark, setDark] = useState(true);
  const seats = useRef<Cast['seats']>(new Map());
  const drawnPlace = useRef<string | null>(null);
  /** Until they are out of the picture, while they leave for another place. */
  const walkingOff = useRef<Promise<unknown> | null>(null);
  /** Who comes in at the next place. */
  const arrival = useRef<Arrival | null>(null);
  /** The place whose name is up, for the moment after arriving there. */
  const [titled, setTitled] = useState<string | null>(null);
  useEffect(() => {
    const [dayUrl, nightUrl, frontUrl] = urls;
    if (!scene || !dayUrl) return;
    let live = true;
    void (async () => {
      const from = drawnPlace.current;
      const moved = from !== place.id;
      if (moved && from) {
        await walkingOff.current;
        if (!live) return;
        setDark(true);
        await wait(VEIL_MS);
        if (!live) return;
      }
      const ok = await scene.setPlace({ day: dayUrl, night: nightUrl, front: frontUrl, floor: day?.floor });
      if (!live) return;
      if (!ok) return onLost('picture', new Error(`${String(scene.unread)} (${day?.blob.type || 'no type'}, ${day?.blob.size ?? 0} bytes)`));
      if (moved) {
        scene.clear();
        seats.current = new Map();
        drawnPlace.current = place.id;
        walkingOff.current = null;
        if (from) setTitled(place.id);
      }
      setShown(place.id);
      setDark(false);
    })();
    return () => { live = false; };
  }, [scene, place.id, ...urls]); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = !!scene && !dark && shown === place.id;
  /** On the way: what is said at the next place waits until they are there. */
  const between = shown !== null && shown !== place.id;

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
    const next = castOf(here, kept, artUrl, seats.current, scene.pictureWidth, arrival.current);
    arrival.current = null;
    seats.current = next.seats;
    scene.setPeople(next.figures);
    setCast(next);
  }, [scene, ready, hereKey, kept]); // eslint-disable-line react-hooks/exhaustive-deps
  const eyes = eyesOf(player && heightOf(player));
  useEffect(() => { scene?.setEyes(eyes); }, [scene, eyes]);

  // ---------- time and weather ----------

  // Rain doesn't stop because you walked on, so until the new place has a note the old one's holds.
  const air = story.episode.atmosphereNote ?? story.episode.walkedFrom?.before.atmosphereNote;
  const now = storyNow(story.episode, worldCalendar(world));
  const sky = useMemo(
    // The note is written by the pass that files what lasts, so that pass's mark says how old it is.
    () => readSky(skySources(story.turns, air, story.episode.liveCanonAtChars ?? 0), now),
    [story.turns, air, story.episode.liveCanonAtChars, now.day, now.clock] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const indoors = isIndoors(place);
  useEffect(() => {
    if (ready) scene.setSky(skyLook(sky, { indoors, hasNight: scene.hasNight }));
  }, [scene, ready, sky.light, sky.weather, indoors, urls[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  usePlaceSound(between ? null : soundsOf({ place, around, sky, indoors }), indoors);

  // ---------- who the view is on ----------

  const drawn = cast.figures.map((f) => f.id);
  const youId = player && drawn.includes(player.id) ? player.id : null;
  const byId = new Map(stage.people.map((p) => [p.id, p]));
  /** Lines name walk-ons without saying who they are on the floor. */
  const saidBy = (line: StageLine) => line.speakerId ?? stage.people.find((p) => p.name === line.speaker)?.id;
  const lineKey = current?.key ?? '';
  const lineName = reading.name;
  /** The line that was up when the player last walked or turned to someone. Until the next one, the view is theirs. */
  const [ownView, setOwnView] = useState<string | null>(null);
  /** The line that was up when they last stepped back from someone. */
  const [stoodBack, setStoodBack] = useState<string | null>(null);
  const speaking = ownView === lineName ? null : speakerAt(lines.map((l) => ({ speakerId: saidBy(l) })), at) ?? null;
  const close = useCloseUp({
    world, episode: story.episode, turns: story.turns, cast: stage.cast, people: stage.people, lines, at, onMake: story.onCloseUp
  });
  const closeOn = close.on?.filter((id) => drawn.includes(id)) ?? [];
  const focus = closeOn.length > 0 ? { ids: closeOn, close: true } : focusOf({ drawn, you: youId, talking, speaking, narrow });
  // Under a picture there is nothing to draw.
  const covered = !!close.picture;
  useEffect(() => { scene?.setPaused(covered); }, [scene, covered]);
  const faces = useSettings((s) => s.playOptions?.faces !== false);
  /** The view is wanted for something else: a place just come to, a way out, or what the player does. */
  const elsewhere = !ready || covered || closeOn.length > 0 || adjusting || !!travel.asking || titled === place.id
    || ownView === lineName || stoodBack === lineName;
  const speaks = !faces || elsewhere ? null
    : facedAt({ lines: lines.map(saidBy), at, more: stage.streaming, you: player?.id ?? null, talking });
  /** Whom the player looks in the face. */
  const faced = cast.figures.some((f) => f.id === speaks && (f.standing || f.portrait)) ? speaks : null;
  const bubbles = hasBubbles(box) && !faced;
  const sceneHeight = Math.max(1, stacked ? box.h * 0.63 : box.h);
  const above = focus.close ? Math.min(HEADROOM_MOST, (CHIP_PX + (bubbles ? BUBBLE_PX : NAME_PX)) / sceneHeight) : 0;
  const cover = { top: talking && box.w < CHIP_REACHES ? CHIP_PX / sceneHeight : 0, bottom: stacked ? 0 : wordsOver(wordsBox.h, sceneHeight) };
  const focusKey = faced ? `${faced} ${cover.top.toFixed(2)} ${cover.bottom}` : `${focus.close} ${above.toFixed(2)} ${focus.ids.join()}`;
  // Before the bubble is placed, which goes by where the view is heading.
  useLayoutEffect(() => {
    if (!ready) return;
    if (faced) scene.meet(faced, cover, youId);
    else scene.watch(focus.ids, focus.close, above);
  }, [scene, ready, focusKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const sayer = current?.kind === 'speak' && !between ? saidBy(current) : undefined;
  /** From the side of the scene they stand on, or over the phone. */
  const heardFrom = (id: string) => ({ side: ((scene?.screenOf(id)?.x ?? box.w / 2) / Math.max(1, box.w) - 0.5) * SIDEWAYS, phone: !byId.has(id) });
  const voice = useVoice({ stage, guests: story.episode.guests, reading, saidBy, quiet: between, from: heardFrom });
  const unheard = useSaying(lineName, current && sayer ? spokenIn(current.text) : '', reading.growing);
  const saying = voice.mouth ?? unheard;
  useEffect(() => { scene?.setTalking(saying ? sayer ?? null : null); }, [scene, saying, sayer]);
  const setOptions = useSettings((s) => s.setPlayOptions);
  const reads = useSettings((s) => s.playOptions?.reads === true);
  const readsNow = useInView() && reads;
  useReadsOn(readsNow && ready && !between, reading, voice.waits || saying);
  useAwake(readsNow && (reading.hasNext || stage.streaming));
  /** Away from their face until the next line, and from the talk. */
  const stepBack = () => {
    setStoodBack(lineName);
    onTalk(null);
  };
  /** Up close a tap reads on, wherever it lands. False once all is said. */
  const tapReadsOn = () => {
    if (!faced || !(reading.hasNext || stage.streaming)) return false;
    reading.next();
    return true;
  };

  const photos = usePhotos(scene, story.episode.id);
  const takePhoto = () => {
    const seen = faced ? [faced] : drawn.filter((id) => { const on = scene?.screenOf(id); return id !== youId && !!on?.shown && on.x > 0 && on.x < box.w; });
    const names = new Intl.ListFormat('en').format(seen.flatMap((id) => byId.get(id)?.name ?? []));
    void photos.take([names, place.name.trim()].filter(Boolean).join(' at '), current?.turnId ?? story.turns.at(-1)?.id);
  };

  // ---------- your own feet ----------

  /** The way out on the side they have come to with the arrow keys, ready for Enter. */
  const onEdge = (side: 1 | -1 | 0) => {
    const at = document.activeElement;
    const exit = side && roomRef.current?.querySelector<HTMLElement>(`.play-exits[data-side="${side < 0 ? 'left' : 'right'}"] .play-exit`);
    if (exit) exit.focus({ preventScroll: true });
    else if (at instanceof HTMLElement && at.matches('.play-exit')) at.blur();
  };
  const { go, mark } = useFeet({
    scene: ready && !covered ? scene : null, you: youId, drawn, talking, onTalk, onStep: () => setOwnView(lineName), onEdge
  });
  const talkTo = (id: string) => {
    if (!ready) return;
    travel.cancel();
    // Whoever they look at already, they go on looking at.
    if (id !== faced) setOwnView(lineName);
    onTalk(id);
  };
  const onPerson = (id: string) => (e: React.MouseEvent<HTMLElement>) => {
    // The keyboard has Enter to read on, so there this button only does what it says.
    if (e.detail === 0 || !tapReadsOn()) return talkTo(id);
    e.currentTarget.blur();
  };

  // ---------- leaving ----------

  const left = useRef<Array<{ id: string; spot: Spot }>>([]);
  useEffect(() => {
    if (!scene) return;
    travel.scene.current = {
      walkOff: (side, ids) => {
        onTalk(null);
        setOwnView(lineName);
        left.current = [...(youId ? [youId] : []), ...ids.filter((id) => drawn.includes(id))]
          .flatMap((id) => { const spot = scene.spotOf(id); return spot ? [{ id, spot }] : []; });
        walkingOff.current = Promise.race([Promise.all(left.current.map(({ id }) => scene.walkOff(id, side))), wait(WALK_OFF_MS)]);
        arrival.current = { ids: [...(player ? [player.id] : []), ...ids], from: side === 1 ? -1 : 1 };
      },
      stay: () => {
        walkingOff.current = null;
        arrival.current = null;
        for (const { id, spot } of left.current) void scene.walk(id, spot);
      }
    };
    return () => { travel.scene.current = null; };
  });

  // ---------- what lies over the scene ----------

  const speaker = current && byId.get(saidBy(current) ?? '');
  /** On the phone, they are not there to see. Their photo comes with their words. */
  const caller = current?.speaker && current.speakerId && current.portrait && !current.yours && !speaker
    ? { id: current.speakerId, name: current.speaker, hue: 0, photo: current.portrait } : undefined;
  /** A line that is too long for a bubble, or whose bubble would hide a face. It goes along the bottom. */
  const [noRoomFor, setNoRoomFor] = useState<string | null>(null);
  const bubbling = sayer && bubbles && !covered && noRoomFor !== lineKey && drawn.includes(sayer) ? sayer : null;
  const bubbleRef = useRef<HTMLDivElement>(null);
  const bubbleSide = useRef<{ for: string; side: BubblePlace['side'] } | null>(null);
  const markRef = useRef<HTMLDivElement>(null);
  /** Everyone's name, kept over their head as the view moves. */
  const tags = useRef(new Map<string, HTMLElement>());
  useLayoutEffect(() => {
    if (!scene) return;
    // Whole screen pixels only: between two, the browser draws the edge of a tag twice.
    const fine = window.devicePixelRatio || 1;
    const px = (n: number) => `${Math.round(n * fine) / fine}px`;
    const put = () => {
      const host = sceneRef.current;
      if (!host) return;
      const room = { w: host.clientWidth, h: host.clientHeight };
      const bubble = bubbleRef.current;
      const size = bubble && { w: bubble.offsetWidth, h: bubble.offsetHeight };
      host.toggleAttribute('data-ready', ready && scene.loaded);
      for (const [id, el] of tags.current) {
        const on = scene.screenOf(id);
        const seen = !!on?.shown && on.x + on.width / 2 > 0 && on.x - on.width / 2 < room.w;
        el.style.visibility = seen ? 'visible' : 'hidden';
        if (!on || !seen) continue;
        el.style.width = px(on.width);
        el.style.height = px(on.bottom - on.top);
        el.style.translate = `${px(on.x - on.width / 2)} ${px(on.top)}`;
      }
      if (markRef.current && mark) {
        const spot = scene.screenAt(mark.spot);
        markRef.current.style.translate = `${px(spot.x)} ${px(spot.y)}`;
      }
      const who = bubbling ? scene.screenOf(bubbling) : null;
      if (!bubble || !size || !who || !bubbling) return;
      const free = { w: room.w, h: room.h - CONTROLS_PX, top: talking ? CHIP_PX : 0 };
      // The side is picked for where everyone will be when the view has come to rest, and again when
      // the words grow by a line.
      const about = `${lineKey} ${focusKey} ${room.w} ${room.h} ${Math.ceil(size.h / 12)}`;
      if (bubbleSide.current?.for !== about) {
        const others = drawn.flatMap((id) => (id === bubbling ? [] : scene.screenOf(id, true) ?? []));
        const best = bubbleAt(scene.screenOf(bubbling, true) ?? who, others, size, free, bubbleSide.current?.side);
        bubbleSide.current = { for: about, side: best.side };
        if (!best.clear || size.h > room.h * BUBBLE_MOST) {
          setNoRoomFor(lineKey);
          return;
        }
      }
      const on = bubbleOn(bubbleSide.current.side, who, size, free);
      bubble.dataset.side = on.side;
      bubble.style.visibility = 'visible';
      bubble.style.translate = `${px(on.left)} ${px(on.top)}`;
      bubble.style.setProperty('--point', px(on.pointer));
    };
    scene.onDraw = put;
    put();
    return () => { scene.onDraw = null; };
  });
  const keepTag = (id: string) => (el: HTMLElement | null) => {
    if (el) tags.current.set(id, el);
    else tags.current.delete(id);
  };

  // ---------- looking around ----------

  const hand = useRef<{ x: number; moved: number } | null>(null);
  /** The press that just ended was a drag, so the click that follows it isn't a tap. */
  const dragged = useRef(false);
  const onDown = (e: React.PointerEvent) => {
    hand.current = { x: e.clientX, moved: 0 };
    dragged.current = false;
  };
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
  const onUp = () => {
    dragged.current = (hand.current?.moved ?? 0) > 8;
    hand.current = null;
  };
  const onTapped = (e: React.MouseEvent<HTMLElement>) => {
    if (!scene || !ready || (e.target as Element).closest('button, [data-over]')) return;
    if (travel.asking) return travel.cancel();
    if (tapReadsOn()) return;
    if (faced) return setStoodBack(lineName);
    const edge = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - edge.left;
    // With no body of your own, you look that way instead.
    if (!youId) return scene.drag(edge.width / 2 - x);
    const spot = scene.groundAt(x, e.clientY - edge.top);
    if (spot) go(spot);
  };

  // Space or Enter reads on, Escape goes back from a picture or a talk, and M opens the map.
  const sheetOpen = historyOpen || !!profileId || adjusting || !!travel.asking;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (keysTaken(e) || sheetOpen) return;
      if (e.key === 'Escape' && covered) {
        e.preventDefault();
        return close.hide();
      }
      if (e.key === 'Escape' && (talking || faced)) {
        e.preventDefault();
        return stepBack();
      }
      if (onMap && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        return onMap();
      }
      if ((e.key !== ' ' && e.key !== 'Enter') || (e.target instanceof HTMLElement && e.target.tagName === 'BUTTON')) return;
      e.preventDefault();
      reading.next();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const waiting = stage.streaming && !reading.growing && !reading.hasNext ? story.status : null;
  const partner = talking ? byId.get(talking) : undefined;
  /** While you talk, up close, or under a picture, the map is in the menu instead. */
  const mapButton = !!onMap && !partner && !covered && !faced;

  return (
    <div ref={roomRef} className="play-room" data-stacked={stacked || undefined}>
      <div
        ref={sceneRef} className="play-scene" data-light={sky.light} data-weather={sky.weather} data-faced={faced ?? undefined}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={onUp}
        onClickCapture={(e) => { if (dragged.current) e.stopPropagation(); }} onClick={onTapped}
      >
        {mark && <div key={mark.n} ref={markRef} className="play-mark" aria-hidden />}
        <div className="play-dim" data-on={closeOn.length > 0 || undefined} />
        <div className="play-veil" data-on={dark || undefined} />
        {titled === place.id && (
          <div key={titled} className="play-title" aria-hidden onAnimationEnd={() => setTitled(null)}>{place.name.trim()}</div>
        )}
        <div role="list" aria-label="Here now" hidden={covered}>
          {youId && (
            <div ref={keepTag(youId)} role="listitem" className="play-person" data-person={youId} data-said={bubbling === youId || undefined}>
              <span className="play-name">You</span>
            </div>
          )}
          {cast.figures.map((f) => {
            const p = byId.get(f.id);
            if (!p) return null;
            return (
              <div key={f.id} role="listitem">
                <button
                  ref={keepTag(f.id)} type="button" className="play-person" data-person={f.id} data-said={bubbling === f.id || undefined}
                  aria-pressed={talking === f.id} aria-label={`Talk to ${p.name}${p.mood ? `, ${p.mood}` : ''}`} onClick={onPerson(f.id)}
                >
                  <span className="play-name">
                    {p.name}
                    {waiting && talking === f.id && <span className="play-dots" aria-hidden><i /><i /><i /></span>}
                  </span>
                  {!f.standing && !f.portrait && <span className="play-face"><Face hue={p.hue} size={56} name={p.name} /></span>}
                </button>
              </div>
            );
          })}
        </div>
        {bubbling && current && (
          <div key={lineKey} ref={bubbleRef} className="play-bubble play-dark" aria-hidden data-over onClick={reading.next}>
            <Words line={current} speaker={speaker} />
          </div>
        )}
        {photos.flash}
        {close.picture && <CloseUp key={close.picture.id} picture={close.picture} onNext={reading.next} />}
        <div className="play-left play-dark" data-over>
          {partner && <TalkingTo person={partner} onAbout={() => setProfileId(partner.id)} onBack={stepBack} />}
          {faced && !partner && <Button size="sm" variant="quiet" data-chip onClick={stepBack}>Step back</Button>}
          {close.making && <CloseUpMaking />}
          {cast.apart.length > 0 && !covered && !faced && (
            <p className="play-apart">
              Also here: {cast.apart.flatMap((id) => byId.get(id) ?? []).map((p, i) => (
                <span key={p.id}>{i > 0 && ', '}<button type="button" onClick={() => talkTo(p.id)}>{p.name}</button></span>
              ))}
            </p>
          )}
        </div>
        <div className="play-corner play-dark" data-over>
          {missing > 0 && !covered && !faced && box.w >= 640 && <Button size="sm" variant="quiet" data-chip onClick={onPictures}>{missing} {missing === 1 ? 'picture' : 'pictures'} missing</Button>}
          {covered && <span className="play-menu"><IconButton label="Back to the scene" onClick={close.hide}><CloseIcon size={20} /></IconButton></span>}
          {mapButton && <span className="play-menu"><IconButton label="Map" onClick={onMap}><MapIcon size={20} /></IconButton></span>}
          <span className="play-menu">
            <Menu
              label="Scene"
              items={[
                ...(onMap && !mapButton ? [{ label: 'Map…', onSelect: onMap }] : []),
                ...(ready && !covered ? [{ label: 'Take a photo', onSelect: takePhoto }] : []),
                { label: missing > 0 ? `Pictures (${missing} missing)…` : 'Pictures…', onSelect: onPictures },
                { label: 'Voices and sound…', onSelect: onSound },
                ...(covered ? [] : [{ label: 'Adjust the view…', onSelect: () => setAdjusting(true) }]),
                ...close.items
              ]}
            />
          </span>
        </div>
        {ready && !partner && !adjusting && !travel.asking && !covered && !faced && <Exits here={place} travel={travel} most={box.w >= 1000 && box.h >= 480 ? 3 : 2} />}
        <ExitPanel travel={travel} drawn={hasPicture} />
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

      <section ref={wordsRef} className={cx('play-text', !stacked && 'play-dark')} aria-label="The story">
        <div role="log" aria-live="polite" className={cx('play-line', bubbling && 'sr-only')} data-more={reading.hasNext || undefined} onClick={reading.next}>
          {!current && !stage.streaming && <p className="m-0 text-sm text-fg-muted">Nothing here yet. Write the first turn.</p>}
          {/* A bubble already shows whoever says it, so here it is only kept for screen readers. Up close they are there to see. */}
          {current && !between && <Words line={current} speaker={bubbling || faced ? undefined : speaker ?? caller} />}
        </div>
        <div className="flex items-center gap-1">
          {!between && lines.length > 1 && <span className="text-xs text-fg-muted">{at + 1}/{lines.length}</span>}
          {waiting && <span role="status" className="flex items-center gap-2 text-xs text-fg-muted"><Spin /> {waiting}</span>}
          <span className="flex-1" />
          {!between && at > 0 && <Button variant="quiet" size="sm" onClick={reading.back} aria-label="Previous line">◂ Back</Button>}
          <Button variant="quiet" size="sm" onClick={() => setHistoryOpen(true)}>History</Button>
          {!between && !stage.streaming && current?.turnId && stage.toolsFor?.(current, { onPicked: closeHistory, above: true })}
          {!between && lines.length > 1 && (
            <IconButton size="sm" label="Read on by itself" aria-pressed={reads} onClick={() => setOptions({ reads: !reads })}>
              {reads ? <PauseIcon /> : <PlayIcon />}
            </IconButton>
          )}
          {!between && reading.hasNext && <Button variant="secondary" size="sm" onClick={reading.next} aria-label="Next line">Next ▸</Button>}
        </div>
      </section>

      {shell && createPortal(<>
        <HistorySheet open={historyOpen} onClose={closeHistory} narrow={stage.narrow} history={stage.history} streaming={stage.streaming} toolsFor={stage.toolsFor} />
        <ProfileSheet id={profileId} onClose={closeProfile} narrow={stage.narrow} people={stage.people} cast={stage.cast} onEditPerson={stage.onEditPerson} onSeeOff={stage.onSeeOff} />
      </>, shell)}
    </div>
  );
}
