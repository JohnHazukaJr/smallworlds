import { useEffect, useRef, useState, type RefObject } from 'react';
import type { StreamMeta } from '../ai/engine';
import { logAppError } from '../errors';
import { readingSeconds, sayingSeconds } from '../play/pace';
import { NOTHING_READ, readOn, type Reading } from '../play/reading';
import { PlayScene, type LostWhy } from '../play/scene';
import { onceHeard, setPlaceSound } from '../play/sound';
import type { Mix } from '../play/soundscape';
import { useSettings } from '../store/settings';
import { useReducedMotion } from './LivingClip';
import { busyElsewhere } from './playFeet';
import type { StageLine } from './StageView';

/** The reply as it is written, straight from the story screen. */
export interface PlayStream {
  sinkRef: RefObject<(text: string, meta: StreamMeta) => void>;
  linesOf: (partial: string, meta: StreamMeta) => StageLine[];
  onHasText: (has: boolean) => void;
}

/** The finished reply takes a moment to come back from storage. Until then the written lines stay. */
const HOLD_MS = 1200;

/** The lines written so far, whether a reply is still on its way to the page, and which one, counting up. */
function useLiveLines(stream: PlayStream, active: boolean): { lines: StageLine[]; writing: boolean; reply: number } {
  const [lines, setLines] = useState<StageLine[]>([]);
  const [writing, setWriting] = useState(active);
  const [reply, setReply] = useState(0);
  const latest = useRef({ stream, active });
  latest.current = { stream, active };

  useEffect(() => {
    let frame = 0;
    let pending: { text: string; meta: StreamMeta } | null = null;
    const { sinkRef } = latest.current.stream;
    sinkRef.current = (text, meta) => {
      pending = { text, meta };
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const now = latest.current;
        if (!pending || !now.active) return;
        // It is emptied when the reply is saved or begun again. The written lines stay up until the
        // saved ones, or new words, are here: without them the page would jump back to the start.
        if (pending.text.trim()) setLines(now.stream.linesOf(pending.text, pending.meta));
        now.stream.onHasText(pending.text.length > 0);
      });
    };
    return () => {
      sinkRef.current = () => {};
      cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    if (active) {
      setLines([]);
      setWriting(true);
      setReply((n) => n + 1);
      return;
    }
    const done = window.setTimeout(() => {
      setLines([]);
      setWriting(false);
    }, HOLD_MS);
    return () => window.clearTimeout(done);
  }, [active]);

  return { lines, writing, reply };
}

/** Enough of a line to know it again by, however it is tidied up when it is saved. */
const startOf = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 24);

/** The reply, one line at a time from the first, starting while the rest is still being written. */
export function useReading(saved: StageLine[], stream: PlayStream, streaming: boolean) {
  const live = useLiveLines(stream, streaming);
  const [reading, setReading] = useState<Reading>(NOTHING_READ);
  const now = readOn(reading, {
    keys: saved.map((l) => l.key), answered: !!saved.at(-1)?.turnId && !saved.at(-1)?.yours,
    coming: live.lines.length, writing: live.writing, reply: live.reply
  });
  if (now !== reading) setReading(now);
  const lines = now.live ? [...saved, ...live.lines] : saved;
  const to = (at: number) => setReading((r) => ({ ...r, at }));
  const current = lines[now.at] as StageLine | undefined;
  // Lines get other keys when the reply is saved, and the written ones count from nought in every
  // reply. What the player chose while a line was up goes by a name that lasts as long as it does.
  const key = current?.key ?? '';
  const written = now.live && now.at >= saved.length;
  const named = useRef({ key: '', name: '', start: '', written: false });
  const start = startOf(current?.text ?? '');
  const stays = !written && named.current.written && !!start && start.startsWith(named.current.start);
  const name = stays || (key === named.current.key && written === named.current.written) ? named.current.name : written ? `${live.reply}/${key}` : key;
  useEffect(() => { named.current = { key, name, start, written }; });
  return {
    lines,
    at: now.at,
    current,
    /** Stays the same for as long as this line is up, and is never another line's. */
    name,
    /** The line on screen is still being written. */
    growing: now.live && streaming && now.at === lines.length - 1,
    hasNext: now.at + 1 < lines.length,
    next: () => { if (now.at + 1 < lines.length) to(now.at + 1); },
    back: () => { if (now.at > 0) to(now.at - 1); }
  };
}

/** Even one word moves the lips for this long. */
const SAID_LEAST = 0.6;

/**
 * Whether the line that is up is still being said. Nobody can hear it, so it goes by how long that
 * would take, and lasts at least until it is all written. `name` is the line's, from `useReading`.
 */
export function useSaying(name: string, said: string, growing: boolean): boolean {
  const [over, setOver] = useState(false);
  const began = useRef(0);
  useEffect(() => {
    began.current = performance.now();
    setOver(false);
  }, [name]);
  useEffect(() => {
    if (over || growing || !said) return;
    const left = Math.max(SAID_LEAST, sayingSeconds(said) - (performance.now() - began.current) / 1000);
    const done = window.setTimeout(() => setOver(true), left * 1000);
    return () => window.clearTimeout(done);
  }, [name, said, growing, over]);
  return !!said && !over;
}

/** A moment to take in that a line is over before the next one comes. */
const BREATH_SECONDS = 0.5;
/** While the player is at something else, how often to look whether they are back. */
const LOOK_SECONDS = 0.5;

/**
 * Reads on by itself while `on`. Each line stays for as long as it takes to read, and until it is
 * said. The last one stays.
 */
export function useReadsOn(on: boolean, reading: ReturnType<typeof useReading>, saying: boolean) {
  const { name, hasNext, growing, current } = reading;
  const text = current?.text ?? '';
  const began = useRef(0);
  const next = useRef(reading.next);
  useEffect(() => { next.current = reading.next; });
  useEffect(() => { began.current = performance.now(); }, [name, on]);
  useEffect(() => {
    if (!on || !hasNext || growing || saying) return;
    let timer = 0;
    const after = (seconds: number, then: () => void) => { timer = window.setTimeout(then, seconds * 1000); };
    const turn = () => (busyElsewhere() ? after(LOOK_SECONDS, back) : next.current());
    // Whoever comes back to the line gets the time to read it again.
    const back = () => (busyElsewhere() ? after(LOOK_SECONDS, back) : after(readingSeconds(text), turn));
    after(Math.max(BREATH_SECONDS, readingSeconds(text) - (performance.now() - began.current) / 1000), turn);
    return () => window.clearTimeout(timer);
  }, [on, name, hasNext, growing, saying, text]);
}

/** Whether the page is in view: not behind another tab or app. */
export function useInView(): boolean {
  const [seen, setSeen] = useState(() => !document.hidden);
  useEffect(() => {
    const look = () => setSeen(!document.hidden);
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);
  return seen;
}

/** Keeps the screen from going dark while `on`, where the browser can. */
export function useAwake(on: boolean) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return;
    let over = false;
    let lock: WakeLockSentinel | null = null;
    void navigator.wakeLock.request('screen').then((got) => {
      if (over) void got.release();
      else lock = got;
    }).catch(() => undefined); // On a low battery it says no.
    return () => {
      over = true;
      void lock?.release();
    };
  }, [on]);
}

/**
 * Lets the place be heard, when the player wants that. Without a mix it stays as it was: they are on
 * their way. Half way up, the slider is how loud the sounds are meant to be next to a voice.
 */
export function usePlaceSound(mix: Mix | null, indoors: boolean) {
  const loud = useSettings((s) => s.playOptions?.placeSound ?? 0);
  const key = mix && JSON.stringify(mix);
  useEffect(() => {
    if (key === null) return;
    const now: Mix = loud > 0 ? JSON.parse(key) : {};
    return onceHeard(() => { setPlaceSound(now, { indoors, loud: loud * 2 }).catch((e: unknown) => logAppError(e, 'sound of the place')); });
  }, [key, indoors, loud]);
  useEffect(() => () => { void setPlaceSound({}); }, []);
}

/** A size that follows an element. */
export function useBox(ref: RefObject<HTMLElement | null>): { w: number; h: number } {
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setBox((had) => (had.w === el.clientWidth && had.h === el.clientHeight ? had : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);
  return box;
}

/** A scene drawn inside `host`, for as long as the component is there. Null until it can draw. */
export function useScene(host: RefObject<HTMLElement | null>, onLost: (why: LostWhy, error?: unknown) => void): PlayScene | null {
  const [scene, setScene] = useState<PlayScene | null>(null);
  const still = useReducedMotion();
  const lost = useRef(onLost);
  lost.current = onLost;
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    // A canvas of its own each time: one that was given back can't be drawn on again.
    const canvas = document.createElement('canvas');
    canvas.className = 'play-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    el.prepend(canvas);
    const made = PlayScene.create(canvas, { still, onLost: (why, error) => lost.current(why, error) });
    if (!made) {
      canvas.remove();
      return;
    }
    const size = () => made.resize(el.clientWidth, el.clientHeight);
    size();
    const watch = new ResizeObserver(size);
    watch.observe(el);
    setScene(made);
    return () => {
      watch.disconnect();
      setScene(null);
      made.close();
      canvas.remove();
    };
  }, [host]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { scene?.setStill(still); }, [scene, still]);
  return scene;
}
