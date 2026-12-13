import { describe, expect, it } from 'vitest';
import { arrivals, autoPictureCount, momentCap, momentPassage, momentPictureDue } from './momentPictures';

const due = (over: Partial<Parameters<typeof momentPictureDue>[0]> = {}) => momentPictureDue({
  enabled: true, hasImageModel: true, planKind: 'happen', arrived: 0, autoCount: 0, cap: 1, ...over
});

describe('moment pictures', () => {
  it('only when turned on and an image model is set', () => {
    expect(due()).toBe(true);
    expect(due({ enabled: false })).toBe(false);
    expect(due({ hasImageModel: false })).toBe(false);
  });

  it('only when something happened', () => {
    expect(due({ planKind: 'moment' })).toBe(false);
    expect(due({ planKind: 'follow' })).toBe(false);
    expect(due({ planKind: null, arrived: 1 })).toBe(true);
    expect(due({ planKind: 'moment', arrived: 2 })).toBe(true);
  });

  it('keeps to the chapter cap; hand-made pictures do not count', () => {
    expect(due({ autoCount: 1, cap: 1 })).toBe(false);
    expect(due({ autoCount: 1, cap: 2 })).toBe(true);
    const pics = [
      { id: 'a', prompt: '', dataUrl: '', createdAt: 1, auto: true as const },
      { id: 'b', prompt: '', dataUrl: '', createdAt: 2 }
    ];
    expect(autoPictureCount(pics)).toBe(1);
    expect(autoPictureCount(undefined)).toBe(0);
  });

  it('cap stays between 1 and 3', () => {
    expect(momentCap(undefined)).toBe(1);
    expect(momentCap(0)).toBe(1);
    expect(momentCap(2)).toBe(2);
    expect(momentCap(9)).toBe(3);
  });

  it('arrivals leave out the player and people already here', () => {
    expect(arrivals(['a'], ['a', 'b', 'p'], 'p')).toEqual(['b']);
    expect(arrivals(['a', 'b'], ['a'])).toEqual([]);
  });

  it('pictures the reply, not the player line before it', () => {
    expect(momentPassage([
      { role: 'narrator', text: 'Old.' },
      { role: 'user', text: 'I wave.' },
      { role: 'character', text: '*waves back*' },
      { role: 'narrator', text: 'The door bangs open.' }
    ])).toBe('*waves back*\n\nThe door bangs open.');
    expect(momentPassage([{ role: 'narrator', text: 'x'.repeat(50) }], 10)).toHaveLength(10);
  });
});
