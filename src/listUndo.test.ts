import { describe, expect, it } from 'vitest';
import { entriesBack, entryChanges, withoutAdded } from './listUndo';

const e = (id: string, over: Record<string, unknown> = {}) => ({ id, name: id, ...over });

/** A change, whatever the story did after it, and then Undo. */
const undone = (was: Array<{ id: string }>, made: Array<{ id: string }>, later = made) => {
  const changes = entryChanges(was, made);
  return entriesBack(withoutAdded(later, changes), changes);
};

describe('taking back a change to a list', () => {
  it('puts back exactly what was there', () => {
    const was = [e('a', { note: 'old' }), e('b'), e('c', { by: 'ai' })];
    const made = [e('a', { note: 'new' }), e('c'), e('d')];
    expect(entryChanges(was, made).map((c) => [c.was?.id, c.made?.id])).toEqual([['a', 'a'], ['b', undefined], ['c', 'c'], [undefined, 'd']]);
    expect(undone(was, made)).toEqual(was);
    expect(entryChanges(was, was)).toEqual([]);
  });

  it('leaves what came since: new entries, another field, a newer value, and what is gone', () => {
    const was = [e('a', { text: 'old' }), e('b', { text: 'old' }), e('c')];
    const made = [e('a', { text: 'new' }), e('b', { text: 'new' }), e('c', { text: 'added' })];
    const later = [e('a', { text: 'new', now: 'It burned down.' }), e('b', { text: 'newer still' }), e('story')];
    expect(undone(was, made, later)).toEqual([e('a', { text: 'old', now: 'It burned down.' }), e('b', { text: 'newer still' }), e('story')]);
  });

  it('does not put back what is in another list by now', () => {
    const changes = entryChanges([e('key')], []);
    expect(entriesBack([], changes)).toEqual([e('key')]);
    expect(entriesBack([], changes, new Set(['key']))).toEqual([]);
  });
});
