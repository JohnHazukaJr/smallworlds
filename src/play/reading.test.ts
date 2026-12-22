import { describe, expect, it } from 'vitest';
import { NOTHING_READ, readOn, type PageNow, type Reading } from './reading';

const page = (keys: string[], o: Partial<PageNow> = {}): PageNow => ({ keys, answered: true, coming: 0, writing: false, reply: 1, ...o });
/** Reading the same page twice changes nothing: the view works it out again on every render. */
const read = (was: Reading, now: PageNow) => {
  const next = readOn(was, now);
  expect(readOn(next, now)).toBe(next);
  return next;
};
const run = (start: Reading, ...pages: PageNow[]) => pages.reduce(read, start);
const opened = readOn(NOTHING_READ, page(['a:0', 'a:1', 'a:2']));

describe('reading a reply', () => {
  it('opens at the first line, and stays where the player went when nothing changed', () => {
    expect(opened.at).toBe(0);
    const second = { ...opened, at: 1 };
    expect(readOn(second, page(['a:0', 'a:1', 'a:2']))).toBe(second);
  });

  it('starts on the reply as soon as its first line comes in', () => {
    const asked = readOn({ ...opened, at: 2 }, page(['me:0'], { answered: false, writing: true }));
    expect(asked).toMatchObject({ at: 0, live: false });
    const first = readOn(asked, page(['me:0'], { answered: false, writing: true, coming: 1 }));
    expect(first).toMatchObject({ at: 1, live: true });
    // More lines come, and the player is not pulled along.
    expect(readOn(first, page(['me:0'], { answered: false, writing: true, coming: 3 })).at).toBe(1);
  });

  it('keeps the player on the same line when the reply is saved', () => {
    const second: Reading = { keys: ['me:0'], at: 2, live: true, saved: 0 };
    const saved = readOn(second, page(['b:0', 'b:1', 'b:2'], { writing: true, coming: 3 }));
    expect(saved).toMatchObject({ at: 1, live: false });
    // What still streams is the same reply, so it doesn't start over.
    expect(run(saved, page(['b:0', 'b:1', 'b:2'], { writing: true, coming: 3 }), page(['b:0', 'b:1', 'b:2']))).toMatchObject({ at: 1, live: false });
  });

  it('shows a reply once when it is saved before any of it was seen coming in', () => {
    const asked = readOn({ ...opened, at: 2 }, page(['me:0'], { answered: false, writing: true }));
    const saved = read(asked, page(['b:0', 'b:1'], { writing: true }));
    expect(saved).toMatchObject({ at: 0, live: false });
    expect(run(saved, page(['b:0', 'b:1'], { writing: true, coming: 2 }), page(['b:0', 'b:1']))).toMatchObject({ at: 0, live: false });
    // Continued, it opens at the first new line, and the reply after it is seen coming in again.
    const more = run({ ...saved, at: 1 }, page(['b:0', 'b:1', 'c:0'], { writing: true, reply: 2 }), page(['b:0', 'b:1', 'c:0'], { writing: true, coming: 1, reply: 2 }));
    expect(more).toMatchObject({ at: 2, live: false });
    expect(read(more, page(['b:0', 'b:1', 'c:0'], { writing: true, coming: 1, reply: 3 }))).toMatchObject({ at: 3, live: true });
  });

  it('joins in when it is opened in the middle of a reply', () => {
    expect(run(NOTHING_READ, page(['a:0'], { writing: true }), page(['a:0'], { writing: true, coming: 2 }))).toMatchObject({ at: 1, live: true });
  });

  it('keeps to the arrival being written when the new place comes onto the page late', () => {
    const early = readOn({ ...opened, at: 2 }, page(['a:0', 'a:1', 'a:2'], { writing: true, coming: 1 }));
    expect(run(early, page(['at:light'], { answered: false, writing: true, coming: 1 }))).toMatchObject({ at: 1, live: true });
  });

  it('opens a continued reply at its first new line', () => {
    const live = readOn({ ...opened, at: 1 }, page(['a:0', 'a:1', 'a:2'], { writing: true, coming: 1 }));
    expect(live).toMatchObject({ at: 3, live: true });
    expect(readOn({ ...live, at: 4 }, page(['a:0', 'a:1', 'a:2', 'b:0', 'b:1'], { writing: true, coming: 2 }))).toMatchObject({ at: 4, live: false });
    expect(readOn(opened, page(['a:0', 'a:1', 'a:2', 'b:0'])).at).toBe(3);
  });

  it('knows the player’s own line from the reply when it is saved late', () => {
    const early = readOn({ ...opened, at: 2 }, page(['a:0', 'a:1', 'a:2'], { writing: true, coming: 1 }));
    expect(early.at).toBe(3);
    expect(readOn(early, page(['me:0'], { answered: false, writing: true, coming: 1 }))).toMatchObject({ at: 1, live: true });
  });

  it('shows the next reply as it comes, even right after the last one', () => {
    const saved = run(
      { keys: ['me:0'], at: 1, live: true, saved: 0 },
      page(['b:0'], { writing: true, coming: 1 }), page(['b:0'], { writing: true, reply: 2 }), page(['me2:0'], { answered: false, writing: true, reply: 2 })
    );
    expect(saved).toMatchObject({ at: 0, live: false });
    expect(read(saved, page(['me2:0'], { answered: false, writing: true, coming: 2, reply: 2 }))).toMatchObject({ at: 1, live: true });
  });

  it('goes back to what was there when nothing came of it', () => {
    const live: Reading = { keys: ['me:0'], at: 2, live: true, saved: 0 };
    expect(readOn(live, page(['me:0'], { answered: false }))).toMatchObject({ at: 0, live: false });
    expect(run(NOTHING_READ, page([], { writing: true, coming: 1 }), page([])).at).toBe(0);
  });

  it('stays on the page when lines go away', () => {
    expect(readOn({ ...opened, at: 2 }, page(['a:0'])).at).toBe(0);
  });
});
