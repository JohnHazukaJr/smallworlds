import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarEvent, Character, Episode, Season, StoryStance, Storyline, World } from '../types';
import { DEFAULT_AI, partsForDay, worldCalendar } from '../worldOps';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());

type Asked = { kind: string; system: string; user: string; create?: string };
const model = vi.hoisted(() => ({
  asked: [] as unknown[], plan: {} as unknown, outline: {} as unknown, review: {} as unknown, fail: new Set<string>(),
  held: null as Promise<void> | null
}));
const kindOf = (system: string) =>
  system.startsWith('You plan a season') ? 'plan'
    : system.startsWith('You outline the next chapter') ? 'outline'
      : system.startsWith('A chapter of a long interactive story has just ended') ? 'review' : 'other';
vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  streamChat: async () => ({ text: 'They talked, and the letter was read out.' })
}));
vi.mock('./models', async (original) => ({
  ...(await original<typeof import('./models')>()),
  proseModelFor: () => ({ provider: { id: 'or', label: 'OR', kind: 'openai', baseUrl: '', apiKey: 'k' }, model: 'test/writer' }),
  utilityModelFor: () => ({ provider: { id: 'or', label: 'OR', kind: 'openai', baseUrl: '', apiKey: 'k' }, model: 'test/helper' })
}));
vi.mock('./utilityCall', async (original) => ({
  ...(await original<typeof import('./utilityCall')>()),
  utilityCall: async ({ system, user, create }: { system: string; user: string; create?: string }) => {
    const kind = kindOf(system);
    model.asked.push({ kind, system, user, create });
    await model.held;
    if (model.fail.has(kind)) throw new Error(`${kind} failed`);
    return kind === 'other' ? {} : (model as unknown as Record<string, unknown>)[kind];
  }
}));

import { resetFakeDb, tables } from '../test/fakeDb';
import { draftChapterCurrents, SEASON_TOLD_NOTE, turnChapterOver, WriteAbortedError, writeTurn } from './engine';
import { addLine, changeStoryline } from '../storyline';
import { cleanPlan, planDates, planPrompt, planSeason, planSystem, withPlan } from './storyline';

const asked = (kind: string) => (model.asked as Asked[]).filter((a) => a.kind === kind);
let id = 0;
const makeId = () => `n${++id}`;
const world = (over: Partial<World> = {}) => ({
  id: 'w', title: 'The Long Term', line: 'A school of magic, nineteen years on.', bible: 'The school stands on a loch.',
  ai: { ...DEFAULT_AI, offscreenLife: false }, activeSeasonId: 's', calendar: { currentDay: 245, system: '' }, ...over
}) as unknown as World;
const season = (over: Partial<Season> = {}) => ({
  id: 's', worldId: 'w', number: 1, title: '', premise: 'The first evening of term.', plotTargets: [], status: 'active', ...over
}) as unknown as Season;
const chapter = (over: Partial<Episode> = {}) => ({
  id: 'e', worldId: 'w', seasonId: 's', number: 1, title: '', location: 'Great Hall', locationId: null, castIds: ['p', 'rose'], guests: [],
  wrap: null, storyDay: 245, status: 'active', createdAt: 1, updatedAt: 1, ...over
}) as unknown as Episode;
const person = (pid: string, name: string, over: Partial<Character> = {}) => ({
  id: pid, worldId: 'w', name, isPlayer: false, age: '14', role: '', summary: '', backstory: '', traits: '', desires: '', fears: '', flaws: '',
  secrets: '', mustNotKnow: '', speechStyle: '', memories: [], relationships: [], hue: 1,
  state: { goal: '', emotion: '', location: '', condition: '' }, ...over
}) as unknown as Character;

const drafted = {
  title: 'The Unsigned Letter', question: 'Does the school stay open?', ending: 'The governors vote in June.',
  lines: [
    { kind: 'side', title: 'The tower room', about: 'Somebody lives there.', who: ['Old Tom'], steps: ['A lamp burns in the empty tower.', 'Old Tom stops sleeping in the gatehouse.'] },
    { kind: 'main', title: 'The vote', about: 'The governors want to close the school.', who: ['rose', 'Sam', 'Nobody'], steps: ['A letter is read out at breakfast.', 'An inspector moves in.'] }
  ],
  seeds: [{ show: 'A green glove.', means: 'It hides a scar.' }, { show: 'Half a seed.' }],
  dates: [
    { title: 'Halloween feast', what: 'Pumpkins, and the choir.', kind: 'festival', month: 'October', date: 31 },
    { title: 'Summer exams', what: 'A week of them.', kind: 'mundane', month: 'jun', date: 9 },
    { title: 'Nonsense', month: 'Smarch', date: 40 }
  ]
};

beforeEach(async () => {
  resetFakeDb();
  id = 0;
  Object.assign(model, {
    asked: [], plan: drafted, review: {}, fail: new Set(), held: null,
    outline: { currents: [{ text: 'The post arrives, and one letter has no name on it.', kind: 'thread', who: ['Rose', 'Old Tom'] }] }
  });
  await tables.worlds.add(world({ walkOns: [{ id: 'tom', name: 'Old Tom', role: 'gatekeeper', brief: '', by: 'ai', createdAt: 1 }] }) as never);
  await tables.seasons.add(season() as never);
  await tables.episodes.add(chapter() as never);
  await tables.characters.add(person('p', 'Sam', { isPlayer: true }) as never);
  await tables.characters.add(person('rose', 'Rose', { desires: 'to be left alone', secrets: 'She sent the letter.', relationships: [{ targetId: 'p', kind: 'friend', note: 'since the train' } as never] }) as never);
  await tables.turns.add({ id: 't', worldId: 'w', episodeId: 'e', role: 'narrator', mode: null, text: 'The doors open.', createdAt: 1 } as never);
});
const live = async () => ((await tables.seasons.get('s')) as unknown as Season).storyline as Storyline;

describe('reading a plan', () => {
  const clean = (raw: unknown, stance: StoryStance = 'longform') => cleanPlan(raw, { names: ['Rose', 'Sam', 'Old Tom'], playerName: 'Sam', stance, makeId });

  it('one main line, first, with known people and never the player', () => {
    const plan = clean(drafted)!;
    expect(plan.lines.map((l) => [l.kind, l.title, l.who])).toEqual([['main', 'The vote', ['Rose']], ['side', 'The tower room', ['Old Tom']]]);
    expect(plan.lines[0].steps.map((s) => s.status)).toEqual(['ahead', 'ahead']);
    expect(plan.seeds).toHaveLength(1);
  });

  it('a season with a through-line has a main line even when the model names none', () => {
    const none = { ...drafted, lines: drafted.lines.map((l) => ({ ...l, kind: 'side' })) };
    expect(clean(none)!.lines.map((l) => l.kind)).toEqual(['main', 'side']);
    const three = { ...drafted, lines: drafted.lines.map((l) => ({ ...l, kind: 'main' })) };
    expect(clean(three)!.lines.map((l) => l.kind)).toEqual(['main', 'side']);
  });

  it('names and steps come as text, a step to a line, and a list is read the same', () => {
    expect(planSystem('longform')).toContain('"steps":"<one step per line>"');
    const asText = { ...drafted, lines: [{ kind: 'main', title: 'The vote', about: '', who: 'ROSE, Sam; Old Tom', steps: '1. A letter is read out at breakfast.\n\n- An inspector moves in.\n3 boats are missing.' }] };
    const [line] = clean(asText)!.lines;
    expect(line.who).toEqual(['Rose', 'Old Tom']);
    expect(line.steps.map((s) => s.text)).toEqual(['A letter is read out at breakfast.', 'An inspector moves in.', '3 boats are missing.']);
    expect(clean(drafted)!.lines[0].steps.map((s) => s.text)).toEqual(drafted.lines[1].steps);
  });

  it('lines written under a heading of the model\'s own are not lost', () => {
    const { lines: [side, main], ...rest } = drafted;
    expect(clean({ ...rest, lines: [main], personal: [side] })!.lines.map((l) => l.title)).toEqual(['The vote', 'The tower room']);
  });

  it('a wandering or an intimate world has none', () => {
    expect(clean(drafted, 'wander')!.lines.map((l) => l.kind)).toEqual(['side', 'side']);
    expect(planSystem('wander')).toContain('No main line');
    expect(planSystem('intimate')).toContain('No main line and no crisis');
    expect(planSystem('longform')).toContain('one main line');
  });

  it('is nothing without a line that has steps', () => {
    expect(clean({ question: 'Why?' })).toBeNull();
    expect(clean({ lines: [{ title: 'Empty', steps: [] }] })).toBeNull();
    expect(clean(null)).toBeNull();
  });

  it('dates land on the next such day of this world\'s calendar, once', () => {
    const w = world();
    const cal = worldCalendar(w);
    const today = 245; // 2 September
    const dates = planDates(drafted, w, season(), today, []);
    expect(dates.map((d) => [d.title, partsForDay(cal, d.storyDay).monthName, partsForDay(cal, d.storyDay).dayOfMonth])).toEqual([
      ['Halloween feast', 'October', 31], ['Summer exams', 'June', 9]
    ]);
    expect(dates[0].storyDay).toBeGreaterThan(today);
    expect(partsForDay(cal, dates[1].storyDay).year).toBe(partsForDay(cal, today).year + 1);
    expect(planDates(drafted, w, season(), today, ['halloween FEAST']).map((d) => d.title)).toEqual(['Summer exams']);
    // A story that begins in September has its summer still ahead of it, not on its first day.
    const autumn = world({ calendar: { currentDay: 1, system: '', yearOne: 2017, dayOneMonth: 8, dayOneDate: 1 } });
    expect(planDates(drafted, autumn, season(), 1, []).map((d) => [d.storyDay, d.status])).toEqual([[61, 'scheduled'], [282, 'scheduled']]);
  });
});

describe('a season is planned', () => {
  it('before its first chapter is outlined, by the writing model, and the outline follows it', async () => {
    expect(await draftChapterCurrents(world(), season(), 'e')).toBe(1);
    expect((model.asked as Asked[]).map((a) => [a.kind, a.create])).toEqual([['plan', 'write'], ['outline', 'write']]);
    const [plan] = asked('plan');
    expect(plan.user).toContain('The first evening of term.');
    expect(plan.user).toContain('- Rose (14): ');
    expect(plan.user).toContain('Secret: She sent the letter.');
    expect(plan.user).toContain('To the player: friend, since the train');
    expect(plan.user).toContain('Old Tom (gatekeeper)');
    expect(plan.user).toContain('The months are January');
    const [outline] = asked('outline');
    expect(outline.system).toContain('This chapter takes one or two of its lines a step further');
    expect(outline.user).toContain('Next: A letter is read out at breakfast.');
    expect(outline.user).toContain('Halloween feast (in ');
    expect(outline.user).toContain('Others around: Old Tom (gatekeeper)');
    const row = (await tables.seasons.get('s')) as unknown as Season;
    expect(row.title).toBe('The Unsigned Letter');
    expect((await tables.calendarEvents.toArray()).map((e) => (e as unknown as CalendarEvent).title)).toEqual(['Halloween feast', 'Summer exams']);
    // A background person can drive a beat.
    expect(((await tables.episodes.get('e')) as unknown as Episode).plotTargets![0].who).toEqual(['Rose', 'Old Tom']);
  });

  it('one that broke off early is asked for once more, and what there is of it kept', async () => {
    const [side] = drafted.lines;
    model.plan = { question: 'Who lives there?', lines: [side] };
    expect((await planSeason('w', 's')).lines.map((l) => l.title)).toEqual(['The tower room']);
    expect(asked('plan')).toHaveLength(2);
  });

  it('two callers share one draft', async () => {
    const both = await Promise.all([draftChapterCurrents(world(), season(), 'e'), draftChapterCurrents(world(), season(), 'e')]);
    expect(both).toEqual([1, 1]);
    expect(asked('plan')).toHaveLength(1);
    expect(asked('outline')).toHaveLength(1);
  });

  it('Stop does not wait for an outline already under way', async () => {
    let finish = () => {};
    model.held = new Promise((resolve) => { finish = resolve; });
    const running = draftChapterCurrents(world(), season(), 'e');
    const stop = new AbortController();
    const reply = writeTurn({
      world: world(), season: season(), episode: chapter(), mode: 'play', input: 'I wait.', length: 'beat', signal: stop.signal, onDelta: () => {}
    });
    setTimeout(() => stop.abort(), 20);
    await expect(reply).rejects.toBeInstanceOf(WriteAbortedError);
    finish();
    expect(await running).toBe(1);
  });

  it('a season undone while it is being planned leaves nothing behind', async () => {
    let finish = () => {};
    model.held = new Promise((resolve) => { finish = resolve; });
    const running = planSeason('w', 's');
    await vi.waitFor(() => expect(asked('plan')).toHaveLength(1));
    await tables.seasons.delete('s');
    finish();
    await running;
    expect(await tables.calendarEvents.toArray()).toEqual([]);
    expect(await tables.seasons.toArray()).toEqual([]);
  });

  it('a plan that does not come leaves the chapter outlined as before, and is tried again next chapter', async () => {
    model.fail.add('plan');
    expect(await draftChapterCurrents(world(), season(), 'e')).toBe(1);
    expect(asked('outline')[0].system).toContain('A soft through-line is welcome');
    expect(asked('outline')[0].user).not.toContain('season\'s plan');
    expect(await live()).toBeUndefined();
  });

  it('not for a world without a through-line, one the author dropped the plan of, or one with nothing to go on', async () => {
    await draftChapterCurrents(world({ storyStance: 'wander' }), season(), 'e', { force: true });
    await tables.seasons.update('s', { storyline: null });
    await draftChapterCurrents(world(), season(), 'e', { force: true });
    await tables.seasons.put(season({ premise: '' }) as never);
    await draftChapterCurrents(world({ bible: '' }), season({ premise: '' }), 'e', { force: true });
    expect(asked('plan')).toHaveLength(0);
    expect(asked('outline')).toHaveLength(3);
  });

  it('for a big world to wander in too, and then for the season after it', async () => {
    const wander = world({ storyStance: 'wander' });
    await tables.worlds.put(wander as never);
    expect((await withPlan(wander, season(), undefined, { big: true })).storyline).toBeTruthy();
    const next = season({ id: 's2', number: 2 });
    await tables.seasons.add(next as never);
    expect((await withPlan(wander, next)).storyline).toBeTruthy();
    expect(asked('plan')).toHaveLength(2);
  });

  it('knows the player\'s past, and is not told to leave the future alone', async () => {
    await tables.characters.update('p', { backstory: 'Raised by an aunt in Leeds.' } as never);
    await planSeason('w', 's');
    expect(asked('plan')[0].user).toContain('Raised by an aunt in Leeds.');
    expect(asked('plan')[0].system).not.toContain('What comes after is played');
  });

  it('on request, with the author\'s wish, in any world', async () => {
    await planSeason('w', 's', { note: 'more about the ghosts' });
    expect(asked('plan')[0].user).toContain('The author asks: "more about the ghosts". Follow it.');
  });

  it('planned over, it brings its own dates and keeps the author\'s', async () => {
    await planSeason('w', 's');
    await tables.calendarEvents.add({ id: 'mine', worldId: 'w', seasonId: 's', title: 'Rose\'s birthday', source: 'manual', status: 'scheduled', storyDay: 300 } as never);
    model.plan = { ...drafted, title: 'Another', dates: [{ title: 'First match', month: 'November', date: 8, kind: 'sport' }] };
    const again = await planSeason('w', 's', { anew: true });
    expect((await tables.calendarEvents.toArray()).map((e) => e.title).sort()).toEqual(['First match', 'Rose\'s birthday']);
    expect(again.lines).toHaveLength(2);
    // A redraft with nothing asked for is a fresh take, and never renames the season.
    expect(asked('plan')[1].user).not.toContain('Was ahead');
    expect(((await tables.seasons.get('s')) as unknown as Season).title).toBe('The Unsigned Letter');
  });

  it('a redraft with a wish reads the plan it is changing, and the author\'s own steps stay', async () => {
    await planSeason('w', 's');
    await changeStoryline('s', (p) => addLine('Rose finds out who sent the letters')(p!));
    model.plan = { ...drafted, lines: [drafted.lines[1]] };
    const again = await planSeason('w', 's', { note: 'less about the tower' });
    expect(asked('plan')[1].user).toContain('  Was ahead: A lamp burns in the empty tower.');
    expect(asked('plan')[1].user).toContain('Side line (the author\'s, keep it), "Rose finds out who sent the letters"');
    expect(again.lines.map((l) => [l.title, l.by])).toEqual([['The vote', undefined], ['Rose finds out who sent the letters', 'author']]);
  });
});

/** What the review answers when these steps happened. */
const said = (...happened: number[]) => ({ steps: happened.map((n) => ({ n, step: '', happened: 'yes' })), holds: 'yes' });

describe('a chapter closes', () => {
  beforeEach(async () => {
    await planSeason('w', 's');
    model.asked = [];
  });

  it('what happened is told, and only what is left goes to the next outline', async () => {
    model.review = said(1);
    const turned = await turnChapterOver(world(), season(), 'e', { automatic: true });
    const [review] = asked('review');
    expect(review.user).toContain('1. [The vote] A letter is read out at breakfast.');
    expect(review.user).toMatch(/Seeds:\nA\. /);
    expect(review.user).toContain('They talked, and the letter was read out.');
    expect(review.user).toContain('The doors open.');
    expect((await live()).lines[0].steps.map((s) => [s.status, s.episodeId])).toEqual([['told', 'e'], ['ahead', undefined]]);
    expect(turned!.seasonTold).toBe(false);
    await draftChapterCurrents(world(), season(), turned!.next.id);
    expect(asked('plan')).toHaveLength(0);
    expect(asked('outline')[0].user).toContain('Last: A letter is read out at breakfast. (chapter 1)');
  });

  it('when the player took the story elsewhere, what is ahead is planned again before the next chapter', async () => {
    model.review = { ...said(1), holds: 'no', off: 'The player sent the inspector home.' };
    const turned = await turnChapterOver(world(), season(), 'e', { automatic: true });
    model.plan = { question: 'Who sent him?', ending: '', lines: [{ kind: 'main', title: 'The vote', about: 'He is gone.', steps: ['A second letter arrives, unsigned.'] }] };
    await draftChapterCurrents(world(), season(), turned!.next.id);
    const [again] = asked('plan');
    expect(again.system).toContain('The season is under way');
    expect(again.system).not.toContain('dates:');
    expect(again.user).toContain('  Happened: A letter is read out at breakfast.');
    expect(again.user).toContain('What changed: The player sent the inspector home.');
    const now = await live();
    expect(now.off).toBeUndefined();
    expect(now.lines.map((l) => l.steps.map((s) => [s.text, s.status]))).toEqual([
      [['A letter is read out at breakfast.', 'told'], ['A second letter arrives, unsigned.', 'ahead']]
    ]);
    expect(asked('outline')[0].user).toContain('Next: A second letter arrives, unsigned.');
    // The year's dates stay as they were.
    expect(await tables.calendarEvents.toArray()).toHaveLength(2);
  });

  it('says so once when the season\'s main line has been told', async () => {
    model.review = said(1, 2);
    const notices: string[] = [];
    const turned = await turnChapterOver(world(), season(), 'e', { automatic: true, onNotice: (n) => notices.push(n) });
    expect(turned!.seasonTold).toBe(true);
    expect(notices).toEqual([`Chapter 1 closes here; the story goes on in chapter 2. ${SEASON_TOLD_NOTE}`]);
    model.review = said(1);
    const later = await turnChapterOver(world(), season(), turned!.next.id, { automatic: true, onNotice: (n) => notices.push(n) });
    expect(later!.seasonTold).toBe(false);
  });

  it('takes a verdict on every step and seed: what is only on its way has not happened, and a plan that holds is left alone', async () => {
    model.review = {
      steps: [{ n: 1, step: 'the letter', happened: 'no' }, { n: '2', step: 'the inspector', happened: 'Yes' }], impossible: [3],
      seeds: [{ n: 'A', seed: 'the glove', seen: 'yes' }], holds: 'yes', off: 'They talked about the letter, but the plan still holds.'
    };
    await turnChapterOver(world(), season(), 'e', { automatic: true });
    const now = await live();
    expect(now.lines.flatMap((l) => l.steps.map((s) => s.status)).slice(0, 3)).toEqual(['dropped', 'told', 'dropped']);
    expect(now.seeds?.[0].status).toBe('shown');
    expect(now.off).toBeUndefined();
  });

  it('a review that fails changes nothing, and the page still turns', async () => {
    model.fail.add('review');
    const turned = await turnChapterOver(world(), season(), 'e', { automatic: true });
    expect(turned!.next.number).toBe(2);
    expect((await live()).lines.every((l) => l.steps.every((s) => s.status === 'ahead'))).toBe(true);
  });

  it('nothing is asked with chapter outlines off', async () => {
    const off = world({ ai: { ...DEFAULT_AI, offscreenLife: false, chapterCurrents: false } });
    await turnChapterOver(off, season(), 'e', { automatic: true });
    expect(asked('review')).toHaveLength(0);
  });
});

describe('the prompt', () => {
  it('leaves out what the world does not have', () => {
    const daily = 'The first Hogsmeade weekend is Saturday 17 October.';
    const lived = planPrompt({
      world: world({ bible: `## Setting\nA school on a loch.\n\n## Daily life\n${daily}` }), season: season(), cast: [], places: [], chapters: [], facts: [], threads: [], today: 'Monday'
    });
    expect(lived).toContain(daily);
    const text = planPrompt({ world: world({ walkOns: [] }), season: season({ premise: '' }), cast: [], places: [], chapters: [], facts: [], threads: [], today: 'Monday' });
    expect(text).not.toMatch(/undefined|People:|Background people|Places:|Already true|Unresolved|The plan so far|The author asks/);
    expect(text).toContain('(not written)');
  });
});
