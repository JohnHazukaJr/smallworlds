import { describe, expect, it } from 'vitest';
import {
  BIBLE_SECTIONS, bibleFor, composeBible, fillerIn, isSectionedBible, missingSections, parseBible,
  rankedBibleSections, sectionBody, withSection
} from './worldBible';

const bible = [
  'A port where every debt is public record.',
  '## Setting\nSaltmere clings to a tidal shelf; the Long Room keeps the ledgers.',
  '## How the world works\nA spoken oath binds. Breaking one costs the oath-breaker their name in the ledger.',
  '## Power and factions\nThe Harbour Guild owns the cranes. The Registry owns the books. They have not spoken in a year.',
  '## Daily life and custom\nDebtors wear a grey cord. Nobody shakes hands over water.',
  '## History that still bites\nThe Drowning of 812 emptied the lower town.',
  '## Tensions now\nThe grain ship is late and the Guild blames the Registry.',
  '## Tone and texture\nWet stone, ink, salt. Quiet menace, never melodrama.'
].join('\n\n');

describe('parseBible and composeBible', () => {
  it('keeps the author notes and every section, in order', () => {
    const parsed = parseBible(bible);
    expect(parsed.preamble).toBe('A port where every debt is public record.');
    expect(parsed.sections.map((s) => s.key)).toEqual(BIBLE_SECTIONS.map((d) => d.key));
    expect(composeBible(parsed)).toBe(bible);
  });

  it('recognises headings an author might use for the same thing', () => {
    const parsed = parseBible('## Magic\nIt costs blood.\n\n## Factions\nTwo guilds.');
    expect(parsed.sections.map((s) => s.key)).toEqual(['laws', 'powers']);
  });

  it('keeps headings it does not know, after the known ones', () => {
    const text = '## Recipes\nEel pie.\n\n## Setting\nA port.';
    expect(composeBible(parseBible(text))).toBe('## Setting\nA port.\n\n## Recipes\nEel pie.');
  });
});

describe('withSection', () => {
  it('replaces one section and leaves the rest', () => {
    const next = withSection(bible, 'laws', 'Oaths bind, and cost a year of life.');
    expect(sectionBody(next, 'laws')).toBe('Oaths bind, and cost a year of life.');
    expect(sectionBody(next, 'setting')).toBe(sectionBody(bible, 'setting'));
    expect(parseBible(next).preamble).toBe('A port where every debt is public record.');
  });

  it('removes a section when given nothing', () => {
    expect(missingSections(withSection(bible, 'tone', ''))).toEqual(['tone']);
  });
});

describe('isSectionedBible', () => {
  it('needs most sections written', () => {
    expect(isSectionedBible(bible)).toBe(true);
    expect(isSectionedBible('A long paragraph of notes. '.repeat(40))).toBe(false);
    expect(isSectionedBible('## Setting\nA port.\n\n## Tone\nWet.')).toBe(false);
  });
});

describe('bibleFor', () => {
  it('sends the author notes first, then the sections the purpose needs', () => {
    const out = bibleFor(bible, 'scene', 4000);
    expect(out.startsWith('A port where every debt is public record.')).toBe(true);
    expect(out.indexOf('How the world works:')).toBeLessThan(out.indexOf('Setting:'));
    expect(out).toContain('Tone and texture:');
    expect(out).not.toContain('Daily life and custom:');
  });

  it('stays within the cap and keeps a little of every section', () => {
    const out = bibleFor(bible, 'review', 400);
    expect(out.length).toBeLessThanOrEqual(400);
    for (const d of BIBLE_SECTIONS) expect(out).toContain(`${d.title}:`);
  });

  it('clips an older bible with no sections whole', () => {
    expect(bibleFor('x'.repeat(5000), 'character', 300)).toHaveLength(300);
  });
});

describe('rankedBibleSections', () => {
  it('brings in the situational sections the moment touches', () => {
    const out = rankedBibleSections(bible, 'Who at the Guild let the cranes stand idle?', 1);
    expect(out).toContain('Power and factions:');
    expect(out).not.toContain('Setting:');
  });

  it('sends nothing when nothing matches', () => {
    expect(rankedBibleSections(bible, 'zzz qqq', 2)).toBe('');
  });
});

describe('fillerIn', () => {
  it('finds stock phrases', () => {
    expect(fillerIn('An ancient evil stirs, shrouded in mystery.')).toEqual(['ancient evil', 'shrouded in mystery']);
  });
});
