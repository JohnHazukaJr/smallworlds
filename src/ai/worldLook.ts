import type {
  World, WorldChroma, WorldCoverLayout, WorldCoverMotif, WorldDropCap, WorldGround, WorldLook, WorldOrnament,
  WorldTexture, WorldTypePairing
} from '../types';
import { utilityCall } from './utilityCall';
import { bibleFor } from './worldBible';
import { deriveLook } from '../ui/worldLook/derive';
import { PAIRINGS } from '../ui/worldLook/pairings';

const GROUNDS: WorldGround[] = ['paper', 'bone', 'parchment', 'ash', 'slate', 'night'];
const CHROMAS: WorldChroma[] = ['muted', 'soft', 'rich'];
const TYPES = Object.keys(PAIRINGS) as WorldTypePairing[];
const TEXTURES: WorldTexture[] = ['none', 'grain', 'linen', 'laid', 'vellum', 'starfield', 'weave'];
const ORNAMENTS: WorldOrnament[] = ['rule', 'fleuron', 'asterism', 'knot', 'wave', 'stars', 'diamond', 'none'];
const DROPCAPS: WorldDropCap[] = ['none', 'plain', 'tall', 'boxed'];
const LAYOUTS: WorldCoverLayout[] = ['band', 'frame', 'center', 'spine', 'emblem', 'field'];
const MOTIFS: WorldCoverMotif[] = ['circle', 'arch', 'diamond', 'sun', 'moon', 'mountain', 'wave', 'tree', 'star', 'none'];

const oneOf = <T extends string>(options: readonly T[], v: unknown, fallback: T): T =>
  typeof v === 'string' && (options as readonly string[]).includes(v.trim().toLowerCase()) ? (v.trim().toLowerCase() as T) : fallback;

const hueOr = (v: unknown, fallback: number): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? ((Math.round(n) % 360) + 360) % 360 : fallback;
};

/** Model output to a valid look. Anything missing or unknown keeps the derived choice. */
export function sanitizeLook(raw: unknown, fallback: WorldLook): WorldLook {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    v: 1,
    palette: {
      hue: hueOr(r.hue, fallback.palette.hue),
      accentHue: hueOr(r.accentHue, fallback.palette.accentHue),
      chroma: oneOf(CHROMAS, r.chroma, fallback.palette.chroma),
      ground: oneOf(GROUNDS, r.ground, fallback.palette.ground)
    },
    type: oneOf(TYPES, r.type, fallback.type),
    texture: oneOf(TEXTURES, r.texture, fallback.texture),
    ornament: oneOf(ORNAMENTS, r.ornament, fallback.ornament),
    dropCap: oneOf(DROPCAPS, r.dropCap, fallback.dropCap),
    cover: {
      layout: oneOf(LAYOUTS, r.layout, fallback.cover.layout),
      motif: oneOf(MOTIFS, r.motif, fallback.cover.motif),
      ...(fallback.cover.image ? { image: fallback.cover.image } : {})
    },
    source: 'ai'
  };
}

/**
 * A look chosen for this world by reading it: its palette, typefaces, texture, ornament, and
 * cover. One small call that picks from fixed options; whatever it gets wrong stays derived.
 */
export async function suggestWorldLook(world: World, signal?: AbortSignal, note?: string): Promise<WorldLook> {
  const fallback = { ...deriveLook(world), cover: { ...deriveLook(world).cover, image: world.look?.cover.image ?? null } };
  const pairings = TYPES.map((t) => `${t} (${PAIRINGS[t].note})`).join('; ');
  const raw = await utilityCall<unknown>({
    world,
    system:
      'You are the book designer for a story world. Choose how it looks so it feels like no other world. ' +
      'Reply with only JSON: {"type":"<typefaces>","ground":"<page>","hue":<0-359, the page and ink lean this way>,' +
      '"accentHue":<0-359, ornaments, links, the cover\'s second color>,"chroma":"<muted|soft|rich>","texture":"<texture>",' +
      '"ornament":"<ornament>","dropCap":"<drop cap>","layout":"<cover layout>","motif":"<cover emblem>"}\n' +
      `typefaces: ${pairings}.\n` +
      `ground: ${GROUNDS.join(', ')} (night is a dark page even in light mode; use it for worlds that live at night or in the dark).\n` +
      `texture: ${TEXTURES.join(', ')}. ornament: ${ORNAMENTS.join(', ')}. dropCap: ${DROPCAPS.join(', ')}.\n` +
      `layout: ${LAYOUTS.join(', ')}. motif: ${MOTIFS.join(', ')}.\n` +
      'Choose from the world\'s own setting, tone, and weather: a fog harbour is grey-green and laid paper; a desert court is ochre and gold. ' +
      'Hue is degrees on the color wheel (0 red, 60 yellow, 140 green, 200 blue, 280 violet).',
    user:
      `World: ${world.title}\nLogline: ${world.line}\n\n${bibleFor(world.bible, 'opening', 2400)}\n\n` +
      `The look it would get without you: ${JSON.stringify({ type: fallback.type, ground: fallback.palette.ground, hue: fallback.palette.hue })}` +
      (note?.trim() ? `\n\nThe author asks for this new look: "${note.trim().slice(0, 400)}".` : ''),
    maxTokens: 400,
    signal,
    timeoutMs: 60_000,
    job: 'utility',
    create: 'assist'
  });
  return sanitizeLook(raw, fallback);
}
