import { describe, expect, it } from 'vitest';
import { alsoFrom, LORE_CAP, loreAfterChapter, loreBrief, loreFor, loreLines, loreNamed } from './lore';
import type { LoreEntry } from './types';

const entry = (name: string, text = `${name} is known to everyone here.`, over: Partial<LoreEntry> = {}): LoreEntry => ({ id: name, name, text, ...over });
const tide = entry('Tide Court', 'The Tide Court settles quarrels between boats. It sits on the first Monday, in the net loft. Nobody appeals.', { also: ['the Court'] });
const book = [
  tide,
  entry('Skerry', 'A game with six flat stones and a chalk line.', { also: ['skerries', 'stones'] }),
  entry('The Great Drowning', 'Forty years ago the winter fleet did not come back.', { also: ['the Drowning'] }),
  entry('Harbour dues', 'Every boat pays a tenth.'),
  entry('Harbour')
];
const names = (texts: string[], limit?: number) => loreFor(book, texts, limit).map((e) => e.name);

describe('which entries come up', () => {
  it('goes by name, by the other words for it, and by whole words only', () => {
    expect(names(['I ask Ada about the Tide Court.'])).toEqual(['Tide Court']);
    expect(names(['what did the court say??'])).toEqual(['Tide Court']);
    expect(names(['"Fancy a game of skerry?" I say.'])).toEqual(['Skerry']);
    expect(names(["The tide court's ruling stands."])).toEqual(['Tide Court']);
    expect(names(['The courtyard is empty and the tidemark is high.'])).toEqual([]);
    expect(names(['I say nothing.'])).toEqual([]);
    expect(loreFor(undefined, ['the Court'])).toEqual([]);
  });

  it('the longest name wins where two overlap', () => {
    expect(names(['Who pays harbour dues now?'])).toEqual(['Harbour dues']);
    expect(names(['Harbour dues. All over the harbour.'])).toEqual(['Harbour', 'Harbour dues']);
  });

  it('what the player names goes before what the page did, and the last thing named before the first', () => {
    expect(names(['Tell me about the Drowning.', 'They play skerry while the Tide Court sits.'])).toEqual(['The Great Drowning', 'Tide Court', 'Skerry']);
    expect(names(['Tell me about the Drowning.', 'They play skerry while the Tide Court sits.'], 2)).toEqual(['The Great Drowning', 'Tide Court']);
  });

  it('one with nothing written in it yet never comes up', () => {
    expect(loreFor([entry('Skerry', '')], ['skerry'])).toEqual([]);
    expect(loreFor([entry('Skerry', '', { now: 'Banned.' })], ['skerry'])).toHaveLength(1);
  });
});

describe('entries as the writer reads them', () => {
  it('each stands on its own, with how it is now', () => {
    expect(loreLines([{ ...tide, now: 'It has not sat since the fire.' }], 900)).toEqual([`Tide Court: ${tide.text} Now: It has not sat since the fire.`]);
  });

  it('as many as fit, and the first one always', () => {
    const long = book.map((e) => ({ ...e, text: 'x'.repeat(300) }));
    expect(loreLines(long, 700)).toHaveLength(2);
    expect(loreLines(long, 100)).toHaveLength(1);
    expect(loreLines(long, 100)[0].length).toBe(100);
  });

  it('for planning: what the matter names in full, the rest in a line, and names when room runs out', () => {
    const brief = loreBrief(book, 'Ada is called before the Tide Court', 2000);
    expect(brief.split('\n')[0]).toBe(`- Tide Court: ${tide.text}`);
    expect(brief).toContain('- Skerry: A game with six flat stones and a chalk line.');
    expect(loreBrief([tide], '', 2000)).toBe('- Tide Court: The Tide Court settles quarrels between boats.');
    const tight = loreBrief(book, 'the Court', 180);
    expect(tight.split('\n').at(-1)).toMatch(/^- Also: .*The Great Drowning/);
    expect(loreBrief(undefined, 'anything', 500)).toBe('');
  });
});

describe('what a chapter adds', () => {
  const after = (rows: unknown[], taken: string[] = []) => loreAfterChapter(book, rows as never, taken, () => 'new');

  it('something new about the world stands beside the rest', () => {
    const next = after([{ name: 'the Lamplighters', text: 'A guild of six who keep the harbour lamps lit, paid by the Court.' }]);
    expect(next).toHaveLength(book.length + 1);
    expect(next!.at(-1)).toEqual({ id: 'new', name: 'Lamplighters', text: 'A guild of six who keep the harbour lamps lit, paid by the Court.', by: 'story' });
  });

  it('something it changed keeps what was written and says how it stands', () => {
    const next = after([{ name: 'the Court', text: 'Something else entirely, twenty words long.', now: 'It has not sat since the fire.' }]);
    expect(next![0]).toEqual({ ...tide, now: 'It has not sat since the fire.' });
    expect(loreAfterChapter(next!, [{ name: 'Tide Court', now: 'It has not sat since the fire' }], [])).toBeNull();
  });

  it('nothing for a person or a place, a bare name, or a third one', () => {
    expect(after([{ name: 'Ada Vane', text: 'She keeps the books at the Long Room bar.' }, { name: 'Long Room', text: 'A bar on the quay with a low ceiling.' }], ['Ada Vane', 'The Long Room'])).toBeNull();
    expect(after([{ name: 'Smoke Night' }, { name: '', text: 'A night of fires along the whole shore.' }, { name: 'Tide Court', now: '' }])).toBeNull();
    const many = after(['One', 'Two', 'Three'].map((n) => ({ name: `Guild ${n}`, text: `The guild called ${n} works the north quay.` })));
    expect(many!.map((e) => e.name).slice(book.length)).toEqual(['Guild One', 'Guild Two']);
  });

  it('a full book takes no more, and still changes', () => {
    const full = Array.from({ length: LORE_CAP }, (_, i) => entry(`Guild ${i}`));
    expect(loreAfterChapter(full, [{ name: 'Lamplighters', text: 'A guild of six who keep the lamps lit.' }], [])).toBeNull();
    expect(loreAfterChapter(full, [{ name: 'Guild 3', now: 'Broken up.' }], [])).toHaveLength(LORE_CAP);
  });
});

it('other names are typed with commas, and an entry answers to each', () => {
  expect(alsoFrom(' the Court , , stones;the Court')).toEqual(['the Court', 'stones']);
  expect(loreNamed(book, 'Stones')?.name).toBe('Skerry');
  expect(loreNamed(book, 'the')).toBeUndefined();
});
