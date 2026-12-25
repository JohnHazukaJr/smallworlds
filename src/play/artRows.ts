import type { Feet } from './cutout';
import type { Floor } from './floor';
import type { Rgb } from './sky';
import type { Tones } from './tones';

/**
 * The pictures Play is drawn from, as they are kept. One of each kind for each place or person: a
 * new one replaces it. Plain data, so saving, exporting and importing can be tested.
 */
export type SceneArtKind =
  /** A place, wide and empty: by day, by night, and what stands closest to us. */
  | 'place' | 'night' | 'front'
  /** A person: standing, looking at us from the waist up, and from the side. */
  | 'standing' | 'face' | 'side'
  /** Clips of a person: standing at ease, walking on the spot, and up close, listening to us and talking to us. */
  | 'idle' | 'walk' | 'listen' | 'talk'
  /** The whole area from above. */
  | 'map';

export const ART_KINDS: readonly SceneArtKind[] = ['place', 'night', 'front', 'standing', 'face', 'side', 'idle', 'walk', 'listen', 'talk', 'map'];

export type ClipKind = Extract<SceneArtKind, 'idle' | 'walk' | 'listen' | 'talk'>;
const CLIP_KINDS: readonly SceneArtKind[] = ['idle', 'walk', 'listen', 'talk'] satisfies ClipKind[];
export const isClip = (kind: SceneArtKind): kind is ClipKind => CLIP_KINDS.includes(kind);

/** What is read off a finished picture and kept beside it. */
export interface ArtNotes {
  /** Standing: where their shoes are. */
  feet?: Feet;
  /** A clip: the flat colour behind them, and what brings its colours back to those of the picture it was made from. */
  backing?: Rgb;
  tones?: Tones;
  /** Walking: where they are in the frame, and how fast they walk. */
  body?: { x: number; top: number; bottom: number };
  pace?: number;
  /** Any other clip: where the picture it was made from lies in the frame, as shares of the frame. */
  laid?: Laid;
  /** It doesn't end as it begins, so it has to fade where it starts over. */
  open?: true;
  /** A place: its horizon and where the ground begins, when someone adjusted them. */
  floor?: Floor;
}

/** The left, top, width and height of a picture inside a frame, as shares of it. It may reach past the edges. */
export interface Laid {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SceneArt extends ArtNotes {
  /** From `artId`. */
  id: string;
  worldId: string;
  /** The place, the person, or for a map the world. */
  ownerId: string;
  kind: SceneArtKind;
  blob: Blob;
  model: string;
  /** What it cost in US dollars, when the provider said. */
  cost?: number;
  createdAt: number;
}

/** The same in a world file. In older files the picture is a data URL. */
export type SceneArtExport = Omit<SceneArt, 'blob' | 'worldId' | 'id'> & { data: Blob | string };

export const artId = (kind: SceneArtKind, ownerId: string) => `${kind}:${ownerId}`;

/** What each one is made from: it shows the same clothes, or has to line up with it. */
const MADE_FROM: Partial<Record<SceneArtKind, SceneArtKind>> = {
  night: 'place', front: 'place', face: 'standing', side: 'standing', idle: 'standing', walk: 'side', listen: 'face', talk: 'face'
};
export const sourceOf = (kind: SceneArtKind): SceneArtKind | null => MADE_FROM[kind] ?? null;

/** Everything made from this one, at whatever remove. It has to be made again when this one is. */
export function madeFrom(kind: SceneArtKind): SceneArtKind[] {
  const comesFrom = (k: SceneArtKind): boolean => {
    const from = sourceOf(k);
    return !!from && (from === kind || comesFrom(from));
  };
  return ART_KINDS.filter(comesFrom);
}

const isNumber = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Only notes that can be drawn from. A file can hold anything. */
export function readNotes(raw: unknown): ArtNotes {
  if (!isRecord(raw)) return {};
  const out: ArtNotes = {};
  const feet = raw.feet;
  if (isRecord(feet) && isNumber(feet.x) && isNumber(feet.w) && Array.isArray(feet.soles)) {
    const soles = feet.soles.filter((s): s is Feet['soles'][number] => isRecord(s) && isNumber(s.x) && isNumber(s.w) && isNumber(s.up));
    if (soles.length) out.feet = { x: feet.x, w: feet.w, soles: soles.map(({ x, w, up }) => ({ x, w, up })) };
  }
  if (Array.isArray(raw.backing) && raw.backing.length === 3 && raw.backing.every(isNumber)) out.backing = raw.backing as unknown as Rgb;
  const body = raw.body;
  if (isRecord(body) && isNumber(body.x) && isNumber(body.top) && isNumber(body.bottom) && body.bottom > body.top) {
    out.body = { x: body.x, top: body.top, bottom: body.bottom };
  }
  if (isNumber(raw.pace) && raw.pace > 0) out.pace = raw.pace;
  const laid = raw.laid;
  if (isRecord(laid) && isNumber(laid.x) && isNumber(laid.y) && isNumber(laid.w) && isNumber(laid.h) && laid.w > 0 && laid.h > 0) {
    out.laid = { x: laid.x, y: laid.y, w: laid.w, h: laid.h };
  }
  if (Array.isArray(raw.tones) && raw.tones.length === 12 && raw.tones.every(isNumber)) out.tones = raw.tones;
  if (raw.open === true) out.open = true;
  const floor = raw.floor;
  if (isRecord(floor) && isNumber(floor.horizon) && isNumber(floor.from)) out.floor = { horizon: floor.horizon, from: floor.from };
  return out;
}

/** The type a kept file must have. */
const TYPE = { clip: /^video\/(?:mp4|webm|quicktime)(?:[;,]|$)/, picture: /^image\/(?:png|jpeg|webp)(?:[;,]|$)/ };

/** A picture from a world file, checked. Null when it isn't one Play could draw. */
export function artFromFile(worldId: string, raw: unknown, toBlob: (dataUrl: string) => Blob): SceneArt | null {
  if (!isRecord(raw)) return null;
  const kind = ART_KINDS.find((k) => k === raw.kind);
  const { ownerId, data } = raw;
  if (!kind || typeof ownerId !== 'string' || !ownerId || !(typeof data === 'string' || data instanceof Blob)) return null;
  const type = data instanceof Blob ? data.type : /^data:(.*)/.exec(data.slice(0, 100))?.[1] ?? '';
  if (!(isClip(kind) ? TYPE.clip : TYPE.picture).test(type)) return null;
  const notes = readNotes(raw);
  if (kind === 'standing' && !notes.feet) return null;
  if (isClip(kind) && !(notes.backing && (kind === 'walk' ? notes.body : notes.laid))) return null;
  try {
    return {
      id: artId(kind, ownerId), worldId, ownerId, kind, blob: data instanceof Blob ? data : toBlob(data),
      model: typeof raw.model === 'string' ? raw.model : '',
      ...(isNumber(raw.cost) && raw.cost >= 0 ? { cost: raw.cost } : {}),
      createdAt: isNumber(raw.createdAt) ? raw.createdAt : 0,
      ...notes
    };
  } catch {
    return null; // a broken picture is skipped, and can be made again
  }
}

/**
 * What changes here when a file's pictures come in. The file's take the place of the ones here, or with
 * `newerStays` only of older ones. Either way nobody is left with a picture made from one that is gone.
 */
export function mergeArt(file: readonly SceneArt[], here: ReadonlyArray<Pick<SceneArt, 'id' | 'createdAt'>>, newerStays = false) {
  const mine = new Map(here.map((a) => [a.id, a.createdAt]));
  /** The ones whose picture is the file's by the end. */
  const theirs = new Set<string>();
  const put: SceneArt[] = [];
  const drop: string[] = [];
  let stayed = 0;
  // What others are made from comes first in the list of kinds.
  for (const art of [...file].sort((a, b) => ART_KINDS.indexOf(a.kind) - ART_KINDS.indexOf(b.kind))) {
    const from = sourceOf(art.kind);
    const source = from && artId(from, art.ownerId);
    const at = mine.get(art.id);
    if ((source && mine.has(source) && !theirs.has(source)) || (newerStays && at !== undefined && at > art.createdAt)) {
      stayed++;
      continue;
    }
    theirs.add(art.id);
    // The same picture: what was made from it here still fits.
    if (at !== art.createdAt) {
      for (const id of madeFrom(art.kind).map((k) => artId(k, art.ownerId))) if (mine.delete(id)) drop.push(id);
    } else if (newerStays) continue;
    put.push(art);
  }
  return { put, drop, stayed };
}
