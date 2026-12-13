import { describe, expect, it } from 'vitest';
import { kindForPace, newPlaceNamedIn, parseTurnPlan, storyLines, turnPlanCue, turnPlanPrompt } from './turnPlan';
import { sceneTurnCue } from './prompts';
import type { Turn } from '../types';

describe('parseTurnPlan', () => {
  it('keeps a usable plan and cleans its lists', () => {
    const plan = parseTurnPlan({
      kind: 'follow',
      happens: 'They walk to the Drowned Gull and Tam buys the first round.',
      people: [{ name: 'Tam Rook', does: 'buys the first round' }, { name: '', does: 'x' }, 7],
      moveTo: 'The Drowned Gull',
      along: ['Tam Rook']
    });
    expect(plan).toEqual({
      kind: 'follow',
      happens: 'They walk to the Drowned Gull and Tam buys the first round.',
      speakers: ['Tam Rook'],
      people: [{ name: 'Tam Rook', does: 'buys the first round' }],
      arriving: [],
      leaving: [],
      moveTo: 'The Drowned Gull',
      along: ['Tam Rook']
    });
  });

  it('still reads a plain list of speakers', () => {
    expect(parseTurnPlan({ kind: 'moment', happens: 'Ada nods.', speakers: ['Ada Vey'] })?.people).toEqual([{ name: 'Ada Vey', does: '' }]);
  });

  it('refuses a plan that says nothing happens', () => {
    expect(parseTurnPlan({ kind: 'moment', speakers: ['Ada'] })).toBeNull();
    expect(parseTurnPlan(null)).toBeNull();
  });

  it('reads an unknown kind as a moment, never as a push', () => {
    expect(parseTurnPlan({ kind: 'twist', happens: 'Ada nods.', speakers: [] })?.kind).toBe('moment');
  });
});

describe('turnPlanPrompt', () => {
  const input = {
    playerName: 'Rowan',
    mode: 'speak' as const,
    move: '"Fancy a drink at the Gull?"',
    place: 'The Long Room',
    present: [{ name: 'Tam Rook', role: 'ferryman', tie: 'friend' }],
    elsewhere: ['Ada Vey'],
    places: ['The Long Room', 'The Drowned Gull'],
    story: ['Tam Rook: "Long day."']
  };

  it('puts the player first, keeps the move last, and lists who could turn up', () => {
    const { system, user } = turnPlanPrompt(input);
    expect(system).toContain('What they say and choose counts');
    expect(system).toContain('never forced forward');
    expect(system).toContain('taken at face value');
    expect(system).toContain('not a question to put to Rowan');
    expect(user).toContain('- Tam Rook (ferryman); to Rowan: friend');
    expect(user).toContain('People elsewhere who could turn up: Ada Vey');
    expect(user.trim().endsWith('This turn: Rowan says: "Fancy a drink at the Gull?"')).toBe(true);
  });

  it("prints a person's ties to others after their tie to the player", () => {
    const { user } = turnPlanPrompt({
      ...input,
      present: [{ name: 'Lana', role: 'barista', tie: 'friend', ties: 'to Chad: lover' }]
    });
    expect(user).toContain('- Lana (barista); to Rowan: friend; to Chad: lover');
  });

  it('names Continue and Direct for what they are', () => {
    expect(turnPlanPrompt({ ...input, mode: 'continue', move: '' }).user).toContain('presses Continue');
    expect(turnPlanPrompt({ ...input, mode: 'steer', move: 'A storm rolls in.' }).user).toContain('The author directs');
  });

  it('tells the planner when the scene has idled, and says nothing about pace on an ordinary turn', () => {
    expect(turnPlanPrompt({ ...input, pace: { level: 'push', why: 'nothing new has happened in 5 exchanges' } }).user)
      .toContain('Pace: the scene is idling (nothing new has happened in 5 exchanges). This turn is "happen"');
    expect(turnPlanPrompt({ ...input, pace: { level: 'follow', why: 'ordinary turn' } }).user).not.toContain('Pace:');
  });
});

describe('kindForPace', () => {
  it('moves a stalled scene, keeps a marked moment, and otherwise leaves the planner\'s kind', () => {
    expect(kindForPace('moment', { level: 'push', why: '' })).toBe('happen');
    expect(kindForPace('follow', { level: 'push', why: '' })).toBe('follow');
    expect(kindForPace('happen', { level: 'hold', why: '' })).toBe('moment');
    expect(kindForPace('moment', { level: 'follow', why: '' })).toBe('moment');
    expect(kindForPace('follow', null)).toBe('follow');
    expect(kindForPace('moment', { level: 'follow', why: '', initiative: true })).toBe('follow');
  });
});

describe('turnPlanCue', () => {
  it('tells the writer what happens and where the scene ends, and leaves the words to them', () => {
    const cue = turnPlanCue({
      kind: 'follow', happens: 'They head to the Gull.', speakers: ['Tam'], people: [{ name: 'Tam', does: 'leads the way' }],
      arriving: [], leaving: ['Ada'], moveTo: 'The Drowned Gull', along: ['Tam']
    });
    expect(cue).toContain('What happens this turn: They head to the Gull.');
    expect(cue).toContain('Ada leaves.');
    expect(cue).toContain('the scene is at The Drowned Gull');
    expect(cue).toContain('own words');
  });

  it('reaches the scene cue, on a direction too', () => {
    const cue = sceneTurnCue({
      mode: 'steer', playerText: 'A storm rolls in.', length: 'scene',
      speakers: [{ name: 'Tam' }], plan: 'What happens this turn: rain hammers the shutters.'
    });
    expect(cue).toContain('rain hammers the shutters');
  });
});

describe('storyLines', () => {
  const t = (role: Turn['role'], text: string): Turn => ({ id: text, episodeId: 'e', worldId: 'w', role, mode: null, text, createdAt: 0 });
  it('credits each line and keeps the newest when space runs out', () => {
    const lines = storyLines([t('user', 'old line'), t('narrator', 'x'.repeat(50)), t('user', 'newest')], (x) => (x.role === 'user' ? 'Rowan' : ''), 70);
    expect(lines[lines.length - 1]).toBe('Rowan: newest');
    expect(lines).not.toContain('Rowan: old line');
  });
});

describe('newPlaceNamedIn', () => {
  it('only makes a new place the player actually named', () => {
    expect(newPlaceNamedIn('The Lantern Market', 'Let us go to the lantern market')).toBe(true);
    expect(newPlaceNamedIn('The Smugglers Cave', 'Let us go somewhere quiet')).toBe(false);
  });
});
