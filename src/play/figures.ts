import { artId, type SceneArt, type SceneArtKind } from './artRows';
import { playerSpot, seatPeople, spotAt, type Spot } from './floor';
import type { LaidClip, PlayFigure } from './scene';

/** Someone in the scene, as the story has them. */
export interface PersonHere {
  id: string;
  /** How tall they are, from their card. */
  metres: number;
  /** Their main photo, for someone without a picture of them standing. */
  photo?: string | null;
  you?: boolean;
}

export interface Cast {
  figures: PlayFigure[];
  /** Which spot everyone has, to keep them there next time. */
  seats: Map<string, number>;
  /** People for whom there is no room on the floor. */
  apart: string[];
}

const YOU_FACE = 1;
/** How far from the middle the player stops when they have just come in: in front of nobody's spot. */
const JUST_IN = 0.34;

/** Who has just come in, and from which side. */
export interface Arrival {
  ids: readonly string[];
  from: 1 | -1;
}

/**
 * Who stands where, with the pictures there are of them. The player starts at the front, left of the
 * middle, or a few steps in when they have just arrived, and the others face them. A player without a
 * picture of their own isn't drawn: they see the place through their character's eyes.
 */
export function castOf(
  people: readonly PersonHere[], art: ReadonlyMap<string, SceneArt>, urlOf: (row: SceneArt) => string,
  had: ReadonlyMap<string, number>, width: number, arrival?: Arrival | null
): Cast {
  const you = people.find((p) => p.you);
  const others = people.filter((p) => !p.you);
  const seats = seatPeople(others.map((p) => p.id), had);
  const comes = (p: PersonHere | undefined) => (p && arrival?.ids.includes(p.id) ? arrival.from : undefined);
  const start = { ...playerSpot(width), ...(comes(you) ? { x: width / 2 + (comes(you) ?? 0) * JUST_IN } : {}) };
  const figure = (p: PersonHere, spot: Spot, facing: 1 | -1): PlayFigure => {
    const standing = art.get(artId('standing', p.id));
    const walk = art.get(artId('walk', p.id));
    const face = art.get(artId('face', p.id));
    const clip = (kind: SceneArtKind): LaidClip | undefined => {
      const row = art.get(artId(kind, p.id));
      return row?.backing && row.laid ? { url: urlOf(row), backing: row.backing, tones: row.tones, laid: row.laid, open: row.open } : undefined;
    };
    return {
      id: p.id, metres: p.metres, spot, facing, ...(comes(p) ? { enters: comes(p) } : {}),
      standing: standing?.feet ? { url: urlOf(standing), feet: standing.feet } : null,
      idle: clip('idle'),
      face: standing?.feet && face ? { url: urlOf(face), listen: clip('listen'), talk: clip('talk') } : null,
      portrait: p.photo ?? null,
      walking: standing?.feet && walk?.backing && walk.body
        ? { url: urlOf(walk), backing: walk.backing, tones: walk.tones, body: walk.body, pace: walk.pace }
        : null
    };
  };
  const figures = others.flatMap((p) => {
    const seat = seats.get(p.id);
    if (seat === undefined) return [];
    const spot = spotAt(seat, width);
    return [figure(p, spot, spot.x >= start.x ? -1 : 1)];
  });
  if (you && art.get(artId('standing', you.id))?.feet) figures.unshift(figure(you, start, comes(you) === 1 ? -1 : YOU_FACE));
  return { figures, seats, apart: others.filter((p) => !seats.has(p.id)).map((p) => p.id) };
}

/**
 * Whom the player looks in the face: whoever has the line that is up, and through the words between
 * two lines of theirs. In a talk it is the one they talk to, until someone else has a say. `lines`
 * is who has each line, and `more` that the reply is still being written: what comes next isn't known.
 */
export function facedAt(o: {
  lines: ReadonlyArray<string | undefined>; at: number; more: boolean; you: string | null; talking: string | null;
}): string | null {
  const { lines, at, you, talking } = o;
  const up = lines[at];
  if (up && up !== you) return up;
  /** The nearest to speak on that side, as far as the player's own words. */
  const nearest = (step: 1 | -1) => {
    let i = at + step;
    while (i >= 0 && i < lines.length && !lines[i]) i += step;
    return lines[i] && lines[i] !== you ? lines[i] : undefined;
  };
  const before = nearest(-1);
  const after = nearest(1) ?? (o.more ? before : undefined);
  if (before && before === after) return before;
  return [before, after].every((id) => !id || id === talking) ? talking : null;
}

/** Whom the view keeps in sight, and whether it leans in on them. */
export interface Focus {
  ids: string[];
  close: boolean;
}

/**
 * Talking to someone, it closes in on the two of you, or on whoever answers instead. Otherwise it
 * takes everyone in, except on a narrow screen, which can't: there it goes to whoever is speaking.
 */
export function focusOf(o: { drawn: readonly string[]; you: string | null; talking: string | null; speaking: string | null; narrow: boolean }): Focus {
  const here = (id: string | null): id is string => !!id && o.drawn.includes(id);
  const speaker = here(o.speaking) && o.speaking !== o.you ? o.speaking : null;
  if (here(o.talking)) {
    const other = speaker ?? o.talking;
    return { ids: [...(here(o.you) ? [o.you] : []), other], close: true };
  }
  if (!o.narrow) return { ids: [...o.drawn], close: false };
  if (speaker) return { ids: [speaker], close: false };
  return { ids: here(o.you) ? [o.you] : o.drawn.slice(0, 1), close: false };
}
