import { describe, expect, it } from 'vitest';
import { directionFor, soundsLike, VOICE_MODELS, voiceModel, voicesFor, walkOnSayer, type Sayer } from './voices';

const [gemini, eleven, kokoro] = VOICE_MODELS;
const who = (id: string, more: Partial<Sayer> = {}): Sayer => ({ id, about: '', talks: '', ...more });
const heard = (people: Sayer[], model = gemini) => people.map((p) => voicesFor(people, model).get(p.id)!);

describe('the voices on offer', () => {
  it('are each listed once, with what they are like', () => {
    for (const model of VOICE_MODELS) {
      expect(new Set(model.voices.map((v) => v.id)).size).toBe(model.voices.length);
      expect(model.voices.every((v) => v.note && v.age && /^[A-Z]/.test(v.name))).toBe(true);
      // Enough of both for a big cast.
      expect(model.voices.filter((v) => v.sounds === 'woman').length).toBeGreaterThanOrEqual(7);
      expect(model.voices.filter((v) => v.sounds === 'man').length).toBeGreaterThanOrEqual(7);
    }
    expect(kokoro.voices.find((v) => v.id === 'bf_emma')).toMatchObject({ name: 'Emma', sounds: 'woman', note: 'British' });
  });
  it('begin with the one that acts, for a model nobody picked or that is gone', () => {
    expect(voiceModel(undefined)).toBe(gemini);
    expect(voiceModel('gone/for-good')).toBe(gemini);
    expect(voiceModel(eleven.id)).toBe(eleven);
  });
});

describe('who sounds like what', () => {
  it('goes by the pronouns first, then by how they are described', () => {
    expect(soundsLike({ pronouns: 'she/her', about: 'A fisherman’s son, they say' })).toBe('woman');
    expect(soundsLike({ pronouns: 'he/him', about: '' })).toBe('man');
    expect(soundsLike({ pronouns: 'they/them', about: 'a woman' })).toBeNull();
    expect(soundsLike({ about: 'A stooped old man selling eels' })).toBe('man');
    expect(soundsLike({ about: 'The landlady, in her apron' })).toBe('woman');
    expect(soundsLike({ about: 'A dock worker' })).toBeNull();
  });
  it('gives everyone a voice of their own that fits', () => {
    const cast = [
      ...['a', 'b', 'c', 'd', 'e'].map((id) => who(id, { pronouns: 'she/her', age: '34' })),
      ...['f', 'g', 'h', 'i', 'j'].map((id) => who(id, { pronouns: 'he/him', age: '41' }))
    ];
    for (const model of VOICE_MODELS) {
      const voices = heard(cast, model);
      expect(new Set(voices.map((v) => v.id)).size).toBe(cast.length);
      expect(voices.slice(0, 5).every((v) => v.sounds !== 'man')).toBe(true);
      expect(voices.slice(5).every((v) => v.sounds !== 'woman')).toBe(true);
    }
  });
  it('listens to the card: how old they are, and how they talk', () => {
    const [old, girl, gruff, soft] = heard([
      who('wren', { pronouns: 'she/her', age: '71' }), who('pip', { pronouns: 'she/her', age: '9' }),
      who('tomas', { pronouns: 'he/him', age: '45', talks: 'Gruff, hoarse from years of shouting over engines.' }),
      who('jo', { pronouns: 'she/her', age: '33', talks: 'Soft and quiet, hardly above a whisper.' })
    ]);
    expect(old.age).toBe('old');
    expect(girl.age).toBe('young');
    expect(gruff.note).toBe('gravelly');
    expect(['soft', 'gentle']).toContain(soft.note);
    expect(voicesFor([walkOnSayer({ id: 'g', name: 'Eel man', brief: 'A stooped old man selling eels' })], gemini).get('g')).toMatchObject({ sounds: 'man', age: 'old' });
  });
  it('would rather have two sound alike than give a man a woman’s voice', () => {
    const men = Array.from({ length: 20 }, (_, i) => who(`m${i}`, { pronouns: 'he/him' }));
    expect(heard(men, kokoro).every((v) => v.sounds === 'man')).toBe(true);
  });
  it('stays the same when somebody new comes along', () => {
    const cast = ['a', 'b', 'c', 'd'].map((id) => who(id, { pronouns: 'she/her' }));
    const before = heard(cast);
    expect(heard([...cast, who('new', { pronouns: 'she/her' })]).slice(0, 4)).toEqual(before);
  });
  it('keeps to what the player picked, for the model they picked it in', () => {
    const plain = [who('a', { pronouns: 'she/her' }), who('b', { pronouns: 'she/her' })];
    const cast = [{ ...plain[0], voices: { [gemini.id]: 'Puck', [eleven.id]: 'no-such-voice' } }, plain[1]];
    expect(heard(cast)[0].id).toBe('Puck');
    // Nobody else changes for it, and a voice that is gone is as good as none.
    expect(heard(cast)[1]).toBe(heard(plain)[1]);
    expect(heard(cast, eleven)).toEqual(heard(plain, eleven));
    // Unless it was the one they had: then they get another.
    const theirs = heard(plain)[1];
    const [a, b] = heard([{ ...plain[0], voices: { [gemini.id]: theirs.id } }, plain[1]]);
    expect(a).toBe(theirs);
    expect(b).not.toBe(theirs);
  });
});

describe('what a model that acts is told', () => {
  it('is who they are, how they talk, their mood, and what they do as they say it', () => {
    const wren = who('wren', { pronouns: 'she/her', age: '52', talks: 'Dry and unhurried.' });
    const told = directionFor(wren, '*She sets the lamp down.* "You came back." *A nod.*', 'quietly glad');
    expect(told).toContain('a 52-year-old woman');
    expect(told).toContain('How they talk: Dry and unhurried.');
    expect(told).toContain('Their mood: quietly glad');
    expect(told).toContain('As they say it: She sets the lamp down. A nod.');
    // The words themselves go in on their own.
    expect(told).not.toContain('You came back');
  });
  it('leaves out what nobody wrote', () => {
    expect(directionFor(who('x'), '"Hello."').split('\n')).toHaveLength(1);
    expect(directionFor(who('x', { pronouns: 'he/him', age: '9' }), '"Hello."')).toContain('a 9-year-old boy');
  });
});
