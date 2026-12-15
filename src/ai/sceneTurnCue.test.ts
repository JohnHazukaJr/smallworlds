import { describe, expect, it } from 'vitest';
import { HUMAN_DIALOGUE, sceneTurnCue, summaryFoldPlan, whenSection } from './prompts';
import type { CalendarEvent, Episode, World } from '../types';

const base = {
  length: 'scene' as const,
  speakers: [{ name: 'Ada' }, { name: 'Ben' }],
  answerers: [{ name: 'Ada' }]
};

describe('sceneTurnCue by kind of turn', () => {
  it('a player line is answered, without saying it back', () => {
    const cue = sceneTurnCue({ ...base, mode: 'speak', playerText: 'Where is the ledger?', momentum: 'Follow the player.' });
    expect(cue).toContain('This is most for Ada, who answers in their own voice.');
    expect(cue).toContain('Anyone else here speaks or acts when they would.');
    expect(cue).toContain('Follow the player.');
    expect(HUMAN_DIALOGUE).toContain('it is answered, not said back');
  });

  it('asks the author to plan first, but not for a rewrite or a Write-as line', () => {
    const plan = /<plan>/;
    expect(sceneTurnCue({ ...base, mode: 'speak', playerText: 'Hi.', authorPlan: true })).toMatch(plan);
    expect(sceneTurnCue({ ...base, mode: 'steer', playerText: 'The guard bursts in.', authorPlan: true })).toMatch(plan);
    expect(sceneTurnCue({ ...base, mode: 'speak', playerText: 'Hi.' })).not.toMatch(plan);
    expect(sceneTurnCue({ ...base, mode: 'speak', playerText: 'Hi.', authorPlan: true, narrationOnly: true })).not.toMatch(plan);
    expect(sceneTurnCue({ ...base, mode: 'speak', playerText: '', authorPlan: true, rewrite: { speakerName: 'Ada', prior: '"No."' } })).not.toMatch(plan);
  });

  it('an author direction is the plot: nobody "answers the player", and it may bring people in', () => {
    const cue = sceneTurnCue({ ...base, mode: 'steer', playerText: 'The guard bursts in.', saidTo: 'Ada', momentum: 'Push.' });
    expect(cue).toContain('The guard bursts in.');
    expect(cue).not.toContain('answers the player');
    expect(cue).not.toContain('Do not restate, re-ask');
    expect(cue).not.toContain('This is said to');
    expect(cue).not.toContain('Push.');
    expect(cue).toContain('anyone it brings in arrives');
  });

  it('an author direction happens on the page; it is not dialogue about it', () => {
    const cue = sceneTurnCue({ ...base, mode: 'steer', playerText: 'They ride to the coast and find the wreck.' });
    expect(cue).toContain('not a line anyone said');
    expect(cue).toContain('show it happening in action and narration');
    expect(cue).toContain('go there and write the scene from there');
    expect(cue).toContain('Do not turn it into a conversation');
    expect(cue).not.toContain('Spoken lines lead');
    expect(HUMAN_DIALOGUE).toContain('After an author\'s direction, it happens');
  });

  it('Continue carries the scene on from its own cue', () => {
    const cue = sceneTurnCue({ ...base, mode: 'continue', playerText: '', momentum: 'Let it land.' });
    expect(cue).toContain('Let it land.');
    expect(cue).not.toContain('answers the player');
  });

  it('the standing rules do not claim the player just spoke on every turn', () => {
    expect(HUMAN_DIALOGUE).toContain('When the player speaks or acts');
    expect(HUMAN_DIALOGUE).toContain('On Continue or Let time pass there is no new line');
  });
});

describe('the people here are ordinary', () => {
  it('the player is taken at their word; nobody is guarded or curt by default', () => {
    expect(HUMAN_DIALOGUE).toContain('taken at face value unless the story has shown otherwise');
    expect(HUMAN_DIALOGUE).not.toMatch(/Strangers are guarded|pushes back, or dodges|validate everything/);
  });
});

describe('whenSection', () => {
  const ev = (id: string, storyDay: number, promptPolicy: 'hard' | 'soft', title: string) => ({
    id, worldId: 'w', seasonId: 's', title, summary: `${title} summary`, kind: 'festival', scale: 'small',
    storyDay, visibility: 'spoiler', promptPolicy, status: 'scheduled', source: 'author', createdAt: 0
  }) as unknown as CalendarEvent;

  it('gives the date, presses what is due now, and keeps the rest as background', () => {
    const text = whenSection({
      world: { calendar: undefined } as unknown as World,
      episode: { storyDay: 5 } as unknown as Episode,
      calendarEvents: [ev('a', 5, 'hard', 'The flood'), ev('b', 6, 'soft', 'Market day'), ev('c', 30, 'hard', 'Far off')]
    });
    expect(text).toMatch(/^## When\nThe scene is on /);
    expect(text).toContain('Happening now, and it touches this scene: The flood: The flood summary.');
    expect(text).toContain('background; bring it in only if it fits): Market day');
    expect(text).not.toContain('Far off');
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
