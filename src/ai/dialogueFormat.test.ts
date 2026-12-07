import { describe, expect, it } from 'vitest';
import {
  groupSpeakParagraphs,
  hasSpokenDialogue,
  normalizePlayText,
  normalizeSpeakText,
  narrationLineCutOff,
  narrationNeedsContinue,
  parseInlineEmphasis,
  parseSpeakSegments,
  previewSpeakText,
  settleSpeakText,
  speakHoldsForPlayer,
  speakLineCutOff,
  stitchSpeakRetry,
  stripNarratorEmbeddedDialogue
} from './dialogueFormat';

describe('speakHoldsForPlayer', () => {
  it('holds when quoted speech asks a question', () => {
    expect(speakHoldsForPlayer('*looks up* "Where were you last night?"')).toBe(true);
    expect(speakHoldsForPlayer('"You sure?"')).toBe(true);
  });

  it('does not hold on a statement or a question only in action', () => {
    expect(speakHoldsForPlayer('*nods* "The ledger is closed."')).toBe(false);
    expect(speakHoldsForPlayer('*mouths what now?* "Sit."')).toBe(false);
  });
});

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

describe('settleSpeakText', () => {
  it('quotes bare speech after an action', () => {
    const out = settleSpeakText("*sets the cup down* You shouldn't have come.");
    expect(out).toBe('*sets the cup down* "You shouldn\'t have come."');
    expect(hasSpokenDialogue(out)).toBe(true);
  });

  it('closes a quote the stream cut off', () => {
    const out = settleSpeakText('*nods* "I was going');
    expect(out).toContain('I was going');
    expect(hasSpokenDialogue(out)).toBe(true);
    expect(speakLineCutOff('*nods* "I was going')).toBe(true);
  });

  it('leaves a finished quoted line unchanged', () => {
    const line = '*leans in* "The ledger is closed."';
    expect(settleSpeakText(line)).toBe(line);
    expect(speakLineCutOff(line)).toBe(false);
  });

  it('keeps an action-only line', () => {
    expect(settleSpeakText('*sets the stamp down*')).toBe('*sets the stamp down*');
    expect(hasSpokenDialogue(settleSpeakText('*sets the stamp down*'))).toBe(false);
  });

  it('quotes a line that used no markers at all', () => {
    const out = settleSpeakText('Leave it.');
    expect(hasSpokenDialogue(out)).toBe(true);
    expect(out).toContain('Leave it.');
  });

  it('does not treat a long line without a period as cut off', () => {
    expect(speakLineCutOff(`${'The door stays open and nobody moves '.repeat(3)}and`)).toBe(false);
    expect(speakLineCutOff('No')).toBe(false);
    expect(speakLineCutOff('*nods*')).toBe(false);
  });

  it('quotes a single-quoted utterance beside an action', () => {
    const out = settleSpeakText("*shrugs* 'Don't go.'");
    expect(hasSpokenDialogue(out)).toBe(true);
    expect(out).toContain("Don't go.");
    expect(out).not.toMatch(/'Don't/);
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

describe('stitchSpeakRetry', () => {
  it('keeps action from the first attempt when retry is speech-only', () => {
    const out = stitchSpeakRetry('*sets the stamp down* "No."', '"The ledger is closed."');
    expect(out).toMatch(/sets the stamp down/);
    expect(out).toMatch(/The ledger is closed/);
    expect(hasSpokenDialogue(out)).toBe(true);
  });

  it('keeps the retry when it already has a physical beat', () => {
    expect(stitchSpeakRetry('*nods*', '*leans in* "Yes."')).toBe('*leans in* "Yes."');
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
