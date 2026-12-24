import { describe, expect, it } from 'vitest';
import { backingFor, cornersOf, feetOf, figureBox, groundedOnly, headMarks, isSeeThrough, middleIsClear, type Pixels } from './cutout';
import {
  besideSpot, clampView, cornerAt, DEFAULT_FLOOR, depthAt, eyesOf, figureHeight, NEAR_CAPTION, paceOf, PAN, playerSpot, rowAt, safeFloor,
  seatPeople, slideAt, spotAt, SPOTS_MAX, viewOf, viewSize, walkSeconds
} from './floor';
import { isIndoors, PLAIN_DAY, readSky, skyLook, skySources } from './sky';
import { heightOf } from './stature';

const WIDE = 21 / 9;

describe('sizes on the floor', () => {
  it('puts the eyes of someone as tall as the viewer on the horizon, wherever they stand', () => {
    const metres = 1.7;
    for (const depth of [0, 0.5, 1]) {
      const row = rowAt(depth, DEFAULT_FLOOR);
      const eyes = figureHeight(row, DEFAULT_FLOOR, metres, eyesOf(metres)) * 0.935;
      expect(row - eyes).toBeCloseTo(DEFAULT_FLOOR.horizon, 5);
    }
  });

  it('makes people further back smaller, but never tiny', () => {
    const near = figureHeight(rowAt(0, DEFAULT_FLOOR), DEFAULT_FLOOR, 1.7);
    const far = figureHeight(rowAt(1, DEFAULT_FLOOR), DEFAULT_FLOOR, 1.7);
    expect(far).toBeLessThan(near);
    expect(far / near).toBeGreaterThan(0.6);
  });

  it('looks from the player\'s own height: others stand taller to someone short', () => {
    const row = rowAt(0, DEFAULT_FLOOR);
    const toShort = figureHeight(row, DEFAULT_FLOOR, 1.8, eyesOf(1.5));
    const toTall = figureHeight(row, DEFAULT_FLOOR, 1.8, eyesOf(1.95));
    expect(toShort).toBeGreaterThan(toTall * 1.2);
    expect(row - toShort).toBeLessThan(DEFAULT_FLOOR.horizon);
    expect(eyesOf(undefined)).toBeCloseTo(1.6);
  });

  it('turns a tap on the ground back into a depth', () => {
    for (const depth of [0, 0.3, 1]) expect(depthAt(rowAt(depth, DEFAULT_FLOOR), DEFAULT_FLOOR)).toBeCloseTo(depth, 5);
    expect(depthAt(0.1, DEFAULT_FLOOR)).toBe(1);
    expect(depthAt(1, DEFAULT_FLOOR)).toBe(0);
  });

  it('stands everyone further up when a caption lies over the bottom', () => {
    const plain = safeFloor(null);
    const captioned = safeFloor({ near: NEAR_CAPTION });
    expect(rowAt(0, captioned)).toBeCloseTo(NEAR_CAPTION);
    expect(rowAt(1, captioned)).toBeLessThan(rowAt(0, captioned));
    expect(figureHeight(rowAt(0, captioned), captioned, 1.7)).toBeLessThan(figureHeight(rowAt(0, plain), plain, 1.7));
    for (const depth of [0, 0.5, 1]) expect(depthAt(rowAt(depth, captioned), captioned)).toBeCloseTo(depth, 5);
    expect(safeFloor({ from: 5, near: NEAR_CAPTION }).from).toBeLessThan(NEAR_CAPTION);
  });

  it('repairs a floor that cannot be stood on', () => {
    expect(safeFloor(null)).toEqual(DEFAULT_FLOOR);
    expect(safeFloor({ horizon: Number.NaN, from: 5 }).from).toBeLessThan(0.95);
    const upsideDown = safeFloor({ horizon: 0.6, from: 0.2 });
    expect(upsideDown.from).toBeGreaterThan(upsideDown.horizon);
  });
});

describe('the view', () => {
  it('never shows past the picture\'s edge, even on the ground that slides furthest', () => {
    for (const aspect of [0.5, 0.95, 16 / 9, 21 / 9, 3]) {
      for (const x of [-5, 0, 1, 9]) {
        const v = clampView({ x, y: 0.5, zoom: 1 }, aspect, WIDE);
        const { w, h } = viewSize(v.zoom, aspect, WIDE);
        expect(v.y - h / 2).toBeGreaterThanOrEqual(-1e-9);
        expect(v.y + h / 2).toBeLessThanOrEqual(1 + 1e-9);
        const slide = (v.x - WIDE / 2) * PAN;
        expect(v.x + w / 2 + slide).toBeLessThanOrEqual(WIDE + 1e-6);
        expect(v.x - w / 2 + slide).toBeGreaterThanOrEqual(-1e-6);
      }
    }
  });

  it('keeps people on the ground as the view moves, and the background still', () => {
    expect(slideAt(DEFAULT_FLOOR.from - 0.1, 2, WIDE, DEFAULT_FLOOR)).toBeCloseTo(0);
    expect(slideAt(0.95, 2, WIDE, DEFAULT_FLOOR)).toBeLessThan(slideAt(0.8, 2, WIDE, DEFAULT_FLOOR));
  });

  it('takes both people in and keeps their heads in frame when it leans in', () => {
    const people = [playerSpot(WIDE), spotAt(0, WIDE)].map((s) => {
      const row = rowAt(s.depth, DEFAULT_FLOOR);
      return { x: s.x, row, height: figureHeight(row, DEFAULT_FLOOR, 1.75) };
    });
    for (const aspect of [0.9, 16 / 9]) {
      const wide = viewOf(people, aspect, WIDE);
      const close = viewOf(people, aspect, WIDE, { close: true });
      expect(close.zoom).toBeGreaterThanOrEqual(wide.zoom);
      const { w, h } = viewSize(close.zoom, aspect, WIDE);
      for (const p of people) {
        expect(p.row - p.height).toBeGreaterThan(close.y - h / 2);
        expect(p.x).toBeGreaterThan(close.x - w / 2);
        expect(p.x).toBeLessThan(close.x + w / 2);
      }
    }
  });
});

describe('talking', () => {
  const two = [{ x: 1, row: 0.9, height: 0.52 }, { x: 1.3, row: 0.88, height: 0.48 }];
  const headAt = (v: { y: number; zoom: number }, aspect: number) => {
    const { h } = viewSize(v.zoom, aspect, WIDE);
    return (0.9 - 0.52 - (v.y - h / 2)) / h;
  };

  it('leaves the room asked for over their heads, for what lies there', () => {
    for (const aspect of [1, 1.5, 2.4]) {
      const plain = viewOf(two, aspect, WIDE, { close: true });
      const roomy = viewOf(two, aspect, WIDE, { close: true, above: 0.32 });
      expect(roomy.zoom).toBe(plain.zoom);
      expect(headAt(roomy, aspect)).toBeCloseTo(0.32, 2);
      expect(headAt(plain, aspect)).toBeLessThan(0.32);
    }
  });
});

describe('what stands closest to us', () => {
  const crate = { w: 0.385, h: 0.25 };
  const ends = (aspect: number) => {
    const { w } = viewSize(1, aspect, WIDE);
    const at = (x: number) => ({ x: clampView({ x, y: 0.5, zoom: 1 }, aspect, WIDE).x, w });
    return { left: at(-9), middle: at(WIDE / 2), right: at(9) };
  };
  /** How much of it shows inside the view, from its outer edge in. */
  const shown = (side: 1 | -1, view: { x: number; w: number }) => {
    const { scale, edge } = cornerAt(side, crate, view, WIDE);
    const inner = edge - side * crate.w * scale;
    const viewEdge = view.x + side * (view.w / 2);
    return { width: (viewEdge - inner) * side, cut: (edge - viewEdge) * side, full: crate.w * scale };
  };

  it('is all there at its own end of the place, and gone by the middle', () => {
    for (const aspect of [0.9, 1.5, 16 / 9]) {
      const { left, middle, right } = ends(aspect);
      expect(shown(-1, left).width).toBeGreaterThan(shown(-1, left).full * 0.9);
      expect(shown(1, right).width).toBeGreaterThan(shown(1, right).full * 0.9);
      expect(shown(-1, middle).width).toBeLessThanOrEqual(0.001);
      expect(shown(1, middle).width).toBeLessThanOrEqual(0.001);
    }
  });

  it('never shows the side where its picture was cut off, and never fills a small screen', () => {
    for (const aspect of [0.5, 0.9, 16 / 9, 21 / 9, 3]) {
      const { left, middle, right } = ends(aspect);
      for (const view of [left, middle, right]) for (const side of [-1, 1] as const) expect(shown(side, view).cut).toBeGreaterThan(0);
      expect(shown(-1, left).full).toBeLessThanOrEqual(left.w * 0.3 + 1e-9);
    }
    expect(shown(-1, ends(3).middle).width).toBeGreaterThan(0.3);
  });
});

describe('spots', () => {
  it('keeps everyone where they were when someone leaves or arrives', () => {
    const first = seatPeople(['ada', 'bran', 'cole'], new Map());
    const without = seatPeople(['ada', 'cole'], first);
    expect(without.get('cole')).toBe(first.get('cole'));
    const back = seatPeople(['ada', 'cole', 'dina'], without);
    expect(back.get('ada')).toBe(first.get('ada'));
    expect(back.get('dina')).toBe(first.get('bran'));
  });

  it('gives nobody the same spot, and stops when the floor is full', () => {
    const many = Array.from({ length: SPOTS_MAX + 3 }, (_, i) => `p${i}`);
    const seats = seatPeople(many, new Map([['p1', 0], ['p2', 0], ['p3', 99]]));
    expect(seats.size).toBe(SPOTS_MAX);
    expect(new Set(seats.values()).size).toBe(SPOTS_MAX);
  });

  it('stands beside someone, on the side you came from, and stays on the picture', () => {
    const who = spotAt(0, WIDE);
    expect(besideSpot(who, { x: 0.3, depth: 0 }, 0.5, WIDE).x).toBeLessThan(who.x);
    expect(besideSpot(who, { x: 2.2, depth: 0 }, 0.5, WIDE).x).toBeGreaterThan(who.x);
    const edge = besideSpot({ x: 0.14, depth: 0 }, { x: 0.12, depth: 0 }, 0.5, WIDE);
    expect(edge.x).toBeGreaterThan(0.14);
  });

  it('goes round to the other side when someone is standing there', () => {
    const who = { x: 1.2, depth: 0.4 };
    const from = { x: 0.4, depth: 0 };
    const near = besideSpot(who, from, 0.5, WIDE);
    expect(besideSpot(who, from, 0.5, WIDE, [near]).x).toBeGreaterThan(who.x);
    expect(besideSpot(who, from, 0.5, WIDE, [{ ...near, depth: 1 }])).toEqual(near);
    const far = besideSpot(who, { x: 2, depth: 0 }, 0.5, WIDE);
    expect(besideSpot(who, from, 0.5, WIDE, [near, far])).toEqual(near);
  });

  it('takes longer to walk further, within reason', () => {
    const here = { x: 0.4, depth: 0 };
    expect(walkSeconds(here, { x: 1.9, depth: 0 }, 0.5)).toBeGreaterThan(walkSeconds(here, { x: 0.8, depth: 0 }, 0.5));
    expect(walkSeconds(here, here, 0.5)).toBeGreaterThan(0);
    expect(walkSeconds(here, { x: 50, depth: 0 }, 0.5)).toBeLessThanOrEqual(6);
  });

  it('reads how fast someone walks in a clip from how their feet part and meet', () => {
    // Feet between 0.15 (one shoe) and 0.6 apart, once a step.
    const clip = (steps: number, wobble = 0) => Array.from({ length: 36 }, (_, i) =>
      0.15 + 0.45 * Math.abs(Math.sin((Math.PI * steps * i) / 36)) + wobble * Math.sin(i * 2.7));
    expect(paceOf(clip(4), 4)!).toBeGreaterThan(0.33);
    expect(paceOf(clip(4), 4)!).toBeLessThan(0.48);
    expect(paceOf(clip(8), 4)! / paceOf(clip(4), 4)!).toBeCloseTo(2, 0);
    expect(paceOf(clip(4, 0.02), 4)!).toBeCloseTo(paceOf(clip(4), 4)!, 1);
    expect(paceOf(Array.from({ length: 36 }, () => 0.3), 4)).toBeNull();
    expect(paceOf([], 4)).toBeNull();
  });
});

describe('height from the card', () => {
  const card = (appearance: string, age = '30', body = '') => ({ age, appearance, looks: body ? { body } : undefined });

  it('reads a measure however it is written', () => {
    expect(heightOf(card('1.82 m, broad'))).toBeCloseTo(1.82);
    expect(heightOf(card('about 165 cm'))).toBeCloseTo(1.65);
    expect(heightOf(card('He is 6\'2" and stooped'))).toBeCloseTo(1.88, 2);
    expect(heightOf(card('5’4, freckled'))).toBeCloseTo(1.63, 2);
    expect(heightOf(card('six foot two in his socks'))).toBeCloseTo(1.88, 2);
    expect(heightOf(card('five feet tall'))).toBeCloseTo(1.52, 2);
  });

  it('reads tall and short about the person, not their coat', () => {
    expect(heightOf(card('Tall, silver streak in black hair'))).toBeGreaterThan(1.75);
    expect(heightOf(card('Grey eyes', '40', 'Petite and quick'))).toBeLessThan(1.65);
    expect(heightOf(card('short dark hair and tall boots'))).toBeCloseTo(1.7);
    expect(heightOf(card('a short temper'))).toBeCloseTo(1.7);
    expect(heightOf(card(''))).toBeCloseTo(1.7);
  });

  it('keeps children child-sized', () => {
    expect(heightOf(card('freckles', '8'))).toBeCloseTo(1.28);
    expect(heightOf(card('tall for her age', '8'))).toBeLessThan(1.4);
    expect(heightOf(card('gap-toothed', 'aged 3'))).toBeLessThan(1);
    expect(heightOf(card('', '17'))).toBeCloseTo(1.7);
  });
});

describe('time and weather from the story', () => {
  /** What the story says, newest first, with no clock. */
  const skyOf = (...texts: string[]) => readSky(texts.map((text) => ({ text })));

  it('reads the newest words that say', () => {
    expect(skyOf('Low evening light, a fine drizzle.')).toEqual({ light: 'dusk', weather: 'rain' });
    expect(skyOf('The kettle ticks.', 'Moonlight on the water, mist rising.')).toEqual({ light: 'night', weather: 'fog' });
    expect(skyOf('Bright morning.', 'Midnight, and snow.')).toEqual({ light: 'day', weather: 'snow' });
    expect(skyOf('', 'She shrugs.')).toEqual(PLAIN_DAY);
  });

  it('is not fooled by talk of other times', () => {
    expect(skyOf('Afternoon sun. He never came home last night.').light).toBe('day');
    expect(skyOf('Noon. "Come tonight," she says.').light).toBe('day');
    expect(skyOf('She sets the lamp on the nightstand.').light).toBe('day');
    expect(skyOf('The morning after the storm, clear skies.').weather).toBe('clear');
  });

  it('knows when the rain has stopped', () => {
    expect(skyOf('The rain has stopped and the gutters drip.', 'Rain all day.').weather).toBe('clear');
    expect(skyOf('Clear skies all day, then rain.').weather).toBe('rain');
  });

  it('goes by the story\'s clock, unless the last hour said otherwise and it could be so', () => {
    const at = (clock: number) => ({ day: 3, clock });
    const light = (clock: number, text = '', told = clock) => readSky([{ text, at: at(told) }], at(clock)).light;
    expect([2, 6, 12, 19, 22].map((h) => light(h * 60))).toEqual(['night', 'dawn', 'day', 'dusk', 'night']);
    // A winter afternoon is dark, and a summer evening is not.
    expect(light(17 * 60, 'Night has fallen on the harbour.')).toBe('night');
    expect(light(20 * 60 + 45, 'Sunlight still on the water.')).toBe('day');
    // Not at that hour, and not any more.
    expect(light(23 * 60, 'The sunlight in her voice.')).toBe('night');
    expect(light(19 * 60, 'Bright afternoon.', 14 * 60)).toBe('dusk');
    expect(readSky([{ text: 'A sunny morning, and rain on the way.' }], at(22 * 60))).toEqual({ light: 'night', weather: 'rain' });
  });

  it('believes the app\'s note over older lines, and newer lines over the note', () => {
    const turns = [{ text: 'A bright morning.' }, { text: 'She pours the tea.' }, { text: 'Night falls over the harbour.' }];
    const noted = turns[0].text.length + turns[1].text.length;
    expect(skySources(turns, 'Late afternoon, light rain.', noted).map((l) => l.text)).toEqual([turns[2].text, 'Late afternoon, light rain.', turns[1].text, turns[0].text]);
    expect(readSky(skySources(turns, 'Late afternoon, light rain.', noted))).toEqual({ light: 'night', weather: 'rain' });
    expect(readSky(skySources(turns, 'Late afternoon, light rain.', 999))).toEqual({ light: 'day', weather: 'rain' });
    expect(readSky(skySources(turns.slice(0, 2), ' ', 0)).light).toBe('day');
  });

  it('knows a roof when it reads one', () => {
    const place = (name: string, summary = '') => ({ name, summary, tagline: '', features: '' });
    expect(isIndoors(place('Harbour Office'))).toBe(true);
    expect(isIndoors(place('The Long Room'))).toBe(true);
    expect(isIndoors(place('Station Road'))).toBe(false);
    expect(isIndoors(place('Kitchen Garden'))).toBe(false);
    expect(isIndoors(place('Saltmere', 'A fishing town on a cold shore.'))).toBe(false);
    expect(isIndoors(place('The Anchor', 'A low-beamed pub by the quay.'))).toBe(true);
    expect(isIndoors(null)).toBe(false);
  });

  it('keeps rain and snow outside, and uses the night picture when there is one', () => {
    const wet = { light: 'night', weather: 'rain' } as const;
    expect(skyLook(wet, { indoors: true, hasNight: true })).toMatchObject({ rain: 0, snow: 0, fog: 0, night: 1 });
    expect(skyLook(wet, { indoors: false, hasNight: true }).rain).toBeGreaterThan(0);
    const dayOnly = skyLook({ light: 'night', weather: 'clear' }, { indoors: false, hasNight: false });
    expect(dayOnly.night).toBe(0);
    expect(dayOnly.exposure).toBeLessThan(0.5);
    expect(skyLook(PLAIN_DAY, { indoors: false, hasNight: true })).toMatchObject({ night: 0, exposure: 1, saturation: 1, tint: [1, 1, 1] });
  });
});

/** A picture with a person-shaped block in it. */
function picture(width: number, height: number, paint: (x: number, y: number) => [number, number, number, number]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(paint(x, y), (y * width + x) * 4);
  return { data, width, height };
}
const NONE: [number, number, number, number] = [0, 0, 0, 0];

describe('cut-out pictures', () => {
  const person = picture(60, 100, (x, y) => {
    if (x === 2 && y === 3) return [255, 255, 255, 255]; // a stray speck
    if (y >= 10 && y < 95 && x >= 20 && x < 40) return y >= 90 && x >= 28 && x < 32 ? NONE : [120, 90, 70, 255];
    return NONE;
  });

  it('finds the person and their feet, not a speck', () => {
    const box = figureBox(person)!;
    expect(box).toEqual({ x: 20, y: 10, w: 20, h: 85 });
    const feet = feetOf(person, box);
    expect(feet.x).toBeCloseTo(0.5, 1);
    expect(feet.w).toBeCloseTo(1, 1);
    expect(figureBox(picture(10, 10, () => NONE))).toBeNull();
  });

  it('finds each shoe on its own, and that the back one stands higher up', () => {
    // Legs down the middle, the left shoe at the very bottom and the right one a little above it.
    const striding = picture(60, 200, (x, y) => {
      if (y < 170) return x >= 20 && x < 40 ? [90, 90, 90, 255] : NONE;
      if (x >= 10 && x < 26) return [30, 30, 30, 255];
      return x >= 34 && x < 50 && y < 190 ? [30, 30, 30, 255] : NONE;
    });
    const { soles } = feetOf(striding, figureBox(striding)!);
    expect(soles).toHaveLength(2);
    expect(soles[0].x).toBeCloseTo(0.2, 1);
    expect(soles[0].up).toBe(0);
    expect(soles[1].x).toBeCloseTo(0.8, 1);
    expect(soles[1].up).toBeCloseTo(0.05, 2);
  });

  it('parts two shoes that overlap where the outline steps', () => {
    const crossed = picture(60, 200, (x, y) => (x >= 10 && x < 50 && y < (x < 30 ? 200 : 192) ? [30, 30, 30, 255] : NONE));
    const { soles } = feetOf(crossed, figureBox(crossed)!);
    expect(soles.map((s) => Math.round(s.up * 200))).toEqual([0, 8]);
  });

  it('finds the same head in every picture of someone, however much of them it shows', () => {
    /** Someone with their head at `x`, `size` pixels from crown to chin, a stray lock above it, and long hair on one side. */
    const someone = (width: number, height: number, x: number, crown: number, size: number) => picture(width, height, (px, py) => {
      const down = (py + 0.5 - crown) / size;
      const across = Math.abs(px + 0.5 - x) / size;
      const lock = down > -0.2 && down < 0 && across < 0.03;
      const head = ((down - 0.5) / 0.5) ** 2 + (across / 0.38) ** 2 < 1;
      const neck = down > 0.8 && down < 1.4 && across < 0.2;
      const body = down >= 1.4 && across < 1.1;
      return lock || head || neck || body ? [120, 90, 70, 255] : NONE;
    });
    const standing = headMarks(someone(160, 440, 70, 6, 56), 0.32)!;
    expect(standing.x * 160).toBeCloseTo(70, 0);
    expect(standing.shoulders * 440).toBeCloseTo(6 + 1.4 * 56, -1);
    const face = headMarks(someone(300, 320, 150, 20, 100))!;
    expect(face.x * 300).toBeCloseTo(150, 0);
    // From crown to shoulders is as many heads in both, so one can be laid over the other.
    const heads = [((standing.shoulders - standing.top) * 440) / 56, ((face.shoulders - face.top) * 320) / 100];
    expect(heads[0] / heads[1]).toBeCloseTo(1, 1);
    expect(headMarks(picture(40, 40, () => NONE))).toBeNull();
    expect(headMarks(picture(40, 40, () => [90, 90, 90, 255]))).toBeNull();
  });

  it('keeps only what stands at the bottom edge for the layer in front', () => {
    // A crate in the left corner, a post in the right one, and houses redrawn behind them.
    const drawn = picture(100, 50, (x, y) => {
      if (y >= 38 && (x < 16 || x >= 90)) return [120, 90, 60, 255];
      return y >= 12 && y < 34 ? [150, 70, 50, 255] : NONE;
    });
    expect(isSeeThrough(drawn)).toBe(false);
    const front = groundedOnly(drawn);
    expect(isSeeThrough(front)).toBe(true);
    expect(front.data[(45 * 100 + 5) * 4 + 3]).toBe(255);
    expect(front.data[(20 * 100 + 50) * 4 + 3]).toBe(0);
    expect(middleIsClear(front)).toBe(true);
    expect(cornersOf(front)).toEqual({ left: { w: 0.16, h: 0.24 }, right: { w: 0.1, h: 0.24 } });
    expect(cornersOf(picture(20, 20, () => NONE))).toEqual({ left: null, right: null });
    expect(middleIsClear(picture(100, 50, (x, y) => (y > 25 && x > 30 && x < 70 ? [120, 90, 60, 255] : NONE)))).toBe(false);
  });

  it('tells a real cut-out from an ordinary picture', () => {
    expect(isSeeThrough(person)).toBe(true);
    expect(isSeeThrough(picture(60, 100, () => [200, 200, 200, 255]))).toBe(false);
    expect(isSeeThrough(picture(60, 100, () => NONE))).toBe(false);
  });

  it('picks a backing colour the clothes do not share', () => {
    const wearing = (r: number, g: number, b: number) => picture(40, 40, () => [r, g, b, 255]);
    expect(backingFor(wearing(40, 50, 80)).name).toBe('green');
    expect(backingFor(wearing(30, 150, 60)).name).not.toBe('green');
    expect(backingFor(wearing(200, 40, 40)).name).toBe('green');
  });
});
