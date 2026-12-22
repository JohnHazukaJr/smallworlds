import { describe, expect, it } from 'vitest';
import { normalizeStoryLayout, shownLayout } from './app';

describe('story layout', () => {
  it('keeps old saved values and accepts the Stage', () => {
    expect(normalizeStoryLayout('write')).toBe('write');
    expect(normalizeStoryLayout('read')).toBe('read');
    expect(normalizeStoryLayout('stage')).toBe('stage');
    expect(normalizeStoryLayout('scene')).toBe('read');
    expect(normalizeStoryLayout(undefined)).toBe('read');
  });

  it('shows the Stage in place of Play while its switch is off, and remembers the choice', () => {
    expect(normalizeStoryLayout('play')).toBe('play');
    expect(shownLayout('play', false)).toBe('stage');
    expect(shownLayout('play', true)).toBe('play');
    for (const layout of ['write', 'read', 'stage'] as const) {
      expect(shownLayout(layout, false)).toBe(layout);
      expect(shownLayout(layout, true)).toBe(layout);
    }
  });
});
