import { describe, expect, it } from 'vitest';
import { glance, sectionOrigin, topMemories } from './characterGlance';
import { stampDrafted, characterTexts } from './provenance';
import { emptyCharacter } from './worldOps';

describe('characterGlance', () => {
  it('reads the first sentences that fit', () => {
    expect(glance('Short.')).toBe('Short.');
    expect(glance('One sentence here. Two sentence here. Three.', 40)).toBe('One sentence here. Two sentence here.');
    expect(glance('x'.repeat(50), 10)).toBe(`${'x'.repeat(9)}…`);
  });

  it('puts the strongest memories first, newest among equals', () => {
    const memories = [
      { id: 'a', text: 'Passing.', salience: 1 as const, episodeId: 'e', createdAt: 3 },
      { id: 'b', text: 'Old and big.', salience: 3 as const, episodeId: 'e', createdAt: 1 },
      { id: 'c', text: 'New and big.', salience: 3 as const, episodeId: 'e', createdAt: 2 }
    ];
    expect(topMemories({ memories }, 2)).toEqual(['New and big.', 'Old and big.']);
  });

  it('says whose words a section is', () => {
    const c = { ...emptyCharacter('w'), summary: 'A nurse.', lifeNow: 'Doubles at the hospital.' };
    expect(sectionOrigin(c, ['lifeNow'])).toBe('yours');
    const drafted = { ...c, aiDraft: stampDrafted(undefined, characterTexts(c)) };
    expect(sectionOrigin(drafted, ['lifeNow'])).toBe('ai');
    expect(sectionOrigin({ ...drafted, summary: 'Edited.' }, ['summary', 'lifeNow'])).toBe('mixed');
    expect(sectionOrigin(c, ['secrets'])).toBe('');
  });
});
