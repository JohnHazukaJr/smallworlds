import { describe, expect, it } from 'vitest';
import type { StoryStep, Storyline } from './types';
import {
  addLine, addStep, dropSeed, endLine, rewriteStep, sayOf,
  ahead, beforeChapter, needsPlanning, numberedSeeds, numberedSteps, planForOutline, planParts, replanned, reviewed, reviewMarks, seasonTold, takenBack, told, withPart
} from './storyline';

const step = (id: string, text: string, status: StoryStep['status'] = 'ahead', over: Partial<StoryStep> = {}): StoryStep => ({ id, text, status, ...over });
const plan = (over: Partial<Storyline> = {}): Storyline => ({
  question: 'Does the school stay open?', ending: 'The governors vote in June.',
  lines: [
    {
      id: 'm', kind: 'main', title: 'The vote', about: 'The governors want to close the school.', who: ['Neville'], steps: [
        step('m1', 'A letter from the governors is read out at breakfast.', 'told', { episodeId: 'e1' }),
        step('m2', 'An inspector moves into the empty tower.'),
        step('m3', 'The inspector finds the locked greenhouse.')
      ]
    },
    { id: 'p', kind: 'personal', title: 'Rose and the owl', about: 'Rose has stopped writing home.', steps: [step('p1', 'An owl comes back with her letter unopened.')] }
  ],
  seeds: [{ id: 's1', show: 'A green glove on the inspector’s left hand only.', means: 'The hand is scarred by the greenhouse plant.', status: 'ahead' }],
  ...over
});
const close = (p: Storyline, review: Parameters<typeof reviewMarks>[1], episodeId = 'e2') => reviewed(beforeChapter(p, episodeId), reviewMarks(beforeChapter(p, episodeId), review), episodeId);

describe('a chapter closes', () => {
  it('marks what happened, by the numbers the review was shown', () => {
    expect(numberedSteps(plan()).map(({ n, step: s }) => [n, s.id])).toEqual([[1, 'm2'], [2, 'm3'], [3, 'p1']]);
    const after = close(plan(), { told: [1], shown: [1] });
    expect(told(after.lines[0]).map((s) => [s.id, s.episodeId])).toEqual([['m1', 'e1'], ['m2', 'e2']]);
    expect(ahead(after.lines[0]).map((s) => s.id)).toEqual(['m3']);
    expect(after.seeds![0]).toMatchObject({ status: 'shown', episodeId: 'e2' });
    expect(after.off).toBeUndefined();
  });

  it('a step the line went past does not come round again', () => {
    const after = close(plan(), { told: [2] });
    expect(after.lines[0].steps.map((s) => s.status)).toEqual(['told', 'dropped', 'told']);
  });

  it('takes numbers however the model writes them, and ignores the rest', () => {
    const after = close(plan(), { told: [{ n: '1' }, 'two', 99], dropped: 3, shown: null, paid: undefined, off: '  ' });
    expect(after.lines[0].steps[1].status).toBe('told');
    expect(after.lines[1].steps[0].status).toBe('dropped');
    expect(after.seeds![0].status).toBe('ahead');
    expect(after.off).toBeUndefined();
  });

  it('closing it a second time counts nothing twice', () => {
    const once = close(plan(), { told: [1], paid: [1], off: 'The player sent the inspector home.' });
    const twice = close(once, { told: [1] });
    expect(twice.lines[0].steps.map((s) => s.status)).toEqual(['told', 'told', 'ahead']);
    expect(twice.off).toBeUndefined();
  });

  it('a step the author took out while it ran stays out', () => {
    const marks = reviewMarks(plan(), { told: [1, 2] });
    const edited = plan();
    edited.lines[0].steps = edited.lines[0].steps.filter((s) => s.id !== 'm2');
    expect(reviewed(edited, marks, 'e2').lines[0].steps.map((s) => [s.id, s.status])).toEqual([['m1', 'told'], ['m3', 'told']]);
  });

  it('the season is told once its main line is, whatever else goes on', () => {
    expect(seasonTold(plan())).toBe(false);
    const after = close(plan(), { told: [1, 2] });
    expect(seasonTold(after)).toBe(true);
    expect(needsPlanning(after)).toBe(false);
    expect(needsPlanning(close(after, { told: [1] }, 'e3'))).toBe(true);
    expect(seasonTold({ ...plan(), lines: plan().lines.slice(1) })).toBe(false);
  });
});

describe('planning again', () => {
  const fresh = (over: Partial<Storyline> = {}): Storyline => ({
    question: 'Who sent the inspector?', ending: 'It comes out at the end-of-year feast.',
    lines: [
      { id: 'x', kind: 'main', title: 'The Vote', about: 'The inspector is gone, and nobody knows who sent him.', who: ['Rose'], steps: [step('x1', 'A second letter arrives, unsigned.')] },
      { id: 'y', kind: 'side', title: 'The tower room', about: 'Somebody has been living in it.', steps: [step('y1', 'A lamp burns in the empty tower.')] }
    ],
    seeds: [{ id: 't', show: 'A stamp from the wrong country.', means: 'The letters are written abroad.', status: 'ahead' }],
    ...over
  });

  it('keeps what happened, takes the new steps, and leaves out what the story is done with', () => {
    const after = replanned(close(plan(), { told: [1], shown: [1], off: 'The player sent the inspector home.' }), fresh());
    expect(after.off).toBeUndefined();
    expect(after.question).toBe('Who sent the inspector?');
    expect(after.lines.map((l) => [l.id, l.title, l.steps.map((s) => s.id)])).toEqual([
      ['m', 'The vote', ['m1', 'm2', 'x1']], ['y', 'The tower room', ['y1']]
    ]);
    expect(after.lines[0]).toMatchObject({ about: 'The inspector is gone, and nobody knows who sent him.', who: ['Rose'] });
    expect(after.seeds!.map((s) => s.id)).toEqual(['s1', 't']);
  });

  it('never loses the author’s own words', () => {
    const mine = plan({ own: ['question'] });
    mine.lines[0].steps[2] = step('m3', 'The greenhouse burns down.', 'ahead', { by: 'author' });
    mine.lines[1] = { ...mine.lines[1], by: 'author', steps: [step('p1', 'Rose tells her brother.', 'ahead', { by: 'author' })] };
    const after = replanned(mine, fresh());
    expect(after.question).toBe('Does the school stay open?');
    expect(ahead(after.lines[0]).map((s) => s.text)).toEqual(['The greenhouse burns down.', 'A second letter arrives, unsigned.']);
    expect(after.lines[1]).toMatchObject({ title: 'Rose and the owl', about: 'Rose has stopped writing home.' });
    expect(ahead(after.lines[1])).toHaveLength(1);
    // Placed by the new plan, it keeps its place and stays the author's.
    const placed = replanned(mine, fresh({
      lines: [{ ...fresh().lines[0], steps: [step('x1', 'A second letter arrives.'), step('x2', 'The greenhouse burns down.')] }]
    }));
    expect(ahead(placed.lines[0]).map((s) => [s.id, s.by])).toEqual([['x1', undefined], ['m3', 'author']]);
  });
});

describe('the author changes the plan', () => {
  it('in their own words, which count as theirs', () => {
    const asked = sayOf('question', 'Who wants the school shut?')(sayOf('question', 'Who?')(plan()));
    expect(asked).toMatchObject({ question: 'Who wants the school shut?', own: ['question'] });
    const written = rewriteStep('m', 'm2', 'An inspector arrives by boat.')(plan());
    expect(written.lines[0].steps[1]).toMatchObject({ text: 'An inspector arrives by boat.', by: 'author' });
    expect(rewriteStep('m', 'm2', '')(plan()).lines[0].steps.map((s) => s.id)).toEqual(['m1', 'm3']);
    expect(addStep('p', 'Rose writes back.')(plan()).lines[1].steps[1]).toMatchObject({ text: 'Rose writes back.', status: 'ahead', by: 'author' });
  });

  it('adds a story, and leaves one out without losing what happened in it', () => {
    expect(addLine('The ghosts go on strike')(plan()).lines[2]).toMatchObject({ kind: 'side', title: 'The ghosts go on strike', by: 'author' });
    expect(endLine('m')(plan()).lines.map((l) => [l.id, l.steps.map((s) => s.id)])).toEqual([['m', ['m1']], ['p', ['p1']]]);
    expect(endLine('p')(plan()).lines.map((l) => l.id)).toEqual(['m']);
    expect(dropSeed('s1')(plan()).seeds).toEqual([]);
  });
});

describe('a change to its words, and taking it back', () => {
  it('reaches every text still to come, and none of what has happened', () => {
    const parts = planParts(close(plan(), { shown: [1] }));
    expect(parts.map((p) => p.id)).toEqual(['question', 'ending', 'title:m', 'about:m', 'm2', 'm3', 'title:p', 'about:p', 'p1', 'means:s1']);
    const after = parts.reduce((p, { id, text }) => withPart(p, id, `${text} Yes.`), plan());
    expect(planParts(after).filter((p) => p.id !== 'show:s1').every((p) => p.text.endsWith(' Yes.'))).toBe(true);
    expect(after.lines[0].steps[0]).toEqual(plan().lines[0].steps[0]);
    expect(after.lines[0].steps[1].by).toBe('author');
    expect(after.own).toEqual(['question', 'ending']);
  });

  it('is the plan as it was while nothing has happened since', () => {
    const made = withPart(plan(), 'm2', 'Two inspectors move in.');
    expect(takenBack(made, plan(), made)).toEqual(plan());
  });

  it('keeps what has happened since, and what the author has changed since', () => {
    const made = withPart(withPart(withPart(plan(), 'm2', 'Two inspectors move in.'), 'm3', 'They find the greenhouse.'), 'question', 'Who closes the school?');
    const later = withPart(sayOf('ending', 'The school burns.')(close(made, { told: [1] })), 'p1', 'My own step.');
    const back = takenBack(later, plan(), made);
    expect(back.lines[0].steps.map((s) => [s.id, s.status, s.text])).toEqual([
      ['m1', 'told', 'A letter from the governors is read out at breakfast.'], ['m2', 'told', 'Two inspectors move in.'], ['m3', 'ahead', 'The inspector finds the locked greenhouse.']
    ]);
    expect(back.lines[1].steps.map((s) => s.text)).toContain('My own step.');
    expect([back.question, back.ending]).toEqual(['Does the school stay open?', 'The school burns.']);
  });

  it('goes back to the old steps after a whole new plan, without losing what came of the new one', () => {
    const fresh = plan({ question: 'Who is the heir?', lines: [{ id: 'h', kind: 'main', title: 'The heir', about: '', steps: [step('h1', 'A letter comes.'), step('h2', 'The heir comes.')] }] });
    const made = replanned(plan(), fresh);
    const back = takenBack(close(made, { told: [1] }, 'e3'), plan(), made);
    expect(back.question).toBe('Does the school stay open?');
    expect(told(back.lines.find((l) => l.title === 'The heir')!).map((s) => s.id)).toEqual(['h1']);
    expect(back.lines.flatMap(ahead).map((s) => s.id)).toEqual(['m2', 'm3', 'p1']);
  });
});

describe('what a chapter outline is given', () => {
  it('each line with what last happened, where, and what is next', () => {
    const text = planForOutline(plan(), (id) => (id === 'e1' ? 1 : undefined));
    expect(text).toContain('The season asks: Does the school stay open?');
    expect(text).toContain('It is heading for: The governors vote in June.');
    expect(text).toContain('Main line, "The vote" (Neville): The governors want to close the school.');
    expect(text).toContain('  Last: A letter from the governors is read out at breakfast. (chapter 1)');
    expect(text).toContain('  Next: An inspector moves into the empty tower.');
    expect(text).toContain('  Then: The inspector finds the locked greenhouse.');
    expect(text).toContain('Personal line, "Rose and the owl": Rose has stopped writing home.\n  Not begun.');
    expect(text).toContain('Still to show, unremarked: A green glove');
    expect(text).not.toContain('scarred by the greenhouse plant');
  });

  it('a shown seed says what it turns out to be, and a finished season says so', () => {
    const after = close(plan(), { told: [1, 2], shown: [1] });
    const text = planForOutline(after, () => 2);
    expect(text).toContain('It turns out: The hand is scarred by the greenhouse plant.');
    expect(text).toContain('Its main line has been told.');
    expect(text).not.toContain('It is heading for');
    expect(numberedSeeds(after)).toHaveLength(1);
  });

  it('says when the story has moved off the plan', () => {
    expect(planForOutline(plan({ off: 'The inspector was sent home.' }), () => undefined)).toContain('moved off this plan: The inspector was sent home.');
  });
});
