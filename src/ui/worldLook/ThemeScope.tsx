import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { WorldLook } from '../../types';
import { useColorMode } from '../colorMode';
import { derivePalette, withPlaceHue } from './palette';
import { loadPairing, PAIRINGS } from './pairings';
import { textureImage } from './textures';

/** The CSS variables a look sets. Exported for covers and previews outside a scope. */
export function lookVars(look: WorldLook, mode: 'light' | 'dark', placeHue?: number): Record<string, string> {
  const palette = derivePalette(withPlaceHue(look.palette, placeHue), mode);
  const pairing = PAIRINGS[look.type] ?? PAIRINGS.classic;
  return {
    '--w-bg': palette.bg,
    '--w-surface': palette.surface,
    '--w-surface-2': palette.surface2,
    '--w-fg': palette.fg,
    '--w-muted': palette.muted,
    '--w-line': palette.line,
    '--w-accent': palette.accent,
    '--w-on-accent': palette.onAccent,
    '--w-cover-a': palette.coverA,
    '--w-cover-b': palette.coverB,
    '--w-cover-ink': palette.coverInk,
    '--w-texture': textureImage(look.texture, palette.dark),
    '--w-font-read': pairing.read,
    '--w-font-display': pairing.display,
    '--w-display-tracking': pairing.displayTracking ?? 'normal',
    '--w-dark': palette.dark ? '1' : '0'
  };
}

/** Point the kit's tokens at the world: everything inside takes its colors and faces. */
const FULL: Record<string, string> = {
  '--color-canvas': 'var(--w-bg)',
  '--color-surface': 'var(--w-surface)',
  '--color-surface-2': 'var(--w-surface-2)',
  '--color-surface-3': 'var(--w-line)',
  '--color-fg': 'var(--w-fg)',
  '--color-fg-muted': 'var(--w-muted)',
  '--color-fg-faint': 'var(--w-muted)',
  '--color-line': 'var(--w-line)',
  '--color-line-strong': 'var(--w-muted)',
  '--color-accent': 'var(--w-accent)',
  '--color-accent-strong': 'var(--w-accent)',
  '--color-on-accent': 'var(--w-on-accent)',
  '--color-focus': 'var(--w-accent)',
  '--font-read': 'var(--w-font-read)',
  '--font-display': 'var(--w-font-display)'
};

/** Only the accent and the display face: for editors, which stay calm but belong to the world. */
const ACCENT: Record<string, string> = {
  '--color-accent': 'var(--w-accent)',
  '--color-accent-strong': 'var(--w-accent)',
  '--color-on-accent': 'var(--w-on-accent)',
  '--color-focus': 'var(--w-accent)',
  '--font-display': 'var(--w-font-display)'
};

/**
 * Wraps a part of the screen in a world's look. `full` for its pages and cover, `accent` for the
 * screens where you edit it. The faces load in the background; Spectral stands in until they do.
 */
export function ThemeScope({
  look, placeHue, mode = 'full', className, style, children, as: Tag = 'div'
}: {
  look: WorldLook;
  placeHue?: number;
  mode?: 'full' | 'accent';
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
  as?: 'div' | 'section' | 'article';
}) {
  const colorMode = useColorMode();
  const [ready, setReady] = useState(look.type === 'classic');
  useEffect(() => {
    let live = true;
    setReady(look.type === 'classic');
    void loadPairing(look.type).then(() => { if (live) setReady(true); });
    return () => { live = false; };
  }, [look.type]);

  const vars = useMemo(() => {
    const base = lookVars(look, colorMode, placeHue);
    // Until the world's faces arrive, its text sets in Spectral instead of a fallback serif.
    // (Literal values: in full mode --font-read points at --w-font-read, so a var() would loop.)
    if (!ready) {
      base['--w-font-read'] = PAIRINGS.classic.read;
      base['--w-font-display'] = PAIRINGS.classic.display;
    }
    return { ...base, ...(mode === 'full' ? FULL : ACCENT) };
  }, [look, colorMode, placeHue, mode, ready]);

  const dark = vars['--w-dark'] === '1';
  return (
    <Tag
      data-world={mode}
      data-world-dark={dark ? '' : undefined}
      className={className}
      style={{ ...(vars as CSSProperties), ...(mode === 'full' ? { colorScheme: dark ? 'dark' : 'light' } : null), ...style }}
    >
      {children}
    </Tag>
  );
}
