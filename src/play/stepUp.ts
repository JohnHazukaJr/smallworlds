import { clamp, PAN, slideAt, viewSize, type Floor, type View } from './floor';

/**
 * Stepping up to someone, to look them in the face.
 *
 * A zoom makes everything bigger. Walking up to someone makes them grow while the wall behind them
 * hardly does, and whoever stands beside them slides out of sight. All that takes is how far away
 * things are, and the floor says so: the nearer someone stands, the further below the horizon their
 * feet are. A distance here is one over that, so no camera or lens has to be known.
 */
export interface Step {
  /** The spot along the picture we walk towards. Everything else spreads away from it. */
  x: number;
  /** How far we have walked. */
  by: number;
  /** How much higher our eyes are than before, as a share of their height: we bend down to a child. */
  rise: number;
}

/** Everything about how a scene is seen. */
export interface Shot {
  view: View;
  step: Step;
}

export const STANDING_BACK: Step = { x: 0, by: 0, rise: 0 };

/** Someone this near is right at our eyes, and nearer than that behind us. */
const TOO_NEAR = 0.05;

const awayOf = (row: number, floor: Floor) => 1 / Math.max(1e-4, row - floor.horizon);
/** The wall behind everything stands where the ground begins. */
const wallAway = (floor: Floor) => awayOf(floor.from, floor);

/** How much bigger the wall behind everything looks. */
export function wallScale(step: Step, floor: Floor): number {
  const away = wallAway(floor);
  return away / Math.max(TOO_NEAR, away - step.by);
}

/** Where something on the ground is after the step, how much bigger it looks, and how far away it still is. */
export function stepped(at: { x: number; row: number }, step: Step, floor: Floor): { x: number; row: number; scale: number; away: number } {
  const was = awayOf(at.row, floor);
  const away = was - step.by;
  const scale = was / Math.max(TOO_NEAR, away);
  return { x: step.x + (at.x - step.x) * scale, row: floor.horizon + ((1 + step.rise) * scale) / was, scale, away };
}

/** What was at this spot before the step: the ground, or the wall behind it. The place is drawn by the same sums. */
export function unstepped(at: { x: number; row: number }, step: Step, floor: Floor): { x: number; row: number } {
  const wall = Math.max(TOO_NEAR, wallAway(floor) - step.by);
  const below = at.row - floor.horizon;
  const away = Math.min((1 + step.rise) / Math.max(1e-4, below), wall);
  const back = away / (away + step.by);
  const x = step.x + (at.x - step.x) * back;
  const onWall = away >= wall;
  return { x, row: floor.horizon + (onWall ? (below * wall - step.rise) / (wall + step.by) : 1 / (away + step.by)) };
}

/**
 * Keep a view on the picture. A step makes room: with everything bigger there is more of it past
 * the old edges, and the ground goes on below the bottom one.
 */
export function clampShot({ view, step }: Shot, floor: Floor, aspect: number, width: number): View {
  const zoom = clamp(view.zoom, 1, 2.2);
  const { w, h } = viewSize(zoom, aspect, width);
  const wall = wallAway(floor);
  const scale = wallScale(step, floor);
  // The ground slides with the view, most of all the closest of it, so either end may be the limit.
  const near = Math.max(0, 1 - step.by * (1 - floor.horizon));
  const right = (x: number) => Math.min(
    x + (width - x) * scale - w / 2,
    (width - x * (1 - near) - (near * w) / 2 + (width * PAN) / 2) / (near + PAN)
  );
  const most = right(step.x);
  const least = width - right(width - step.x);
  const top = floor.horizon * (1 - scale) + step.rise / Math.max(TOO_NEAR, wall - step.by);
  const bottomAway = awayOf(1, floor) - step.by;
  const bottom = bottomAway > TOO_NEAR ? floor.horizon + (1 + step.rise) / bottomAway : Infinity;
  return {
    x: least > most ? (least + most) / 2 : clamp(view.x, least, most),
    y: top + h / 2 > bottom - h / 2 ? (top + bottom) / 2 : clamp(view.y, top + h / 2, bottom - h / 2),
    zoom
  };
}

/** Something on its way to where it should be. It sets off gently and never goes past. */
export class Glide {
  private speed = 0;
  constructor(public at: number) {}

  jump(to: number) {
    this.at = to;
    this.speed = 0;
  }

  /** `pace` 5 takes about a second. */
  go(to: number, seconds: number, pace: number) {
    const off = this.at - to;
    const push = (this.speed + pace * off) * seconds;
    const left = Math.exp(-pace * seconds);
    this.speed = (this.speed - pace * push) * left;
    this.at = to + (off + push) * left;
  }
}

// ---------- their face ----------

/** Where someone's face is, as shares of how tall they are drawn: crown to chin, and how high their eyes are. */
export interface Head {
  size: number;
  eyes: number;
}

/** From their height alone. A child's head is bigger for their size. */
export function headFor(metres: number): Head {
  const size = clamp(0.13 / metres + 0.056, 0.11, 0.24);
  return { size, eyes: 1 - size / 2 };
}

/** How much of the way to their eye level ours goes. What is left is looking up at someone tall. */
const MEET = 0.75;
/** Their eyes are this far down the free part of the screen. */
const EYE_LINE = 0.41;
/** Nobody is further from the middle of the screen than this share of it, if a closer view can help it. */
const ASIDE = 0.18;
/**
 * How much of the screen's height a head fills, and at most of the part nothing lies over: words may
 * lie on their chest. A picture is shown at no more than this many times its own size.
 */
const FILLS = 0.42;
const FILLS_FREE = 0.58;
const STRETCH = 1.8;

/**
 * The view that looks someone in the face. `share` is how much of the free height their head fills,
 * and `cover` how much of the screen something lies over, at the top and the bottom.
 */
export function faceShot(
  who: { x: number; row: number; metres: number; head: Head },
  o: { eyes: number; floor: Floor; aspect: number; width: number; share: number; cover: { top: number; bottom: number } }
): Shot {
  const { floor, aspect, width } = o;
  const top = clamp(o.cover.top, 0, 0.4);
  const free = freeOf(o.cover);
  const line = top + EYE_LINE * free;
  const tall = who.metres / o.eyes;
  const eyes = who.head.eyes * tall;
  const was = awayOf(who.row, floor);
  for (let zoom = 1; ; zoom += 0.1) {
    const { w, h } = viewSize(zoom, aspect, width);
    const away = Math.min(was, (who.head.size * tall) / (o.share * free * h));
    const by = was - away;
    // Our eyes go to theirs, or further up where the picture has too little above them.
    const wall = Math.max(TOO_NEAR, wallAway(floor) - by);
    const room = floor.horizon * wallScale({ x: 0, by, rise: 0 }, floor);
    const needed = (line * h - room + (eyes - 1) / away) / Math.max(0.01, 1 / away - 1 / wall);
    const rise = clamp(needed, MEET * (eyes - 1), eyes - 0.8);
    const y = floor.horizon + (1 + rise - eyes) / away + h * (0.5 - line);
    // The ground they stand on slides as the view comes over, so the two are brought together.
    let shot: Shot = { view: { x: who.x, y, zoom }, step: { x: who.x, by, rise } };
    for (let i = 0; i < 6; i++) {
      const step = { x: who.x + slideAt(who.row, shot.view.x, width, floor), by, rise };
      shot = { step, view: clampShot({ step, view: { x: step.x, y, zoom } }, floor, aspect, width) };
    }
    if (zoom >= 2 || Math.abs(shot.step.x - shot.view.x) <= ASIDE * w) return shot;
  }
}

/** How much of the screen's height nothing lies over. */
const freeOf = (cover: { top: number; bottom: number }) => Math.max(0.3, 1 - clamp(cover.top, 0, 0.4) - clamp(cover.bottom, 0, 0.6));

/**
 * How much of the free height someone's head fills. `shows` is how far down their picture goes, in
 * heads: its lower edge has to stay below the screen's. `pixels` is how many of it one head has, and
 * `screen` how many the free height has: a small picture isn't blown up until it is all blur.
 */
export function headFills(o: { cover: { top: number; bottom: number }; shows?: number; pixels: number; screen: number }): number {
  const free = freeOf(o.cover);
  const least = o.shows ? (1 - clamp(o.cover.top, 0, 0.4) - EYE_LINE * free) / (free * Math.max(0.5, o.shows - 0.5)) : 0;
  const wanted = Math.max(Math.min(FILLS / free, FILLS_FREE), least);
  return clamp(Math.min(wanted, (o.pixels * STRETCH) / Math.max(1, o.screen)), 0.26, 0.7);
}

/** How out of focus something is while we look at someone: 0 as far away as they are, 1 like the wall behind. */
export function blurAt(away: number, face: number, step: Step, floor: Floor): number {
  const wall = 1 / Math.max(TOO_NEAR, wallAway(floor) - step.by);
  const near = 1 / Math.max(TOO_NEAR, face);
  return near - wall < 0.01 ? 0 : clamp(Math.abs(near - 1 / Math.max(TOO_NEAR, away)) / (near - wall), 0, 1.2);
}
