import { describe, expect, it } from 'vitest';
import { seasonOpenPlaceFromLastEpisode } from './engine';
import { buildNextSeasonPlotTargets } from '../worldOps';
import { clearMustNotKnowClause } from './knowledgeWall';

describe('clearMustNotKnowClause at a season handoff', () => {
  it('removes matching clauses', () => {
    const next = clearMustNotKnowClause(
      'The ledger is forged; Ivo took guild money.',
      'ledger is forged'
    );
    expect(next.toLowerCase()).toContain('ivo');
    expect(next.toLowerCase()).not.toContain('ledger');
  });
});

describe('buildNextSeasonPlotTargets', () => {
  it('merges raise, kept arc, and carried pending with de-dupe and cap', () => {
    const targets = buildNextSeasonPlotTargets({
      raiseBeats: [
        { text: 'Find the key', consequence: 'before dawn' },
        { text: 'Find the key', consequence: 'before dawn' }
      ],
      plotArc: [
        { text: 'Confront Mira', keep: true },
        { text: 'Find the key → before dawn', keep: true },
        { text: 'Dropped pressure', keep: false }
      ],
      carried: [
        { id: 't1', text: 'Old debt', status: 'pending', source: 'manual' },
        { id: 't2', text: 'Confront Mira', status: 'pending', source: 'season-raise' },
        { id: 't3', text: 'Already hit', status: 'hit', source: 'manual' }
      ],
      cap: 8
    });
    const texts = targets.map((t) => t.text.toLowerCase());
    expect(texts.filter((t) => t.includes('find the key')).length).toBe(1);
    expect(texts).toContain('confront mira');
    expect(texts).toContain('old debt');
    expect(texts).not.toContain('dropped pressure');
    expect(texts).not.toContain('already hit');
    expect(targets.every((t) => t.status === 'pending')).toBe(true);
  });

  it('soft-dedupes Raise "text → consequence" against bare arc text', () => {
    const targets = buildNextSeasonPlotTargets({
      raiseBeats: [{ text: 'Confront Mira', consequence: 'at the quay' }],
      plotArc: [{ text: 'Confront Mira', keep: true }],
      carried: [],
      cap: 8
    });
    expect(targets).toHaveLength(1);
    expect(targets[0].text.toLowerCase()).toContain('confront mira');
  });
});

describe('seasonOpenPlaceFromLastEpisode', () => {
  const places = new Map([
    ['loc1', { id: 'loc1', name: 'Long room' }]
  ]);

  it('carries locationId when the place still exists', () => {
    expect(seasonOpenPlaceFromLastEpisode(
      { location: 'Long room', locationId: 'loc1' },
      (id) => places.get(id)
    )).toEqual({ location: 'Long room', locationId: 'loc1' });
  });

  it('falls back to free-text location when id is gone', () => {
    expect(seasonOpenPlaceFromLastEpisode(
      { location: 'The quay', locationId: 'missing' },
      (id) => places.get(id)
    )).toEqual({ location: 'The quay', locationId: null });
  });

  it('returns empty when prior episode had no place', () => {
    expect(seasonOpenPlaceFromLastEpisode(
      { location: '', locationId: null },
      (id) => places.get(id)
    )).toEqual({ location: '', locationId: null });
  });
});
