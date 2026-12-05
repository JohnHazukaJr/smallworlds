import type { WorldTexture } from '../../types';

/**
 * Note: stroke-opacity on a child path replaces the group's value; it does not multiply.
 *
 * Surface textures as tiny SVG data URIs: no image files, a few hundred bytes each. Drawn in
 * black on light pages and white on dark ones, faint enough that text never fights them.
 */
function svg(body: string, size = 160): string {
  const doc = `<svg xmlns='http://www.w3.org/2000/svg' width='${size}' height='${size}' viewBox='0 0 ${size} ${size}'>${body}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(doc)}")`;
}

export function textureImage(texture: WorldTexture, dark: boolean): string {
  const ink = dark ? '#ffffff' : '#000000';
  switch (texture) {
    case 'grain':
      return svg(
        `<filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/>` +
        `<feColorMatrix values='0 0 0 0 ${dark ? 1 : 0} 0 0 0 0 ${dark ? 1 : 0} 0 0 0 0 ${dark ? 1 : 0} 0 0 0 ${dark ? 0.035 : 0.06} 0'/></filter>` +
        `<rect width='100%' height='100%' filter='url(#n)'/>`
      );
    case 'vellum':
      return svg(
        `<filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.012' numOctaves='3' stitchTiles='stitch'/>` +
        `<feColorMatrix values='0 0 0 0 ${dark ? 1 : 0} 0 0 0 0 ${dark ? 1 : 0} 0 0 0 0 ${dark ? 1 : 0} 0 0 0 ${dark ? 0.04 : 0.07} 0'/></filter>` +
        `<rect width='100%' height='100%' filter='url(#n)'/>`, 320
      );
    case 'linen':
      return svg(
        `<g stroke='${ink}' stroke-opacity='${dark ? 0.012 : 0.022}' stroke-width='1'>` +
        Array.from({ length: 40 }, (_, i) => `<path d='M0 ${i * 4 + (i % 3) * 0.7 + 0.5}H160'/><path d='M${i * 4 + (i % 2) * 0.9 + 0.5} 0V160' stroke-opacity='${dark ? 0.007 : 0.013}'/>`).join('') +
        `</g>`
      );
    case 'laid':
      return svg(
        `<g stroke='${ink}' stroke-opacity='${dark ? 0.014 : 0.03}'>` +
        Array.from({ length: 40 }, (_, i) => `<path d='M0 ${i * 4 + 0.5}H160' stroke-width='0.6'/>`).join('') +
        `<path d='M40.5 0V160M120.5 0V160' stroke-width='0.7' stroke-opacity='${dark ? 0.008 : 0.016}'/></g>`
      );
    case 'weave':
      return svg(
        `<g fill='${ink}' fill-opacity='${dark ? 0.012 : 0.02}'>` +
        Array.from({ length: 10 }, (_, y) => Array.from({ length: 10 }, (_, x) =>
          (x + y) % 2 ? `<rect x='${x * 16}' y='${y * 16}' width='16' height='8'/>` : `<rect x='${x * 16}' y='${y * 16 + 8}' width='8' height='8'/>`
        ).join('')).join('') +
        `</g>`
      );
    case 'starfield': {
      // Fixed positions, so the sky is the same on every visit.
      let seed = 7;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      const stars = Array.from({ length: 28 }, () =>
        `<circle cx='${(rnd() * 320).toFixed(1)}' cy='${(rnd() * 320).toFixed(1)}' r='${(0.4 + rnd() * 0.9).toFixed(2)}'/>`
      ).join('');
      return svg(`<g fill='${dark ? '#ffffff' : '#000000'}' fill-opacity='${dark ? 0.32 : 0.12}'>${stars}</g>`, 320);
    }
    default:
      return 'none';
  }
}

export const TEXTURE_LABELS: Record<WorldTexture, string> = {
  none: 'Plain', grain: 'Grain', linen: 'Linen', laid: 'Laid paper', vellum: 'Vellum', starfield: 'Stars', weave: 'Weave'
};
