import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Episode, Season, World } from '../types';
import { DEFAULT_AI } from '../worldOps';

/** Just enough of the Dexie tables for a chapter to close and the next to open. */
const fake = vi.hoisted(() => {
  type Row = Record<string, unknown> & { id: string };
  const clone = <T>(v: T): T => (v === undefined ? v : structuredClone(v));
  class Table {
    rows = new Map<string, Row>();
    async get(id: string) { return clone(this.rows.get(id)); }
    async add(row: Row) { this.rows.set(row.id, clone(row)); return row.id; }
    async put(row: Row) { this.rows.set(row.id, clone(row)); return row.id; }
    async update(id: string, patch: Record<string, unknown>) {
      const row = this.rows.get(id);
      if (!row) return 0;
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) delete row[k];
        else row[k] = clone(v);
      }
      return 1;
    }
    where(field: string) {
      const match = (v: unknown) => [...this.rows.values()].filter((r) => r[field] === v);
      return {
        equals: (v: unknown) => ({
          toArray: async () => match(v).map(clone),
          count: async () => match(v).length,
          sortBy: async (key: string) => match(v).map(clone).sort((a, b) => Number(a[key]) - Number(b[key]))
        })
      };
    }
  }
  const names = ['worlds', 'seasons', 'characters', 'locations', 'continuity', 'threads', 'episodes', 'turns', 'calendarEvents'] as const;
  const tables = Object.fromEntries(names.map((n) => [n, new Table()])) as Record<typeof names[number], Table>;
  const db = { ...tables, transaction: async (_m: string, _t: unknown, fn: () => Promise<unknown>) => fn() };
  return { db, tables, reset: () => { for (const t of Object.values(tables)) t.rows.clear(); } };
});

vi.mock('../db', () => ({ db: fake.db, uid: () => crypto.randomUUID() }));

import { turnChapterOver } from './engine';

const world = {
  id: 'w', title: 'Harbour', ai: { ...DEFAULT_AI }, activeSeasonId: 's',
  calendar: { currentDay: 12, system: '', episodeAdvanceDays: 3 }
} as unknown as World;
const season = { id: 's', worldId: 'w', number: 1, plotTargets: [] } as unknown as Season;
const episode = {
  id: 'e1', worldId: 'w', seasonId: 's', number: 4, title: '', location: 'Long Room', locationId: null,
  castIds: ['p', 'ada'], guests: [], wrap: null, storyDay: 12, storyDayEnd: null, status: 'active',
  plotTargets: [
    { id: 'o1', text: 'Ada hides the ledger', status: 'hit', source: 'outline' },
    { id: 'o2', text: 'The Council sends for it', status: 'pending', source: 'outline' }
  ],
  directions: [{ id: 'd', text: 'From now on Ada avoids the quay.', createdAt: 1 }],
  createdAt: 1, updatedAt: 1
} as unknown as Episode;

beforeEach(async () => {
  fake.reset();
  await fake.db.worlds.add(world as never);
  await fake.db.seasons.add(season as never);
  await fake.db.episodes.add(episode as never);
});

describe('turnChapterOver', () => {
  it('opens the next chapter on the same day, carrying the outline and directions in force', async () => {
    const notices: string[] = [];
    const turned = await turnChapterOver(world, season, 'e1', { automatic: true, onNotice: (m) => notices.push(m) });
    expect(turned?.next.number).toBe(5);
    expect(turned?.next.storyDay).toBe(12);
    expect(turned?.next.castIds).toEqual(['p', 'ada']);
    expect(turned?.next.plotTargets?.map((t) => t.text)).toEqual(['The Council sends for it']);
    expect(turned?.next.directions?.map((d) => d.text)).toEqual(['From now on Ada avoids the quay.']);
    expect((await fake.db.episodes.get('e1'))?.status).toBe('ended');
    expect(notices[0]).toContain('Chapter 4 closes here');
  });

  it('by hand, the calendar moves on as before', async () => {
    const turned = await turnChapterOver(world, season, 'e1');
    expect(turned?.next.storyDay).toBe(15);
  });

  it('a plan made for a later day opens the next chapter on it, never earlier', async () => {
    expect((await turnChapterOver(world, season, 'e1', { nextDay: 14 }))?.next.storyDay).toBe(14);
  });

  it('does nothing to a chapter already closed', async () => {
    await fake.db.episodes.update('e1', { status: 'ended' });
    expect(await turnChapterOver(world, season, 'e1', { automatic: true })).toBeNull();
  });
});
