import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarEvent, Character, Episode, StoryTime, TextMessage, Turn, World } from './types';
import { DEFAULT_AI, formatStoryDateLong, worldCalendar } from './worldOps';

vi.mock('./db', async () => (await import('./test/fakeDb')).fakeDbModule());

import { emptyCalendarEvent } from './calendarEvents';
import { backToLastLine, daysWentBy, minutesPass, moveStart, sentNow, setStoryTime, settleInvites, storyPasses, timeNow } from './storyTime';
import { resetFakeDb, tables } from './test/fakeDb';

const at = (day: number, hour: number, minute = 0): StoryTime => ({ day, clock: hour * 60 + minute });
const chapter = async () => (await tables.episodes.get('e')) as unknown as Episode;
const today = async () => worldCalendar((await tables.worlds.get('w')) as unknown as World).currentDay;
const event = async (id: string) => ((await tables.calendarEvents.get(id)) as unknown as CalendarEvent).status;
const text = async (id: string) => (await tables.messages.get(id)) as unknown as TextMessage;

/** Lines of the chapter, each at its time, with who was there. */
const lines = async (...rows: Array<[at: StoryTime | undefined, seenBy?: string[]]>) => {
  for (const [i, [when, seenBy]] of rows.entries()) {
    const turn: Partial<Turn> = {
      id: `t${i + 1}`, episodeId: 'e', role: i % 2 ? 'narrator' : 'user', text: 'x', createdAt: 10 + i, seenBy: seenBy ?? ['p', 'mara'], ...(when ? { at: when } : {})
    };
    await tables.turns.add(turn as never);
  }
};
const say = (id: string, over: Partial<TextMessage>) => tables.messages.add({
  id, worldId: 'w', characterId: 'lena', from: 'them', text: 'hey', createdAt: 20, storyDay: 12, ...over
} as never);

beforeEach(async () => {
  resetFakeDb();
  await tables.worlds.add({
    id: 'w', title: 'Harbour', ai: { ...DEFAULT_AI }, activeSeasonId: 's', messaging: { style: 'phone' }, calendar: { currentDay: 12, system: '' }
  } as never);
  await tables.episodes.add({
    id: 'e', worldId: 'w', seasonId: 's', number: 1, status: 'active', castIds: ['p', 'mara'], storyDay: 12, storyDayEnd: null, createdAt: 5
  } as never);
  for (const [id, name] of [['p', 'Rowan'], ['mara', 'Mara'], ['lena', 'Lena']]) {
    await tables.characters.add({ id, worldId: 'w', name, isPlayer: id === 'p', memories: [], relationships: [] } as never);
  }
});

describe('the story passing', () => {
  it('keeps the day and time on the chapter, with the calendar in step and what is due due', async () => {
    await lines([at(12, 23)]);
    await tables.calendarEvents.add({ id: 'fair', worldId: 'w', seasonId: 's', title: 'Fair', storyDay: 13, status: 'scheduled' } as never);
    expect(await storyPasses('w', 'e', () => at(12, 23, 30))).toEqual(at(12, 23, 30));
    expect(await event('fair')).toBe('scheduled');
    await storyPasses('w', 'e', () => at(13, 0, 20));
    expect(await chapter()).toMatchObject({ storyDay: 12, storyDayEnd: 13, clock: 20 });
    expect(await today()).toBe(13);
    expect(await event('fair')).toBe('due');
  });

  it('leaves a closed chapter as it ended', async () => {
    await tables.episodes.update('e', { status: 'ended' });
    expect(await storyPasses('w', 'e', () => at(20, 9))).toBeNull();
    expect(await today()).toBe(12);
  });

  it('a text is sent in story time, and an answer takes a minute', async () => {
    // Nothing has happened yet: the day is just beginning.
    expect(await sentNow('w')).toEqual({ storyDay: 12, storyClock: 8 * 60 });
    await minutesPass('w', 1);
    expect(await timeNow('w')).toEqual(at(12, 8, 1));
    await tables.worlds.update('w', { messaging: { style: 'letter' } });
    await minutesPass('w', 1);
    expect(await timeNow('w')).toEqual(at(12, 8, 1));
  });

  it('says only the day while the story has not said the hour', async () => {
    await lines([undefined]);
    await minutesPass('w', 1);
    expect(await sentNow('w')).toEqual({ storyDay: 12 });
  });
});

describe('moving the day a story begins', () => {
  const events = async () => (await tables.calendarEvents.toArray()) as unknown as CalendarEvent[];
  const dates = async () => {
    const cal = worldCalendar((await tables.worlds.get('w')) as unknown as World);
    return (await events()).map((e) => `${e.title}: ${formatStoryDateLong(cal, e.storyDay)}`);
  };
  beforeEach(async () => {
    await tables.worlds.update('w', { calendar: { currentDay: 1, system: '', yearOne: 2017, dayOneMonth: 8, dayOneDate: 1, dayOneWeekday: 4 } });
    const event = (title: string, storyDay: number, over: Partial<CalendarEvent> = {}) =>
      tables.calendarEvents.add(emptyCalendarEvent('w', 's', { id: title, title, storyDay, ...over }, { currentDay: 1 }) as never);
    await event('Feast', 61, { endDay: 62 });
    await event('Exams', 282);
    await event('Called off', 40, { status: 'cancelled' });
  });

  it('leaves what the year brings on its own dates', async () => {
    expect(await dates()).toEqual(['Feast: Tuesday, 31 October 2017', 'Exams: Saturday, 9 June 2018', 'Called off: Tuesday, 10 October 2017']);
    await moveStart('w', { year: 2017, monthIndex: 9, dayOfMonth: 15 });
    expect((await dates()).slice(0, 2)).toEqual(['Feast: Tuesday, 31 October 2017', 'Exams: Saturday, 9 June 2018']);
    expect((await events())[0]).toMatchObject({ storyDay: 17, endDay: 18, status: 'scheduled' });
    expect((await events())[2].storyDay).toBe(40);
  });

  it('takes one that has passed to the next year, and one on the day itself is due', async () => {
    await moveStart('w', { year: 2017, monthIndex: 10, dayOfMonth: 2 });
    expect((await dates())[0]).toBe('Feast: Wednesday, 31 October 2018');
    await moveStart('w', { year: 2018, monthIndex: 5, dayOfMonth: 9 });
    expect((await events())[1]).toMatchObject({ storyDay: 1, status: 'due' });
  });
});

describe('the player setting the time', () => {
  it('skips ahead from the last line, and says so to the next reply, however many taps it took', async () => {
    await lines([at(12, 14)], [at(12, 14, 5)]);
    await tables.episodes.update('e', { clock: 14 * 60 + 5 });
    await setStoryTime('w', 'e', at(12, 19), true);
    await setStoryTime('w', 'e', at(13, 8), true);
    expect(await chapter()).toMatchObject({ storyDay: 12, storyDayEnd: 13, clock: 8 * 60, timeMoved: { afterTurnId: 't2', from: at(12, 14, 5) } });
    expect(((await tables.turns.get('t2')) as unknown as Turn).at).toEqual(at(12, 14, 5));
    // And back again, before anything was written.
    await setStoryTime('w', 'e', at(12, 14, 5), true);
    const back = await chapter();
    expect(back).toMatchObject({ storyDay: 12, storyDayEnd: null, clock: 14 * 60 + 5 });
    expect(back.timeMoved).toBeUndefined();
  });

  it('puts a wrong date right: what this chapter dated moves with it, and nothing passes', async () => {
    await lines([at(12, 14)], [at(13, 9)]);
    await tables.episodes.update('e', { storyDayEnd: 13, clock: 9 * 60 });
    await say('old', { createdAt: 1, storyDay: 11 });
    await say('new', { createdAt: 20, storyDay: 13 });
    await tables.characters.update('mara', { memories: [{ id: 'a', text: 'x', day: 13, episodeId: 'e' }, { id: 'b', text: 'y', day: 4, episodeId: 'before' }] });
    await setStoryTime('w', 'e', at(43, 9), false);
    const now = await chapter();
    expect(now).toMatchObject({ storyDay: 42, storyDayEnd: 43, clock: 9 * 60 });
    expect(now.timeMoved).toBeUndefined();
    expect(await today()).toBe(43);
    expect(((await tables.turns.toArray()) as unknown as Turn[]).map((t) => t.at?.day)).toEqual([42, 43]);
    expect([(await text('old')).storyDay, (await text('new')).storyDay]).toEqual([11, 43]);
    expect(((await tables.characters.get('mara')) as unknown as Character).memories?.map((m) => m.day)).toEqual([43, 4]);
  });

  it('a plan ahead stays as far off as they said', async () => {
    await lines([at(12, 14)]);
    const plan = (id: string, when: string, day: number) => say(id, { invite: { what: 'Drinks', where: '', when, day, status: 'yes', eventId: `on-${id}` } });
    await plan('a', 'tomorrow at 8', 13);
    await plan('b', 'Saturday', 13);
    for (const id of ['on-a', 'on-b']) await tables.calendarEvents.add({ id, worldId: 'w', seasonId: 's', title: 'Drinks', storyDay: 13, status: 'scheduled' } as never);
    // From a Friday to a Tuesday.
    await setStoryTime('w', 'e', at(72, 14), false);
    expect([(await text('a')).invite?.day, (await text('b')).invite?.day]).toEqual([73, 76]);
    expect(((await tables.calendarEvents.toArray()) as unknown as CalendarEvent[]).map((e) => [e.storyDay, e.status])).toEqual([[73, 'scheduled'], [76, 'scheduled']]);
  });

  it('going back takes the texts that came meanwhile along, and an answer still to come moves with the date', async () => {
    await lines([at(12, 22)], [at(12, 22)]);
    await tables.episodes.update('e', { clock: 22 * 60 });
    await say('night', { createdAt: 15, storyClock: 22 * 60 + 5, from: 'player', quiet: { seen: false, until: at(13, 8) } });
    await setStoryTime('w', 'e', at(13, 8), true);
    await say('morning', { createdAt: 30, storyDay: 13, storyClock: 8 * 60 + 2 });
    await setStoryTime('w', 'e', at(12, 22, 10), true);
    expect(await text('morning')).toMatchObject({ storyDay: 12, storyClock: 22 * 60 + 10 });
    expect(await text('night')).toMatchObject({ storyDay: 12, storyClock: 22 * 60 + 5 });

    await setStoryTime('w', 'e', at(40, 22, 10), false);
    expect((await text('night')).quiet?.until).toEqual(at(41, 8));
  });

  it('an earlier time than the last line can only be a correction', async () => {
    await lines([at(12, 21)]);
    await tables.episodes.update('e', { clock: 21 * 60 });
    await setStoryTime('w', 'e', at(12, 18), true);
    const now = await chapter();
    expect(now.clock).toBe(18 * 60);
    expect(now.timeMoved).toBeUndefined();
  });

  it('before the first line, it is simply when the chapter opens', async () => {
    await setStoryTime('w', 'e', at(20, 19), true);
    const now = await chapter();
    expect(now).toMatchObject({ storyDay: 20, storyDayEnd: null, clock: 19 * 60 });
    expect(now.timeMoved).toBeUndefined();
  });
});

describe('plans made by text, as the days go by', () => {
  const plan = (day: number) => say('m', { invite: { what: 'Drinks', where: 'the Hook', when: 'Friday', day, status: 'yes' } });
  const status = async () => (await text('m')).invite?.status;
  const lena = async () => (await tables.characters.get('lena')) as unknown as Character;

  it('kept, when the two were together that day, however they got there', async () => {
    await plan(13);
    await lines([at(12, 20)], [at(13, 19), ['p', 'lena']], [at(14, 9)]);
    await tables.episodes.update('e', { storyDayEnd: 14 });
    expect(await settleInvites('w')).toBe(0);
    expect(await status()).toBe('played');
  });

  it('missed, when the story spent that day without them', async () => {
    await plan(13);
    await lines([at(12, 20)], [at(13, 19)], [at(14, 9)]);
    await tables.episodes.update('e', { storyDayEnd: 14 });
    expect(await settleInvites('w')).toBe(1);
    expect(await status()).toBe('missed');
    expect((await lena()).memories).toEqual([expect.objectContaining({ feeling: 'stood up', day: 13 })]);
  });

  it('nobody is stood up on a day the story skipped over', async () => {
    await plan(13);
    await lines([at(12, 20)]);
    await storyPasses('w', 'e', () => at(19, 9));
    expect(await status()).toBe('passed');
    expect((await lena()).memories).toEqual([]);
  });

  it('a skip of several days ignores nobody; a night can', async () => {
    await lines([at(12, 20)]);
    await say('q', { text: 'are you up?' });
    await daysWentBy('w', 12, 13);
    expect((await text('q')).letGo).toBeUndefined();
    await daysWentBy('w', 13, 19);
    expect((await text('q')).letGo).toBe(true);
  });
});

describe('lines taken back', () => {
  it('puts the clock where the last line left is, with what had come due or been missed', async () => {
    await tables.calendarEvents.add({ id: 'fair', worldId: 'w', seasonId: 's', title: 'Fair', storyDay: 13, status: 'scheduled' } as never);
    await say('m', { invite: { what: 'Drinks', where: '', when: 'tomorrow', day: 13, status: 'yes' } });
    await lines([at(12, 20)], [at(12, 20, 30)], [at(13, 19)], [at(14, 9)]);
    await tables.episodes.update('e', { clock: 20 * 60 + 30 });
    await storyPasses('w', 'e', () => at(13, 19));
    await storyPasses('w', 'e', () => at(14, 9));
    expect([await event('fair'), (await text('m')).invite?.status]).toEqual(['due', 'missed']);

    await tables.turns.bulkDelete(['t3', 't4']);
    await backToLastLine('e');
    expect(await chapter()).toMatchObject({ storyDay: 12, storyDayEnd: null, clock: 20 * 60 + 30 });
    expect(await today()).toBe(12);
    expect([await event('fair'), (await text('m')).invite?.status]).toEqual(['scheduled', 'yes']);
    expect(((await tables.characters.get('lena')) as unknown as Character).memories).toEqual([]);
  });

  it('or as late as it was then, for a page written again', async () => {
    await lines([at(12, 20)], [at(12, 20, 30)]);
    await tables.episodes.update('e', { storyDayEnd: 14, clock: 9 * 60 });
    const from = { day: 12, clock: 20 * 60 };
    await backToLastLine('e', { storyDay: 12, storyDayEnd: 13, clock: 8 * 60, timeMoved: { afterTurnId: 't2', from } });
    expect(await chapter()).toMatchObject({ storyDay: 12, storyDayEnd: 13, clock: 8 * 60, timeMoved: { afterTurnId: 't2', from } });
  });

  it('changes nothing when the last line is where the clock is, or has no time', async () => {
    await lines([at(12, 20)]);
    await tables.episodes.update('e', { clock: 20 * 60 });
    await backToLastLine('e');
    await tables.turns.update('t1', { at: undefined });
    await backToLastLine('e');
    expect(await chapter()).toMatchObject({ storyDay: 12, storyDayEnd: null, clock: 20 * 60 });
  });
});
