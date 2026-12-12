import { describe, expect, it } from 'vitest';
import { echoesPlayer, sameAsk } from './askedAlready';

describe('sameAsk', () => {
  it('matches the same question in other words', () => {
    expect(sameAsk('How did you get to the barn so fast?', 'Seriously, how\'d you get across to the barn that fast?')).toBe(true);
    expect(sameAsk('Where were you?', 'Where were you?')).toBe(true);
  });

  it('keeps different questions apart', () => {
    expect(sameAsk('How did you get to the barn so fast?', 'Can we stop for gas on the way to the lake?')).toBe(false);
    expect(sameAsk('How are you?', 'Are you hungry?')).toBe(false);
    expect(sameAsk('Wait, you\'re actually going?', 'Wait, the co-op? Like, actually close?')).toBe(false);
  });
});

describe('echoesPlayer', () => {
  it('flags a question made of the player\'s words', () => {
    expect(echoesPlayer('From Hollin, are we?', 'I\'m from Hollin, up the coast.')).toBe(true);
  });

  it('passes a real question of their own', () => {
    expect(echoesPlayer('Want me to drive?', 'I\'m from Hollin, up the coast.')).toBe(false);
  });
});
