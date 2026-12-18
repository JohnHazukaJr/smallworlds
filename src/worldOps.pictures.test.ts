import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character } from './types';

// A small in-memory characters table: enough to run the picture saves for real.
const rows = new Map<string, Character>();
vi.mock('./db', () => {
  // Like Dexie: read-write transactions on one table run one after another.
  let queue: Promise<unknown> = Promise.resolve();
  return {
  uid: () => 'id',
  guardStorage: <T,>(fn: () => Promise<T>) => fn(),
  db: {
    characters: {
      get: async (id: string) => (rows.has(id) ? structuredClone(rows.get(id)) : undefined),
      update: async (id: string, patch: Partial<Character>) => {
        const row = rows.get(id);
        if (row) rows.set(id, { ...row, ...patch });
      }
    },
    transaction: (_mode: string, _tables: unknown, fn: () => Promise<unknown>) => {
      const run = queue.then(fn);
      queue = run.catch(() => undefined);
      return run;
    }
  }
  };
});

const { addFigureTo, addPortraitTo, MAX_CHARACTER_PORTRAITS, pictureFieldsOf, portraitKey, saveCharacterPictures } = await import('./worldOps');

const person = (id: string, portraits: string[] = []): Character => ({
  id, worldId: 'w', name: id, role: '', aliases: [], hue: 0, isPlayer: false, selfTag: false,
  portrait: portraits[0] ?? null, portraits,
  age: '', appearance: '', mannerisms: '', backstory: '', summary: '',
  speechStyle: '', exampleLines: [], traits: '', desires: '', fears: '', flaws: '',
  secrets: '', mustNotKnow: '', relationships: [], anchors: [], customInstructions: '',
  state: { goal: '', emotion: '', location: '', condition: '' },
  createdAt: 0, updatedAt: 0
});

beforeEach(() => rows.clear());

describe('saveCharacterPictures', () => {
  it('adds to the gallery as stored, so two pictures landing together both stay', async () => {
    rows.set('a', person('a', ['data:old']));
    await Promise.all([
      saveCharacterPictures('a', (row) => addPortraitTo(row, 'data:one', 'realistic')),
      saveCharacterPictures('a', (row) => addPortraitTo(row, 'data:two', 'comic'))
    ]);
    const a = rows.get('a')!;
    expect(a.portraits).toEqual(['data:old', 'data:one', 'data:two']);
    expect(a.portrait).toBe('data:old');
    expect(a.portraitStyles).toEqual({ [portraitKey('data:one')]: 'realistic', [portraitKey('data:two')]: 'comic' });
  });

  it('only ever writes the character it was asked for', async () => {
    rows.set('a', person('a', ['data:a1']));
    rows.set('b', person('b', ['data:b1', 'data:b2']));
    await saveCharacterPictures('a', (row) => addPortraitTo(row, 'data:a2'));
    expect(rows.get('b')!.portraits).toEqual(['data:b1', 'data:b2']);
    expect(rows.get('a')!.portraits).toEqual(['data:a1', 'data:a2']);
  });

  it('keeps the cap, and writes nothing for a character that is gone', async () => {
    const full = Array.from({ length: MAX_CHARACTER_PORTRAITS }, (_, i) => `data:${i}`);
    rows.set('a', person('a', full));
    expect(await saveCharacterPictures('a', (row) => addPortraitTo(row, 'data:extra'))).toBeNull();
    expect(rows.get('a')!.portraits).toEqual(full);
    expect(await saveCharacterPictures('gone', (row) => addFigureTo(row, 'data:x'))).toBeNull();
  });
});

describe('pictureFieldsOf', () => {
  it('lets a whole-card save keep the stored pictures over a stale draft', () => {
    const stored = { ...person('b', ['data:b1', 'data:b2']), expressions: { happy: 'data:smile' }, avatarClipId: 'clip' };
    const staleDraft = { ...person('b', ['data:someone-else']), name: 'B, renamed' };
    const saved = { ...staleDraft, ...pictureFieldsOf(stored) };
    expect(saved.name).toBe('B, renamed');
    expect(saved.portraits).toEqual(['data:b1', 'data:b2']);
    expect(saved.expressions).toEqual({ happy: 'data:smile' });
    expect(saved.avatarClipId).toBe('clip');
  });
});
