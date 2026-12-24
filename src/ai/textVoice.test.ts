import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, World } from '../types';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());
const model = vi.hoisted(() => ({ says: '' as unknown, asked: 0, takes: null as Promise<void> | null }));
vi.mock('./utilityCall', async (original) => ({
  ...(await original<typeof import('./utilityCall')>()),
  utilityCall: async () => {
    model.asked++;
    await model.takes;
    if (model.says === 'FAIL') throw new Error('no model');
    return { textVoice: model.says };
  }
}));

import { DEFAULT_MEDIUM, TEXT_VOICE_MAX, normalizeMedium } from '../messaging';
import { resetFakeDb, tables } from '../test/fakeDb';
import { ensureTextVoice, getStylesReady } from './messages';

let n = 0;
/** Someone new each time: who has been asked about is remembered for as long as the app is open. */
const person = async (over: Partial<Character> = {}) => {
  const c = { id: `c${++n}`, worldId: 'w', name: 'Mara Vell', isPlayer: false, age: '24', relationships: [], ...over } as unknown as Character;
  await tables.characters.add(c as never);
  return c;
};
const world = { id: 'w', title: 'Harbour', line: '', bible: '', messaging: DEFAULT_MEDIUM } as unknown as World;
const onCard = async (c: Character) => (await tables.characters.get(c.id)) as unknown as Character;

beforeEach(() => {
  resetFakeDb();
  Object.assign(model, { says: 'All lowercase, no full stops. Laughs as haha.', asked: 0, takes: null });
});

describe('how someone types', () => {
  it('is written once and kept on their card', async () => {
    const c = await person();
    expect((await ensureTextVoice(world, c, DEFAULT_MEDIUM)).textVoice).toBe('All lowercase, no full stops. Laughs as haha.');
    await ensureTextVoice(world, await onCard(c), DEFAULT_MEDIUM);
    expect(model.asked).toBe(1);
  });

  it('is asked for once when several answers need it together, and while the player still types', async () => {
    let done = () => {};
    model.takes = new Promise((resolve) => { done = resolve; });
    const c = await person();
    await tables.worlds.add(world as never);
    const all = [getStylesReady('w', c.id), ensureTextVoice(world, c, DEFAULT_MEDIUM), ensureTextVoice(world, c, DEFAULT_MEDIUM)] as const;
    done();
    const [, one, two] = await Promise.all(all);
    expect([one.textVoice, two.textVoice]).toEqual(Array(2).fill('All lowercase, no full stops. Laughs as haha.'));
    expect(model.asked).toBe(1);
  });

  it('says nothing of how many messages they send, whatever the model wrote', async () => {
    model.says = 'All lowercase, sends three messages in a row, laughs as haha.';
    expect((await ensureTextVoice(world, await person(), DEFAULT_MEDIUM)).textVoice).toBe('All lowercase, laughs as haha.');
  });

  it('is left out when what came back holds no words, and not asked for again', async () => {
    for (const says of ['...', '', null, 'FAIL']) {
      model.says = says;
      model.asked = 0;
      const c = await person();
      expect((await ensureTextVoice(world, c, DEFAULT_MEDIUM)).textVoice).toBeUndefined();
      await ensureTextVoice(world, c, DEFAULT_MEDIUM);
      expect(model.asked, String(says)).toBe(1);
      expect((await onCard(c)).textVoice).toBeUndefined();
    }
  });

  it('ends where a sentence does when it is too long', async () => {
    model.says = `${'All lowercase, no full stops at all. '.repeat(20)}`;
    const { textVoice } = await ensureTextVoice(world, await person(), DEFAULT_MEDIUM);
    expect(textVoice!.length).toBeLessThanOrEqual(TEXT_VOICE_MAX);
    expect(textVoice).toMatch(/at all\.$/);
  });

  it('is tidied once when it was written before, and never after the player has typed it', async () => {
    const old = await person({ textVoice: 'All lowercase, sends 3-4 short messages in a row, uses 😭.' });
    expect((await ensureTextVoice(world, old, DEFAULT_MEDIUM)).textVoice).toBe('All lowercase, uses 😭.');
    expect(await onCard(old)).toMatchObject({ textVoice: 'All lowercase, uses 😭.', textVoiceKept: true });
    const theirs = await person({ textVoice: 'Sends three messages in a row, always.', textVoiceKept: true });
    expect((await ensureTextVoice(world, theirs, DEFAULT_MEDIUM)).textVoice).toBe('Sends three messages in a row, always.');
    expect(model.asked).toBe(0);
  });

  it('keeps how a letter opens', async () => {
    model.says = 'Opens with "My dear", signs off with her full name.';
    const letters = normalizeMedium({ name: 'Letters', verb: 'write to', style: 'letter', note: '' });
    expect((await ensureTextVoice(world, await person(), letters)).textVoice).toBe('Opens with "My dear", signs off with her full name.');
  });
});
