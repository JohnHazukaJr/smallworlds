import { describe, expect, it } from 'vitest';
import { beatsToProse } from './ai/beatProtocol';
import { withoutLine } from './turnLines';
import type { TurnBeat } from './types';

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

  it('leaves nobody’s name behind when a whole line of theirs goes', () => {
    const line = (name: string, text: string, via?: 'text') => ({ role: 'character' as const, name, speakerId: name, kind: 'cast' as const, text, ...(via ? { via } : {}) });
    const page = (beats: TurnBeat[]) => ({ text: beatsToProse(beats), beats });
    const talk = [line('Mara', '"Not yet."'), line('Ada', 'hey', 'text'), line('Ada', 'you up?', 'text')];
    expect(withoutLine(page(talk), '"Not yet."')).toEqual(page(talk.slice(1)));
    expect(withoutLine(page(talk), 'hey')).toEqual(page([talk[0], talk[2]]));
    expect(withoutLine(page(talk), 'you up?')).toEqual(page(talk.slice(0, 2)));
    // An edited page has only its words.
    const { text } = page([{ role: 'narrator', text: 'Rain.' }, ...talk]);
    expect(withoutLine({ text }, '"Not yet."')?.text).toBe('Rain.\n\nAda (by text): hey\nyou up?');
    expect(withoutLine({ text }, 'hey')?.text).toBe('Rain.\n\nMara: "Not yet."\n\nAda (by text):\nyou up?');
  });

  it('gives null when the line is not there exactly once, or nothing would be left', () => {
    expect(withoutLine({ text: 'Rain. Rain.' }, 'Rain.')).toBeNull();
    expect(withoutLine({ text: 'Rain.' }, 'Snow.')).toBeNull();
    expect(withoutLine({ text: 'Rain.' }, 'Rain.')).toBeNull();
    expect(withoutLine({ text: 'Rain.' }, '   ')).toBeNull();
  });
});
