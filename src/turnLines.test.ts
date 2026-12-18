import { describe, expect, it } from 'vitest';
import { withoutLine } from './turnLines';

describe('withoutLine', () => {
  it('takes one paragraph out and keeps the breaks around it tidy', () => {
    const text = 'The fog lifts.\n\nMara: "Not yet."\n\nThe bell rings twice.';
    expect(withoutLine({ text }, 'Mara: "Not yet."')).toEqual({
      text: 'The fog lifts.\n\nThe bell rings twice.',
      beats: undefined
    });
  });

  it('closes the gap mid-paragraph with one space', () => {
    expect(withoutLine({ text: 'She waits. He lies. Rain.' }, 'He lies.')?.text).toBe('She waits. Rain.');
  });

  it('keeps the speakers of the other beats when the line sits in exactly one', () => {
    const beats = [
      { role: 'narrator' as const, text: 'The fog lifts.' },
      { role: 'character' as const, text: '"Not yet."', speakerId: 'mara' },
      { role: 'narrator' as const, text: 'The bell rings.' }
    ];
    const out = withoutLine({ text: 'The fog lifts.\n\n"Not yet."\n\nThe bell rings.', beats }, '"Not yet."');
    expect(out?.text).toBe('The fog lifts.\n\nThe bell rings.');
    expect(out?.beats).toEqual([beats[0], beats[2]]);
  });

  it('gives null when the line is not there exactly once, or nothing would be left', () => {
    expect(withoutLine({ text: 'Rain. Rain.' }, 'Rain.')).toBeNull();
    expect(withoutLine({ text: 'Rain.' }, 'Snow.')).toBeNull();
    expect(withoutLine({ text: 'Rain.' }, 'Rain.')).toBeNull();
    expect(withoutLine({ text: 'Rain.' }, '   ')).toBeNull();
  });
});
