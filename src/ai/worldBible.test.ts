import { describe, expect, it } from 'vitest';
import { BIBLE_SECTIONS, bibleFor, composeBible, fillerIn, hiddenTruth, isSectionedBible, missingSections, optionalSections, parseBible, rankedBibleSections, sectionBody, withSection, NOTES_CAP, NOTES_HEAD, notesWithin } from './worldBible';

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

  it('keeps an older world\'s own headings', () => {
    expect(withSection(bible, 'tensions', 'The ship is in.')).toContain('## Tensions now\nThe ship is in.');
    expect(withSection('Notes.', 'tensions', 'The ship is in.')).toContain('## What\'s going on now\nThe ship is in.');
  });

  it('never asks an everyday world for laws, factions, or history', () => {
    const small = ['setting', 'life', 'tensions', 'tone'].reduce((t, k) => withSection(t, k as never, 'Text.'), 'A high school.');
    expect(missingSections(small)).toEqual([]);
    expect(isSectionedBible(small)).toBe(true);
    expect(optionalSections(small)).toEqual(['laws', 'powers', 'history']);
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
    expect(out.startsWith(`${NOTES_HEAD}\nA port where every debt is public record.`)).toBe(true);
    expect(out.indexOf('How the world works:')).toBeLessThan(out.indexOf('Setting:'));
    expect(out).toContain('Tone and texture:');
    expect(out).not.toContain('Daily life and custom:');
  });

  it('keeps the sections within the cap and a little of every one, with the notes on top', () => {
    const out = bibleFor(bible, 'review', 400);
    const notes = `${NOTES_HEAD}\n${parseBible(bible).preamble}\n\n`;
    expect(out.startsWith(notes)).toBe(true);
    expect(out.length - notes.length).toBeLessThanOrEqual(400);
    for (const s of parseBible(bible).sections) expect(out).toContain(`${s.title}:`);
  });

  it('gives a drafting call long notes whole, never a share of the cap', () => {
    const notes = 'Rosa is a night nurse. '.repeat(90).trim();
    const long = `${notes}\n\n${BIBLE_SECTIONS.map((d) => `## ${d.title}\n${'Words here. '.repeat(60)}`).join('\n\n')}`;
    const out = bibleFor(long, 'character', 2600);
    expect(out).toContain(notes);
    expect(out).toContain('Setting:');
  });

  it('keeps the scene writer within its cap, the notes taking at most half', () => {
    const notes = 'Rosa is a night nurse. '.repeat(90).trim();
    const long = `${notes}\n\n${BIBLE_SECTIONS.map((d) => `## ${d.title}\n${'Words here. '.repeat(60)}`).join('\n\n')}`;
    const out = bibleFor(long, 'scene', 1200);
    expect(out.length).toBeLessThanOrEqual(1200);
    expect(out).toContain('How the world works:');
  });

  it('leaves the notes out for a person, as before', () => {
    expect(bibleFor(bible, 'scene', 4000, { notes: false })).not.toContain(NOTES_HEAD);
  });

  it('clips an older bible with no sections whole, as notes', () => {
    expect(bibleFor('x'.repeat(5000), 'character', 300)).toHaveLength(NOTES_CAP);
    expect(bibleFor('x'.repeat(5000), 'scene', 300)).toHaveLength(300);
  });
});

describe('notesWithin', () => {
  it('clips the notes before the answers', () => {
    const preamble = `${'I play Eli. '.repeat(80).trim()}\n\nFrom my answers:\nQ: Who knows? A: Nobody.`;
    const out = notesWithin(preamble, 300);
    expect(out.length).toBeLessThanOrEqual(300);
    expect(out.endsWith('From my answers:\nQ: Who knows? A: Nobody.')).toBe(true);
  });

  it('leaves notes that fit alone', () => {
    expect(notesWithin('Short notes.', 300)).toBe('Short notes.');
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

describe('hidden truths', () => {
  const town = [
    'Eli is seventeen.',
    '',
    '## Setting',
    'Harlow Creek, Nebraska, now. Pickups and a grain elevator.',
    '',
    '## Tensions now',
    'The co-op merger vote is next month.',
    'What nobody in town knows: old Sheriff Dunn falsified the barn fire report.',
    'Hidden: the mayor owes the bank.',
    '',
    '## Tone and texture',
    'Warm, slow, sun on gravel.'
  ].join('\n');

  it('knows a hidden truth when it sees one', () => {
    expect(hiddenTruth('What nobody in town knows: old Sheriff Dunn falsified the barn fire report.')).toBe(true);
    expect(hiddenTruth('Hidden: the mayor owes the bank.')).toBe(true);
    expect(hiddenTruth('June secretly pays his tab.')).toBe(true);
    expect(hiddenTruth('Only Rosa knows where the key is.')).toBe(true);
    expect(hiddenTruth('The co-op merger vote is next month.')).toBe(false);
  });

  it('gives a person the world without its tone or its hidden truths; the narrator keeps both', () => {
    const person = bibleFor(town, 'person', 700, { notes: false, secrets: false });
    expect(person).toContain('Harlow Creek');
    expect(person).not.toMatch(/Warm, slow|Eli is seventeen/);
    const ranked = rankedBibleSections(town, 'merger vote barn fire', 1, 500, { secrets: false });
    expect(ranked).toContain('merger vote');
    expect(ranked).not.toMatch(/falsified|owes the bank/);
    expect(bibleFor(town, 'scene', 1000)).toContain('Warm, slow');
    expect(rankedBibleSections(town, 'merger vote barn fire', 1, 500)).toContain('falsified');
  });
});

describe('fillerIn', () => {
  it('finds stock phrases', () => {
    expect(fillerIn('An ancient evil stirs, shrouded in mystery.')).toEqual(['ancient evil', 'shrouded in mystery']);
  });
});
