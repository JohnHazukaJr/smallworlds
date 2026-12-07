import { describe, expect, it } from 'vitest';
import { checkpointForRewind, filedSince, pickFields } from './checkpoints';

describe('checkpointForRewind', () => {
  const cps = [{ at: 100, id: 'a' }, { at: 200, id: 'b' }, { at: 300, id: 'c' }];

  it('picks the write that produced the first removed turn', () => {
    // Removed turns written by the second write (began at 200) and the third.
    expect(checkpointForRewind(cps, [{ createdAt: 350 }, { createdAt: 210 }])?.id).toBe('b');
  });

  it('rewinding to a player line undoes the reply that answered it', () => {
    // The third write began at 300, filed the player line at 301 and the reply at 305.
    expect(checkpointForRewind(cps, [{ createdAt: 305 }])?.id).toBe('c');
  });

  it('has nothing to give for turns older than every checkpoint, or no turns', () => {
    expect(checkpointForRewind(cps, [{ createdAt: 50 }])).toBeNull();
    expect(checkpointForRewind(cps, [])).toBeNull();
  });
});

describe('filedSince', () => {
  it('takes only rows an after-pass filed at or after the checkpoint', () => {
    expect(filedSince({ source: 'auto', createdAt: 200 }, 200)).toBe(true);
    expect(filedSince({ source: 'auto', createdAt: 199 }, 200)).toBe(false);
    expect(filedSince({ source: 'manual', createdAt: 500 }, 200)).toBe(false);
    expect(filedSince({ createdAt: 500 }, 200)).toBe(false);
  });
});

describe('pickFields', () => {
  it('keeps missing fields as undefined so a restore clears them, and copies deeply', () => {
    const row = { a: { n: 1 }, b: 2 } as { a: { n: number }; b: number; c?: string };
    const picked = pickFields(row, ['a', 'c']);
    expect('c' in picked).toBe(true);
    expect(picked.c).toBeUndefined();
    row.a.n = 9;
    expect(picked.a.n).toBe(1);
  });
});
