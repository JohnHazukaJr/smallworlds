import { describe, expect, it } from 'vitest';
import { scrubBeats, scrubMeta, withoutMeta } from './metaLeak';

describe('scrubMeta', () => {
  it('cuts a planning label and what follows it on the line', () => {
    const line = `"Twelve hours, I told you." **Turn size:** short moment — Rosa talks through the door. No new event.`;
    expect(scrubMeta(line)).toBe(`"Twelve hours, I told you."`);
  });

  it('keeps bold speaker labels, which are dialogue', () => {
    const line = `**Rosa:** "Sit, sit." **Old Man:** "Evening."`;
    expect(scrubMeta(line)).toBe(line);
  });

  it('drops headings and sentences naming the instructions', () => {
    expect(scrubMeta('## Scene\nThe fan rattles. Per the plot targets, Nora arrives.\nShe waves.')).toBe('The fan rattles.\nShe waves.');
  });

  it('leaves story text alone, and keeps the original when nothing else is left', () => {
    const prose = 'The box fan turns the room over. June folds the rag twice.';
    expect(scrubMeta(prose)).toBe(prose);
    expect(scrubMeta('**Note:** keep it short.')).toBe('**Note:** keep it short.');
    expect(withoutMeta('**Note:** keep it short.')).toBe('');
  });
});

describe('scrubBeats', () => {
  it('cleans the beats that carry planning text and drops ones that were all planning', () => {
    const beats = [
      { role: 'narrator' as const, text: 'The fan rattles.' },
      { role: 'character' as const, speakerId: 'r', text: '"Go to bed, mijo." **Pacing:** wind down.' },
      { role: 'narrator' as const, text: '**Scene note:** nothing happens' }
    ];
    expect(scrubBeats(beats)).toEqual([
      { role: 'narrator', text: 'The fan rattles.' },
      { role: 'character', speakerId: 'r', text: '"Go to bed, mijo."' }
    ]);
  });

  it('is null when there was nothing to take out', () => {
    expect(scrubBeats([{ role: 'narrator', text: 'Quiet.' }])).toBeNull();
  });
});
