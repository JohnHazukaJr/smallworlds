import { describe, expect, it } from 'vitest';
import { bubbleAt, type Body } from './bubble';

const BOX = { w: 1200, h: 660 };
const SIZE = { w: 340, h: 120 };
const someone = (x: number, top: number, bottom = 620): Body => ({ x, top, bottom, width: (bottom - top) * 0.4 });
const covers = (p: { left: number; top: number }, b: Body) => {
  const head = (b.bottom - b.top) * 0.15;
  return p.left < b.x + 10 && p.left + SIZE.w > b.x - 10 && p.top < b.top + head && p.top + SIZE.h > b.top;
};

describe('where a line goes', () => {
  it('goes above their head when there is room, with the pointer over them', () => {
    const who = someone(600, 260);
    const p = bubbleAt(who, [], SIZE, BOX);
    expect(p.side).toBe('above');
    expect(p.top + SIZE.h).toBeLessThan(who.top);
    expect(p.left + p.pointer).toBeCloseTo(600);
  });

  it('goes beside them when their head is near the top, away from whoever they talk to', () => {
    const who = someone(700, 70);
    const you = someone(480, 80);
    const p = bubbleAt(who, [you], SIZE, BOX);
    expect(p.side).toBe('right');
    expect(covers(p, who) || covers(p, you)).toBe(false);
    expect(bubbleAt(you, [who], SIZE, BOX).side).toBe('left');
  });

  it('stays on the picture at its edges', () => {
    for (const x of [10, 1190]) {
      for (const top of [20, 300]) {
        const p = bubbleAt(someone(x, top), [], SIZE, BOX);
        expect(p.left).toBeGreaterThanOrEqual(12);
        expect(p.left + SIZE.w).toBeLessThanOrEqual(1188);
        expect(p.top).toBeGreaterThanOrEqual(12);
        expect(p.top + SIZE.h).toBeLessThanOrEqual(648);
      }
    }
  });

  it('keeps to its side while they walk, unless a face would be covered', () => {
    const near = someone(600, 142);
    expect(bubbleAt(near, [], SIZE, BOX).side).toBe('above');
    expect(bubbleAt(near, [], SIZE, BOX, 'right').side).toBe('right');
    const other = someone(860, 140);
    expect(bubbleAt(near, [other], SIZE, BOX, 'right').side).not.toBe('right');
  });

  it('keeps clear of what lies along the top, and goes beside them for it', () => {
    const who = someone(600, 160);
    expect(bubbleAt(who, [], SIZE, BOX).side).toBe('above');
    const p = bubbleAt(who, [], SIZE, { ...BOX, top: 66 });
    expect(p.side).not.toBe('above');
    expect(p.top).toBeGreaterThanOrEqual(66);
    expect(p.clear).toBe(true);
  });

  it('says so when every place would cover a face', () => {
    const crowd = [someone(300, 60), someone(520, 70), someone(760, 60), someone(960, 64)];
    expect(bubbleAt(someone(640, 60), crowd, SIZE, BOX).clear).toBe(false);
    expect(bubbleAt(someone(640, 60), [], SIZE, BOX).clear).toBe(true);
  });

  it('still answers on a screen smaller than the bubble', () => {
    const p = bubbleAt(someone(150, 40, 200), [], SIZE, { w: 300, h: 210 });
    expect(Number.isFinite(p.left) && Number.isFinite(p.top) && Number.isFinite(p.pointer)).toBe(true);
    expect(p.left).toBe(12);
  });
});
