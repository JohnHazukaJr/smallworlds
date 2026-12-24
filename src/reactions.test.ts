import { describe, expect, it } from 'vitest';
import { REACTIONS, reactionFace, reactionName, readReaction } from './reactions';

describe('reading a reaction', () => {
  it('takes any emoji whole, and the word for a quick one', () => {
    expect(readReaction('😭')).toBe('😭');
    expect(readReaction('💀💀 dead')).toBe('💀');
    expect(readReaction('🤦🏽‍♀️')).toBe('🤦🏽‍♀️');
    expect(readReaction('🇮🇪')).toBe('🇮🇪');
    expect(readReaction('haha')).toBe('😂');
    expect(readReaction('thumbs up')).toBe('👍');
    for (const nothing of ['', 'banana', '7', '#']) expect(readReaction(nothing), nothing).toBeUndefined();
  });

  it('a heart is one heart, however it is typed', () => {
    expect(readReaction('❤')).toBe('❤️');
    expect(readReaction('❤️')).toBe('❤️');
  });

  it('with someone under 18, only the quick ones', () => {
    expect(readReaction('🍆', true)).toBeUndefined();
    expect(REACTIONS.map((r) => readReaction(r, true))).toEqual(REACTIONS);
  });

  it('shows and says the ones older messages hold by name', () => {
    expect(['heart', 'laugh', 'thumbs', 'wow', 'sad', 'fire'].map(reactionFace)).toEqual(REACTIONS);
    expect(reactionName('thumbs')).toBe('thumbs up');
    expect(reactionName('👍')).toBe('thumbs up');
    expect([reactionFace('💀'), reactionName('💀')]).toEqual(['💀', '💀']);
  });
});
