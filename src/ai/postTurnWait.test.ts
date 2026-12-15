import { describe, expect, it } from 'vitest';
import { enqueuePostTurn, settlePostTurn } from './engine';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('settlePostTurn', () => {
  it('waits for the last reply\'s passes when they finish in time', async () => {
    let done = false;
    enqueuePostTurn(async () => {
      await wait(20);
      done = true;
    });
    await settlePostTurn(1_000);
    expect(done).toBe(true);
  });

  it('gives up after the cap when a pass hangs', async () => {
    let done = false;
    enqueuePostTurn(async () => {
      await wait(300);
      done = true;
    });
    const started = Date.now();
    await settlePostTurn(30);
    expect(done).toBe(false);
    expect(Date.now() - started).toBeLessThan(250);
    await settlePostTurn(1_000);
    expect(done).toBe(true);
  });
});
