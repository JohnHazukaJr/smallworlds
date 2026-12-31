/**
 * People who go: out of the scene for now, or out of the story for good.
 *
 * Whoever is taken out of the story is still on the pages they were in, and a writer who reads
 * those would bring them straight back. So the world keeps their names (World.writtenOut): nobody
 * brings them up, a line written for one of them is cut, and what the story still had planned for
 * them goes. They are back once the player says their name, or there is somebody of that name again.
 */
import { isCurrent, liveCurrents } from './ai/currents';
import { escapeRe } from './ai/escapeRe';
import { givenName, isOneOf, sameName, saysName } from './ai/nameMatch';
import { db, guardStorage } from './db';
import type { ContinuityFact, Episode, EpisodeGuest, OpenThread, Storyline, StoryStep, World, WrittenOut } from './types';
import { tombstoneFor } from './worldRows';

/** Most names a world keeps, the latest first to stay. */
const NAMES_KEPT = 60;

type Named = { name: string; aliases?: string[] };
/** One of the cast, or a background person. */
type Someone = Named & { id: string; role?: string; brief?: string };

// ---------- names ----------

/** The world's list of names with these on it. */
export const alsoOut = (world: Pick<World, 'writtenOut'>, people: readonly WrittenOut[]): WrittenOut[] =>
  [...(world.writtenOut ?? []).filter((o) => !people.some((p) => p.id === o.id || sameName(o.name, p.name))), ...people].slice(-NAMES_KEPT);

/** Whether a text is about them, by a name nobody else in the story goes by. */
function saidOf(who: Named, others: readonly Named[]): (text: string | undefined) => boolean {
  const goesBy = (p: Named) => [p.name, givenName(p.name), ...(p.aliases ?? [])].map((l) => l.trim()).filter(Boolean);
  const taken = new Set(others.flatMap(goesBy).map((l) => l.toLowerCase()));
  const labels = goesBy(who).filter((l) => l === who.name.trim() || !taken.has(l.toLowerCase()));
  return (text) => !!text && labels.some((l) => saysName(text, l));
}

/**
 * "Waiter" or "the guard" is whoever has that work where the story is, and the next place has one of
 * its own. Told by how the page and their own lines put it: in small letters.
 */
export function onlyTheirWork(who: Pick<Someone, 'name' | 'role' | 'brief'>, told: string): boolean {
  const word = escapeRe(who.name.trim().toLowerCase().replace(/^the\s+/, ''));
  const says = (text: string, before = '') => !!word && new RegExp(`(?<![\\p{L}\\p{N}])${before}${word}(?![\\p{L}\\p{N}])`, 'u').test(text);
  return says(`${who.role ?? ''}. ${who.brief ?? ''}`) ||
    says(told, "(?:[Tt]he|[Aa]n?|[Aa]nother|[Tt]h(?:is|at)|[Oo]ne|[Mm]y|[Yy]our|[Oo]ur)\\s+(?:\\p{Ll}[\\p{Ll}'’-]*\\s+){0,2}");
}

/** Who is out of the story while a chapter is played: nobody of that name is one of its people again. */
function outNow(world: Pick<World, 'writtenOut' | 'walkOns'>, episodeId: string, cast: readonly Named[]): WrittenOut[] {
  const around: Named[] = [...cast, ...(world.walkOns ?? [])];
  return (world.writtenOut ?? []).filter((o) =>
    (!o.chapterId || o.chapterId === episodeId) && !around.some((p) => [p.name, ...(p.aliases ?? [])].some((n) => sameName(n, o.name))));
}

export const outOfStory = (...args: Parameters<typeof outNow>): string[] => outNow(...args).map((o) => o.name);

// ---------- out of the scene ----------

/** The player sees somebody off. They can come back; the next page opens without them. */
export async function leaveScene(episodeId: string, who: { id: string; name: string }): Promise<void> {
  await guardStorage(() => db.transaction('rw', db.episodes, db.turns, async () => {
    const episode = await db.episodes.get(episodeId);
    if (!episode) return;
    const afterTurnId = (await db.turns.where('episodeId').equals(episodeId).sortBy('createdAt')).at(-1)?.id ?? '';
    const before = episode.sentOff?.afterTurnId === afterTurnId ? episode.sentOff.people.filter((p) => p.id !== who.id) : [];
    const guestIds = episode.activeGuestIds ?? episode.guests?.map((g) => g.id);
    await db.episodes.update(episodeId, {
      castIds: episode.castIds.filter((id) => id !== who.id),
      ...(guestIds ? { activeGuestIds: guestIds.filter((id) => id !== who.id) } : {}),
      sentOff: { afterTurnId, people: [...before, { id: who.id, name: who.name.trim() }] },
      updatedAt: Date.now()
    });
  }));
}

// ---------- out of the story ----------

const without = <T,>(list: T[] | undefined, gone: (item: T) => boolean): T[] | null => (list?.some(gone) ? list.filter((x) => !gone(x)) : null);

/** The chapter being played, without them and without what its outline still had for them. Null when it had nothing. */
function chapterWithout(episode: Episode, who: Named & { id?: string }, about: (text: string | undefined) => boolean): Partial<Episode> | null {
  const guest = (g: EpisodeGuest) => g.id === who.id || (!who.id && sameName(g.name, who.name));
  const guests = without(episode.guests, guest);
  const theirs = new Set(episode.guests?.filter(guest).map((g) => g.id));
  const castIds = without(episode.castIds, (id) => id === who.id);
  const plotTargets = without(episode.plotTargets, (t) => isCurrent(t) && t.status === 'pending' && (about(t.text) || !!t.who?.some((n) => sameName(n, who.name))));
  const sceneLedger = without(episode.sceneLedger, about);
  const ideas = without(episode.suggestions?.items, about);
  const patch: Partial<Episode> = {
    ...(guests ? { guests } : {}),
    ...(guests && episode.activeGuestIds ? { activeGuestIds: episode.activeGuestIds.filter((id) => !theirs.has(id)) } : {}),
    ...(castIds ? { castIds } : {}),
    // Nothing left to head for: the chapter is outlined again before the next reply.
    ...(plotTargets ? { plotTargets, ...(liveCurrents(plotTargets).length === 0 ? { currentsAt: undefined } : {}) } : {}),
    ...(sceneLedger ? { sceneLedger } : {}),
    ...(ideas ? { suggestions: { ...episode.suggestions!, items: ideas } } : {})
  };
  return Object.keys(patch).length > 0 ? patch : null;
}

/** The season's plan without the steps ahead that need them. It is planned again before the next chapter. Null when it needed them for nothing. */
function planWithout(plan: Storyline, name: string, about: (text: string | undefined) => boolean): Storyline | null {
  const theirs = (s: StoryStep) => s.status === 'ahead' && s.by !== 'author' && about(s.text);
  const seeds = plan.seeds?.map((s) => (s.status === 'ahead' && (about(s.show) || about(s.means)) ? { ...s, status: 'dropped' as const } : s));
  if (!plan.lines.some((l) => l.steps.some(theirs)) && !seeds?.some((s, i) => s !== plan.seeds![i])) return null;
  return {
    ...plan,
    lines: plan.lines.map((l) => ({
      ...l, steps: l.steps.map((s) => (theirs(s) ? { ...s, status: 'dropped' as const } : s)),
      ...(l.who ? { who: l.who.filter((n) => !sameName(n, name)) } : {})
    })),
    ...(seeds ? { seeds } : {}),
    off: [plan.off, `${name} is out of the story for good.`].filter(Boolean).join(' ')
  };
}

/** The story at an earlier moment, without those who have been taken out of it since. */
export function withoutThem<T extends { episode: Episode; threads: OpenThread[] }>(then: T, names: readonly string[], cast: readonly Named[]): T {
  return names.reduce((story, name) => {
    const about = saidOf({ name }, cast);
    return {
      ...story, episode: { ...story.episode, ...chapterWithout(story.episode, { name }, about) },
      threads: story.threads.filter((t) => t.source !== 'auto' || t.pinned || !about(t.text))
    };
  }, then);
}

const TABLES = () => [db.worlds, db.seasons, db.episodes, db.turns, db.characters, db.continuity, db.threads, db.calendarEvents, db.tombstones];

/** Drop what the story keeps and plans of these people. What the player wrote themselves stays. */
async function clearAway(world: World, people: Array<Named & { id?: string; chapterId?: string }>): Promise<void> {
  const now = Date.now();
  const [chapters, cast] = await Promise.all([
    db.episodes.where('worldId').equals(world.id).filter((e) => e.status === 'active').toArray(),
    db.characters.where('worldId').equals(world.id).toArray()
  ]);
  for (const { chapterId, ...who } of people) {
    const others = [...cast, ...(world.walkOns ?? []), ...chapters.flatMap((e) => e.guests ?? [])].filter((p) => p.id !== who.id && p.name.trim() !== who.name.trim());
    const about = saidOf(who, others);
    for (const episode of chapters) {
      const patch = chapterWithout(episode, who, about);
      if (!patch) continue;
      await db.episodes.update(episode.id, { ...patch, updatedAt: now });
      Object.assign(episode, patch);
    }
    // What is on file of "the guard" may be about any guard.
    if (chapterId) continue;
    const season = world.activeSeasonId ? await db.seasons.get(world.activeSeasonId) : undefined;
    const storyline = season?.storyline ? planWithout(season.storyline, who.name.trim(), about) : null;
    if (season && storyline) await db.seasons.update(season.id, { storyline, updatedAt: now });

    const auto = (row: ContinuityFact | OpenThread) => row.source === 'auto' && !row.pinned && about(row.text);
    const [facts, threads, events] = await Promise.all([
      db.continuity.where('worldId').equals(world.id).filter(auto).toArray(),
      db.threads.where('worldId').equals(world.id).filter((t) => t.status === 'open' && auto(t)).toArray(),
      db.calendarEvents.where('worldId').equals(world.id)
        .filter((e) => e.source !== 'manual' && !e.pinned && (e.status === 'scheduled' || e.status === 'due') && (about(e.title) || about(e.summary))).toArray()
    ]);
    await db.continuity.bulkDelete(facts.map((f) => f.id));
    await db.threads.bulkDelete(threads.map((t) => t.id));
    await db.calendarEvents.bulkDelete(events.map((e) => e.id));
    await db.tombstones.bulkPut([
      ...facts.map((f) => tombstoneFor('continuity', f, world.id, now)),
      ...threads.map((t) => tombstoneFor('threads', t, world.id, now)),
      ...events.map((e) => tombstoneFor('calendarEvents', e, world.id, now))
    ]);
  }
}

/**
 * Take somebody out of the story: a background person, or one of the cast whose card has just been
 * deleted. Their pages stay as they are.
 */
export async function writeOut(worldId: string, who: Someone): Promise<void> {
  const name = who.name.trim();
  if (!name) return;
  await guardStorage(() => db.transaction('rw', TABLES(), async () => {
    const world = await db.worlds.get(worldId);
    if (!world) return;
    const live = (await db.episodes.where('worldId').equals(worldId).filter((e) => e.status === 'active').toArray()).at(0);
    const told = live ? (await db.turns.where('episodeId').equals(live.id).toArray()).map((t) => t.text).join('\n') : '';
    const entry: WrittenOut = { id: who.id, name, ...(live && onlyTheirWork(who, told) ? { chapterId: live.id } : {}) };
    const patch: Partial<World> = {
      writtenOut: alsoOut(world, [entry]),
      ...(world.walkOns?.some((w) => w.id === who.id) ? { walkOns: world.walkOns.filter((w) => w.id !== who.id) } : {})
    };
    await db.worlds.update(worldId, { ...patch, updatedAt: Date.now() });
    await clearAway({ ...world, ...patch }, [{ ...who, chapterId: entry.chapterId }]);
  }));
}

/** The player called them back, and there they are. */
export async function comeBack(worldId: string, names: readonly string[]): Promise<void> {
  const world = names.length > 0 ? await db.worlds.get(worldId) : undefined;
  if (world?.writtenOut) await db.worlds.update(worldId, { writtenOut: world.writtenOut.filter((o) => !isOneOf(names, o.name)), updatedAt: Date.now() });
}

/** The chapter has been put back to an earlier moment: whoever was taken out of the story since stays out of it. */
export async function keepOut(worldId: string, episodeId: string): Promise<void> {
  const world = await db.worlds.get(worldId);
  if (!world?.writtenOut?.length) return;
  await guardStorage(() => db.transaction('rw', TABLES(), async () => {
    const out = outNow(world, episodeId, await db.characters.where('worldId').equals(worldId).toArray());
    if (out.length > 0) await clearAway(world, out.map(({ name, chapterId }) => ({ name, chapterId })));
  }));
}
