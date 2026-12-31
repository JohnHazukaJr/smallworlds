/**
 * What a chat leaves with the people in it: a memory, and a step on their tie with the player. Both
 * are kept with the messages they came from, so deleting a message takes back what it left, and the
 * rest of that chat is filed again without it.
 */
import { applyTrackedShifts, bondScore, withoutStep, worldBondPace } from './bonds';
import { forgetInCheckpoints } from './checkpoints';
import { db, guardStorage, uid } from './db';
import { threadWith } from './messaging';
import { addMemories } from './npcMemory';
import type { NpcMemory, TextMessage, World } from './types';
import { tombstoneFor } from './worldRows';
import { storyStanceOf } from './worldOps';

export interface ChatMark {
  text: string;
  feeling?: string;
  salience?: 1 | 2 | 3;
  /** A step on a tracked tie, -2 to 2, and why in a few words. */
  shift?: number;
  why?: string;
  /** The messages it comes from. */
  from: string[];
  /** The story day it happened. */
  day?: number;
  id?: string;
}

/** Write down what a chat came to, all of it or nothing: when one of its messages was deleted meanwhile, the rest is filed the next time. */
export function fileTogether(from: string[], write: () => Promise<boolean>): Promise<boolean> {
  return guardStorage(() => db.transaction('rw', [db.messages, db.characters, db.continuity, db.threads], async () => (
    (await db.messages.bulkGet(from)).every((m) => !!m) && write()
  )));
}

/** They remember it, and it moves how things stand between them and the player. */
export async function leaveMark(world: World, personId: string, episodeId: string, mark: ChatMark): Promise<void> {
  const [person, player] = await Promise.all([
    db.characters.get(personId),
    db.characters.where('worldId').equals(world.id).filter((c) => c.isPlayer).first()
  ]);
  if (!person) return;
  const [change] = !mark.shift || !player ? [] : applyTrackedShifts({
    people: [person, player],
    bonds: [{ name: person.name, shift: mark.shift, reason: mark.why }],
    worldPace: worldBondPace(world.ai),
    stance: storyStanceOf(world),
    moment: false
  });
  const relationships = change?.id === person.id ? change.relationships : undefined;
  const tie = (list = person.relationships) => list.find((r) => r.targetId === player?.id && r.track);
  const [was, is] = [tie(), tie(relationships)];
  const by = was && is ? bondScore(is) - bondScore(was) : 0;
  const now = Date.now();
  const memories = addMemories(person.memories, [{
    text: mark.text, feeling: mark.feeling, salience: mark.salience ?? 1, via: 'text', fromChat: mark.from,
    ...(by ? { moved: { by, ...(mark.why ? { why: mark.why } : {}) } } : {})
  }], { episodeId, now, day: mark.day, makeId: () => mark.id ?? uid() });
  await db.characters.update(person.id, { memories, ...(relationships ? { relationships } : {}), updatedAt: now });
}

/** A chat's messages a memory came from. Older ones do not say: it is all that was filed since the one before. */
function cameFrom(memory: NpcMemory, all: readonly NpcMemory[], thread: readonly TextMessage[]): string[] {
  if (memory.via !== 'text' || memory.fromChat) return memory.fromChat ?? [];
  const before = Math.max(0, ...all.filter((m) => m.via === 'text' && m.createdAt < memory.createdAt).map((m) => m.createdAt));
  return thread.filter((m) => m.remembered && m.createdAt > before && m.createdAt <= memory.createdAt).map((m) => m.id);
}

/** Delete messages, with everything the story has from them: facts, open threads, a plan's date, what people remember of it. */
export async function deleteMessages(ids: string[]): Promise<void> {
  const gone = new Set(ids);
  const theirs = (from: string[] | undefined) => !!from?.some((id) => gone.has(id));
  const lost = { memories: new Set<string>(), threads: new Set<string>() };
  const worldId = await guardStorage(() => db.transaction('rw', [
    db.messages, db.messagePhotos, db.continuity, db.threads, db.calendarEvents, db.characters, db.tombstones
  ], async () => {
    const rows = (await db.messages.bulkGet(ids)).filter((m): m is TextMessage => !!m);
    if (!rows.length) return '';
    const world = rows[0].worldId;
    const [all, facts, threads, people] = await Promise.all([
      db.messages.where('worldId').equals(world).toArray(),
      db.continuity.where('worldId').equals(world).filter((f) => theirs(f.fromChat)).toArray(),
      db.threads.where('worldId').equals(world).filter((t) => theirs(t.fromChat)).toArray(),
      db.characters.where('worldId').equals(world).toArray()
    ]);
    await db.messages.bulkDelete(ids);
    await db.messagePhotos.bulkDelete(ids);
    const now = Date.now();
    const again = new Set([...facts, ...threads].flatMap((r) => r.fromChat ?? []));
    // A plan that was kept happened, whatever is left of how it was made.
    const events = (await db.calendarEvents.bulkGet(rows.flatMap((m) => (m.invite?.eventId && m.invite.status !== 'played' ? [m.invite.eventId] : []))))
      .filter((e) => !!e);
    await db.continuity.bulkDelete(facts.map((f) => f.id));
    await db.threads.bulkDelete(threads.map((t) => t.id));
    await db.calendarEvents.bulkDelete(events.map((e) => e.id));
    await db.tombstones.bulkPut([
      ...facts.map((f) => tombstoneFor('continuity', f, world, now)),
      ...threads.map((t) => tombstoneFor('threads', t, world, now)),
      ...events.map((e) => tombstoneFor('calendarEvents', e, world, now))
    ]);
    for (const t of threads) lost.threads.add(t.id);
    const player = people.find((c) => c.isPlayer);
    for (const c of people) {
      const memories = c.memories ?? [];
      const forgotten = memories.filter((m) => {
        const from = cameFrom(m, memories, threadWith(all, c.id));
        if (!theirs(from)) return false;
        for (const id of from) again.add(id);
        return true;
      });
      if (!forgotten.length) continue;
      for (const m of forgotten) lost.memories.add(m.id);
      const steps = forgotten.flatMap((m) => (m.moved ? [m.moved] : []));
      await db.characters.update(c.id, {
        memories: memories.filter((m) => !forgotten.includes(m)),
        ...(steps.length ? { relationships: c.relationships.map((r) => (r.targetId === player?.id ? steps.reduce(withoutStep, r) : r)) } : {}),
        updatedAt: now
      });
    }
    for (const m of all) {
      if (gone.has(m.id)) continue;
      const refile = again.has(m.id);
      const quoted = !!m.quote && gone.has(m.quote.id);
      if (refile || quoted) {
        await db.messages.update(m.id, { ...(refile ? { remembered: undefined, filed: undefined } : {}), ...(quoted ? { quote: undefined } : {}) });
      }
    }
    return world;
  }));
  if (!worldId || lost.memories.size + lost.threads.size === 0) return;
  // A rewind of the chapter must not bring them back either.
  const open = await db.episodes.where('worldId').equals(worldId).filter((e) => e.status === 'active').toArray();
  for (const e of open) await forgetInCheckpoints(e.id, lost, { lines: false });
}
