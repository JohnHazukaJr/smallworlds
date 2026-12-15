import { describe, expect, it } from 'vitest';
import {
  expressionFor, expressionFromLine, expressionFromMood, expressionPicture, expressionPrompt,
  expressionsKey, expressionsOffered, expressionsWithheldNote, nonSpeech
} from './expressions';
import { textLooksSexual } from './ai/portrait';

const adult = { age: '29', appearance: 'tall, dark hair', role: 'bartender' };
const teen = { age: '16', appearance: 'lanky', role: 'student' };
const unknown = { age: '', appearance: 'tall', role: 'drifter' };

describe('reading a line', () => {
  it('reads the action, not the spoken words', () => {
    expect(expressionFromLine('*laughs* "Fine, fine."')).toBe('happy');
    expect(expressionFromLine('"I could laugh at you." *scowls*')).toBe('angry');
    expect(nonSpeech('*winks* "Don’t cry."')).toBe('*winks*');
    expect(expressionFromLine('"Don’t cry, it makes me laugh."')).toBeNull();
  });

  it('reads flirting', () => {
    expect(expressionFromLine('*winks*')).toBe('flirty');
    expect(expressionFromLine('*bites her lip and leans in close*')).toBe('flirty');
    expect(expressionFromLine('*looks up at him through her lashes*')).toBe('flirty');
  });

  it('reads the heated face', () => {
    expect(expressionFromLine('*moans, arching her back*')).toBe('aroused');
  });

  it('reads other faces', () => {
    expect(expressionFromLine('*wipes his eyes*')).toBe('sad');
    expect(expressionFromLine('*gasps*')).toBe('surprised');
    expect(expressionFromLine('*frowns, fidgeting with the strap*')).toBe('worried');
    expect(expressionFromLine('*clenches her jaw*')).toBe('angry');
  });

  it('skips a cue that is negated', () => {
    expect(expressionFromLine('*doesn’t smile*')).toBeNull();
    expect(expressionFromLine('*tries not to laugh*')).toBeNull();
  });

  it('a tear in the paper is not crying', () => {
    expect(expressionFromLine('*tears open the envelope*')).toBeNull();
  });

  it('nothing to read', () => {
    expect(expressionFromLine('*sets the glass down*')).toBeNull();
    expect(expressionFromLine('')).toBeNull();
  });
});

describe('mood', () => {
  it('reads the live mood words', () => {
    expect(expressionFromMood('coy, enjoying the attention')).toBe('flirty');
    expect(expressionFromMood('smitten')).toBe('flirty');
    expect(expressionFromMood('quietly furious')).toBe('angry');
    expect(expressionFromMood('anxious about the rent')).toBe('worried');
    expect(expressionFromMood('aroused')).toBe('aroused');
    expect(expressionFromMood('')).toBeNull();
    expect(expressionFromMood('focused')).toBeNull();
  });

  it('only the latest line uses the mood', () => {
    expect(expressionFor('*sets the glass down*', { mood: 'smitten', latest: true })).toBe('flirty');
    expect(expressionFor('*sets the glass down*', { mood: 'smitten' })).toBeNull();
    expect(expressionFor('*scowls*', { mood: 'smitten', latest: true })).toBe('angry');
  });
});

describe('who may have which face', () => {
  it('flirty unless they read as a minor; heated also needs an adult world', () => {
    expect(expressionsOffered(adult, { mature: false })).toContain('flirty');
    expect(expressionsOffered(adult, { mature: false })).not.toContain('aroused');
    expect(expressionsOffered(adult, { mature: true })).toContain('aroused');
    // No age written and nothing that reads young: treated as an adult.
    expect(expressionsOffered(unknown, { mature: true })).toContain('aroused');
    const offered = expressionsOffered(teen, { mature: true });
    expect(offered).not.toContain('flirty');
    expect(offered).not.toContain('aroused');
    expect(offered).toContain('happy');
  });

  it('a stated adult age that reads as a child is not adult', () => {
    expect(expressionsOffered({ age: '19', appearance: 'looks 12', role: '' }, { mature: true })).not.toContain('flirty');
  });

  it('says why a face is missing', () => {
    expect(expressionsWithheldNote(teen, { mature: true })).toMatch(/under 18/);
    expect(expressionsWithheldNote(unknown, { mature: true })).toBe('');
    expect(expressionsWithheldNote(adult, { mature: false })).toMatch(/adult worlds/);
    expect(expressionsWithheldNote(adult, { mature: true })).toBe('');
  });

  it('never shows a face that is not allowed here, even if made earlier', () => {
    const made = { happy: 'H', flirty: 'F', aroused: 'A' };
    expect(expressionPicture({ ...adult, expressions: made }, 'aroused', { mature: true })).toBe('A');
    expect(expressionPicture({ ...adult, expressions: made }, 'aroused', { mature: false })).toBeUndefined();
    expect(expressionPicture({ ...teen, expressions: made }, 'aroused', { mature: true })).toBeUndefined();
    expect(expressionPicture({ ...teen, expressions: made }, 'happy', { mature: true })).toBe('H');
    expect(expressionPicture({ ...teen, expressions: made }, 'flirty', { mature: true })).toBeUndefined();
  });

  it('falls back heated to flirty, flirty to happy, then the portrait', () => {
    expect(expressionPicture({ ...adult, expressions: { happy: 'H' } }, 'aroused', { mature: true })).toBe('H');
    expect(expressionPicture({ ...adult, expressions: { happy: 'H' } }, 'flirty', { mature: false })).toBe('H');
    expect(expressionPicture({ ...adult, expressions: { sad: 'S' } }, 'flirty', { mature: false })).toBeUndefined();
    expect(expressionPicture({ ...adult }, 'happy', { mature: false })).toBeUndefined();
    expect(expressionPicture({ ...adult, expressions: { happy: 'H' } }, null, { mature: false })).toBeUndefined();
  });
});

describe('the picture prompt', () => {
  it('flirty stays tasteful outside adult worlds; heated takes the adult route', () => {
    expect(textLooksSexual(expressionPrompt('flirty', { mature: false }))).toBe(false);
    expect(textLooksSexual(expressionPrompt('happy', { mature: true }))).toBe(false);
    expect(textLooksSexual(expressionPrompt('aroused', { mature: true }))).toBe(true);
    expect(expressionPrompt('sad', { mature: false })).toMatch(/Head and shoulders/);
  });

  it('fingerprint changes with the faces', () => {
    expect(expressionsKey({})).toBe('');
    expect(expressionsKey({ expressions: { happy: 'abc' } })).not.toBe(expressionsKey({ expressions: { sad: 'abc' } }));
  });
});
