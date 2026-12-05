import { describe, expect, it } from 'vitest';
import { deriveLook, lookOf, pairingFor } from './derive';
import { PAIRINGS, PAIRING_IDS } from './pairings';

const world = (bible: string, extra: Partial<{ id: string; hue: number; title: string; storyStance: 'longform' | 'intimate' }> = {}) => ({
  id: extra.id ?? 'w1', hue: extra.hue ?? 200, title: extra.title ?? 'A world', line: '', bible, storyStance: extra.storyStance ?? 'longform' as const
});

describe('deriveLook', () => {
  it('gives the same world the same look every time', () => {
    const w = world('## Setting\nA harbour town of ledgers and guilds and a public market.');
    expect(deriveLook(w)).toEqual(deriveLook(w));
  });

  it('reads the world to choose its typefaces', () => {
    expect(deriveLook(world('## Setting\nA starship colony in orbit around a dying planet; the station reactor hums.')).type).toBe('future');
    expect(deriveLook(world('## Tone and texture\nA kingdom of dragons, an empty throne, and a prophecy about the crown.')).type).toBe('epic');
    expect(deriveLook(world('## Setting\nA haunted manor; a curse in the crypt; candle smoke and dread.')).type).toBe('gothic');
    expect(deriveLook(world('A detective, a murder, rain, and a corrupt police captain with a jazz habit.')).type).toBe('noir');
  });

  it('falls back to the story shape when the words say nothing', () => {
    expect(pairingFor('a place with people', 'intimate')).toBe('quiet');
    expect(pairingFor('a place with people', 'longform')).toBe('classic');
    // One stray word is not a genre.
    expect(pairingFor('a single dragon', 'longform')).toBe('classic');
  });

  it('makes worlds that differ only in id look different', () => {
    const a = deriveLook(world('A harbour town of ledgers and guilds.', { id: 'a' }));
    const b = deriveLook(world('A harbour town of ledgers and guilds.', { id: 'b-different' }));
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));
  });

  it('picks a motif from the setting', () => {
    expect(deriveLook(world('Tide and sea and the harbour wall.')).cover.motif).toBe('wave');
  });

  it('prefers a chosen look', () => {
    const chosen = { ...deriveLook(world('x')), source: 'user' as const, type: 'noir' as const };
    expect(lookOf({ ...world('starship station orbit planet'), look: chosen }).type).toBe('noir');
  });
});

describe('pairings', () => {
  // Each pairing's load() imports its font files; a missing file fails to resolve here.
  it.each(PAIRING_IDS)('%s loads its faces', async (id) => {
    await expect(PAIRINGS[id].load()).resolves.not.toThrow();
  });
});

describe('word matching', () => {
  it('matches words at their start, not inside other words', () => {
    // "friendship" is not a ship; "sorcery" is sorcery.
    expect(deriveLook(world('Love and friendship in a small town bakery.')).cover.motif).not.toBe('wave');
    expect(pairingFor('a sorcerer and a mage on a quest', 'longform')).toBe('epic');
  });
});
