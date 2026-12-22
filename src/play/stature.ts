import type { Character } from '../types';

/**
 * How tall someone is, in metres, from their own card. Play stands people side by side and looks
 * at them from the player's own eye level, so a tall man and a small child must not come out the
 * same size. Only the card's words count: with none, everyone is the same average height.
 */
const AVERAGE = 1.7;

/** Rough height by age for someone still growing. */
const GROWING: ReadonlyArray<readonly [age: number, metres: number]> = [
  [1, 0.75], [2, 0.87], [3, 0.95], [4, 1.02], [5, 1.09], [6, 1.15], [7, 1.22], [8, 1.28], [9, 1.33],
  [10, 1.38], [11, 1.44], [12, 1.5], [13, 1.56], [14, 1.62], [15, 1.66], [16, 1.68]
];

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11
};

/** A height written as a measure: "1.82 m", "182 cm", 5'11", "six foot two". */
function measured(text: string): number | null {
  const metres = text.match(/\b([12][.,]\d{1,2})\s*(?:m|metres?|meters?)\b/i);
  if (metres) return Number(metres[1].replace(',', '.'));
  const cm = text.match(/\b(\d{2,3})\s*(?:cm|centimet(?:re|er)s?)\b/i);
  if (cm) return Number(cm[1]) / 100;
  const feet = text.match(/\b([3-7])\s*(?:['’′]|ft\b\.?|foot\b|feet\b)\s*(\d{1,2})?/i);
  if (feet) return Number(feet[1]) * 0.3048 + Number(feet[2] ?? 0) * 0.0254;
  const words = text.match(/\b(four|five|six|seven)[\s-](?:foot|feet)(?:[\s-](one|two|three|four|five|six|seven|eight|nine|ten|eleven)\b)?/i);
  if (words) {
    return NUMBER_WORDS[words[1].toLowerCase()] * 0.3048 + (NUMBER_WORDS[words[2]?.toLowerCase() ?? ''] ?? 0) * 0.0254;
  }
  return null;
}

/** After "tall" or "short": it is about hair or clothes, not the person. */
const NOT_THE_PERSON = '(?!\\s+(?:\\w+\\s+)?(?:hair|coats?|boots?|jackets?|skirts?|dress|sleeves?|beard|hats?|collars?|nails|curls|bob|crop|cut|temper|fuse|shorts|cloak|apron|braids?|ponytail|heels?|order|stor(?:y|ies)|tales?|memory|breath|scars?|hands|feet|nose|mouth|ears|teeth|frame of mind)\\b)';

/** Words for height, in metres above or below average. */
function described(text: string): number {
  const says = (words: string) => new RegExp(`\\b(?:${words})\\b${NOT_THE_PERSON}`, 'i').test(text);
  if (says('(?:very|unusually|strikingly|remarkably|extremely) tall|towering|giant|enormous')) return 0.2;
  if (says('tall|lanky|rangy')) return 0.1;
  if (says('(?:very|unusually|remarkably|extremely) short|tiny|diminutive')) return -0.18;
  if (says('short|petite|small|slight')) return -0.1;
  return 0;
}

export function heightOf(c: Pick<Character, 'age' | 'appearance' | 'looks'>): number {
  const text = [c.looks?.body, c.appearance].filter(Boolean).join('. ');
  const exact = measured(text);
  if (exact && exact >= 0.6 && exact <= 2.4) return Math.round(exact * 100) / 100;
  const years = Number((c.age ?? '').match(/\b(\d{1,3})\b/)?.[1] ?? NaN);
  const base = years > 0 && years < 17
    ? GROWING[Math.min(GROWING.length, Math.max(1, Math.floor(years))) - 1][1]
    : AVERAGE;
  // "Tall for his age" moves a child less than it moves an adult.
  return Math.round((base + described(text) * (base / AVERAGE)) * 100) / 100;
}
