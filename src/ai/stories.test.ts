import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, OffscreenBeat, TextMessage, World } from '../types';
import { DEFAULT_AI } from '../worldOps';
import { whoMightText } from '../firstTexts';
import { FEED_ID, livePosts, postRings, threadWith } from '../messaging';
import { bannerMessage } from '../components/PhoneBanner';

const fake = vi.hoisted(() => {
  type Row = Record<string, unknown> & { id: string };
  const clone = <T>(v: T): T => (v === undefined ? v : structuredClone(v));
  class Table {
    rows = new Map<string, Row>();
    async get(id: string) { return clone(this.rows.get(id)); }
    async add(row: Row) { this.rows.set(row.id, clone(row)); return row.id; }
    async bulkAdd(rows: Row[]) { for (const r of rows) this.rows.set(r.id, clone(r)); }
    async bulkDelete(ids: string[]) { for (const id of ids) this.rows.delete(id); }
    async update(id: string, patch: Record<string, unknown>) {
      const row = this.rows.get(id);
      if (!row) return 0;
      Object.assign(row, clone(patch));
      return 1;
    }
    where(field: string) {
      const match = (v: unknown) => [...this.rows.values()].filter((r) => r[field] === v);
      const query = (rows: () => Row[]) => ({
        toArray: async () => rows().map(clone),
        count: async () => rows().length,
        first: async () => clone(rows()[0]),
        filter: (fn: (r: Row) => boolean) => query(() => rows().filter(fn)),
        sortBy: async (key: string) => rows().map(clone).sort((a, b) => Number(a[key]) - Number(b[key]))
      });
      return { equals: (v: unknown) => query(() => match(v)) };
    }
  }
  const names = ['worlds', 'seasons', 'characters', 'episodes', 'turns', 'messages', 'messagePhotos'] as const;
  const tables = Object.fromEntries(names.map((n) => [n, new Table()])) as Record<typeof names[number], Table>;
  return { db: tables, reset: () => { for (const t of Object.values(tables)) t.rows.clear(); } };
});
vi.mock('../db', () => ({ db: fake.db, uid: () => crypto.randomUUID() }));
const answer = vi.hoisted(() => ({ raw: {} as Record<string, unknown>, calls: 0 }));
vi.mock('./utilityCall', () => ({ utilityCall: async () => { answer.calls++; return answer.raw; } }));

import { draftStories, postersFrom, readPosts, storiesPrompt } from './stories';

const person = (id: string, name: string, over: Partial<Character> = {}) => ({
  id, worldId: 'w', name, isPlayer: false, age: '30', memories: [], relationships: [{ targetId: 'p', kind: 'friend', note: '' }],
  state: { goal: '', emotion: '', location: '', condition: '' }, ...over
}) as unknown as Character;
const rowan = person('p', 'Rowan', { isPlayer: true, relationships: [] });
const mara = person('mara', 'Mara Vell', { textVoice: 'lowercase, lots of exclamation marks' });
const jo = person('jo', 'Jo Park');
const kid = person('kid', 'Sam', { age: '15' });
const stranger = person('st', 'The Stranger', { relationships: [] });
const post = (id: string, by: string, day: number, at: number, over: Partial<TextMessage> = {}): TextMessage => ({
  id, worldId: 'w', characterId: FEED_ID, senderId: by, from: 'them', text: `post ${id}`, createdAt: at, storyDay: day, read: true,
  post: { episodeId: 'e1' }, ...over
});

describe('the feed', () => {
  it('shows posts from today and yesterday, newest first, and never in a thread, a count or a notification', () => {
    const all = [post('a', 'mara', 10, 1), post('b', 'jo', 12, 2), post('c', 'mara', 11, 3)];
    expect(livePosts(all, 12).map((m) => m.id)).toEqual(['c', 'b']);
    expect(threadWith(all, 'mara')).toEqual([]);
    expect(bannerMessage(all, 0, new Set())).toBeNull();
    const began = { id: 'e1', createdAt: 0, storyDay: 1 };
    expect(whoMightText({ characters: [rowan, mara], messages: all, taken: new Set(), now: { day: 90 }, replies: () => 0, began, parted: new Map(), passed: new Map() })?.id).toBe('mara');
  });

  it('one ring a person, unseen first, each ring oldest first', () => {
    const rings = postRings([post('b', 'jo', 12, 5, { post: { episodeId: 'e1', seen: true } }), post('c', 'mara', 12, 3), post('a', 'mara', 12, 1)], [mara, jo]);
    expect(rings.map((r) => [r.person.id, r.unseen, r.posts.map((p) => p.id)])).toEqual([['mara', true, ['a', 'c']], ['jo', false, ['b']]]);
  });
});

describe('who posts and what', () => {
  const beats: OffscreenBeat[] = [
    { characterId: 'mara', name: 'Mara Vell', did: 'Won the regatta.' },
    { characterId: 'jo', name: 'Jo Park', did: 'Worked a double.' },
    { characterId: 'st', name: 'The Stranger', did: 'Watched the harbour.' }
  ];

  it('only people in the phone who were not in the chapter', () => {
    expect(postersFrom(beats, [mara, jo], ['p', 'jo']).map((p) => p.person.id)).toEqual(['mara']);
  });

  it('asks for posts in their own voice, public and never sexual', () => {
    const { system, user } = storiesPrompt({ title: 'Harbour', line: 'A harbour town.' } as World, [{ person: mara, did: 'Won the regatta.' }], { name: 'Messages', verb: 'text', style: 'phone', note: '' });
    expect(system).toContain('never anything sexual');
    expect(system).toContain('Many would not');
    expect(user).toContain('Mara Vell, 30: Won the regatta.');
    expect(user).toContain('lowercase, lots of exclamation marks');
  });

  it('keeps known names once each, and drops anything sexual or unfit for a minor', () => {
    const people = [{ person: mara, did: 'x' }, { person: kid, did: 'y' }];
    const posts = readPosts({
      posts: [
        { name: 'Mara', caption: 'WE WON!!', photo: 'Mara holding the regatta cup on the pier' },
        { name: 'Mara Vell', caption: 'again', photo: '' },
        { name: 'Sam', caption: 'new bikini, feeling sexy', photo: '' },
        { name: 'Nobody', caption: 'hi', photo: '' }
      ]
    }, people, rowan, [rowan, mara, kid]);
    expect(posts.map((p) => [p.person.id, p.caption, p.photo])).toEqual([['mara', 'WE WON!!', 'Mara holding the regatta cup on the pier']]);
  });
});

describe('posting after a chapter', () => {
  const world = { id: 'w', title: 'Harbour', line: 'A harbour town.', ai: { ...DEFAULT_AI }, activeSeasonId: 's', calendar: { currentDay: 12, system: '' } } as unknown as World;
  beforeEach(async () => {
    fake.reset();
    answer.calls = 0;
    await fake.db.worlds.add(world as never);
    await fake.db.seasons.add({ id: 's', worldId: 'w', number: 1 } as never);
    await fake.db.episodes.add({ id: 'e1', worldId: 'w', seasonId: 's', number: 1, status: 'ended', castIds: ['p'], storyDay: 11,
      wrap: { offscreen: [{ characterId: 'mara', name: 'Mara Vell', did: 'Won the regatta.' }] } } as never);
    await fake.db.episodes.add({ id: 'e2', worldId: 'w', seasonId: 's', number: 2, status: 'active', castIds: ['p'], storyDay: 12 } as never);
    for (const c of [rowan, mara, jo, stranger]) await fake.db.characters.add(c as never);
    await fake.db.messages.add(post('old', 'jo', 9, 1) as never);
    answer.raw = { posts: [{ name: 'Mara', caption: 'WE WON!!', photo: '' }] };
  });

  it('puts them up once a chapter, takes old ones down, and they remember posting', async () => {
    expect(await draftStories('w')).toBe(1);
    const rows = (await fake.db.messages.where('worldId').equals('w').toArray()) as unknown as TextMessage[];
    expect(rows.map((r) => r.id)).not.toContain('old');
    expect(rows[0]).toMatchObject({ characterId: FEED_ID, senderId: 'mara', text: 'WE WON!!', storyDay: 12, read: true, post: { episodeId: 'e2' } });
    const stored = (await fake.db.characters.get('mara')) as unknown as Character;
    expect(stored.memories?.at(-1)).toMatchObject({ via: 'text', text: 'Posted a story: "WE WON!!".' });
    expect(await draftStories('w')).toBe(0);
    expect(answer.calls).toBe(1);
  });

  it('a world of letters has no feed', async () => {
    await fake.db.worlds.update('w', { messaging: { name: 'Letters', verb: 'write to', style: 'letter', note: '' } });
    expect(await draftStories('w')).toBe(0);
    expect(answer.calls).toBe(0);
  });
});
