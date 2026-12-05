/**
 * Color math for world palettes: OKLCH (a perceptual space, so hue and lightness behave) to sRGB,
 * gamut fitting, and WCAG contrast. Small enough to own instead of a dependency.
 */

export interface Oklch { l: number; c: number; h: number }
type Rgb = [number, number, number];

function oklchToLinearRgb({ l, c, h }: Oklch): Rgb {
  const hr = (h * Math.PI) / 180;
  const a = c * Math.cos(hr);
  const b = c * Math.sin(hr);
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const L = l_ ** 3, M = m_ ** 3, S = s_ ** 3;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S
  ];
}

const inGamut = (rgb: Rgb) => rgb.every((v) => v >= -0.0005 && v <= 1.0005);

/** Lower chroma until the color fits in sRGB; hue and lightness hold. */
export function fitGamut(color: Oklch): Oklch {
  if (inGamut(oklchToLinearRgb(color))) return color;
  let lo = 0, hi = color.c;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut(oklchToLinearRgb({ ...color, c: mid }))) lo = mid; else hi = mid;
  }
  return { ...color, c: lo };
}

const encode = (v: number) => {
  const x = Math.min(1, Math.max(0, v));
  return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
};

export function toHex(color: Oklch): string {
  const rgb = oklchToLinearRgb(fitGamut(color)).map(encode);
  return `#${rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** WCAG relative luminance of a color, from its linear RGB. */
export function luminance(color: Oklch): number {
  const [r, g, b] = oklchToLinearRgb(fitGamut(color)).map((v) => Math.min(1, Math.max(0, v)));
  // The encode/decode round trip is what WCAG measures; linear values are already decoded.
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: Oklch, b: Oklch): number {
  const la = luminance(a), lb = luminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Move a color's lightness away from the background until it reaches the contrast asked for.
 * Darker on a light ground, lighter on a dark one. Chroma eases off as it nears black or white.
 */
export function ensureContrast(fg: Oklch, bg: Oklch, min: number): Oklch {
  if (contrast(fg, bg) >= min) return fg;
  const darker = bg.l > 0.5;
  let color = fg;
  for (let i = 0; i < 60 && contrast(color, bg) < min; i++) {
    const l = Math.min(1, Math.max(0, color.l + (darker ? -0.015 : 0.015)));
    const edge = darker ? l : 1 - l;
    color = { l, c: Math.min(color.c, 0.02 + edge * 0.3), h: color.h };
    if (l === 0 || l === 1) break;
  }
  return color;
}
