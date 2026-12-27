/** Words as names are compared by: lower case, without a possessive or plural ending. */
const singular = (word: string) =>
  (/(?:ch|sh|x|ss|zz)es$/.test(word) ? word.slice(0, -2) : word.length > 3 && /[^su]s$/.test(word) ? word.slice(0, -1) : word);

export const wordsIn = (text: string): string[] =>
  (text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).map((w) => singular(w.replace(/['’]s?$/, '')));

const SHORTENED = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|St|Jr|Sr|Mt|Prof|vs|etc)\.$/;

/**
 * Text cut to a length where a reader would stop: after its last whole sentence when that keeps
 * more than half of it, or else between two words. Line breaks become spaces.
 */
export function clip(text: string | undefined, max: number): string {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  let end = 0;
  for (const stop of flat.slice(0, max + 1).matchAll(/[.!?…]["'”’)]*(?= )/g)) {
    if (!SHORTENED.test(flat.slice(0, stop.index + 1))) end = stop.index + stop[0].length;
  }
  if (end > max / 2) return flat.slice(0, end);
  const cut = flat.slice(0, max);
  const word = cut.lastIndexOf(' ');
  return `${(word > max / 2 ? cut.slice(0, word) : cut.slice(0, max - 1)).replace(/[\s.,;:–—-]+$/, '')}…`;
}
