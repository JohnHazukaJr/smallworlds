/**
 * Names models reach for over and over. In past test builds three of these surnames turned up
 * in a third of the worlds. A plan that uses one is asked for another name, once, unless the
 * author wrote it.
 */
const STOCK_NAMES = new Set([
  'elara', 'lyra', 'seraphina', 'seraphine', 'isolde', 'kael', 'kaelen', 'cael', 'caelan', 'corvin', 'orin', 'oren', 'silas', 'elias',
  'thorne', 'vane', 'voss', 'vance', 'vex', 'vell', 'blackwood', 'ashford', 'ravenwood', 'nightingale', 'sterling', 'hawthorne', 'whitmore'
]);

const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Which of these names use a stock one the author did not write themselves. */
export function stockNamed(names: string[], authorText: string): string[] {
  const theirs = new Set(words(authorText));
  return names.filter((name) => words(name).some((w) => STOCK_NAMES.has(w) && !theirs.has(w)));
}

const flat = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * The sentences in `quoted` that really are the author's: a model asked to copy what the author
 * said about someone may add to it, and only the author's own words may be kept as theirs.
 */
export function authorWords(quoted: string, authorText: string): string {
  const source = ` ${flat(authorText)} `;
  return (quoted.match(/[^.!?\n]+[.!?]*/g) ?? [])
    .map((s) => s.trim())
    .filter((s) => flat(s).length >= 8 && source.includes(` ${flat(s)} `))
    .join(' ')
    .slice(0, 600);
}
