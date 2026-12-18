import { describe, expect, it } from 'vitest';
import { threadPassChanges, threadsToReopen } from './threadPass';
import type { OpenThread } from './types';

const t = (id: string, extra: Partial<OpenThread> = {}): OpenThread => ({
  id, worldId: 'w', seasonId: 's', text: id, openedLabel: '', status: 'open', createdAt: 0, ...extra
});

describe('threadPassChanges', () => {
  const listed = [t('debt'), t('debt-again'), t('storm'), t('pinned', { pinned: true })];

  it('closes settled threads and removes repeats, by their listed number', () => {
    expect(threadPassChanges(listed, [3], [2])).toEqual({ close: ['storm'], remove: ['debt-again'] });
  });

  it('ignores numbers outside the list and never touches a pinned thread', () => {
    expect(threadPassChanges(listed, [0, 4, 9], [4, -1, 12])).toEqual({ close: [], remove: [] });
  });

  it('keeps the first copy, even when every listed thread is called a repeat', () => {
    expect(threadPassChanges(listed, [], [1, 2, 3])).toEqual({ close: [], remove: ['debt-again', 'storm'] });
    expect(threadPassChanges([t('only')], [], [1])).toEqual({ close: [], remove: [] });
  });

  it('counts a number in both lists as a repeat', () => {
    expect(threadPassChanges(listed, [2], [2])).toEqual({ close: [], remove: ['debt-again'] });
  });
});

describe('threadsToReopen', () => {
  it('opens again what a pass closed or removed since the checkpoint, and remembers how it was', () => {
    const saved = [t('a'), t('b'), t('c')];
    const closed = t('b', { status: 'resolved' });
    const current = new Map([['a', t('a')], ['b', closed]]);
    expect(threadsToReopen(saved, current)).toEqual([
      { id: 'b', was: closed },
      { id: 'c', was: null }
    ]);
  });
});
