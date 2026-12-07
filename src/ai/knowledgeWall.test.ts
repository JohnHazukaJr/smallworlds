import { describe, expect, it } from 'vitest';
import { knowledgeWallScore, speakLeaksMustNotKnow, redactWallLeak, clearMustNotKnowClause } from './knowledgeWall';

const WALL = 'That Ivo took guild money to cover the debt — she must not learn this until the story reveals it.';

describe('speakLeaksMustNotKnow', () => {
  it('flags distinctive overlap (Ivo + guild)', () => {
    expect(speakLeaksMustNotKnow('*stamps the page* "Ivo took the guild money."', WALL)).toBe(true);
    expect(knowledgeWallScore('Ivo took the guild money.', WALL)).toBeGreaterThan(0);
  });

  it('does not flag a single common word', () => {
    expect(speakLeaksMustNotKnow('*looks up* "The lamp ticks."', WALL)).toBe(false);
  });

  it('does not throw away a line that only shares ordinary words with a secret', () => {
    const wall = 'She must not learn that her brother is the capital\'s spy.';
    expect(speakLeaksMustNotKnow('"The capital is quiet tonight."', wall)).toBe(false);
    expect(speakLeaksMustNotKnow('"I asked her brother to wait."', wall)).toBe(false);
    expect(speakLeaksMustNotKnow('"Her brother reached the capital."', wall)).toBe(true);
  });

  it('never leaks on an empty wall', () => {
    expect(speakLeaksMustNotKnow('"Ivo took the guild money."', '')).toBe(false);
    expect(speakLeaksMustNotKnow('"Ivo took the guild money."', '   ')).toBe(false);
  });
});

describe('redactWallLeak', () => {
  it('cuts only the sentence that says the secret', () => {
    expect(redactWallLeak('*stamps the page* "Ivo took the guild money. Read it again."', WALL))
      .toBe('*stamps the page* "Read it again."');
  });

  it('leaves a safe line untouched', () => {
    expect(redactWallLeak('*looks up* "The lamp ticks."', WALL)).toBe('*looks up* "The lamp ticks."');
  });

  it('drops the line when nothing said is left', () => {
    expect(redactWallLeak('*stamps the page* "Ivo took the guild money."', WALL)).toBe('');
  });
});

describe('clearMustNotKnowClause', () => {
  it('removes a clause that overlaps what they learned and keeps the rest', () => {
    const wall = 'Ivo took the guild money; the lamp is cracked';
    expect(clearMustNotKnowClause(wall, 'Ivo took the guild money')).toBe('the lamp is cracked');
  });

  it('clears a clause learned in other words', () => {
    const wall = 'That Ivo took guild money; the lamp is cracked';
    expect(clearMustNotKnowClause(wall, 'She found out Ivo stole money from the guild')).toBe('the lamp is cracked');
  });

  it('leaves an unrelated clause in place', () => {
    expect(clearMustNotKnowClause('the lamp is cracked', 'Ivo took guild money')).toBe('the lamp is cracked');
  });
});
