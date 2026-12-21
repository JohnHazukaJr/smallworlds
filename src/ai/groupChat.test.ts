import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, ChatGroup, TextMessage, World } from '../types';
import { DEFAULT_AI } from '../worldOps';
import { DEFAULT_MEDIUM, groupMembers, parseGroupReply } from '../messaging';

/** Just enough of the Dexie tables for a group to talk. */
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
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) delete row[k];
        else row[k] = clone(v);
      }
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
  const names = ['worlds', 'seasons', 'characters', 'locations', 'threads', 'episodes', 'turns', 'calendarEvents', 'messages', 'continuity'] as const;
  const tables = Object.fromEntries(names.map((n) => [n, new Table()])) as Record<typeof names[number], Table>;
  return { db: tables, reset: () => { for (const t of Object.values(tables)) t.rows.clear(); } };
});
vi.mock('../db', () => ({ db: fake.db, uid: () => crypto.randomUUID() }));

const model = vi.hoisted(() => ({ reply: '', seen: [] as { system: string; messages: { role: string; content: string }[] }[] }));
vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  streamChat: async (req: { system: string; messages: { role: string; content: string }[] }) => {
    model.seen.push(req);
    return { text: model.reply };
  }
}));
vi.mock('./models', async (original) => ({
  ...(await original<typeof import('./models')>()),
  proseModelFor: () => ({ provider: { id: 'or', label: 'OR', kind: 'openai', baseUrl: '', apiKey: 'k' }, model: 'test/writer' })
}));

import { buildGroupPrompt, createGroup, groupMightWrite, replyInGroup, sendToGroup } from './groupChat';
import type { MessageScene } from './messages';

const person = (id: string, name: string, over: Partial<Character> = {}) => ({
  id, worldId: 'w', name, isPlayer: false, age: '30', role: '', summary: `${name} runs the ferry.`, memories: [],
  relationships: [{ targetId: 'p', kind: 'friend', note: '' }],
  state: { goal: '', emotion: '', location: '', condition: '' }, hue: 200, ...over
}) as unknown as Character;
const rowan = person('p', 'Rowan', { isPlayer: true, relationships: [] });
const mara = person('mara', 'Mara Vell');
const jo = person('jo', 'Jo Park', { textVoice: 'all lowercase, no full stops' });
const ada = person('ada', 'Ada');
const kid = person('kid', 'Sam', { age: '15' });
const world = { id: 'w', title: 'Harbour', line: 'A harbour town.', ai: { ...DEFAULT_AI }, activeSeasonId: 's', calendar: { currentDay: 12, system: '' } } as unknown as World;
const group: ChatGroup = { id: 'g1', name: 'Saturday crew', memberIds: ['mara', 'jo', 'ada'], createdAt: 1 };

const scene = (over: Partial<MessageScene> = {}): MessageScene => ({
  world, season: null, pastSeasons: [], chapters: [], episode: null, characters: [rowan, mara, jo, ada, kid],
  continuity: [], threads: [], calendarEvents: [], sceneTail: [], sceneTailCast: [], here: new Set(), ...over
});

describe('reading a group reply', () => {
  it('splits it by sender, goes on with whoever spoke last, and drops anyone who may not write', () => {
    const said = parseGroupReply('Mara: ok but who is driving\nJo: not me\nlol\nRowan: me!\nstill me\nAda Ghost: hi', [mara, jo]);
    expect(said).toEqual([
      { senderId: 'mara', text: 'ok but who is driving' },
      { senderId: 'jo', text: 'not me' },
      { senderId: 'jo', text: 'lol' }
    ]);
  });

  it('takes out photos, invites and reactions', () => {
    expect(parseGroupReply('**Mara**: look [photo: the pier] at this [react: heart]', [mara])).toEqual([{ senderId: 'mara', text: 'look  at this' }]);
  });

  it('keeps members still in the story, never the player', () => {
    expect(groupMembers({ ...group, memberIds: ['mara', 'p', 'gone', 'jo'] }, [rowan, mara, jo]).map((c) => c.id)).toEqual(['mara', 'jo']);
  });
});

describe('the group prompt', () => {
  it('writes only those not in the room, each in their own voice, and is never sexual', () => {
    const { system } = buildGroupPrompt(scene(), group, [mara, jo, ada], [mara, jo], [], DEFAULT_MEDIUM);
    expect(system).toContain('Write only messages from Mara Vell, Jo Park. Never Rowan');
    expect(system).toContain('Ada is with Rowan right now and not writing here');
    expect(system).toContain('nothing sexual or explicit');
    expect(system).not.toContain('nothing romantic or suggestive');
    expect(system).toContain('all lowercase, no full stops');
  });

  it('with anyone under 18 in it, nothing romantic or suggestive either', () => {
    const { system } = buildGroupPrompt(scene(), { ...group, memberIds: ['mara', 'kid'] }, [mara, kid], [mara, kid], [], DEFAULT_MEDIUM);
    expect(system).toContain('nothing romantic or suggestive either');
  });

  it('reads the chat back with names, and asks someone to start when it writes first', () => {
    const thread = [
      { id: '1', worldId: 'w', characterId: 'g1', groupId: 'g1', from: 'player', text: 'who is around saturday', createdAt: 1 },
      { id: '2', worldId: 'w', characterId: 'g1', groupId: 'g1', senderId: 'jo', from: 'them', text: 'me', createdAt: 2 }
    ] as TextMessage[];
    const { messages } = buildGroupPrompt(scene(), group, [mara, jo], [mara, jo], thread, DEFAULT_MEDIUM, { first: true });
    expect(messages[0]).toEqual({ role: 'user', content: 'who is around saturday' });
    expect(messages[1]).toEqual({ role: 'assistant', content: 'Jo: me' });
    expect(messages[2].content).toContain('Someone may start something in the group');
  });
});

describe('which group writes first', () => {
  const g2: ChatGroup = { id: 'g2', name: 'Work', memberIds: ['mara', 'ada'], createdAt: 5 };
  const base = { characters: [rowan, mara, jo, ada], here: new Set<string>(), episodeId: 'e1' };
  it('the quietest with someone free, never one waiting on the player or already heard from this chapter', () => {
    expect(groupMightWrite({ ...base, groups: [group, g2], messages: [] })?.id).toBe('g1');
    const waiting = { id: 'x', worldId: 'w', characterId: 'g1', groupId: 'g1', senderId: 'jo', from: 'them', text: 'hey', createdAt: 9 } as TextMessage;
    expect(groupMightWrite({ ...base, groups: [group, g2], messages: [waiting] })?.id).toBe('g2');
    expect(groupMightWrite({ ...base, here: new Set(['mara', 'ada']), groups: [g2], messages: [] })).toBeNull();
  });
});

describe('a group talking', () => {
  beforeEach(async () => {
    fake.reset();
    model.seen.length = 0;
    await fake.db.worlds.add(world as never);
    await fake.db.seasons.add({ id: 's', worldId: 'w', number: 1 } as never);
    await fake.db.episodes.add({ id: 'e1', worldId: 'w', seasonId: 's', number: 1, status: 'active', castIds: ['p'], guests: [], storyDay: 12 } as never);
    for (const c of [rowan, mara, jo, ada]) await fake.db.characters.add(c as never);
  });

  it('a group is made of people in the phone, two at least', async () => {
    await expect(createGroup(world, 'x', ['mara'])).rejects.toThrow('at least 2');
    const id = await createGroup(world, '', ['mara', 'jo', 'nobody']);
    const stored = (await fake.db.worlds.get('w')) as unknown as World;
    expect(stored.chatGroups).toEqual([expect.objectContaining({ id, name: 'Mara, Jo', memberIds: ['mara', 'jo'] })]);
  });

  it('answers as several people, under the group, and leaves out anything sexual', async () => {
    const id = await createGroup(world, 'Saturday crew', ['mara', 'jo']);
    await sendToGroup(world, id, 'who is around saturday');
    model.reply = 'Mara: me, if Jo drives\nJo: ugh fine\nJo: I want you naked in my bed';
    const rows = await replyInGroup({ world, groupId: id });
    expect(rows.map((r) => [r.senderId, r.text])).toEqual([['mara', 'me, if Jo drives'], ['jo', 'ugh fine']]);
    expect(rows.every((r) => r.characterId === id && r.groupId === id && r.from === 'them')).toBe(true);
    expect(model.seen[0].messages[0].content).toBe('who is around saturday');
  });
});
