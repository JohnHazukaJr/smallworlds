import { describe, expect, it } from 'vitest';
import { latestReplyStart, onStage, presenceChange, replyKey, replyStartIndex, speakerAt, stageOrder, stepLine } from './presence';

describe('presence', () => {
  it('sees arrivals and leavers', () => {
    expect(presenceChange(['a', 'b'], ['b', 'c'])).toEqual({ arrived: ['c'], left: ['a'] });
    expect(presenceChange([], [])).toEqual({ arrived: [], left: [] });
  });

  it('finds the latest reply', () => {
    expect(latestReplyStart(['user', 'character', 'user', 'character', 'narrator'])).toBe(3);
    expect(latestReplyStart(['narrator', 'user'])).toBe(1);
    expect(latestReplyStart(['narrator', 'narrator'])).toBe(1);
    expect(latestReplyStart([])).toBe(0);
  });

  it('the speaker carries over narration', () => {
    const lines = [{ speakerId: 'r' }, {}, { speakerId: 'j' }, {}];
    expect(speakerAt(lines, 1)).toBe('r');
    expect(speakerAt(lines, 3)).toBe('j');
    expect(speakerAt([{}], 0)).toBeUndefined();
  });

  it('steps to the end', () => {
    expect(stepLine(0, 3)).toBe(1);
    expect(stepLine(2, 3)).toBeNull();
    expect(stepLine(0, 0)).toBeNull();
  });

  it('a new reply has a new key', () => {
    expect(replyKey(['t1', 't2'])).not.toBe(replyKey(['t3']));
    expect(replyKey([])).toBe('');
  });

  it('keeps people in their slots; leavers hold theirs while they fade', () => {
    expect(stageOrder(['b', 'c'], ['a'], ['a', 'b'])).toEqual(['a', 'b', 'c']);
    expect(stageOrder(['b', 'c'], [], ['a', 'b'])).toEqual(['b', 'c']);
  });
});

describe('reading a reply like a book', () => {
  it('opens a new reply at its first line', () => {
    expect(replyStartIndex(['a:0', 'a:1'], ['b:0', 'b:1', 'b:2'])).toBe(0);
    expect(replyStartIndex([], ['b:0', 'b:1'])).toBe(0);
  });
  it('opens a reply that grew at its first new line', () => {
    expect(replyStartIndex(['a:0', 'a:1'], ['a:0', 'a:1', 'c:0', 'c:1'])).toBe(2);
  });
  it('starts over when the reply was rewritten or shrank', () => {
    expect(replyStartIndex(['a:0', 'a:1'], ['a:0'])).toBe(0);
    expect(replyStartIndex(['a:0', 'a:1'], ['a:0', 'x:1', 'x:2'])).toBe(0);
  });
});

describe('spotlight', () => {
  const people = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  it('shows only whoever is speaking', () => {
    expect(onStage(people, 'b', true)).toEqual([{ id: 'b' }]);
  });
  it('shows everyone when off, before anyone speaks, or when the speaker is not here', () => {
    expect(onStage(people, 'b', false)).toHaveLength(3);
    expect(onStage(people, undefined, true)).toHaveLength(3);
    expect(onStage(people, 'z', true)).toHaveLength(3);
  });
});
