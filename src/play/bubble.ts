/**
 * Where what someone says goes on the screen: near their head, on the picture, and off everyone's
 * face. All in CSS pixels from the scene's top left. No drawing here, so it can be tested.
 */
export interface Size {
  w: number;
  h: number;
}

/** Someone as they are on screen: their middle, the top of their head, their feet, their width. */
export interface Body {
  x: number;
  top: number;
  bottom: number;
  width: number;
}

export interface BubblePlace {
  left: number;
  top: number;
  side: 'above' | 'left' | 'right';
  /** Where the pointer goes: along the bottom edge when above them, else down the side. */
  pointer: number;
}

/** The part of the scene bubbles may lie on. `top` is its first free row, when something lies above. */
export interface Room extends Size {
  top?: number;
}

const GAP = 14;
const EDGE = 12;
/** A head is about a seventh of someone's height. */
const HEAD = 0.15;

const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(lo, hi), Math.max(lo, n));

interface Rect { left: number; top: number; right: number; bottom: number }

const faceOf = (b: Body): Rect => ({
  left: b.x - b.width * 0.24, right: b.x + b.width * 0.24, top: b.top, bottom: b.top + (b.bottom - b.top) * HEAD
});

function overlap(a: Rect, b: Rect): number {
  return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
}

/** On that side of them, wherever they are now: for following someone who moves. */
export function bubbleOn(side: BubblePlace['side'], who: Body, size: Size, box: Room): BubblePlace {
  const head = (who.bottom - who.top) * HEAD;
  const highest = Math.max(EDGE, box.top ?? 0);
  if (side === 'above') {
    const left = clamp(who.x - size.w / 2, EDGE, box.w - size.w - EDGE);
    return { side, left, top: Math.max(highest, who.top - GAP - size.h), pointer: clamp(who.x - left, 24, size.w - 24) };
  }
  const away = who.width * 0.3 + GAP;
  const left = side === 'right' ? who.x + away : who.x - away - size.w;
  const mouth = who.top + head * 0.7;
  const top = clamp(mouth - size.h * 0.4, highest, box.h - size.h - EDGE);
  return { side, left: clamp(left, EDGE, box.w - size.w - EDGE), top, pointer: clamp(mouth - top, 20, size.h - 20) };
}

/**
 * Above them when there is room, else to one side. Covering a face, theirs or anyone's, is what it
 * avoids most: `clear` says whether it managed to. `was` is the side it is on now: it keeps to it
 * unless another is clearly better, so it doesn't hop about while people walk.
 */
export function bubbleAt(who: Body, others: readonly Body[], size: Size, box: Room, was?: BubblePlace['side']): BubblePlace & { clear: boolean } {
  const faces = [who, ...others].map(faceOf);
  const covered = (p: BubblePlace) => {
    const r: Rect = { left: p.left, top: p.top, right: p.left + size.w, bottom: p.top + size.h };
    return faces.reduce((n, f) => n + overlap(r, f) / Math.max(1, (f.right - f.left) * (f.bottom - f.top)), 0);
  };
  const cost = (p: BubblePlace) => covered(p) * 10 + (p.side === 'above' ? 0 : 1) - (p.side === was ? 2 : 0);
  const places = (['above', 'right', 'left'] as const).map((side) => bubbleOn(side, who, size, box));
  const best = places.reduce((a, b) => (cost(b) < cost(a) ? b : a));
  return { ...best, clear: covered(best) < 0.02 };
}
