import { BEDS, type Bed, type BedSound } from './beds';
import type { Mix } from './soundscape';

/**
 * What Play lets you hear. All of it goes through one audio context: a browser allows none before the
 * player has touched the page, and it holds its breath while the page is out of view.
 */

/** Whether the browser would let anything be heard by now. */
export function mayBeHeard(): boolean {
  return typeof AudioContext !== 'undefined' && navigator.userActivation?.hasBeenActive !== false;
}

/** As soon as it would. Gives back how to call it off. */
export function onceHeard(then: () => void): () => void {
  if (mayBeHeard()) {
    then();
    return () => {};
  }
  const touches = ['pointerup', 'keydown'] as const;
  const off = () => touches.forEach((touch) => window.removeEventListener(touch, touched));
  const touched = () => {
    if (!mayBeHeard()) return;
    off();
    then();
  };
  touches.forEach((touch) => window.addEventListener(touch, touched));
  return off;
}

let opened: AudioContext | null = null;

function openSound(): AudioContext | null {
  if (!mayBeHeard()) return null;
  if (!opened) {
    const ctx = new AudioContext();
    opened = ctx;
    document.addEventListener('visibilitychange', () => { void (document.hidden ? ctx.suspend() : ctx.resume()).catch(() => undefined); });
  }
  if (opened.state !== 'running' && !document.hidden) void opened.resume().catch(() => undefined);
  return opened;
}

// ---------- a voice ----------

/** Loudness is looked at in steps of this long. */
const STEP_SECONDS = 0.04;
/** Quieter than this share of the loudest moment is not talking. */
const HUSH = 0.07;
/** Shorter gaps than this are between words. */
const PAUSE_SECONDS = 0.28;

/** When there is talking in a recording, as from and to in seconds. In the pauses between, the mouth rests. */
export function talkingIn(samples: Float32Array, rate: number): Array<[from: number, to: number]> {
  const step = Math.max(1, Math.round(rate * STEP_SECONDS));
  const loud: number[] = [];
  for (let at = 0; at < samples.length; at += step) {
    const end = Math.min(samples.length, at + step);
    let sum = 0;
    for (let i = at; i < end; i++) sum += samples[i] * samples[i];
    loud.push(Math.sqrt(sum / (end - at)));
  }
  const least = loud.reduce((most, l) => Math.max(most, l), 0) * HUSH;
  const out: Array<[number, number]> = [];
  loud.forEach((l, i) => {
    if (l <= least) return;
    const [from, to] = [(i * step) / rate, Math.min(samples.length, (i + 1) * step) / rate];
    const last = out.at(-1);
    if (last && from - last[1] < PAUSE_SECONDS) last[1] = to;
    else out.push([from, to]);
  });
  return out;
}

export interface VoiceOut {
  /** Where they are heard from: -1 is all the way left, 1 all the way right. */
  side?: number;
  /** They are on the phone. */
  phone?: boolean;
  /** Their mouth opens, or rests. */
  onMouth?: (open: boolean) => void;
  /** Stops it, also before it has begun. */
  signal?: AbortSignal;
}

/** The mouth takes a moment to get going, so it starts this much ahead of the sound. */
const MOUTH_AHEAD = 0.08;
/** A context that isn't running by now is not going to. */
const START_WITHIN_MS = 1500;
/** Stops whatever is being said, for the next thing. */
let hush = () => {};

/** Say a sound file aloud. Done when it has been said, or was stopped, or something else is being said. */
export async function sayAloud(file: ArrayBuffer, { side = 0, phone, onMouth, signal }: VoiceOut): Promise<void> {
  const ctx = openSound();
  if (!ctx) return;
  // Reading a file empties it, and it may be wanted again.
  const recording = await ctx.decodeAudioData(file.slice(0));
  if (signal?.aborted) return;
  hush();
  const source = new AudioBufferSourceNode(ctx, { buffer: recording });
  const level = new GainNode(ctx);
  const chain: AudioNode[] = [
    source,
    ...(phone ? [new BiquadFilterNode(ctx, { type: 'highpass', frequency: 420 }), new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 3100 })] : []),
    new StereoPannerNode(ctx, { pan: Math.max(-1, Math.min(1, side)) }), level, ctx.destination
  ];
  chain.reduce((from, to) => from.connect(to));
  const talking = talkingIn(recording.getChannelData(0), recording.sampleRate);
  stepBack(true);
  await new Promise<void>((done) => {
    let open = false;
    const mouth = (now: boolean) => {
      if (now === open) return;
      open = now;
      onMouth?.(now);
    };
    const began = ctx.currentTime;
    const watch = window.setInterval(() => {
      const at = ctx.currentTime - began - (ctx.outputLatency || 0);
      mouth(talking.some(([from, to]) => at >= from - MOUTH_AHEAD && at < to));
    }, STEP_SECONDS * 1000);
    const late = window.setTimeout(() => { if (ctx.state !== 'running' && !document.hidden) stop(); }, START_WITHIN_MS);
    const end = () => {
      window.clearInterval(watch);
      window.clearTimeout(late);
      signal?.removeEventListener('abort', stop);
      if (hush === stop) {
        hush = () => {};
        stepBack(false);
      }
      mouth(false);
      done();
    };
    const stop = () => {
      // Not from one moment to the next: that clicks.
      level.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
      source.stop(ctx.currentTime + 0.1);
      end();
    };
    source.onended = end;
    signal?.addEventListener('abort', stop);
    hush = stop;
    source.start();
  });
}

// ---------- the place ----------

/** Behind walls, only what is lower than this comes through. */
const MUFFLED_HZ = 900;
const OPEN_HZ = 11_000;
/** While somebody speaks, the place is this loud. */
const STEPS_BACK = 0.55;
/** About how long a sound takes to come up or die down. */
const COMES_SECONDS = 0.7;

interface Around {
  /** What comes from outside, and from inside. */
  outside: BiquadFilterNode;
  inside: GainNode;
  /** As loud as the player likes it, and less while somebody speaks. */
  loud: GainNode;
  back: GainNode;
  going: Map<Bed, { source: AudioBufferSourceNode; level: GainNode }>;
}
let around: Around | null = null;
let wanted: Mix = {};
const made = new Map<Bed, Promise<BedSound>>();

/** Each sound is made once, off to the side. */
function bedSound(bed: Bed): Promise<BedSound> {
  const had = made.get(bed);
  if (had) return had;
  const making = new Promise<BedSound>((done, failed) => {
    const worker = new Worker(new URL('./beds.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<BedSound>) => {
      worker.terminate();
      done(e.data);
    };
    worker.onerror = (e) => {
      worker.terminate();
      made.delete(bed);
      failed(new Error(`The sound of ${bed} could not be made: ${e.message}`));
    };
    worker.postMessage(bed);
  });
  made.set(bed, making);
  return making;
}

const slide = (to: AudioParam, value: number, ctx: AudioContext, seconds = COMES_SECONDS) => {
  to.cancelScheduledValues(ctx.currentTime);
  to.setTargetAtTime(value, ctx.currentTime, seconds);
};

function stepBack(speaking: boolean) {
  if (opened && around) slide(around.back.gain, speaking ? STEPS_BACK : 1, opened, speaking ? 0.12 : 0.5);
}

/** What is to be heard of the place from now on. Nothing at all with an empty mix. */
export async function setPlaceSound(mix: Mix, { indoors, loud }: { indoors: boolean; loud: number } = { indoors: false, loud: 0 }): Promise<void> {
  wanted = mix;
  if (!around && !Object.keys(mix).length) return;
  const ctx = openSound();
  if (!ctx) return;
  if (!around) {
    const [outside, inside] = [new BiquadFilterNode(ctx, { type: 'lowpass', frequency: indoors ? MUFFLED_HZ : OPEN_HZ, Q: 0.4 }), new GainNode(ctx)];
    const [loudness, back] = [new GainNode(ctx, { gain: loud }), new GainNode(ctx)];
    outside.connect(inside).connect(loudness).connect(back).connect(ctx.destination);
    around = { outside, inside, loud: loudness, back, going: new Map() };
  }
  const { outside, inside, loud: loudness, going } = around;
  if (Object.keys(mix).length) {
    slide(outside.frequency, indoors ? MUFFLED_HZ : OPEN_HZ, ctx);
    slide(loudness.gain, loud, ctx, 0.15);
  }
  await Promise.all(BEDS.map(async (bed) => {
    const [had, level] = [going.get(bed), mix[bed]];
    if (had && level) return slide(had.level.gain, level, ctx);
    if (had) {
      going.delete(bed);
      slide(had.level.gain, 0, ctx);
      return had.source.stop(ctx.currentTime + COMES_SECONDS * 6);
    }
    if (!level) return;
    const { rate, ears } = await bedSound(bed);
    // The player may have walked on while it was being made.
    const now = wanted[bed];
    if (!now || going.has(bed)) return;
    const buffer = new AudioBuffer({ length: ears[0].length, numberOfChannels: 2, sampleRate: rate });
    ears.forEach((ear, i) => buffer.copyToChannel(ear, i));
    const source = new AudioBufferSourceNode(ctx, { buffer, loop: true });
    const gain = new GainNode(ctx, { gain: 0 });
    source.connect(gain).connect(bed === 'fire' ? inside : outside);
    slide(gain.gain, now, ctx);
    source.start(0, Math.random() * buffer.duration);
    going.set(bed, { source, level: gain });
  }));
}
