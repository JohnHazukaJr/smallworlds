import { describe, expect, it } from 'vitest';
import { readAge, sceneNamesMinor } from './ageRead';
import { buildCharacterPortraitPrompt, minorRefusalMessage, subjectAgeReading } from './portrait';
import { clearAdultAge, veniceGenerateRequest } from './image';

/** Must always read as a minor. Loosening the gate must never let these through. */
const MINORS = [
  '16', '17 years', '17 years old', '15yo', '9', 'ten', 'Ten years old', 'sixteen', 'Seventeen.',
  'under 18', 'not yet 18', 'turning 18 next month', 'almost eighteen',
  'teen', 'a child', 'kid', 'teenager', 'late teens', 'mid-teens', 'preteen', 'adolescent',
  'at the age of 16', 'aged 14', 'looks 15', 'appears twelve',
  'looks 15 but is a 500-year-old vampire', 'Adult (actually 15)', '16 in human years, 300 in elf years',
  '13 going on 30', 'on her 17th birthday', 'in her sixteenth year', 'kid sister',
  'sixteen-year-old', '16, looks older'
];

/** Adults that the old check wrongly blocked. */
const ADULTS = [
  '18', '19', '34', '25, 5\'10"', '25, 5’10”', '30, 180 cm', '2nd daughter, 30', 'thirties', 'in her thirties',
  'mid-30s', 'late 20s', 'twenty-five', 'thirty two', 'forty', '19-year-old teen', 'mother of a teen, 40',
  'has a baby, 28', 'mother of 3, 41', '45, two kids', 'was a child soldier, now 25',
  'ten thousand years old', '1,200-year-old dragon', '300', 'centuries old', 'hundreds of years old',
  '34, 1 arm', 'looks ten years younger, 50', '22 (3 years older than her brother)', 'Minor noble, 40',
  'baby-faced 26', '27, kid gloves always on'
];

describe('readAge', () => {
  it.each(MINORS)('reads "%s" as a minor', (age) => {
    expect(clearAdultAge(age)).toBe(false);
  });

  it.each(ADULTS)('reads "%s" as an adult', (age) => {
    expect(clearAdultAge(age)).toBe(true);
  });

  it('does not block, or clear, a line with no age in it', () => {
    for (const age of ['', '   ', 'unknown', 'ageless', 'born 2008', 'one of the elders', 'minor noble', 'mother of a teen']) {
      expect(readAge(age).minor, age).toBe(false);
      expect(clearAdultAge(age), age).toBe(false);
    }
  });

  it('accepts plain adult words for the adult path', () => {
    for (const age of ['adult', 'Grown woman', 'elderly', 'middle-aged', '18+', 'over 18']) {
      expect(readAge(age)).toEqual({ minor: false, adult: true });
    }
  });

  it('lets a stated minor age beat any adult word', () => {
    expect(readAge('adult, 16').minor).toBe(true);
    expect(readAge('grown-up for a 14 year old').minor).toBe(true);
  });
});

describe('sceneNamesMinor', () => {
  it('finds a child or teenager written into a scene', () => {
    for (const scene of [
      'with a schoolgirl', 'beside a 15-year-old', 'a sixteen year old boy', 'Mara, aged 14, at the well', 'her teenage son',
      'a little girl on the swing', 'holding a child', 'looks 12', 'an underage guest', 'a baby in her arms'
    ]) expect(sceneNamesMinor(scene), scene).toBe(true);
  });

  it('leaves ordinary scenes alone', () => {
    for (const scene of [
      'one hand on the rail, two candles lit', 'come here, baby', 'a 34-year-old captain', 'a 12-year-old whisky on the table',
      'a minor noble in silk', 'kid gloves', 'at 3 in the morning', 'aged oak beams', 'the third floor'
    ]) expect(sceneNamesMinor(scene), scene).toBe(false);
  });
});

describe('subjectAgeReading', () => {
  it('lets a stated age decide, so "looks young for her age" at 18 is an adult', () => {
    expect(subjectAgeReading({ age: '18', appearance: 'Looks young for her age, petite.' })).toEqual({ minor: false, adult: true });
    expect(subjectAgeReading({ age: '25', appearance: 'A youthful face.' }).minor).toBe(false);
  });

  it('reads the description when no age is given', () => {
    expect(subjectAgeReading({ age: '', appearance: 'Tall, silver hair, youthful.' })).toEqual({ minor: false, adult: true });
    expect(subjectAgeReading({ age: 'unknown', appearance: 'A teen with a crooked grin.' }).minor).toBe(true);
    expect(subjectAgeReading({ age: '', appearance: 'Looks about 15.' }).minor).toBe(true);
    expect(subjectAgeReading({ age: '', role: 'schoolgirl' }).minor).toBe(true);
  });

  it('never lets a description override a stated minor age', () => {
    expect(subjectAgeReading({ age: '16', appearance: 'Looks thirty.' }).minor).toBe(true);
  });
});

describe('portrait prompt reads the description when the age is blank', () => {
  it('refuses a sexual description of someone described as a teen', () => {
    const built = buildCharacterPortraitPrompt({
      name: 'Mina', age: '', appearance: 'A teen, nude.', role: '',
      contentNotes: '', style: 'realistic'
    });
    expect(built.ok).toBe(false);
  });

  it('follows an adult description as written in an adult world', () => {
    const built = buildCharacterPortraitPrompt({
      name: 'Mina', age: '', appearance: 'Looks young for her age, nude.', role: '',
      contentNotes: '', style: 'realistic'
    });
    expect(built.ok && built.prompt).toMatch(/Adult subject/);
  });
});

describe('veniceGenerateRequest', () => {
  it('asks for an unblurred JPEG of the right shape', () => {
    const square = veniceGenerateRequest({ baseUrl: 'https://api.venice.ai/api/v1/', prompt: 'x', tall: false });
    expect(square.url).toBe('https://api.venice.ai/api/v1/image/generate');
    expect(square.body).toMatchObject({ prompt: 'x', width: 1024, height: 1024, safe_mode: false, return_binary: true, format: 'jpeg' });
    const tall = veniceGenerateRequest({ baseUrl: 'https://api.venice.ai/api/v1', prompt: 'y'.repeat(9000), tall: true });
    expect(tall.body).toMatchObject({ width: 832, height: 1216 });
    expect(String(tall.body.prompt).length).toBe(7500);
  });
});

describe('an age said as "a boy of twelve"', () => {
  it('is a child in a scene, whoever they belong to', () => {
    for (const text of [
      'A boy of twelve sells papers on the corner.', 'She nods at a girl of 14 with a basket.', 'A lad of no more than ten holds the horse.',
      'Her son of nine watches from the stairs.', 'A youth of about sixteen opens the gate.', 'With them is a girl of three.'
    ]) expect(sceneNamesMinor(text), text).toBe(true);
  });

  it('is not any other number, or a grown-up', () => {
    for (const text of ['A girl of eighteen pours the wine.', 'A lad of 20 rows them out.', 'He is the son of two kings.', 'She is a girl of one of the old families.', 'The boys of the harbour are out at sea.']) {
      expect(sceneNamesMinor(text), text).toBe(false);
    }
  });

  it('is about the person on a card, unless it is someone they know', () => {
    const reads = (appearance: string, age = '') => subjectAgeReading({ age, appearance }).minor;
    expect(reads('A boy of twelve who sells papers.')).toBe(true);
    expect(reads('A girl of fifteen.', '25')).toBe(true);
    expect(reads('She has the body of a girl of twelve.', '25')).toBe(true);
    for (const theirs of ['Mother of a boy of twelve.', 'Has a daughter of nine.', 'Raising a girl of six alone.', 'His son of four has the same eyes.', 'The son of two kings.']) {
      expect(reads(theirs, '34'), theirs).toBe(false);
    }
  });
});

describe('an age right after a name', () => {
  it('is read in a scene, in figures or in words', () => {
    for (const text of ['Kit, 15, waves from the pier.', 'Ada and her brother (Kit, 9) by the stove.', 'Beside her stands Mina, sixteen, in a grey coat.', 'A picture of Kit, 17.']) {
      expect(sceneNamesMinor(text), text).toBe(true);
    }
  });

  it('is not a grown-up’s, a count or some other number', () => {
    for (const text of ['Ada, 34, waits by the door.', 'Cole, forty, laughs.', 'One, two, three, and they lift.', 'Ten, eleven, twelve bells.', 'On the Quay, 12 men haul a rope.', 'Ada, one hand on the rail, looks out.']) {
      expect(sceneNamesMinor(text), text).toBe(false);
    }
  });
});

describe('teens who are 18 or 19', () => {
  it('lets a stated adult age settle any teen word', () => {
    for (const age of ['late teens, 18', '18, a teen', '19-year-old teenager', 'nineteen, late teens']) {
      expect(readAge(age), age).toEqual({ minor: false, adult: true });
    }
    expect(subjectAgeReading({ age: '18', appearance: 'A teen in a varsity jacket.' }).minor).toBe(false);
    expect(subjectAgeReading({ age: '19', role: 'schoolgirl' }).minor).toBe(false);
  });

  it('asks for an age when the only signal is a teen word', () => {
    expect(readAge('late teens')).toEqual({ minor: true, adult: false, unclear: true });
    expect(subjectAgeReading({ age: '', appearance: 'A teen with a crooked grin.' }).unclear).toBe(true);
    expect(minorRefusalMessage([{ name: 'Mina', age: '', appearance: 'A teen.' }])).toMatch(/Mina has no age set.*18 or over/);
  });

  it('refuses a childlike depiction whatever age is written down', () => {
    expect(subjectAgeReading({ age: '18', appearance: 'Looks 12.' }).minor).toBe(true);
    expect(subjectAgeReading({ age: '25', appearance: 'A child, small and thin.' }).minor).toBe(true);
    expect(subjectAgeReading({ age: '18', appearance: 'Looks young for her age.' }).minor).toBe(false);
    expect(subjectAgeReading({ age: '40', appearance: 'Looks ten years younger.' }).minor).toBe(false);
    expect(minorRefusalMessage([{ name: 'Mina', age: '18', appearance: 'Looks 12.' }])).toMatch(/reads as under 18/);
  });
});
