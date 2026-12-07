import { describe, expect, it } from 'vitest';
import { rowsMissingFrom, tombstoneFor, worldTombstones, type WorldRows } from './worldRows';

const empty = (): WorldRows => ({
  world: undefined, seasons: [], episodes: [], turns: [], characters: [], locations: [],
  continuity: [], threads: [], wraps: [], calendarEvents: []
});

describe('rowsMissingFrom', () => {
  it('lists rows this device has that the replacing copy does not', () => {
    const local = empty();
    local.turns = [{ id: 't1' }, { id: 't2' }, { id: 't3' }] as WorldRows['turns'];
    local.characters = [{ id: 'c1' }] as WorldRows['characters'];
    const incoming = empty();
    incoming.turns = [{ id: 't1' }] as WorldRows['turns'];
    incoming.characters = [{ id: 'c1' }, { id: 'c9' }] as WorldRows['characters'];
    const gone = rowsMissingFrom(local, incoming);
    expect(gone.turns).toEqual(['t2', 't3']);
    expect(gone.characters).toEqual([]);
    expect(gone.threads).toEqual([]);
  });
});

describe('tombstones', () => {
  it('keep only the id and the keys sync routes by', () => {
    const t = tombstoneFor('turns', { id: 't1', episodeId: 'e1', text: 'secret' } as never, 'w1', 5);
    expect(t).toEqual({
      key: 'turns:t1', table: 'turns', id: 't1', worldId: 'w1',
      seasonId: undefined, episodeId: 'e1', deletedAt: 5, payload: { id: 't1' }
    });
    expect(tombstoneFor('threads', { id: 'h', seasonId: 's1' }, 'w1', 5).seasonId).toBe('s1');
  });

  it('cover the world and every child row', () => {
    const rows = empty();
    rows.world = { id: 'w1' } as WorldRows['world'];
    rows.seasons = [{ id: 's1' }] as WorldRows['seasons'];
    rows.calendarEvents = [{ id: 'ev', seasonId: 's1' }] as WorldRows['calendarEvents'];
    expect(worldTombstones(rows, 'w1', 1).map((t) => t.key)).toEqual(['worlds:w1', 'seasons:s1', 'calendarEvents:ev']);
  });
});
