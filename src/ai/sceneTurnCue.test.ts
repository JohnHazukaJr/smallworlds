import { describe, expect, it } from 'vitest';
import { sceneTurnCue, summaryFoldPlan, voiceBrief, whenSection } from './prompts';
import { DEFAULT_AI } from '../worldOps';

const BRIEF = voiceBrief({ title: 'Harbour', ai: { ...DEFAULT_AI } } as World);
import type { CalendarEvent, Episode, World } from '../types';

const base = {
  length: 'scene' as const,
  speakers: [{ name: 'Ada' }, { name: 'Ben' }],
  answerers: [{ name: 'Ada' }]
};

describe('sceneTurnCue by kind of turn', () => {
  it('a player line is answered, without saying it back', () => {
    const cue = sceneTurnCue({ ...base, mode: 'speak', playerText: 'Where is the ledger?' });
    expect(cue).toContain('This is most for Ada, who answers in their own voice.');
    expect(cue).toContain('Anyone else here speaks or acts when they would.');
    expect(BRIEF).toContain('never say their line back to them');
  });

  it('asks the author to plan first, but not for a Write-as line', () => {
    const plan = /<plan>/;
    expect(sceneTurnCue({ ...base, mode: 'speak', playerText: 'Hi.', authorPlan: true })).toMatch(plan);
    expect(sceneTurnCue({ ...base, mode: 'steer', playerText: 'The guard bursts in.', authorPlan: true })).toMatch(plan);
    expect(sceneTurnCue({ ...base, mode: 'speak', playerText: 'Hi.' })).not.toMatch(plan);
    expect(sceneTurnCue({ ...base, mode: 'speak', playerText: 'Hi.', authorPlan: true, narrationOnly: true })).not.toMatch(plan);
    expect(sceneTurnCue({ ...base, mode: 'speak', playerText: 'Hi.', authorPlan: true })).not.toContain('what is different');
  });

  it('a page written again goes another way, or the way the player asks', () => {
    const again = (asked: Parameters<typeof sceneTurnCue>[0]['asked']) => sceneTurnCue({ ...base, mode: 'speak', playerText: 'Hi.', authorPlan: true, asked });
    const other = again({ prior: '@Ada\n"No."' });
    expect(other).toContain('This is most for Ada');
    expect(other).toContain('wants a different one, not the same one reworded');
    expect(other).toContain('The version thrown out:\n@Ada\n"No."');
    expect(other).toContain('The plan says first what is different this time.');
    expect(other).toContain('Nobody in the story knows there was another version.');

    const wished = again({ prior: '"No."', wish: 'she says yes, and means it' });
    expect(wished).toContain('it to go like this: she says yes, and means it');
    expect(wished).toContain('Nobody in the story knows it was asked for, or that there was another version.');
    expect(wished).not.toContain('let it go another way');

    // With nothing written yet, there is only the wish.
    const first = again({ wish: 'keep it short' });
    expect(first).toContain('The author wants it to go like this: keep it short');
    expect(first).toContain('Nobody in the story knows it was asked for.');
    expect(first).not.toMatch(/thrown out|what is different/);
  });

  it('one in the middle stops where the next can follow, and an old line stays one person\'s', () => {
    const cue = sceneTurnCue({ ...base, mode: 'continue', playerText: '', asked: { prior: '"No."', next: 'Sam: Then I will ask Ben.', only: 'Ada' } });
    expect(cue).toContain('Only Ada speaks or acts in it.');
    expect(cue).toContain('What comes right after it stays as it is, so stop where this can follow:\nSam: Then I will ask Ben.');
  });

  it('an author direction is the plot: nobody "answers the player", and it may bring people in', () => {
    const cue = sceneTurnCue({ ...base, mode: 'steer', playerText: 'The guard bursts in.', saidTo: 'Ada' });
    expect(cue).toContain('The guard bursts in.');
    expect(cue).not.toContain('answers the player');
    expect(cue).not.toContain('Do not restate, re-ask');
    expect(cue).not.toContain('This is said to');
    expect(cue).toContain('anyone it brings in arrives');
  });

  it('an author direction happens on the page; it is not dialogue about it', () => {
    const cue = sceneTurnCue({ ...base, mode: 'steer', playerText: 'They ride to the coast and find the wreck.' });
    expect(cue).toContain('not a line anyone said');
    expect(cue).toContain('show it happening in action and narration');
    expect(cue).toContain('go there and write the scene from there');
    expect(cue).toContain('Do not turn it into a conversation');
    expect(cue).not.toContain('Spoken lines lead');
    expect(BRIEF).toContain('An author\'s direction happens fully, on the page, this turn');
  });

  it('Continue carries the scene on toward the next beat', () => {
    const cue = sceneTurnCue({ ...base, mode: 'continue', playerText: '' });
    expect(cue).toContain('the ★ beat of the outline comes on');
    expect(cue).not.toContain('answers the player');
  });

  it('Continue may stay inside an intimate scene, only in an adult world', () => {
    const cue = (mature: boolean) => sceneTurnCue({ ...base, mode: 'continue', playerText: '', mature });
    expect(cue(true)).toContain('stay in it and take it further');
    expect(cue(false)).not.toContain('intimate');
    const brief = (mature: boolean) => voiceBrief({ title: 'Harbour', ai: { ...DEFAULT_AI, mature } } as World);
    expect(brief(true)).toContain('An intimate scene is its own beat');
    expect(brief(false)).not.toContain('An intimate scene');
  });

  it('the standing rules do not claim the player just spoke on every turn', () => {
    expect(BRIEF).toContain('Each turn the player speaks or acts, presses Continue, lets time pass');
    expect(BRIEF).toContain('When they go along, idle, or press Continue, the story moves');
  });
});

describe('the people here are ordinary', () => {
  it('the player is taken at their word; nobody is guarded or curt by default', () => {
    expect(BRIEF).toContain('They take the player at their word');
    expect(BRIEF).not.toMatch(/Strangers are guarded|pushes back, or dodges|validate everything/);
  });

  it('is short, and leaves turn-by-turn matters to the story sheet', () => {
    expect(BRIEF.length).toBeLessThan(2600);
    expect(BRIEF).toContain('Format: start every block with a tag');
    const quiet = voiceBrief({ title: 'Harbour', ai: { ...DEFAULT_AI } } as World, { narrationOnly: true });
    expect(quiet).not.toContain('They talk like themselves');
  });
});

describe('whenSection', () => {
  const ev = (id: string, storyDay: number, promptPolicy: 'hard' | 'soft', title: string) => ({
    id, worldId: 'w', seasonId: 's', title, summary: `${title} summary`, kind: 'festival', scale: 'small',
    storyDay, visibility: 'spoiler', promptPolicy, status: 'scheduled', source: 'author', createdAt: 0
  }) as unknown as CalendarEvent;

  it('gives the date and time, presses what is on today, and keeps the rest as background', () => {
    const world = { messaging: { style: 'phone' } } as unknown as World;
    const calendarEvents = [ev('a', 5, 'hard', 'The flood'), ev('b', 6, 'soft', 'Market day'), ev('c', 30, 'hard', 'Far off')];
    const text = whenSection({ world, episode: { storyDay: 5, clock: 21 * 60 + 40 } as unknown as Episode, calendarEvents });
    expect(text).toMatch(/^## When\nIt is 9:40 PM on Friday, 5 January/);
    expect(text).toContain('Today, and it touches this scene: The flood: The flood summary.');
    expect(text).toContain('background; bring it in only if it fits): tomorrow, Market day');
    expect(text).not.toContain('Far off');
    // Nobody has said the hour, or nobody there has a clock.
    expect(whenSection({ world, episode: { storyDay: 5 } as unknown as Episode, calendarEvents })).toMatch(/^## When\nIt is Friday, 5 January/);
    expect(whenSection({ world: {} as World, episode: { storyDay: 5, clock: 21 * 60 + 40 } as unknown as Episode, calendarEvents })).toContain('It is late evening on Friday');
  });

  it('what was on yesterday is not on now', () => {
    const due = { ...ev('a', 5, 'hard', 'The flood'), status: 'due' } as CalendarEvent;
    const text = whenSection({ world: {} as World, episode: { storyDay: 5, storyDayEnd: 6 } as unknown as Episode, calendarEvents: [due] });
    expect(text).not.toContain('it touches this scene');
    expect(text).toContain('yesterday, The flood');
  });
});

describe('summaryFoldPlan', () => {
  const t = (id: string, n: number) => ({ id, text: 'x'.repeat(n) });
  const turns = [t('a', 10), t('b', 10), t('c', 10), t('d', 10), t('e', 10), t('f', 10)];

  it('folds everything older the first time, and marks how far it got', () => {
    const plan = summaryFoldPlan(turns, turns.slice(0, 4), 0);
    expect(plan.source.map((x) => x.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(plan.through).toBe(40);
  });

  it('then folds only what came after the mark, never the covered turns again', () => {
    const plan = summaryFoldPlan(turns, turns.slice(0, 5), 40);
    expect(plan.source.map((x) => x.id)).toEqual(['e']);
    expect(plan.through).toBe(50);
  });
});
