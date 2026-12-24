import { describe, expect, it } from 'vitest';
import { clampView, DEFAULT_FLOOR, eyesOf, figureHeight, NEAR_CAPTION, PAN, nearness, rowAt, safeFloor, slideAt, spotAt, viewSize, type Floor } from './floor';
import { blurAt, clampShot, faceShot, Glide, headFills, headFor, STANDING_BACK, stepped, unstepped, wallScale, type Shot, type Step } from './stepUp';

const WIDE = 21 / 9;
const ASPECTS = [0.9, 1.34, 16 / 9, 21 / 9, 3];
const FLOORS: Floor[] = [DEFAULT_FLOOR, safeFloor({ near: NEAR_CAPTION }), safeFloor({ horizon: 0.3, from: 0.5 }), safeFloor({ horizon: 0.55, from: 0.8 })];

/** The spot in the place's own picture that shows here, the way the scene draws it. */
const pictured = (p: { x: number; row: number }, { view, step }: Shot, floor: Floor) => {
  const at = unstepped(p, step, floor);
  return { x: at.x + (view.x - WIDE / 2) * PAN * nearness(at.row, floor), row: at.row };
};
const someone = (spot: number, metres: number, floor: Floor) => ({ x: spotAt(spot, WIDE).x, row: rowAt(spotAt(spot, WIDE).depth, floor), metres, head: headFor(metres) });
const look = (spot: number, metres: number, o: Partial<Parameters<typeof faceShot>[1]> = {}) => {
  const floor = o.floor ?? DEFAULT_FLOOR;
  return faceShot(someone(spot, metres, floor), { eyes: eyesOf(1.7), floor, aspect: 16 / 9, width: WIDE, share: 0.42, cover: { top: 0, bottom: 0 }, ...o });
};
/** Where on the screen, 0 to 1 both ways, their eyes and the ends of their head are. */
const headOn = (spot: number, metres: number, shot: Shot, o: { floor?: Floor; aspect?: number; eyes?: number } = {}) => {
  const { floor = DEFAULT_FLOOR, aspect = 16 / 9, eyes = eyesOf(1.7) } = o;
  const who = someone(spot, metres, floor);
  const at = stepped({ x: who.x + slideAt(who.row, shot.view.x, WIDE, floor), row: who.row }, shot.step, floor);
  const tall = figureHeight(who.row, floor, metres, eyes) * at.scale;
  const { w, h } = viewSize(shot.view.zoom, aspect, WIDE);
  const down = (row: number) => (row - shot.view.y) / h + 0.5;
  return {
    x: (at.x - shot.view.x) / w + 0.5, crown: down(at.row - tall), eyes: down(at.row - tall * who.head.eyes), chin: down(at.row - tall * (1 - who.head.size))
  };
};

describe('stepping up to someone', () => {
  it('leaves everything where it was without a step', () => {
    for (const row of [0.05, 0.42, 0.6, 0.7, 0.95]) {
      const at = unstepped({ x: 1.9, row }, STANDING_BACK, DEFAULT_FLOOR);
      expect(at.x).toBeCloseTo(1.9);
      expect(at.row).toBeCloseTo(row);
    }
    expect(stepped({ x: 1.9, row: 0.8 }, STANDING_BACK, DEFAULT_FLOOR)).toMatchObject({ x: expect.closeTo(1.9), row: expect.closeTo(0.8), scale: expect.closeTo(1) });
    for (const aspect of ASPECTS) {
      for (const x of [-3, 0.4, 1, 2.2, 9]) {
        const view = { x, y: 0.7, zoom: 1.3 };
        const [now, before] = [clampShot({ view, step: STANDING_BACK }, DEFAULT_FLOOR, aspect, WIDE), clampView(view, aspect, WIDE)];
        expect(now.x).toBeCloseTo(before.x);
        expect(now.y).toBeCloseTo(before.y);
      }
    }
  });

  it('makes whoever is near grow far more than the wall behind them, and slides the others aside', () => {
    const step: Step = { x: 1.3, by: 1.4, rise: 0 };
    const [front, back] = [rowAt(0, DEFAULT_FLOOR), rowAt(1, DEFAULT_FLOOR)];
    const met = stepped({ x: 1.3, row: front }, step, DEFAULT_FLOOR);
    const other = stepped({ x: 1.6, row: back }, step, DEFAULT_FLOOR);
    expect(met.x).toBeCloseTo(1.3);
    expect(met.scale).toBeGreaterThan(3.5);
    expect(other.scale).toBeLessThan(met.scale * 0.7);
    expect(other.x).toBeGreaterThan(1.3 + 0.3 * 1.9);
    expect(wallScale(step, DEFAULT_FLOOR)).toBeLessThan(1.5);
    // The one we walked past is behind us.
    expect(stepped({ x: 1.2, row: front }, { ...step, by: 2.2 }, DEFAULT_FLOOR).away).toBeLessThan(0);
  });

  it('can be undone: what is drawn on the ground is what was there', () => {
    const step: Step = { x: 0.8, by: 1.1, rise: 0.12 };
    for (const at of [{ x: 0.3, row: 0.66 }, { x: 1.4, row: 0.75 }, { x: 0.8, row: 0.9 }]) {
      const back = unstepped(stepped(at, step, DEFAULT_FLOOR), step, DEFAULT_FLOOR);
      expect(back.x).toBeCloseTo(at.x);
      expect(back.row).toBeCloseTo(at.row);
    }
  });

  it('has no seam where the ground meets the wall', () => {
    for (const rise of [-0.2, 0, 0.15]) {
      const step: Step = { x: 1, by: 1.3, rise };
      const seam = stepped({ x: 1.5, row: DEFAULT_FLOOR.from }, step, DEFAULT_FLOOR);
      const [above, below] = [-1e-5, 1e-5].map((d) => unstepped({ x: seam.x, row: seam.row + d }, step, DEFAULT_FLOOR));
      expect(above.row).toBeCloseTo(DEFAULT_FLOOR.from, 3);
      expect(below.row).toBeCloseTo(DEFAULT_FLOOR.from, 3);
      expect(above.x).toBeCloseTo(below.x, 3);
    }
  });
});

describe('looking someone in the face', () => {
  it('fills the same share of any screen with their head, eyes above the middle, whoever they are', () => {
    for (const floor of FLOORS) {
      for (const metres of [1.15, 1.6, 1.95]) {
        const at = headOn(0, metres, look(0, metres, { floor }), { floor });
        expect(at.chin - at.crown).toBeCloseTo(0.42, 1);
        expect(at.eyes).toBeGreaterThan(0.34);
        expect(at.eyes).toBeLessThan(0.48);
        expect(at.x).toBeCloseTo(0.5, 2);
      }
    }
  });

  it('keeps their face clear of what lies over the screen', () => {
    for (const cover of [{ top: 0, bottom: 0.35 }, { top: 0.15, bottom: 0.1 }, { top: 0.15, bottom: 0.4 }]) {
      const at = headOn(0, 1.7, look(0, 1.7, { cover }));
      expect(at.crown).toBeGreaterThan(cover.top);
      expect(at.chin).toBeLessThan(1 - cover.bottom);
    }
  });

  it('never shows past the picture’s edge, wherever they stand and whatever the screen', () => {
    for (const floor of FLOORS) {
      for (const aspect of ASPECTS) {
        for (const spot of [0, 1, 2, 3, 4, 5, 6, 7]) {
          for (const metres of [1, 1.7, 2]) {
            const shot = look(spot, metres, { floor, aspect, cover: { top: 0.1, bottom: 0.35 } });
            // Halfway there the view is held to the picture too.
            for (const part of [0.3, 0.7, 1]) {
              const step = { ...shot.step, by: shot.step.by * part, rise: shot.step.rise * part };
              const view = clampShot({ view: shot.view, step }, floor, aspect, WIDE);
              const { w, h } = viewSize(view.zoom, aspect, WIDE);
              for (const [sx, sy] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5], [-0.5, 0], [0.5, 0], [-0.5, 0.25], [0.5, 0.25]]) {
                const at = pictured({ x: view.x + sx * w, row: view.y + sy * h }, { view, step }, floor);
                expect(at.x).toBeGreaterThanOrEqual(-1e-6);
                expect(at.x).toBeLessThanOrEqual(WIDE + 1e-6);
                expect(at.row).toBeGreaterThanOrEqual(-1e-6);
                expect(at.row).toBeLessThanOrEqual(1 + 1e-6);
              }
            }
          }
        }
      }
    }
  });

  it('stays in view of someone at the far side of the place, on a wide screen too', () => {
    for (const aspect of ASPECTS) {
      for (const spot of [3, 4]) {
        const at = headOn(spot, 1.7, look(spot, 1.7, { aspect }), { aspect });
        expect(at.x).toBeGreaterThan(0.12);
        expect(at.x).toBeLessThan(0.88);
      }
    }
  });

  it('bends down to a child and looks up a little at someone tall', () => {
    const [child, tall] = [look(0, 1.1).step.rise, look(0, 2).step.rise];
    expect(child).toBeLessThan(-0.15);
    expect(tall).toBeGreaterThan(0.08);
    expect(tall).toBeLessThan((2 * headFor(2).eyes) / eyesOf(1.7) - 1);
  });

  it('is out of focus behind them, and sharp where they are', () => {
    const { step } = look(0, 1.7);
    const away = stepped({ x: 0, row: rowAt(0.1, DEFAULT_FLOOR) }, step, DEFAULT_FLOOR).away;
    expect(blurAt(away, away, step, DEFAULT_FLOOR)).toBeCloseTo(0);
    expect(blurAt(away * 2, away, step, DEFAULT_FLOOR)).toBeGreaterThan(0.4);
    expect(blurAt(99, away, step, DEFAULT_FLOOR)).toBeGreaterThan(1);
  });

  it('comes closer rather than show where a picture ends, and stays back from one with few pixels', () => {
    const cover = { top: 0, bottom: 0.3 };
    const usual = headFills({ cover, shows: 3.6, pixels: 480, screen: 600 });
    expect(headFills({ cover, shows: 2.1, pixels: 480, screen: 600 })).toBeGreaterThan(usual);
    expect(headFills({ cover, pixels: 100, screen: 600 })).toBeLessThan(0.32);
    // A head is half above the eyes, and the picture goes on for as many heads as it shows.
    const at = headOn(0, 1.7, look(0, 1.7, { cover, share: headFills({ cover, shows: 2.1, pixels: 480, screen: 600 }) }));
    expect(at.crown + 2.1 * (at.chin - at.crown)).toBeGreaterThan(0.98);
  });

  it('keeps a head as big on the screen when words lie over their chest, and clear of the words', () => {
    const size = (bottom: number, top = 0) => {
      const cover = { top, bottom };
      return headOn(0, 1.7, look(0, 1.7, { cover, share: headFills({ cover, shows: 3.3, pixels: 480, screen: 600 }) }));
    };
    const tall = (at: ReturnType<typeof size>) => at.chin - at.crown;
    expect(tall(size(0))).toBeCloseTo(0.42);
    expect(tall(size(0.2))).toBeCloseTo(0.42);
    for (const [bottom, top] of [[0.2, 0], [0.3, 0], [0.4, 0.16], [0.5, 0.16], [0.6, 0]] as const) {
      const at = size(bottom, top);
      expect(at.crown).toBeGreaterThan(top);
      expect(at.chin).toBeLessThan(1 - bottom);
      expect(tall(at)).toBeGreaterThan(0.17);
    }
  });

  it('sets off gently, arrives, and never goes past', () => {
    const glide = new Glide(0);
    const seen = Array.from({ length: 90 }, () => { glide.go(1, 1 / 60, 5); return glide.at; });
    expect(seen[0]).toBeLessThan(0.01);
    expect(seen[29]).toBeGreaterThan(0.6);
    expect(seen[89]).toBeGreaterThan(0.99);
    expect(Math.max(...seen)).toBeLessThanOrEqual(1);
    // As far in one long step as in many short ones.
    const slow = new Glide(0);
    slow.go(1, 0.5, 5);
    expect(slow.at).toBeCloseTo(seen[29], 5);
  });

  it('knows a child’s head is bigger for their size', () => {
    expect(headFor(1.7).size).toBeCloseTo(0.1325, 3);
    expect(headFor(1).size).toBeGreaterThan(headFor(1.7).size * 1.3);
    expect(headFor(1.7).eyes).toBeCloseTo(0.934, 2);
  });
});
