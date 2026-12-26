/**
 * Keeps the story's time: the day and hour a chapter has got to, with the world's calendar in step.
 * Moved by the pass after each reply, by texting, and by hand. When days go by, events come due and
 * plans made by text are settled; when they are taken back, so is that.
 */
import { wasThere } from './ai/whoKnows';
import { applyTrackedShifts, worldBondPace } from './bonds';
import { evaluateCalendarEvents, planCalendarEventStatusUpdates } from './calendarEvents';
import { db, guardStorage } from './db';
import { FEED_ID, inviteDay, invitesMissed, threadWith, unansweredRun } from './messaging';
import { addMemories } from './npcMemory';
import { isLater, minutesOn, MORNING, episodeSceneDay, pastMidnight, storyNow } from './storyClock';
import type { CalendarEvent, Episode, NpcMemory, StoryTime, TextInvite, TextMessage, Turn, World } from './types';
import { calendarPatch, nextDateFrom, partsForDay, startDatePatch, storyStanceOf, weekdayForDay, worldCalendar } from './worldOps';

const linesOf = (episodeId: string): Promise<Turn[]> => db.turns.where('episodeId').equals(episodeId).sortBy('createdAt');

/** The chapter in play, and the last one when none is open. */
async function chapterOf(world: World): Promise<Episode | undefined> {
  if (!world.activeSeasonId) return undefined;
  const chapters = await db.episodes.where('seasonId').equals(world.activeSeasonId).sortBy('number');
  return chapters.find((e) => e.status === 'active') ?? chapters[chapters.length - 1];
}

/** Where the time goes, and the day the chapter opened on when that changes too. */
type Mover = (now: StoryTime, episode: Episode) => { to: StoryTime; opened?: number; patch?: Partial<Episode> };

/** Read a chapter's time, move it, and keep it, in one go. */
async function moveTime(worldId: string, episodeId: string, next: Mover): Promise<{ from: StoryTime; to: StoryTime } | null> {
  return guardStorage(() => db.transaction('rw', db.worlds, db.episodes, async () => {
    const [world, episode] = await Promise.all([db.worlds.get(worldId), db.episodes.get(episodeId)]);
    if (!world || episode?.status !== 'active') return null;
    const cal = worldCalendar(world);
    const from = storyNow(episode, cal);
    const { to, patch, ...moved } = next(from, episode);
    const updatedAt = Date.now();
    const opened = Math.max(1, Math.min(to.day, moved.opened ?? (episode.storyDay || from.day)));
    await db.episodes.update(episodeId, {
      ...patch, storyDay: opened, storyDayEnd: to.day > opened ? to.day : null, clock: to.clock, updatedAt
    });
    if (cal.currentDay !== to.day) await db.worlds.update(worldId, { calendar: calendarPatch(world, { currentDay: to.day }), updatedAt });
    return { from, to };
  }));
}

/**
 * Before anything is played: the story begins on another date. What the year brings keeps its own
 * dates, each the next time it comes round.
 */
export async function moveStart(worldId: string, pick: Parameters<typeof startDatePatch>[1]): Promise<void> {
  await guardStorage(() => db.transaction('rw', db.worlds, db.calendarEvents, async () => {
    const world = await db.worlds.get(worldId);
    if (!world) return;
    const was = worldCalendar(world);
    const calendar = calendarPatch(world, startDatePatch(was, pick));
    const now = worldCalendar({ ...world, calendar });
    const updatedAt = Date.now();
    await db.worlds.update(worldId, { calendar, updatedAt });
    for (const ev of await db.calendarEvents.where('worldId').equals(worldId).toArray()) {
      if (ev.status !== 'scheduled' && ev.status !== 'due') continue;
      const on = partsForDay(was, ev.storyDay);
      const storyDay = nextDateFrom(now, 1, on.monthIndex, on.dayOfMonth);
      if (storyDay === ev.storyDay) continue;
      await db.calendarEvents.update(ev.id, {
        storyDay, status: storyDay > now.currentDay ? 'scheduled' : 'due', updatedAt,
        ...(ev.endDay == null ? {} : { endDay: storyDay + ev.endDay - ev.storyDay })
      });
    }
  }));
}

/** The story goes on to a later time, as far as its newest lines say. Gives the time it has got to. */
export async function storyPasses(worldId: string, episodeId: string, next: (now: StoryTime) => StoryTime): Promise<StoryTime | null> {
  const moved = await moveTime(worldId, episodeId, (now) => ({ to: next(now) }));
  if (moved && moved.to.day > moved.from.day) await daysWentBy(worldId, moved.from.day, moved.to.day);
  return moved?.to ?? null;
}

/** The time now, for a text. Before a chapter's first line nobody has said, so the day is just beginning. */
export async function timeNow(worldId: string): Promise<StoryTime | null> {
  const world = await db.worlds.get(worldId);
  const episode = world && await chapterOf(world);
  if (!world || !episode) return null;
  const now = storyNow(episode, worldCalendar(world));
  if (now.clock != null || (await db.turns.where('episodeId').equals(episode.id).count()) > 0) return now;
  return { ...now, clock: MORNING };
}

/** The day and time of a message sent now, as its row keeps them. */
export async function sentNow(worldId: string): Promise<Pick<TextMessage, 'storyDay' | 'storyClock'>> {
  const now = await timeNow(worldId);
  return now ? { storyDay: now.day, ...(now.clock == null ? {} : { storyClock: now.clock }) } : {};
}

/** Where messages arrive at once, one and its answer take a minute or so. A letter's journey is not counted. */
export async function minutesPass(worldId: string, minutes: number): Promise<void> {
  const world = await db.worlds.get(worldId);
  const episode = world && await chapterOf(world);
  const now = await timeNow(worldId);
  if (!episode || now?.clock == null || ['letter', 'telegram'].includes(world.messaging?.style ?? '')) return;
  await storyPasses(worldId, episode.id, (at) => minutesOn({ ...at, clock: at.clock ?? now.clock }, minutes));
}

// ---------- by hand ----------

/**
 * The player sets the time. `moves`: the story goes on from there, and the next reply picks it up
 * then. Otherwise, or when it is earlier than the last line, it was that time all along, and what
 * was dated in this chapter so far moves with it.
 */
export async function setStoryTime(worldId: string, episodeId: string, to: StoryTime, moves: boolean): Promise<void> {
  const last = (await linesOf(episodeId)).at(-1);
  const goal = { ...to, day: Math.max(1, Math.floor(to.day)) };
  /** Where the last line left off: several changes in a row are one. */
  let start = goal;
  let goes = false;
  const moved = await moveTime(worldId, episodeId, (from, episode) => {
    start = last && episode.timeMoved?.afterTurnId === last.id ? episode.timeMoved.from : from;
    goes = !!last && moves && isLater(goal, start);
    return {
      to: goal,
      ...(goes ? {} : { opened: last ? (episode.storyDay || start.day) + goal.day - start.day : goal.day }),
      patch: { timeMoved: goes && last ? { afterTurnId: last.id, from: start } : undefined }
    };
  });
  if (!moved) return;
  if (last && !goes && goal.day !== start.day) await redate(episodeId, start.day, goal.day - start.day);
  if (goal.day > moved.from.day) await comesDue(worldId, moved.from.day, goal.day);
  if (goal.day < moved.from.day) await takeBack(worldId, goal.day);
  if (last && isLater(moved.from, goal)) await sentBy(worldId, last.createdAt, goal);
  // Plans are not settled until the story goes on from there: until then this can be changed back.
  if (goes && goal.day - start.day > 1) await letGo(worldId);
}

/** What was texted after the last line was texted by then: nothing on the phone is from later than now. */
async function sentBy(worldId: string, since: number, now: StoryTime): Promise<void> {
  await db.messages.where('worldId').equals(worldId).modify((m) => {
    if (m.createdAt < since || m.storyDay == null || !isLater({ day: m.storyDay, clock: m.storyClock }, now)) return;
    m.storyDay = now.day;
    m.storyClock = now.clock;
  });
}

/**
 * The chapter was on other dates all along: what was dated in it up to `until` moves by so many days.
 * A plan still ahead is for the day they said, from there: tomorrow is tomorrow, and Saturday a Saturday.
 */
async function redate(episodeId: string, until: number, days: number): Promise<void> {
  const on = (day: number) => (day > until ? day : Math.max(1, day + days));
  await guardStorage(() => db.transaction('rw', [db.worlds, db.episodes, db.turns, db.messages, db.characters, db.calendarEvents], async () => {
    const episode = await db.episodes.get(episodeId);
    const world = episode && await db.worlds.get(episode.worldId);
    if (!episode || !world) return;
    const cal = worldCalendar(world);
    await db.turns.where('episodeId').equals(episodeId).modify((t) => { if (t.at) t.at = { ...t.at, day: on(t.at.day) }; });
    const planned = new Map<string, number>();
    await db.messages.where('worldId').equals(episode.worldId).modify((m) => {
      if (m.storyDay == null) return;
      if (m.invite && ['open', 'yes'].includes(m.invite.status) && m.invite.day >= until) {
        const day = inviteDay(m.invite.when, on(m.storyDay), (d) => weekdayForDay(cal, d), pastMidnight(m.storyClock));
        m.invite = { ...m.invite, day: Math.max(until + days, day) };
        if (m.invite.eventId) planned.set(m.invite.eventId, m.invite.day);
      }
      if (m.createdAt >= episode.createdAt) m.storyDay = on(m.storyDay);
      if (m.quiet?.until) m.quiet = { ...m.quiet, until: { ...m.quiet.until, day: Math.max(1, m.quiet.until.day + days) } };
    });
    for (const [id, storyDay] of planned) await db.calendarEvents.update(id, { storyDay, status: 'scheduled', updatedAt: Date.now() });
    await db.characters.where('worldId').equals(episode.worldId).modify((c) => {
      const dated = (m: NpcMemory) => m.day != null && m.episodeId === episodeId;
      if (!c.memories?.some(dated)) return;
      c.memories = c.memories.map((m) => (dated(m) ? { ...m, day: on(m.day!) } : m));
      c.updatedAt = Date.now();
    });
  }));
}

// ---------- days going by ----------

async function comesDue(worldId: string, from: number, to: number): Promise<void> {
  const world = await db.worlds.get(worldId);
  if (world?.activeSeasonId) await evaluateCalendarEvents({ worldId, seasonId: world.activeSeasonId, fromDay: from, toDay: to, mode: 'advance', world });
}

/** What the days that went by bring with them. */
export async function daysWentBy(worldId: string, from: number, to: number): Promise<void> {
  if (to <= from) return;
  await comesDue(worldId, from, to);
  if (to - from > 1) await letGo(worldId);
  await settleInvites(worldId);
}

/** The story skipped over the days in which the player would have answered: nobody was ignored. */
async function letGo(worldId: string): Promise<void> {
  const messages = await db.messages.where('worldId').equals(worldId).toArray();
  for (const id of new Set(messages.map((m) => m.characterId))) {
    const last = id === FEED_ID ? undefined : unansweredRun(threadWith(messages, id)).at(-1);
    if (last) await db.messages.update(last.id, { letGo: true });
  }
}

/** Whether someone was in a scene with the player on a day, or null when the story skipped over that day. */
async function togetherOn(chapters: Episode[], id: string, day: number): Promise<boolean | null> {
  let played = false;
  for (const e of chapters) {
    const opened = e.storyDay ?? 0;
    const reached = e.storyDayEnd || opened;
    if (day < opened || day > reached) continue;
    const ends = day === opened || day === reached;
    const lines = await linesOf(e.id);
    const thatDay = lines.map((t) => (t.at ? t.at.day === day : ends));
    if (wasThere(lines, id, e.castIds).some((there, i) => there && thatDay[i])) return true;
    played ||= ends || thatDay.some(Boolean);
  }
  return played ? false : null;
}

const stoodUpId = (messageId: string) => `stood-up:${messageId}`;

/**
 * Plans the player said yes to whose day has gone by. Kept, when they were together that day,
 * however they got there. Missed otherwise: they remember being stood up, and a tracked tie takes
 * a step down. A day the story skipped over is nobody's fault. Gives how many were missed.
 */
export async function settleInvites(worldId: string): Promise<number> {
  const world = await db.worlds.get(worldId);
  const now = world && await chapterOf(world);
  if (!world || !now) return 0;
  const today = episodeSceneDay(now, worldCalendar(world));
  const over = invitesMissed(await db.messages.where('worldId').equals(worldId).toArray(), today);
  if (!over.length) return 0;
  const chapters = await db.episodes.where('worldId').equals(worldId).toArray();
  let missed = 0;
  for (const m of over) {
    const together = await togetherOn(chapters, m.characterId, m.invite!.day);
    const status = together ? 'played' : together === false ? 'missed' : 'passed';
    // Two may be settling at once; each plan is settled by one of them.
    const settled = await guardStorage(() => db.transaction('rw', db.messages, async () => {
      const invite = (await db.messages.get(m.id))?.invite;
      if (invite?.status !== 'yes') return undefined;
      await db.messages.update(m.id, { invite: { ...invite, status } });
      return invite;
    }));
    if (!settled) continue;
    const updatedAt = Date.now();
    if (settled.eventId) await db.calendarEvents.update(settled.eventId, { status: status === 'played' ? 'played' : 'missed', updatedAt });
    for (const t of await db.threads.where('worldId').equals(worldId).filter((x) => x.status === 'open' && !!x.fromChat?.includes(m.id)).toArray()) {
      if (t.source === 'auto' && !t.pinned) await db.threads.update(t.id, { status: 'resolved', updatedAt });
    }
    if (status !== 'missed') continue;
    missed += 1;
    await stoodUp(world, now.id, m, settled);
  }
  return missed;
}

async function stoodUp(world: World, episodeId: string, m: TextMessage, invite: TextInvite): Promise<void> {
  const [person, player] = await Promise.all([
    db.characters.get(m.characterId),
    db.characters.where('worldId').equals(world.id).filter((c) => c.isPlayer).first()
  ]);
  if (!person || !player) return;
  const now = Date.now();
  const memories = addMemories(person.memories, [{
    text: `${player.name.trim() || 'The player'} never showed up for ${invite.what}${invite.where ? ` at ${invite.where}` : ''}.`,
    feeling: 'stood up', salience: 2, via: 'text'
  }], { episodeId, now, day: invite.day, makeId: () => stoodUpId(m.id) });
  const [change] = applyTrackedShifts({
    people: [person, player],
    bonds: [{ name: person.name, shift: -1, reason: 'stood up' }],
    worldPace: worldBondPace(world.ai),
    stance: storyStanceOf(world),
    moment: false
  });
  await db.characters.update(person.id, { memories, ...(change?.relationships ? { relationships: change.relationships } : {}), updatedAt: now });
}

// ---------- taken back ----------

/** What going back in time changed, as it was, to put it back. */
export interface TimeTaken {
  worldId: string;
  episodeId: string;
  chapter: Pick<Episode, 'storyDay' | 'storyDayEnd' | 'clock' | 'timeMoved'>;
  currentDay: number;
  events: Array<Pick<CalendarEvent, 'id' | 'status'>>;
  invites: Array<{ id: string; invite: TextInvite }>;
}

/** Events ahead of a day again are ahead again, and so are plans that had been missed by then. */
async function takeBack(worldId: string, day: number): Promise<Pick<TimeTaken, 'events' | 'invites'>> {
  return guardStorage(() => db.transaction('rw', db.calendarEvents, db.messages, db.characters, async () => {
    const updatedAt = Date.now();
    const rows = await db.calendarEvents.where('worldId').equals(worldId).toArray();
    const events: TimeTaken['events'] = [];
    for (const { id, status } of planCalendarEventStatusUpdates(rows, day, day, 'back')) {
      events.push({ id, status: rows.find((e) => e.id === id)!.status });
      await db.calendarEvents.update(id, { status, updatedAt });
    }
    const invites: TimeTaken['invites'] = [];
    for (const m of await db.messages.where('worldId').equals(worldId).toArray()) {
      if (!m.invite || m.invite.day < day || !['missed', 'passed'].includes(m.invite.status)) continue;
      invites.push({ id: m.id, invite: m.invite });
      await db.messages.update(m.id, { invite: { ...m.invite, status: 'yes' } });
      const person = await db.characters.get(m.characterId);
      const memories = person?.memories?.filter((x) => x.id !== stoodUpId(m.id));
      if (memories && memories.length < person!.memories!.length) await db.characters.update(m.characterId, { memories, updatedAt });
    }
    return { events, invites };
  }));
}

/** Lines were taken away: it is as late as the last one left says. Null when that is no change, or nobody knows. */
export async function backToLastLine(episodeId: string): Promise<TimeTaken | null> {
  const [episode, lines] = await Promise.all([db.episodes.get(episodeId), linesOf(episodeId)]);
  const last = lines.at(-1);
  const world = episode && await db.worlds.get(episode.worldId);
  if (!episode || !world || !last?.at) return null;
  const { storyDay, storyDayEnd, clock, timeMoved } = episode;
  const now = storyNow(episode, worldCalendar(world));
  if (now.day === last.at.day && now.clock === last.at.clock) return null;
  const moved = await moveTime(world.id, episodeId, () => ({
    to: last.at!, ...(timeMoved?.afterTurnId === last.id ? { patch: { timeMoved: undefined } } : {})
  }));
  if (!moved) return null;
  return {
    worldId: world.id, episodeId, chapter: { storyDay, storyDayEnd, clock, timeMoved }, currentDay: worldCalendar(world).currentDay,
    ...(moved.to.day < moved.from.day ? await takeBack(world.id, moved.to.day) : { events: [], invites: [] })
  };
}

/** Undo of `backToLastLine`. */
export async function putTimeBack(taken: TimeTaken): Promise<void> {
  await guardStorage(() => db.transaction('rw', db.worlds, db.episodes, db.calendarEvents, db.messages, async () => {
    const updatedAt = Date.now();
    const world = await db.worlds.get(taken.worldId);
    const { storyDay, storyDayEnd, clock, timeMoved } = taken.chapter;
    await db.episodes.update(taken.episodeId, { storyDay, storyDayEnd, clock, timeMoved, updatedAt });
    if (world) await db.worlds.update(world.id, { calendar: calendarPatch(world, { currentDay: taken.currentDay }), updatedAt });
    for (const { id, status } of taken.events) await db.calendarEvents.update(id, { status, updatedAt });
    for (const { id, invite } of taken.invites) await db.messages.update(id, { invite });
  }));
}
