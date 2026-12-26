import { describe, expect, it } from 'vitest';
import {
  dragProgress,
  leafAngle,
  leafEdge,
  leafMotion,
  leafSettles,
  packPages,
  pageAfterRelayout,
  flickSettles,
  heldOpenPiece,
  pageHolding,
  pageTurnPending,
  readingEnd,
  rememberOpenPiece,
  replyTurn,
  sliceToFit,
  writingLineText
} from './bookPage';

describe('leaf gestures', () => {
  it('commits a drag past the point of no return and lets a short one fall back', () => {
    expect(leafSettles(0.34)).toBe('commit');
    expect(leafSettles(0.8)).toBe('commit');
    expect(leafSettles(-0.5)).toBe('commit');
    expect(leafSettles(0.33)).toBe('cancel');
    expect(leafSettles(0)).toBe('cancel');
  });

  it('starts a turn only from the margin', () => {
    expect(leafEdge(10, 800)).toBe('back');
    expect(leafEdge(790, 800)).toBe('forward');
    expect(leafEdge(120, 800)).toBe(null);
    expect(leafEdge(400, 800)).toBe(null);
    expect(leafEdge(0, 0)).toBe(null);
  });

  it('follows the finger in the direction of the turn', () => {
    expect(dragProgress('forward', -400, 800)).toBeCloseTo(0.5);
    expect(dragProgress('back', 400, 800)).toBeCloseTo(0.5);
    expect(dragProgress('forward', 40, 800)).toBe(0);
    expect(leafAngle('forward', 0.5)).toBeCloseTo(-90);
    expect(leafAngle('back', 1)).toBeCloseTo(0);
    expect(leafAngle('back', 0)).toBeCloseTo(-180);
  });

  it('treats a flip back to the first page as a turn in progress', () => {
    expect(pageTurnPending(0)).toBe(true);
    expect(pageTurnPending(2)).toBe(true);
    expect(pageTurnPending(null)).toBe(false);
  });

  it('commits a flick from the release point', () => {
    expect(flickSettles('forward', -400, 800, true)).toBe('commit');
    expect(flickSettles('forward', -20, 800, true)).toBe('cancel');
    expect(flickSettles('back', 0, 800, false)).toBe('commit');
  });
});

describe('held page', () => {
  it('restores the piece the reader left, including a slice of it', () => {
    rememberOpenPiece('ep', 'line-2');
    expect(heldOpenPiece('ep')).toBe('line-2');
    const pages = [['line-1'], ['line-2::0', 'line-2::1'], ['tools']];
    expect(pageHolding(pages, 'line-2')).toBe(1);
    rememberOpenPiece('ep', null);
    expect(heldOpenPiece('ep')).toBeNull();
    expect(pageHolding(pages, 'missing')).toBe(-1);
  });
});

describe('packPages', () => {
  it('keeps pieces together until the page is full', () => {
    expect(packPages([
      { key: 'a', height: 40 },
      { key: 'b', height: 40 },
      { key: 'c', height: 30 }
    ], 100)).toEqual([['a', 'b'], ['c']]);
  });

  it('gives a block taller than the page a page of its own', () => {
    expect(packPages([
      { key: 'a', height: 40 },
      { key: 'tall', height: 240 },
      { key: 'b', height: 40 }
    ], 100)).toEqual([['a'], ['tall'], ['b']]);
  });

  it('returns a single empty page when there is nothing to flow', () => {
    expect(packPages([], 100)).toEqual([[]]);
  });
});

describe('sliceToFit', () => {
  const byLength = (sample: string) => sample.length * 10;

  it('keeps a short block whole', () => {
    expect(sliceToFit('a short line', 200, byLength)).toEqual(['a short line']);
  });

  it('breaks a tall block on words and keeps the words', () => {
    const parts = sliceToFit('one two three four', 80, byLength);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join('')).toBe('one two three four');
    for (const part of parts) expect(byLength(part)).toBeLessThanOrEqual(80);
  });

  it('keeps one long token even when it is taller than the page', () => {
    expect(sliceToFit('supercalifragilistic', 20, byLength)).toEqual(['supercalifragilistic']);
  });
});

describe('readingEnd', () => {
  const story = (key: string) => key === 'prose' || key.startsWith('prose::');

  it('lands on the last page that still has prose', () => {
    expect(readingEnd([['head'], ['prose'], ['tools']], story)).toBe(1);
  });

  it('treats a slice of the paragraph as the story', () => {
    expect(readingEnd([['prose::0'], ['prose::1'], ['tools']], story)).toBe(1);
  });

  it('keeps the last page when nothing is marked as story', () => {
    expect(readingEnd([['head'], ['tools']], story)).toBe(1);
    expect(readingEnd([[]], story)).toBe(0);
    expect(readingEnd([], story)).toBe(0);
  });
});

describe('replyTurn', () => {
  it('turns once onto the next page when a finished reply needs one', () => {
    expect(replyTurn({ followedEnd: true, pagesAtStart: 3, pagesNow: 5, end: 4 })).toBe(3);
  });

  it('stays put when the reader left the end, or the reply fit', () => {
    expect(replyTurn({ followedEnd: false, pagesAtStart: 3, pagesNow: 5, end: 4 })).toBeNull();
    expect(replyTurn({ followedEnd: true, pagesAtStart: 3, pagesNow: 3, end: 2 })).toBeNull();
  });

  it('stays with the words when only the buttons under them went over the page', () => {
    expect(replyTurn({ followedEnd: true, pagesAtStart: 2, pagesNow: 3, end: 1 })).toBe(1);
  });

  it('cuts the leaf when motion is reduced and turns otherwise', () => {
    expect(leafMotion(true)).toBe('cut');
    expect(leafMotion(false)).toBe('animate');
  });
});

describe('writingLineText', () => {
  it('shows Writing… through the quiet gap, then the real phase', () => {
    expect(writingLineText(true, false, '')).toBe('Writing…');
    expect(writingLineText(true, false, '  finishing line… ')).toBe('finishing line…');
  });

  it('steps aside once prose is on the page, and when nothing is generating', () => {
    expect(writingLineText(true, true, 'Writing…')).toBeNull();
    expect(writingLineText(false, false, 'Writing…')).toBeNull();
  });
});

describe('pageAfterRelayout', () => {
  it('keeps a reader at the end on the new end', () => {
    // The story loaded after the first layout: page one was the end then, page three is now.
    expect(pageAfterRelayout({ following: true, end: 2, heldPage: 0, current: 0 })).toBe(2);
  });

  it('keeps a reader who paged back on the passage they had open', () => {
    // The sheet shrank as the composer opened: the passage moved from page two to page four.
    expect(pageAfterRelayout({ following: false, end: 6, heldPage: 3, current: 1 })).toBe(3);
  });

  it('leaves the page alone when it is already right, or the passage is gone', () => {
    expect(pageAfterRelayout({ following: true, end: 2, heldPage: -1, current: 2 })).toBeNull();
    expect(pageAfterRelayout({ following: false, end: 2, heldPage: -1, current: 1 })).toBeNull();
  });
});
