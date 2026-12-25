/**
 * The sounds of places, made of noise on this device: nothing to load and nothing to pay. Each is a
 * stretch for both ears that runs on from its end into its beginning, so it can go round for hours.
 */
export const BEDS = ['rain', 'wind', 'sea', 'stream', 'fire', 'night', 'thunder'] as const;
export type Bed = (typeof BEDS)[number];

export interface BedSound {
  rate: number;
  ears: [left: Float32Array<ArrayBuffer>, right: Float32Array<ArrayBuffer>];
}

const RATE = 24_000;
/** Far-off thunder is all low, so half as fine will do. */
const LOW_RATE = 12_000;
type Ears = BedSound['ears'];
type Random = () => number;
/** Something that changes slowly over a stretch, asked for by the second. */
type Slow = (second: number) => number;

/** The same numbers every time, from 0 up to 1. */
function seeded(seed: number): Random {
  let n = seed;
  return () => {
    n = (n + 0x6d2b79f5) | 0;
    let t = Math.imul(n ^ (n >>> 15), 1 | n);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const between = (r: Random, from: number, to: number) => from + (to - from) * r();
/** Low and high notes are as far apart as they sound, not as the numbers are. */
const note = (r: Random, from: number, to: number) => from * (to / from) ** r();

/** Read a slow change off a table rather than working it out for every sample. */
function table(seconds: number, of: Slow): Slow {
  const fine = 60;
  const n = Math.round(seconds * fine);
  const at = Float32Array.from({ length: n }, (_, i) => of(i / fine));
  return (second) => {
    const x = (second * fine) % n;
    const i = Math.floor(x);
    return at[i] + (at[(i + 1) % n] - at[i]) * (x - i);
  };
}

/** Comes and goes between 0 and 1, by waves that each fit the stretch a whole number of times. */
function sway(r: Random, seconds: number, turns: readonly number[]): Slow {
  const waves = turns.map((n) => ({ n, from: r() * 2 * Math.PI }));
  return table(seconds, (s) => 0.5 + waves.reduce((sum, w) => sum + Math.sin((2 * Math.PI * w.n * s) / seconds + w.from), 0) / (2 * waves.length));
}

/** How much of the way a filter goes with each sample, to let through what is lower than this. */
const pass = (hz: number, rate = RATE) => 1 - Math.exp((-2 * Math.PI * hz) / rate);

/** Noise that never stands still, joined up over half a second so that nobody hears where it starts again. */
function steady(seconds: number, rate: number, next: (second: number) => number): Float32Array<ArrayBuffer> {
  const length = Math.round(seconds * rate);
  const seam = rate / 2;
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = next(i / rate);
  for (let i = 0; i < seam; i++) {
    const k = i / seam;
    out[i] = out[i] * Math.sqrt(k) + next((length + i) / rate) * Math.sqrt(1 - k);
  }
  return out;
}

/** A note that dies away: a drop, a crackle, a bubble. What runs over the end goes on at the start. */
function ping([left, right]: Ears, { at: second, side, hz, fades, loud, bend = 0 }: { at: number; side: number; hz: number; fades: number; loud: number; bend?: number }) {
  const at = Math.floor(second * RATE);
  const [toLeft, toRight] = [loud * Math.sqrt(1 - side), loud * Math.sqrt(side)];
  const many = Math.min(left.length, Math.round(fades * 5 * RATE));
  const dies = Math.exp(-1 / (fades * RATE));
  let level = 1;
  let phase = 0;
  for (let i = 0; i < many; i++) {
    phase += (2 * Math.PI * hz * (1 + (bend * i) / many)) / RATE;
    const value = level * Math.sin(phase);
    level *= dies;
    const to = (at + i) % left.length;
    left[to] += value * toLeft;
    right[to] += value * toRight;
  }
}

/** Bring it to a loudness, and round off what would stick out. */
function level(ears: Ears, loud: number): Ears {
  const sum = ears.reduce((all, ear) => all + ear.reduce((s, x) => s + x * x, 0), 0);
  const by = loud / Math.sqrt(sum / (ears[0].length * 2) || 1);
  for (const ear of ears) for (let i = 0; i < ear.length; i++) ear[i] = Math.tanh(ear[i] * by * 1.25) * 0.8;
  return ears;
}

const both = (one: (ear: 0 | 1) => Float32Array<ArrayBuffer>): Ears => [one(0), one(1)];

const MAKERS: Record<Bed, (r: Random) => BedSound> = {
  /** A sheet of hiss with some body to it, and single drops close by. */
  rain(r) {
    const seconds = 12;
    const heavy = sway(r, seconds, [1, 2, 5]);
    const ears = both(() => {
      let [soft, low, body] = [0, 0, 0];
      const [bright, dull, deep] = [pass(3600), pass(620), pass(420)];
      return steady(seconds, RATE, (s) => {
        const noise = r() * 2 - 1;
        soft += (noise - soft) * bright;
        low += (soft - low) * dull;
        body += (noise - body) * deep;
        return ((soft - low) * 0.5 + body * 0.8) * (0.8 + 0.4 * heavy(s));
      });
    });
    for (let i = 0; i < seconds * 55; i++) ping(ears, { at: r() * seconds, side: r(), hz: note(r, 900, 4600), fades: between(r, 0.0015, 0.007), loud: 0.8 * r() ** 4 });
    return { rate: RATE, ears: level(ears, 0.038) };
  },

  /** Gusts: a band of noise that rises and brightens, and sinks again. */
  wind(r) {
    const seconds = 24;
    const gust = sway(r, seconds, [1, 2, 3, 7]);
    const flutter = sway(r, seconds, [31, 53, 77]);
    const ears = both((ear) => {
      let [low, band, high, whistle, rumble] = [0, 0, 0, 0, 0];
      const deep = pass(110);
      return steady(seconds, RATE, (s) => {
        // It reaches one ear a little before the other.
        const g = gust(s + seconds + ear * 0.35) * (0.85 + 0.15 * flutter(s));
        const noise = r() * 2 - 1;
        const f = (2 * Math.PI * (190 + 620 * g * g)) / RATE;
        low += f * band;
        band += f * (noise - low - 0.55 * band);
        const f2 = f * 2.3;
        high += f2 * whistle;
        whistle += f2 * (noise - high - 0.16 * whistle);
        rumble += (noise - rumble) * deep;
        return band * (0.12 + g * g) + whistle * 0.1 * g ** 4 + rumble * (0.3 + g);
      });
    });
    return { rate: RATE, ears: level(ears, 0.042) };
  },

  /** Three waves that swell, break and draw back over a low roar. */
  sea(r) {
    const seconds = 27;
    // It starts again in the lull between two of them.
    const waves = [[4.7, 1], [13.4, 0.75], [21.5, 0.9]];
    const wave = table(seconds, (s) => waves.reduce((sum, [breaks, high]) => {
      // Seconds since this one broke. It has been building up before that.
      const since = ((s - breaks + seconds + 4.5) % seconds) - 4.5;
      return sum + high * (since < 0 ? Math.max(0, 1 + since / 4.2) ** 2.4 : Math.exp(-since / 2.6));
    }, 0));
    const ears = both((ear) => {
      let [one, two, deep, bright, dull] = [0, 0, 0, 0, 0];
      const [roar, top, bottom] = [pass(130), pass(8000), pass(2600)];
      return steady(seconds, RATE, (s) => {
        const at = s + seconds + ear * 0.3;
        const [w, foam] = [wave(at), wave(at - 0.9)];
        const noise = r() * 2 - 1;
        const opens = Math.min(0.9, (2 * Math.PI * (230 + 2900 * w * w)) / RATE);
        one += (noise - one) * opens;
        two += (one - two) * opens;
        deep += (noise - deep) * roar;
        bright += (noise - bright) * top;
        dull += (bright - dull) * bottom;
        return two * (0.14 + w) + deep * 0.7 + (bright - dull) * 0.16 * foam * foam;
      });
    });
    return { rate: RATE, ears: level(ears, 0.042) };
  },

  /** Bubbles, each a note that slides up, over running water. */
  stream(r) {
    const seconds = 12;
    const runs = sway(r, seconds, [2, 3, 7]);
    const ears = both(() => {
      let [soft, low] = [0, 0];
      const [bright, dull] = [pass(1500), pass(260)];
      return steady(seconds, RATE, (s) => {
        soft += (r() * 2 - 1 - soft) * bright;
        low += (soft - low) * dull;
        return (soft - low) * (0.22 + 0.14 * runs(s));
      });
    });
    for (let i = 0; i < seconds * 85; i++) ping(ears, { at: r() * seconds, side: r(), hz: note(r, 330, 1900), fades: between(r, 0.006, 0.028), loud: 0.5 * r() ** 3, bend: between(r, 0.15, 0.7) });
    return { rate: RATE, ears: level(ears, 0.026) };
  },

  /** A low, fluttering roar, and crackles that come in bursts. */
  fire(r) {
    const seconds = 21;
    const flutter = sway(r, seconds, [11, 47, 83, 131]);
    const ears = both(() => {
      let [one, two, soft] = [0, 0, 0];
      const [deep, dull] = [pass(300), pass(2400)];
      return steady(seconds, RATE, (s) => {
        const noise = r() * 2 - 1;
        one += (noise - one) * deep;
        two += (one - two) * deep;
        soft += (noise - soft) * dull;
        return two * (0.25 + 0.5 * flutter(s)) + (noise - soft) * 0.006;
      });
    });
    for (let burst = 0; burst < seconds * 1.7; burst++) {
      const [at, side] = [r() * seconds, r()];
      const many = 1 + Math.floor(9 * r() ** 2);
      for (let i = 0; i < many; i++) ping(ears, { at: at + r() * 0.32, side, hz: note(r, 1200, 5200), fades: between(r, 0.0005, 0.0025), loud: 0.75 * r() ** 2.5 });
    }
    for (let i = 0; i < seconds * 0.5; i++) ping(ears, { at: r() * seconds, side: r(), hz: note(r, 260, 700), fades: between(r, 0.006, 0.013), loud: between(r, 0.08, 0.25) });
    return { rate: RATE, ears: level(ears, 0.038) };
  },

  /** Crickets: a few near ones, each with its own note and patience, before the shimmer of all the others. */
  night(r) {
    const seconds = 16;
    const ears = both(() => {
      let [low, band] = [0, 0];
      const f = (2 * Math.PI * 4500) / RATE;
      const trill = table(seconds, (s) => 0.6 + 0.4 * Math.sin((2 * Math.PI * 5 * s) / seconds));
      return steady(seconds, RATE, (s) => {
        low += f * band * 0.9;
        band += f * 0.9 * (r() * 2 - 1 - low - 0.12 * band);
        return band * 0.018 * trill(s);
      });
    });
    const crickets = [{ hz: 4150, waits: 0.95, pulses: 3, loud: 0.5, side: 0.22 }, { hz: 4620, waits: 0.62, pulses: 4, loud: 0.3, side: 0.8 }, { hz: 3880, waits: 1.45, pulses: 5, loud: 0.22, side: 0.55 }];
    const [beat, gap] = [Math.round(0.017 * RATE), Math.round(0.041 * RATE)];
    for (const { hz, waits, pulses, loud, side } of crickets) {
      for (let s = r() * waits; s < seconds - 0.4; s += waits * between(r, 0.82, 1.25)) {
        const as = loud * between(r, 0.6, 1);
        for (let p = 0; p < pulses; p++) {
          for (let i = 0; i < beat; i++) {
            const to = (Math.round(s * RATE) + p * gap + i) % ears[0].length;
            const value = as * Math.sin((Math.PI * i) / beat) ** 2 * Math.sin((2 * Math.PI * hz * i) / RATE);
            ears[0][to] += value * Math.sqrt(1 - side);
            ears[1][to] += value * Math.sqrt(side);
          }
        }
      }
    }
    return { rate: RATE, ears: level(ears, 0.012) };
  },

  /** Two rolls from far off, with a long while between them. */
  thunder(r) {
    const seconds = 53;
    const rolls = [2.5, 31].flatMap((from) => Array.from({ length: 6 }, (_, i) => ({
      from: from + i * between(r, 0.35, 0.9), rises: between(r, 0.04, 0.3), falls: between(r, 0.5, 1.5), high: i ? between(r, 0.2, 0.75) : 1
    })));
    const roll = table(seconds, (s) => rolls.reduce((sum, { from, rises, falls, high }) => (
      s < from ? sum : sum + high * Math.min(1, (s - from) / rises) * Math.exp(-(s - from) / falls)
    ), 0));
    const ears = both((ear) => {
      let [one, two] = [0, 0];
      return steady(seconds, LOW_RATE, (s) => {
        const loud = roll(s + seconds - ear * 0.06);
        const opens = pass(60 + 260 * Math.min(1, loud), LOW_RATE);
        one += (r() * 2 - 1 - one) * opens;
        two += (one - two) * opens;
        return two * loud;
      });
    });
    return { rate: LOW_RATE, ears: level(ears, 0.07) };
  }
};

export const makeBed = (bed: Bed): BedSound => MAKERS[bed](seeded(BEDS.indexOf(bed) * 7919 + 17));
