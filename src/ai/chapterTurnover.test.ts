import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Episode, Season, World } from '../types';
import { DEFAULT_AI } from '../worldOps';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());

import { resetFakeDb, tables } from '../test/fakeDb';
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
  resetFakeDb();
  await tables.worlds.add(world as never);
  await tables.seasons.add(season as never);
  await tables.episodes.add(episode as never);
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
    expect((await tables.episodes.get('e1'))?.status).toBe('ended');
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
    await tables.episodes.update('e1', { status: 'ended' });
    expect(await turnChapterOver(world, season, 'e1', { automatic: true })).toBeNull();
  });
});
