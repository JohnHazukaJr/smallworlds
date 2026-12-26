import { describe, expect, it } from 'vitest';
import type { Episode, Season } from './types';
import { earlierSeasons, lineOf, recalledChapter, soFarLines, toldChapters } from './storySoFar';

const chapter = (number: number, recap: string, over: Partial<Episode> = {}) => ({
  id: `e${number}`, number, title: '', location: 'Great Hall', status: 'ended', castIds: [], wrap: { recap, beats: [], guestEffects: [] }, ...over
}) as unknown as Episode;
const withLine = (ep: Episode, line: string, title = ''): Episode => ({ ...ep, title, wrap: { ...ep.wrap!, line } });

describe('a line for each chapter', () => {
  it('its own line and title, or the start of its recap', () => {
    const chapters = [
      withLine(chapter(1, 'Long.'), 'Sam meets Rose on the train and lies about the owl.', 'The Wrong Carriage'),
      chapter(2, 'The feast ran late and nobody noticed the empty chair. Then the lamps went out. Rose left.', { title: 'Great Hall' })
    ];
    expect(soFarLines(chapters)).toEqual([
      '1. The Wrong Carriage: Sam meets Rose on the train and lies about the owl.',
      '2. The feast ran late and nobody noticed the empty chair.'
    ]);
    expect(lineOf(chapter(3, 'Short.'))).toBe('Short.');
  });

  it('forty chapters still fit, every one of them', () => {
    const many = Array.from({ length: 40 }, (_, i) => withLine(chapter(i + 1, 'x'), `Something happened that took a good many words to put down on paper, number ${i + 1}, and it changed things for everybody.`));
    const lines = soFarLines(many);
    expect(lines).toHaveLength(40);
    expect(lines.join('\n').length).toBeLessThan(3400);
  });

  it('only chapters that ended and were filed count, in order', () => {
    expect(toldChapters([chapter(3, 'c'), chapter(1, 'a'), chapter(4, 'd', { status: 'active' }), chapter(2, '  ')]).map((e) => e.number)).toEqual([1, 3]);
  });
});

describe('earlier seasons', () => {
  const season = (number: number, over: Partial<Season> = {}) => ({ number, title: '', bible: null, ...over }) as unknown as Season;
  it('each in a line, all but the last, which is told in full', () => {
    const seasons = [
      season(1, { title: 'The Unsigned Letter', inShort: 'The school was saved, and Ada left for the city.' }),
      season(2, { title: 'The Long Winter' }),
      season(3, { bible: { recap: 'Snow closed the pass, and the ghosts went on strike.', carriedBeats: [], offscreenChanges: '' } }),
      season(4)
    ];
    expect(earlierSeasons(seasons, { number: 4 })).toEqual([
      'Season 1, "The Unsigned Letter": The school was saved, and Ada left for the city.',
      'Season 2, "The Long Winter": Snow closed the pass, and the ghosts went on strike.'
    ]);
    expect(earlierSeasons(seasons, { number: 2 })).toEqual([]);
  });
});

describe('looking back', () => {
  const chapters = [
    chapter(1, 'Sam and Rose found a green glove in the greenhouse. The inspector, Pettigrew, had lost it and would not say how.'),
    chapter(2, 'The inspector searched the dormitories. Rose hid the letters under a loose board.'),
    chapter(3, 'Snow closed the pass. The inspector caught a cold and Sam brought him soup.'),
    chapter(4, 'The choir sang badly. Sam danced with Rose until the candles burned down.'),
    chapter(5, 'The inspector left at dawn without his trunk.'),
    chapter(6, 'Exams began, and Rose fell asleep over her paper.')
  ];
  const to = (move: string) => recalledChapter(move, chapters, ['Sam', 'Rose'])?.number ?? null;

  it('to the chapter that alone had what the move speaks of', () => {
    expect(to('"Do you remember the glove we found?"')).toBe(1);
    expect(to('I ask who Pettigrew really was.')).toBe(1);
    expect(to('"That night we danced, the candles…"')).toBe(4);
    expect(to('I lift the loose board and take out the letters.')).toBe(2);
    expect(recalledChapter('"Where is the key to the old mill?"', [...chapters.slice(0, 3), chapter(4, 'Ada gave Sam a key and never said what it was for: the mill on the marsh.'), chapter(5, 'Rain.')])?.number).toBe(4);
  });

  it('not for a word that happens to match, or a name that is here anyway', () => {
    expect(to('I pull on a glove and open the door.')).toBeNull();
    expect(to('"Rose, come here."')).toBeNull();
    expect(to('I wonder about the inspector.')).toBeNull();
    expect(to('I go to bed.')).toBeNull();
    expect(to('')).toBeNull();
  });

  it('nor for the chapter just before, which is told in full already', () => {
    expect(to('"Remember falling asleep in the exams?"')).toBeNull();
    expect(recalledChapter('Remember the glove?', chapters.slice(0, 1))).toBeNull();
  });
});
