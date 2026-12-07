/**
 * A world's rows, table by table, and the tombstones that record their deletion.
 * Pure: the database reads and writes live in db.ts.
 */

import type {
  World, Season, Episode, Turn, Character, Location, ContinuityFact, OpenThread, SeasonWrap,
  CalendarEvent
} from './types';

/** Child tables of a world, in the order they are written. */
export const WORLD_CHILD_TABLES = [
  'seasons', 'episodes', 'turns', 'characters', 'locations',
  'continuity', 'threads', 'wraps', 'calendarEvents'
] as const;

export type WorldChildTable = typeof WORLD_CHILD_TABLES[number];

export interface WorldChildRows {
  seasons: Season[];
  episodes: Episode[];
  turns: Turn[];
  characters: Character[];
  locations: Location[];
  continuity: ContinuityFact[];
  threads: OpenThread[];
  wraps: SeasonWrap[];
  calendarEvents: CalendarEvent[];
}

export interface WorldRows extends WorldChildRows {
  world: World | undefined;
}

export interface TombstoneRow {
  key: string;
  table: 'worlds' | WorldChildTable;
  id: string;
  worldId?: string;
  seasonId?: string;
  episodeId?: string;
  deletedAt: number;
  payload: Record<string, unknown>;
}

/** A deletion record: only what sync needs to delete the row elsewhere, never its content. */
export function tombstoneFor(
  table: 'worlds' | WorldChildTable,
  row: { id: string; seasonId?: unknown; episodeId?: unknown },
  worldId: string,
  deletedAt: number
): TombstoneRow {
  return {
    key: `${table}:${row.id}`,
    table,
    id: row.id,
    worldId,
    seasonId: table !== 'seasons' && typeof row.seasonId === 'string' ? row.seasonId : undefined,
    episodeId: table === 'turns' && typeof row.episodeId === 'string' ? row.episodeId : undefined,
    deletedAt,
    payload: { id: row.id }
  };
}

/** Tombstones for every row of a world (deleting the whole world). */
export function worldTombstones(rows: WorldRows, worldId: string, deletedAt: number): TombstoneRow[] {
  const out: TombstoneRow[] = [];
  if (rows.world) out.push(tombstoneFor('worlds', rows.world, worldId, deletedAt));
  for (const table of WORLD_CHILD_TABLES) {
    for (const row of rows[table]) out.push(tombstoneFor(table, row, worldId, deletedAt));
  }
  return out;
}

/**
 * Rows on this device that a replacing copy of the world does not have. Replacing a world
 * must remove them; otherwise turns, people and facts from the old copy live on in the new.
 */
export function rowsMissingFrom(local: WorldChildRows, incoming: WorldChildRows): Record<WorldChildTable, string[]> {
  const out = {} as Record<WorldChildTable, string[]>;
  for (const table of WORLD_CHILD_TABLES) {
    const keep = new Set((incoming[table] as Array<{ id: string }>).map((row) => row.id));
    out[table] = (local[table] as Array<{ id: string }>).filter((row) => !keep.has(row.id)).map((row) => row.id);
  }
  return out;
}
