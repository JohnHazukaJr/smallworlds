import { describe, expect, it } from 'vitest';
import { normalizeStoryLayout } from './app';

describe('story layout', () => {
  it('keeps old saved values and accepts the Stage', () => {
    expect(normalizeStoryLayout('write')).toBe('write');
    expect(normalizeStoryLayout('read')).toBe('read');
    expect(normalizeStoryLayout('stage')).toBe('stage');
    expect(normalizeStoryLayout('scene')).toBe('read');
    expect(normalizeStoryLayout(undefined)).toBe('read');
  });
});
