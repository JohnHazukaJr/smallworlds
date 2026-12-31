/**
 * What the story has on file from its own lines. When a line is edited, written again or taken out,
 * whatever only it told goes with it: facts, open threads, what people remember, what passed with a
 * background person, what the lorebook got from it, a sentence of the recap, a beat of the outline
 * it had settled.
 *
 * What came from which line is read from when it was filed and what it says (ai/stillTold.ts), so
 * this holds for stories written before it too.
 */
import { keepTold, stillTold, type Retelling } from './ai/stillTold';
import { forgetInCheckpoints } from './checkpoints';
import { db, guardStorage } from './db';
import type { Episode, Turn, World } from './types';
import { tombstoneFor } from './worldRows';

/** A pass files from the lines since the last one. This many lines back covers it. */
const LINES_BEHIND_A_NOTE = 6;

const joined = (turns: readonly Turn[]) => turns.map((t) => t.text).join('\n');

/**
 * A chapter's lines were these and are now those. Drops what is on file from the ones that changed
 * and is told by none that are left. The chapter's row is changed too when it has ended.
 */
export async function forgetUntold(chapter: Episode, was: Turn[], now: Turn[]): Promise<void> {
  const left = new Map(now.map((t) => [t.id, t]));
  const touched = new Set(was.filter((t) => left.get(t.id)?.text !== t.text).map((t) => t.id));
  if (touched.size === 0) return;
  const [people, places, world, facts, threads] = await Promise.all([
    db.characters.where('worldId').equals(chapter.worldId).toArray(),
    db.locations.where('worldId').equals(chapter.worldId).toArray(),
    db.worlds.get(chapter.worldId),
    db.continuity.where('seasonId').equals(chapter.seasonId).toArray(),
    db.threads.where('seasonId').equals(chapter.seasonId).toArray()
  ]);
  const names = [...people.flatMap((p) => [p.name, ...(p.aliases ?? [])]), ...(chapter.guests ?? []).map((g) => g.name), ...places.map((p) => p.name)].join(' ');
  const telling = (lines: Turn[]): Retelling => ({ was: joined(lines), now: joined(lines.flatMap((t) => left.get(t.id) ?? [])), names });
  const whole = telling(was);
  const following = (await db.turns.where('worldId').equals(chapter.worldId).filter((t) => t.episodeId !== chapter.id && t.createdAt > was[was.length - 1].createdAt).sortBy('createdAt')).at(0);

  /** Whether a note filed at this moment loses what it was filed from. */
  const untold = (text: string, filedAt: number): boolean => {
    if (filedAt < was[0].createdAt || (following && filedAt >= following.createdAt)) return false;
    const before = was.filter((t) => t.createdAt <= filedAt);
    // What was filed as the chapter closed was filed from all of it.
    const lines = before.length === was.length && chapter.status === 'ended' ? was : before.slice(-LINES_BEHIND_A_NOTE);
    return lines.some((t) => touched.has(t.id)) && !stillTold(text, lines === was ? whole : telling(lines));
  };

  const lostFacts = facts.filter((f) => f.source === 'auto' && f.episodeId === chapter.id && !f.pinned && !f.fromChat?.length && untold(f.text, f.createdAt));
  const lostThreads = threads.filter((t) => t.source === 'auto' && !t.pinned && !t.fromChat?.length && untold(t.text, t.createdAt));
  const lostMemories = new Set<string>();
  const stamp = Date.now();
  await guardStorage(() => db.transaction('rw', [db.characters, db.continuity, db.threads, db.tombstones, db.worlds, db.episodes], async () => {
    await db.continuity.bulkDelete(lostFacts.map((f) => f.id));
    await db.threads.bulkDelete(lostThreads.map((t) => t.id));
    await db.tombstones.bulkPut([
      ...lostFacts.map((f) => tombstoneFor('continuity', f, chapter.worldId, stamp)),
      ...lostThreads.map((t) => tombstoneFor('threads', t, chapter.worldId, stamp))
    ]);
    for (const person of people) {
      const gone = (person.memories ?? []).filter((m) => m.episodeId === chapter.id && m.via !== 'text' && untold(m.text, m.createdAt));
      if (gone.length === 0) continue;
      for (const m of gone) lostMemories.add(m.id);
      await db.characters.update(person.id, { memories: person.memories!.filter((m) => !lostMemories.has(m.id)), updatedAt: stamp });
    }

    const patch: Partial<Episode> = {};
    const beats = chapter.plotTargets?.map((t) => {
      if (!t.settledBy || !touched.has(t.settledBy) || stillTold(t.note || t.text, whole)) return t;
      const { settledBy: _by, note: _note, ...still } = t;
      return { ...still, status: 'pending' as const };
    });
    if (beats?.some((t, i) => t !== chapter.plotTargets![i])) patch.plotTargets = beats;
    if (chapter.wrap?.recap) {
      const recap = keepTold(chapter.wrap.recap, whole);
      const { line, ...wrap } = chapter.wrap;
      patch.wrap = { ...wrap, recap, ...(line && stillTold(line, whole) ? { line } : {}) };
    }
    if (Object.keys(patch).length > 0) await db.episodes.update(chapter.id, { ...patch, updatedAt: stamp });

    // The line a chapter leaves with a background person is the last they have from it.
    const lost = (world?.walkOns ?? []).filter((w) => w.lastEpisodeId === chapter.id && w.past?.length && !stillTold(w.past.at(-1)!, whole));
    const lore = (world?.lore ?? []).flatMap((e) => {
      if (e.from !== chapter.id || stillTold(e.now ?? e.text, whole)) return [e];
      const { now: _now, from: _from, ...rest } = e;
      return e.now ? [rest] : [];
    });
    const told: Partial<World> = {
      ...(lost.length > 0 ? { walkOns: world!.walkOns!.map((w) => (lost.includes(w) ? { ...w, past: w.past!.slice(0, -1) } : w)) } : {}),
      ...(lore.length !== (world?.lore ?? []).length || lore.some((e, i) => e !== world!.lore![i]) ? { lore } : {})
    };
    if (world && Object.keys(told).length > 0) await db.worlds.update(world.id, { ...told, updatedAt: stamp });
  }));
  const gone = { memories: lostMemories, threads: new Set(lostThreads.map((t) => t.id)) };
  // A rewind only ever goes back within the chapter being played, or the one just closed.
  const open = await db.episodes.where('seasonId').equals(chapter.seasonId).filter((e) => e.status === 'active').toArray();
  for (const id of new Set([chapter.id, ...open.map((e) => e.id)])) await forgetInCheckpoints(id, gone);
}
