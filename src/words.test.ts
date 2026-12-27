import { describe, expect, it } from 'vitest';
import { clip, wordsIn } from './words';

describe('cutting text to a length', () => {
  it('leaves what fits alone, on one line', () => {
    expect(clip('Runs the\n  owl post.', 40)).toBe('Runs the owl post.');
    expect(clip(undefined, 40)).toBe('');
  });

  it('stops after the last whole sentence that fits', () => {
    expect(clip('Polite to a fault. Counts the spoons. Runs a broom-repair business in Diagon Alley.', 60)).toBe('Polite to a fault. Counts the spoons.');
    expect(clip('"Mind the step!" she says. "Mind it twice, and mind the other one as well."', 40)).toBe('"Mind the step!" she says.');
  });

  it('or between two words, never inside one', () => {
    const brief = 'Runs a broom-repair business in Diagon Alley with two brothers';
    expect(clip(brief, 42)).toBe('Runs a broom-repair business in Diagon…');
    expect(clip('Old, slow, patient, and fond of a long story', 21)).toBe('Old, slow, patient…');
    for (let max = 8; max < brief.length; max++) expect(clip(brief, max).length).toBeLessThanOrEqual(max);
  });

  it('does not take a short form or a time for the end of a sentence', () => {
    expect(clip('She works mornings for old Dr. Pemberton and his wife', 40)).toBe('She works mornings for old Dr…');
    expect(clip('The train leaves King’s Cross at 11.00 sharp and waits for nobody', 44)).toBe('The train leaves King’s Cross at 11.00…');
  });

  it('a single long word is still cut', () => {
    expect(clip('x'.repeat(50), 10)).toBe(`${'x'.repeat(9)}…`);
  });
});

it('words are compared without endings', () => {
  expect(wordsIn("The Prefects' badges, Rose’s")).toEqual(['the', 'prefect', 'badge', 'rose']);
});
