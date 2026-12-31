/**
 * What a change to the story did, so that it can be undone. Taking lines back, deleting a passage or
 * turning a page touches many rows at once: the lines, people's moods and memories, the clock, what
 * is on file. The rows are read before and after, and only what differs is kept, field by field.
 * Putting that back leaves alone whatever the player has done since. Plain data, so it can be stored.
 */
import { db, guardStorage } from './db';
import { tombstoneFor } from './worldRows';

const TABLES = [
  'worlds', 'seasons', 'episodes', 'turns', 'characters', 'locations', 'continuity', 'threads', 'calendarEvents', 'messages'
] as const;
type TableName = typeof TABLES[number];
type Row = { id: string } & Record<string, unknown>;
type Rows = Map<TableName, Map<string, Row>>;
interface RowChange { table: TableName; id: string; fields: string[]; before: Record<string, unknown>; after: Record<string, unknown> }

export interface StoryDiff {
  worldId: string;
  /** Rows it removed, whole. */
  gone: Array<{ table: TableName; row: Row }>;
  /** Rows it made. */
  added: Array<{ table: TableName; id: string }>;
  /** Fields it changed. A name missing from `before` was not there, and is cleared again. */
  changed: RowChange[];
}

async function readRows(worldId: string, chapters: string[]): Promise<Rows> {
  const out: Rows = new Map();
  for (const table of TABLES) {
    const rows = table === 'worlds'
      ? [await db.worlds.get(worldId)].filter((w) => !!w)
      : table === 'turns'
        ? await db.turns.where('episodeId').anyOf(chapters).toArray()
        : await db.table(table).where('worldId').equals(worldId).toArray();
    out.set(table, new Map((rows as unknown as Row[]).map((row) => [row.id, row])));
  }
  return out;
}

/** Field by field: a row can hold whole pictures, so nothing is written out to be compared. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [a, b] as [Record<string, unknown>, Record<string, unknown>];
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => same(x[k], y[k]));
}

/** What is different about a row now. Null when nothing is. */
export function rowChange(table: TableName, was: { id: string }, is: { id: string }): RowChange | null {
  const [before, after] = [was, is] as Row[];
  const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((f) => f !== 'updatedAt' && !same(before[f], after[f]));
  const pick = (r: Row) => Object.fromEntries(fields.filter((f) => r[f] !== undefined).map((f) => [f, r[f]]));
  return fields.length > 0 ? { table, id: before.id, fields, before: pick(before), after: pick(after) } : null;
}

function compare(worldId: string, was: Rows, is: Rows): StoryDiff {
  const diff: StoryDiff = { worldId, gone: [], added: [], changed: [] };
  for (const table of TABLES) {
    const before = was.get(table)!;
    const after = is.get(table)!;
    for (const [id, row] of before) {
      const now = after.get(id);
      const change = now && rowChange(table, row, now);
      if (!now) diff.gone.push({ table, row });
      else if (change) diff.changed.push(change);
    }
    for (const id of after.keys()) if (!before.has(id)) diff.added.push({ table, id });
  }
  return diff;
}

/** Make a change, and learn what it did. `chapters`: whose lines it may touch. */
export async function whatChanged<T>(worldId: string, chapters: string[], change: () => Promise<T>): Promise<{ result: T; diff: StoryDiff }> {
  const was = await readRows(worldId, chapters);
  const result = await change();
  return { result, diff: compare(worldId, was, await readRows(worldId, chapters)) };
}

/** The same, without a chat that went on meanwhile: texts sent, and what they left with people, were not its doing. */
export function withoutChats(diff: StoryDiff): StoryDiff {
  return {
    ...diff,
    added: diff.added.filter((a) => a.table !== 'messages'),
    changed: diff.changed.map((c) => {
      const [was, is] = [c.before.memories, c.after.memories] as Array<Array<{ id: string; via?: string }> | undefined>;
      if (c.table !== 'characters' || !is) return c;
      const known = new Set((was ?? []).map((m) => m.id));
      return { ...c, after: { ...c.after, memories: is.filter((m) => m.via !== 'text' || known.has(m.id)) } };
    })
  };
}

const isRowList = (v: unknown): v is Array<{ id: string }> =>
  Array.isArray(v) && v.every((x) => !!x && typeof x === 'object' && typeof (x as { id?: unknown }).id === 'string');

/** A list of rows gets back what the change took out of it, and keeps what has been added since. */
function putBack(before: unknown, after: unknown, now: unknown): unknown {
  if (!isRowList(before ?? []) || !isRowList(after ?? []) || !isRowList(now)) return before;
  const known = new Set([...((before ?? []) as Array<{ id: string }>), ...((after ?? []) as Array<{ id: string }>)].map((x) => x.id));
  const since = now.filter((x) => !known.has(x.id));
  return since.length > 0 ? [...((before ?? []) as unknown[]), ...since] : before;
}

/** Undo exactly what it did. */
export async function undoDiff(diff: StoryDiff): Promise<void> {
  const now = Date.now();
  // Chats are kept on this device only, so nothing about them is told to sync.
  const synced = (table: TableName): table is Exclude<TableName, 'messages'> => table !== 'messages';
  await guardStorage(() => db.transaction('rw', [...TABLES.map((t) => db.table(t)), db.tombstones], async () => {
    for (const { table, id } of diff.added) {
      const row = (await db.table(table).get(id)) as Row | undefined;
      if (!row) continue;
      await db.table(table).delete(id);
      if (synced(table)) await db.tombstones.put(tombstoneFor(table, row, diff.worldId, now));
    }
    for (const { table, row } of diff.gone) {
      // A fresh stamp, so sync takes the row over its deletion.
      await db.table(table).put(synced(table) ? { ...row, updatedAt: now } : row);
      await db.tombstones.delete(`${table}:${row.id}`);
    }
    for (const { table, id, fields, before, after } of diff.changed) {
      const row = (await db.table(table).get(id)) as Row | undefined;
      if (!row) continue;
      const patch = Object.fromEntries(fields.map((f) => [f, putBack(before[f], after[f], row[f])]));
      await db.table(table).update(id, synced(table) ? { ...patch, updatedAt: now } : patch);
    }
  }));
}
