import type { Feet } from './cutout';
import type { Floor } from './floor';
import type { Rgb } from './sky';

/**
 * The pictures Play is drawn from, as they are kept. One of each kind for each place or person: a
 * new one replaces it. Plain data, so saving, exporting and importing can be tested.
 */
export type SceneArtKind =
  /** A place, wide and empty: by day, by night, and what stands closest to us. */
  | 'place' | 'night' | 'front'
  /** A person: standing, looking at us from the waist up, from the side, and walking on the spot. */
  | 'standing' | 'face' | 'side' | 'walk'
  /** The whole area from above. */
  | 'map';

export const ART_KINDS: readonly SceneArtKind[] = ['place', 'night', 'front', 'standing', 'face', 'side', 'walk', 'map'];

/** What is read off a finished picture and kept beside it. */
export interface ArtNotes {
  /** Standing: where their shoes are. */
  feet?: Feet;
  /** Walking: the flat colour behind them, where they are in the frame, and how fast they walk. */
  backing?: Rgb;
  body?: { x: number; top: number; bottom: number };
  pace?: number;
  /** A place: its horizon and where the ground begins, when someone adjusted them. */
  floor?: Floor;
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

/** The same in a world file, with the picture as a data URL. */
export type SceneArtExport = Omit<SceneArt, 'blob' | 'worldId' | 'id'> & { data: string };

export const artId = (kind: SceneArtKind, ownerId: string) => `${kind}:${ownerId}`;

/** What has to be made again when this one is: they show the same clothes, or have to line up with it. */
const FOLLOWS: Partial<Record<SceneArtKind, SceneArtKind[]>> = {
  place: ['night', 'front'], standing: ['face', 'side', 'walk'], side: ['walk']
};
export const madeFrom = (kind: SceneArtKind): readonly SceneArtKind[] => FOLLOWS[kind] ?? [];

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
  const floor = raw.floor;
  if (isRecord(floor) && isNumber(floor.horizon) && isNumber(floor.from)) out.floor = { horizon: floor.horizon, from: floor.from };
  return out;
}

/** The type a kept file must have. A walking clip is a video, the rest are pictures. */
const DATA = { walk: /^data:video\/(?:mp4|webm|quicktime)[;,]/, picture: /^data:image\/(?:png|jpeg|webp)[;,]/ };

/** A picture from a world file, checked. Null when it isn't one Play could draw. */
export function artFromFile(worldId: string, raw: unknown, toBlob: (dataUrl: string) => Blob): SceneArt | null {
  if (!isRecord(raw)) return null;
  const kind = ART_KINDS.find((k) => k === raw.kind);
  const { ownerId, data } = raw;
  if (!kind || typeof ownerId !== 'string' || !ownerId || typeof data !== 'string') return null;
  if (!(kind === 'walk' ? DATA.walk : DATA.picture).test(data)) return null;
  const notes = readNotes(raw);
  if (kind === 'standing' && !notes.feet) return null;
  if (kind === 'walk' && (!notes.backing || !notes.body)) return null;
  try {
    return {
      id: artId(kind, ownerId), worldId, ownerId, kind, blob: toBlob(data),
      model: typeof raw.model === 'string' ? raw.model : '',
      ...(isNumber(raw.cost) && raw.cost >= 0 ? { cost: raw.cost } : {}),
      createdAt: isNumber(raw.createdAt) ? raw.createdAt : 0,
      ...notes
    };
  } catch {
    return null; // a broken picture is skipped, and can be made again
  }
}
