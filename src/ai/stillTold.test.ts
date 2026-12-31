import { describe, expect, it } from 'vitest';
import { keepTold, sameTelling, stillTold } from './stillTold';

const names = 'Mara Rowan Otto Long Room';
const was = 'Mara slid the ledger over the bar. "I forged the last page," she said.\nRowan ordered the stew and asked after the ferry.';

describe('stillTold', () => {
  it('a note goes when the line it was filed from does, and stays when another line tells it', () => {
    const now = 'Rowan ordered the stew and asked after the ferry.';
    expect(stillTold('Mara forged the last page of the ledger.', { was, now, names })).toBe(false);
    expect(stillTold('Rowan asked about the ferry.', { was, now, names })).toBe(true);
  });

  it('an ending or a typo put right costs nothing', () => {
    const now = was.replace('ledger', 'ledgers').replace('stew', 'stews');
    expect(stillTold('Mara forged the last page of the ledger.', { was, now, names })).toBe(true);
  });

  it('a name proves nothing: it is on every line', () => {
    expect(stillTold('Mara forged the page.', { was, now: 'Mara nodded to Rowan.', names })).toBe(false);
  });

  it('what was never in these lines is not theirs to lose', () => {
    expect(stillTold('Otto owes the harbour money.', { was, now: '', names })).toBe(true);
  });

  it('a recap keeps the sentences that are still told', () => {
    const recap = 'Mara admitted she forged the last page of the ledger. Rowan ordered stew and asked about the ferry.';
    expect(keepTold(recap, { was, now: 'Rowan ordered the stew and asked after the ferry.', names })).toBe('Rowan ordered stew and asked about the ferry.');
  });
});

describe('sameTelling', () => {
  it('is true for a small slip put right, not for something else happening', () => {
    expect(sameTelling('She promises to come on Saturday.', 'She promised to come, on Saturday!')).toBe(true);
    expect(sameTelling('She promises to come on Saturday.', 'She promises to come on Sunday.')).toBe(false);
    expect(sameTelling('She says yes.', 'She laughs and says yes.')).toBe(false);
  });
});
