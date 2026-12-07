import { describe, expect, it } from 'vitest';
import {
  groupSpeakParagraphs,
  normalizePlayText,
  normalizeSpeakText,
  narrationLineCutOff,
  narrationNeedsContinue,
  parseInlineEmphasis,
  parseSpeakSegments,
  previewSpeakText,
  stripNarratorEmbeddedDialogue
} from './dialogueFormat';

describe('parseSpeakSegments', () => {
  it('keeps in-quote *stress* inside one speech segment', () => {
    const segs = parseSpeakSegments('"I *said* leave."');
    expect(segs).toEqual([{ kind: 'speech', text: 'I *said* leave.' }]);
  });

  it('does not treat in-quote stress as action when action precedes speech', () => {
    const segs = parseSpeakSegments('*she leans in* "I *really* mean it."');
    expect(segs.map((s) => s.kind)).toEqual(['action', 'speech']);
    expect(segs[0].text).toBe('she leans in');
    expect(segs[1].text).toBe('I *really* mean it.');
  });

  it('emits break segments for blank lines between beats', () => {
    const segs = parseSpeakSegments('*nods*\n\n"First."\n\n"Second."');
    expect(segs.map((s) => s.kind)).toEqual(['action', 'break', 'speech', 'break', 'speech']);
    expect(segs[2].text).toBe('First.');
    expect(segs[4].text).toBe('Second.');
  });
});

describe('parseInlineEmphasis', () => {
  it('marks *said* as strong', () => {
    expect(parseInlineEmphasis('I *said* leave.')).toEqual([
      { text: 'I ' },
      { text: 'said', strong: true },
      { text: ' leave.' }
    ]);
  });

  it('marks **stress** as strong', () => {
    expect(parseInlineEmphasis('I **meant** that.')).toEqual([
      { text: 'I ' },
      { text: 'meant', strong: true },
      { text: ' that.' }
    ]);
  });
});

describe('groupSpeakParagraphs', () => {
  it('splits on break segments', () => {
    const segs = parseSpeakSegments('*nods*\n\n"First."\n\n"Second."');
    const paras = groupSpeakParagraphs(segs);
    expect(paras).toHaveLength(3);
    expect(paras[0].map((s) => s.kind)).toEqual(['action']);
    expect(paras[1].map((s) => s.kind)).toEqual(['speech']);
    expect(paras[2].map((s) => s.kind)).toEqual(['speech']);
  });
});

describe('previewSpeakText', () => {
  it('hides dangling open quote while streaming', () => {
    const preview = previewSpeakText('*she smiles* "Hel');
    expect(preview).not.toContain('"Hel');
    expect(preview).toContain('Hel');
    expect(parseSpeakSegments(preview).some((s) => s.kind === 'action')).toBe(true);
  });
});

describe('stripNarratorEmbeddedDialogue', () => {
  it('drops leaked Name: "line" from narrator prose', () => {
    const out = stripNarratorEmbeddedDialogue(
      'Rain on the glass.\nAda: "The ledger is closed."\nThe lamp ticks.'
    );
    expect(out).toContain('Rain on the glass.');
    expect(out).toContain('The lamp ticks.');
    expect(out).not.toMatch(/Ada:/);
    expect(out).not.toMatch(/ledger is closed/);
  });

  it('drops a gesture that shares the spoken line, and keeps a stranger', () => {
    const out = stripNarratorEmbeddedDialogue(
      'Rain on the glass.\nAda: *takes a sip* "The ledger is closed."\nThe lamp ticks.'
    );
    expect(out).toContain('Rain on the glass.');
    expect(out).toContain('The lamp ticks.');
    expect(out).not.toMatch(/Ada:/);
    expect(out).not.toMatch(/sip/);
    expect(out).not.toMatch(/ledger is closed/);

    const kept = stripNarratorEmbeddedDialogue(
      'Rain on the glass.\nBob: *takes a sip* "Leave."\nAda: *nods* "Closed."',
      ['Ada']
    );
    expect(kept).toContain('Bob:');
    expect(kept).toContain('Leave');
    expect(kept).toContain('sip');
    expect(kept).not.toMatch(/Ada:/);
    expect(kept).not.toMatch(/Closed/);
  });
});

describe('narrationLineCutOff', () => {
  it('treats a finished sentence as complete', () => {
    expect(narrationLineCutOff('Rain hits the glass.')).toBe(false);
    expect(narrationLineCutOff('The lamp ticks!')).toBe(false);
  });

  it('treats an open quote as cut off, not a long sentence', () => {
    const line = 'Rain hits the glass and runs down the registrar\'s sleeve while Ada reaches for the';
    expect(narrationLineCutOff(line)).toBe(false);
    expect(narrationNeedsContinue(line, { truncated: false })).toBe(false);
    expect(narrationNeedsContinue(line, { truncated: true, stalled: true })).toBe(false);
    expect(narrationNeedsContinue(line, { truncated: true })).toBe(true);
    expect(narrationLineCutOff('She says "the ledger')).toBe(true);
    expect(narrationLineCutOff('She says “the ledger')).toBe(true);
    expect(narrationNeedsContinue('She says "the ledger', {})).toBe(true);
  });
});

describe('normalizePlayText', () => {
  it('keeps an unmarked Do-or-say line as written: an action is not turned into speech', () => {
    expect(normalizePlayText('Slowly back away from the door')).toBe('Slowly back away from the door');
    expect(normalizeSpeakText('Slowly back away from the door')).toBe('"Slowly back away from the door"');
  });

  it('tidies curly quotes and spacing only', () => {
    expect(normalizePlayText('I nod.   “Fine.”')).toBe('I nod. "Fine."');
  });
});
