import { describe, expect, it } from 'vitest';
import { asksIn, reAskedQuestion, sameAsk } from './echo';
import { linesBeforeLastUser } from './roomDynamics';
import type { Turn } from '../types';

describe('asksIn', () => {
  it('finds questions and demands in what is said aloud', () => {
    expect(asksIn('*leans in* "You came far. Who sent you?"')).toEqual(['Who sent you?']);
    expect(asksIn('"Give me a name. Now."')).toEqual(['Give me a name.']);
    expect(asksIn('"The tide turns at dusk."')).toEqual([]);
  });
});

describe('sameAsk', () => {
  it('matches the same question in new words', () => {
    expect(sameAsk('Who sent you here?', 'Who sent you, then?')).toBe(true);
    expect(sameAsk('Where did you hide the ledger?', 'Where did you hide it?')).toBe(true);    expect(sameAsk('Tell me who gave you the key.', 'Who gave you that key?')).toBe(true);
  });

  it('lets a real follow-up through', () => {
    expect(sameAsk('Where is the key?', 'Which drawer?')).toBe(false);
    expect(sameAsk('Who sent you?', 'Why did they send you alone?')).toBe(false);
    expect(sameAsk('Did you see the ledger?', 'Do you want some tea?')).toBe(false);
  });
});

describe('reAskedQuestion', () => {
  const earlier = ['*Brannoc squints.* "Who sent you here, stranger?"'];

  it('catches an NPC pressing again after the player answered', () => {
    const reply = 'Brannoc: *arms folded* "Aye, alone. Now. Who sent you?"';
    expect(reAskedQuestion(earlier, reply)).toBe('Who sent you?');
  });

  it('reads credited beats', () => {
    const beats = [
      { role: 'narrator' as const, text: 'The fire pops.' },
      { role: 'character' as const, text: '"Give me a name. Who sent you here?"', speakerId: 'b' }
    ];
    expect(reAskedQuestion(earlier, '', beats)).toBe('Who sent you here?');
  });

  it('passes a reply that takes the answer and moves on', () => {
    expect(reAskedQuestion(earlier, '"Alone, then. Fine. The ferry leaves at dawn, and you\'ll be on it."')).toBeNull();
    expect(reAskedQuestion(earlier, '"Alone? Then why carry the Warden\'s seal?"')).toBeNull();
    expect(reAskedQuestion([], '"Who sent you?"')).toBeNull();
  });
});

describe('linesBeforeLastUser', () => {
  const base = { episodeId: 'e', worldId: 'w', createdAt: 0 };
  const turns: Turn[] = [
    { ...base, id: '1', role: 'character', characterId: 'b', text: '"Who sent you?"' },
    { ...base, id: '2', role: 'user', mode: 'speak', text: 'Nobody. I came alone.' },
    { ...base, id: '3', role: 'character', characterId: 'b', text: '"Hm."' }
  ] as Turn[];
  const people = [{ id: 'b', name: 'Brannoc', kind: 'cast' as const }];

  it('returns what was said before the player\'s latest line, not after', () => {
    expect(linesBeforeLastUser(turns, people)).toEqual(['"Who sent you?"']);
  });
});
