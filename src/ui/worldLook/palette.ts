import type { WorldChroma, WorldGround, WorldLook } from '../../types';
import { contrast, ensureContrast, fitGamut, toHex, type Oklch } from './color';

export type ColorMode = 'light' | 'dark';

/** Contrast every world palette guarantees, in both themes. */
export const CONTRAST = { text: 7, muted: 4.5, accent: 4.5, onAccent: 4.5 } as const;

/** Each ground's page, light and dark: lightness, how much of the world's hue it takes. */
const GROUNDS: Record<WorldGround, Record<ColorMode, { l: number; c: number }>> = {
  paper: { light: { l: 0.975, c: 0.006 }, dark: { l: 0.18, c: 0.008 } },
  bone: { light: { l: 0.955, c: 0.018 }, dark: { l: 0.19, c: 0.014 } },
  parchment: { light: { l: 0.935, c: 0.04 }, dark: { l: 0.2, c: 0.026 } },
  ash: { light: { l: 0.91, c: 0.008 }, dark: { l: 0.2, c: 0.006 } },
  slate: { light: { l: 0.93, c: 0.022 }, dark: { l: 0.185, c: 0.02 } },
  // Night is a dark world in either theme.
  night: { light: { l: 0.17, c: 0.03 }, dark: { l: 0.13, c: 0.028 } }
};

const ACCENT_CHROMA: Record<WorldChroma, number> = { muted: 0.06, soft: 0.1, rich: 0.15 };

export interface WorldPalette {
  bg: string;
  surface: string;
  surface2: string;
  fg: string;
  muted: string;
  line: string;
  accent: string;
  onAccent: string;
  /** The cover's two colors and its title ink. */
  coverA: string;
  coverB: string;
  coverInk: string;
  /** Whether the page is dark, for textures and images laid on it. */
  dark: boolean;
}

/**
 * Real paper has a color of its own: parchment and bone lean ochre, slate leans blue-grey. The
 * world's hue still tints them, so two parchment worlds differ, but never into pink graph paper.
 */
const GROUND_HUE: Partial<Record<WorldGround, { h: number; pull: number }>> = {
  parchment: { h: 82, pull: 0.7 },
  bone: { h: 85, pull: 0.55 },
  slate: { h: 245, pull: 0.5 }
};

function mixHue(a: number, b: number, t: number): number {
  const diff = ((b - a + 540) % 360) - 180;
  return (a + diff * t + 360) % 360;
}

/** The hue a world's page actually takes. */
export function groundHue(seed: WorldLook['palette']): number {
  const lean = GROUND_HUE[seed.ground];
  return lean ? mixHue(seed.hue, lean.h, lean.pull) : seed.hue;
}

/** The palette's raw colors, for contrast checks. */
export function paletteColors(seed: WorldLook['palette'], mode: ColorMode) {
  const g = GROUNDS[seed.ground][mode];
  const pageHue = groundHue(seed);
  const bg: Oklch = fitGamut({ l: g.l, c: g.c, h: pageHue });
  const dark = bg.l < 0.5;
  const surface: Oklch = fitGamut({ l: bg.l + (dark ? 0.03 : 0.012), c: g.c * 0.8, h: pageHue });
  const surface2: Oklch = fitGamut({ l: bg.l + (dark ? 0.06 : -0.03), c: g.c, h: pageHue });
  const fg = ensureContrast(fitGamut({ l: dark ? 0.93 : 0.22, c: 0.018, h: pageHue }), bg, CONTRAST.text);
  const muted = ensureContrast(fitGamut({ l: dark ? 0.74 : 0.45, c: 0.02, h: pageHue }), bg, CONTRAST.muted);
  const line: Oklch = fitGamut({ l: bg.l + (dark ? 0.1 : -0.09), c: g.c * 1.2, h: pageHue });
  const chroma = ACCENT_CHROMA[seed.chroma];
  const accent = ensureContrast(fitGamut({ l: dark ? 0.78 : 0.48, c: chroma, h: seed.accentHue }), bg, CONTRAST.accent);
  const onAccent = contrast({ l: 0.99, c: 0, h: 0 }, accent) >= CONTRAST.onAccent
    ? { l: 0.99, c: 0, h: 0 }
    : ensureContrast({ l: 0.15, c: 0.02, h: seed.accentHue }, accent, CONTRAST.onAccent);
  // The cover: the ground's hue deepened, and the accent, whatever the theme.
  const coverA: Oklch = fitGamut({ l: seed.ground === 'night' ? 0.2 : 0.32 + (chroma - 0.06) * 0.6, c: Math.max(0.04, chroma * 0.8), h: seed.hue });
  // The second board color stays dusty: a cover is printed ink, not a screen highlight.
  const coverB: Oklch = fitGamut({ l: 0.7, c: Math.min(chroma, 0.09), h: seed.accentHue });
  const coverInk = ensureContrast({ l: 0.96, c: 0.02, h: seed.hue }, coverA, CONTRAST.text);
  return { bg, surface, surface2, fg, muted, line, accent, onAccent, coverA, coverB, coverInk, dark };
}

export function derivePalette(seed: WorldLook['palette'], mode: ColorMode): WorldPalette {
  const p = paletteColors(seed, mode);
  return {
    bg: toHex(p.bg), surface: toHex(p.surface), surface2: toHex(p.surface2), fg: toHex(p.fg), muted: toHex(p.muted),
    line: toHex(p.line), accent: toHex(p.accent), onAccent: toHex(p.onAccent),
    coverA: toHex(p.coverA), coverB: toHex(p.coverB), coverInk: toHex(p.coverInk), dark: p.dark
  };
}

/** Lean the accent toward a place's hue, a little, so each place tints the world it is in. */
export function withPlaceHue(seed: WorldLook['palette'], placeHue: number | undefined, amount = 0.2): WorldLook['palette'] {
  if (placeHue === undefined || !Number.isFinite(placeHue)) return seed;
  const diff = ((placeHue - seed.accentHue + 540) % 360) - 180;
  return { ...seed, accentHue: Math.round((seed.accentHue + diff * amount + 360) % 360) };
}
