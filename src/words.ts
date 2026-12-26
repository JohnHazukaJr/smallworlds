/** Words as names are compared by: lower case, without a possessive or plural ending. */
const singular = (word: string) =>
  (/(?:ch|sh|x|ss|zz)es$/.test(word) ? word.slice(0, -2) : word.length > 3 && /[^su]s$/.test(word) ? word.slice(0, -1) : word);

export const wordsIn = (text: string): string[] =>
  (text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).map((w) => singular(w.replace(/['’]s?$/, '')));
