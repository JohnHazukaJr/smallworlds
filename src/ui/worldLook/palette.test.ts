import { describe, expect, it } from 'vitest';
import type { WorldChroma, WorldGround } from '../../types';
import { contrast, toHex } from './color';
import { CONTRAST, paletteColors, withPlaceHue, type ColorMode } from './palette';

const GROUNDS: WorldGround[] = ['paper', 'bone', 'parchment', 'ash', 'slate', 'night'];
const CHROMAS: WorldChroma[] = ['muted', 'soft', 'rich'];
const MODES: ColorMode[] = ['light', 'dark'];

describe('world palettes', () => {
  it('meet contrast for every ground, chroma, hue, and theme', () => {
    const fails: string[] = [];
    for (const ground of GROUNDS) for (const chroma of CHROMAS) for (const mode of MODES) {
      for (let hue = 0; hue < 360; hue += 15) {
        const accentHue = (hue + 150) % 360;
        const p = paletteColors({ hue, accentHue, chroma, ground }, mode);
        const checks: Array<[string, number, number]> = [
          ['text', contrast(p.fg, p.bg), CONTRAST.text],
          ['text on surface', contrast(p.fg, p.surface), CONTRAST.muted],
          ['muted', contrast(p.muted, p.bg), CONTRAST.muted],
          ['accent', contrast(p.accent, p.bg), CONTRAST.accent],
          ['on accent', contrast(p.onAccent, p.accent), CONTRAST.onAccent],
          ['cover title', contrast(p.coverInk, p.coverA), CONTRAST.text]
        ];
        for (const [what, got, min] of checks) {
          if (got < min) fails.push(`${ground}/${chroma}/${mode}/h${hue}: ${what} ${got.toFixed(2)} < ${min}`);
        }
      }
    }
    expect(fails.slice(0, 12)).toEqual([]);
  });

  it('keeps night dark in the light theme', () => {
    expect(paletteColors({ hue: 240, accentHue: 40, chroma: 'soft', ground: 'night' }, 'light').dark).toBe(true);
    expect(paletteColors({ hue: 240, accentHue: 40, chroma: 'soft', ground: 'paper' }, 'light').dark).toBe(false);
  });

  it('turns different seeds into visibly different pages', () => {
    const a = toHex(paletteColors({ hue: 30, accentHue: 200, chroma: 'rich', ground: 'parchment' }, 'light').bg);
    const b = toHex(paletteColors({ hue: 220, accentHue: 30, chroma: 'rich', ground: 'slate' }, 'light').bg);
    expect(a).not.toBe(b);
  });

  it('leans the accent toward a place, the short way round', () => {
    const seed = { hue: 0, accentHue: 350, chroma: 'soft' as const, ground: 'paper' as const };
    expect(withPlaceHue(seed, 10, 0.5).accentHue).toBe(0);
    expect(withPlaceHue(seed, undefined).accentHue).toBe(350);
  });
});
