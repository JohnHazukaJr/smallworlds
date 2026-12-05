import type {
  World, WorldChroma, WorldCoverLayout, WorldCoverMotif, WorldDropCap, WorldGround, WorldLook, WorldOrnament,
  WorldTexture, WorldTypePairing
} from '../../types';
import { sectionBody } from '../../ai/worldBible';

/** A small stable hash, so a world always derives the same look. */
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function pick<T>(options: readonly T[], seed: number, salt: number): T {
  return options[(seed >>> (salt % 24)) % options.length];
}

/** Words that point a world at a pairing. Scored, so a sea-faring kingdom can still be epic. */
const PAIRING_WORDS: Record<Exclude<WorldTypePairing, 'classic'>, string[]> = {
  future: ['starship', 'station', 'orbit', 'planet', 'android', 'robot', 'cyber', 'neon', 'colony', 'spaceship', 'galaxy', 'laser', 'hacker', 'megacity', 'drone', 'reactor', 'hull breach', 'synthetic', 'starport', 'asteroid'],
  epic: ['kingdom', 'throne', 'empire', 'dragon', 'sword', 'knight', 'crown', 'prophecy', 'legion', 'realm', 'sorcer', 'mage', 'quest', 'gods', 'divine', 'warlord', 'citadel'],
  gothic: ['haunt', 'ghost', 'crypt', 'vampire', 'manor', 'curse', 'dread', 'candle', 'gothic', 'cathedral', 'grave', 'undead', 'decay', 'mourning', 'asylum'],
  antique: ['village', 'folk', 'valley', 'mill', 'tavern', 'harbour', 'harbor', 'ledger', 'guild', 'farm', 'saint', 'cart', 'medieval', 'merchant', 'market', 'oath', 'promise', 'river', 'parish'],
  noir: ['detective', 'murder', 'crime', 'police', 'gang', 'jazz', 'cigarette', 'mob', 'cop', 'heist', 'alley', 'corrupt', 'informant', 'blackmail'],
  modern: ['apartment', 'phone', 'office', 'school', 'university', 'cafe', 'subway', 'startup', 'band', 'internet', 'suburb', 'college'],
  quiet: ['love', 'romance', 'bakery', 'cottage', 'garden', 'tea', 'small town', 'friendship', 'cozy', 'seaside', 'wedding', 'kiss', 'siblings']
};

const GROUND_FOR: Record<WorldTypePairing, WorldGround[]> = {
  classic: ['paper', 'bone'],
  gothic: ['night', 'bone', 'ash'],
  antique: ['parchment', 'bone'],
  modern: ['paper', 'ash'],
  noir: ['ash', 'night'],
  future: ['slate', 'night'],
  epic: ['parchment', 'bone'],
  quiet: ['bone', 'paper']
};
const TEXTURE_FOR: Record<WorldTypePairing, WorldTexture[]> = {
  classic: ['grain', 'none'],
  gothic: ['vellum', 'grain'],
  antique: ['laid', 'linen'],
  modern: ['none', 'grain'],
  noir: ['grain', 'none'],
  future: ['none', 'weave'],
  epic: ['vellum', 'laid'],
  quiet: ['linen', 'grain']
};
const ORNAMENT_FOR: Record<WorldTypePairing, WorldOrnament[]> = {
  classic: ['asterism', 'rule'],
  gothic: ['fleuron', 'diamond'],
  antique: ['knot', 'fleuron'],
  modern: ['rule', 'asterism'],
  noir: ['rule', 'diamond'],
  future: ['rule', 'stars'],
  epic: ['diamond', 'knot'],
  quiet: ['fleuron', 'wave']
};
const DROPCAP_FOR: Record<WorldTypePairing, WorldDropCap[]> = {
  classic: ['tall', 'plain'],
  gothic: ['boxed', 'tall'],
  antique: ['tall', 'boxed'],
  modern: ['plain', 'none'],
  noir: ['plain', 'tall'],
  future: ['none', 'plain'],
  epic: ['boxed', 'tall'],
  quiet: ['plain', 'tall']
};
const CHROMA_FOR: Record<WorldTypePairing, WorldChroma[]> = {
  classic: ['soft', 'muted'],
  gothic: ['muted', 'soft'],
  antique: ['soft', 'muted'],
  modern: ['soft', 'rich'],
  noir: ['muted', 'muted'],
  future: ['rich', 'soft'],
  epic: ['rich', 'soft'],
  quiet: ['soft', 'rich']
};
const LAYOUTS: WorldCoverLayout[] = ['band', 'frame', 'center', 'spine', 'emblem', 'field'];

const MOTIF_WORDS: Array<[WorldCoverMotif, string[]]> = [
  ['wave', ['sea', 'harbour', 'harbor', 'tide', 'ocean', 'ship', 'island', 'river', 'canal', 'flood']],
  ['star', ['star', 'space', 'orbit', 'galaxy', 'constellation', 'station', 'planet']],
  ['mountain', ['mountain', 'peak', 'cliff', 'valley', 'pass']],
  ['tree', ['forest', 'wood', 'tree', 'orchard', 'garden', 'grove']],
  ['moon', ['night', 'moon', 'dream', 'ghost', 'shadow']],
  ['sun', ['sun', 'desert', 'summer', 'harvest', 'gold']],
  ['arch', ['church', 'cathedral', 'temple', 'gate', 'palace', 'abbey', 'arch']]
];

const wordPatterns = new Map<string, RegExp>();

/** How many of the words start a word in the text: "ship" is not in "friendship", "sorcer" is in "sorcery". */
function scoreWords(text: string, words: string[]): number {
  return words.reduce((n, w) => {
    let re = wordPatterns.get(w);
    if (!re) {
      re = new RegExp(`(?:^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u');
      wordPatterns.set(w, re);
    }
    return n + (re.test(text) ? 1 : 0);
  }, 0);
}

/** The pairing the world's own words point at, or the stance's default. */
export function pairingFor(text: string, stance: World['storyStance']): WorldTypePairing {
  let best: WorldTypePairing = stance === 'intimate' ? 'quiet' : 'classic';
  let bestScore = 1; // A single stray word is not enough.
  for (const [id, words] of Object.entries(PAIRING_WORDS) as Array<[WorldTypePairing, string[]]>) {
    const s = scoreWords(text, words);
    if (s > bestScore) { best = id; bestScore = s; }
  }
  return best;
}

/**
 * A look made from the world itself: its tone and setting choose the typefaces, its hue the
 * colors, its id the rest. Every world without a chosen look gets this, so none is plain.
 */
export function deriveLook(world: Pick<World, 'id' | 'hue' | 'title' | 'line' | 'bible' | 'storyStance'>): WorldLook {
  const text = [
    world.title, world.line, sectionBody(world.bible, 'tone'), sectionBody(world.bible, 'setting'),
    // A bible without sections is all notes; read its start.
    world.bible.slice(0, 1500)
  ].join(' ').toLowerCase();
  const seed = hash(world.id || world.title || 'world');
  const type = pairingFor(text, world.storyStance);
  const hue = Number.isFinite(world.hue) ? ((Math.round(world.hue) % 360) + 360) % 360 : seed % 360;
  // The accent sits opposite the ground, or beside it: decided per world.
  const offset = pick([150, 180, 200, 35, 60], seed, 3);
  // The motif the setting mentions most; ties go to the earlier one.
  const scored = MOTIF_WORDS.map(([m, words]) => [m, scoreWords(text, words)] as const).filter(([, s]) => s > 0);
  const motif = scored.length
    ? scored.reduce((best, cur) => (cur[1] > best[1] ? cur : best))[0]
    : pick<WorldCoverMotif>(['circle', 'diamond', 'arch', 'star'], seed, 11);
  return {
    v: 1,
    palette: { hue, chroma: pick(CHROMA_FOR[type], seed, 5), accentHue: (hue + offset) % 360, ground: pick(GROUND_FOR[type], seed, 7) },
    type,
    texture: pick(TEXTURE_FOR[type], seed, 9),
    ornament: pick(ORNAMENT_FOR[type], seed, 13),
    dropCap: pick(DROPCAP_FOR[type], seed, 15),
    cover: { layout: pick(LAYOUTS, seed, 17), motif },
    source: 'derived'
  };
}

/** The world's look: the one chosen for it, or one derived from it. */
export function lookOf(world: Pick<World, 'id' | 'hue' | 'title' | 'line' | 'bible' | 'storyStance' | 'look'>): WorldLook {
  return world.look ?? deriveLook(world);
}
