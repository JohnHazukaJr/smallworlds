import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, ChatGroup, TextMessage, World } from '../types';
import { DEFAULT_AI } from '../worldOps';
import { DEFAULT_MEDIUM, groupMembers, parseGroupReply } from '../messaging';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());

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

import { resetFakeDb, tables } from '../test/fakeDb';
import { buildGroupPrompt, createGroup, replyInGroup, sendToGroup } from './groupChat';
import { reactTo, type MessageScene } from './messages';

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
  world, season: null, chapters: [], episode: null, characters: [rowan, mara, jo, ada, kid], messages: [],
  continuity: [], threads: [], calendarEvents: [], today: 12, began: new Map(), lived: new Map(), here: new Set(), ...over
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

  it('takes out photos and invites, and reads who reacts, answers one message or takes one back', () => {
    expect(parseGroupReply('**Mara**: look [photo: the pier] at this [react: heart]', [mara])).toEqual([{ senderId: 'mara', text: 'look at this', react: '❤️' }]);
    expect(parseGroupReply('Jo: [react: 💀]\nMara: [re: who is driving] not me\nMara: it was Jo [unsend]\nJo: [voice: hey]', [mara, jo])).toEqual([
      { senderId: 'jo', text: '', react: '💀' }, { senderId: 'mara', text: 'not me', re: 'who is driving' }, { senderId: 'mara', text: 'it was Jo', unsent: true },
      { senderId: 'jo', text: 'hey' }
    ]);
    expect(parseGroupReply('Jo: [react: 💀]', [jo], true)).toEqual([]);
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

describe('a group talking', () => {
  beforeEach(async () => {
    resetFakeDb();
    model.seen.length = 0;
    await tables.worlds.add(world as never);
    await tables.seasons.add({ id: 's', worldId: 'w', number: 1 } as never);
    await tables.episodes.add({ id: 'e1', worldId: 'w', seasonId: 's', number: 1, status: 'active', castIds: ['p'], guests: [], storyDay: 12 } as never);
    for (const c of [rowan, mara, jo, ada]) await tables.characters.add(c as never);
  });

  it('a group is made of people in the phone, two at least', async () => {
    await expect(createGroup(world, 'x', ['mara'])).rejects.toThrow('at least 2');
    const id = await createGroup(world, '', ['mara', 'jo', 'nobody']);
    const stored = (await tables.worlds.get('w')) as unknown as World;
    expect(stored.chatGroups).toEqual([expect.objectContaining({ id, name: 'Mara, Jo', memberIds: ['mara', 'jo'] })]);
  });

  it('answers as several people, under the group, and leaves out anything sexual', async () => {
    const id = await createGroup(world, 'Saturday crew', ['mara', 'jo']);
    await sendToGroup(world, id, 'who is around saturday');
    model.reply = 'Mara: me, if Jo drives\nJo: ugh fine\nJo: I want you naked in my bed';
    const rows = await replyInGroup({ world, groupId: id });
    expect(rows.map((r) => [r.senderId, r.text])).toEqual([['mara', 'me, if Jo drives'], ['jo', 'ugh fine']]);
    expect(rows.every((r) => r.characterId === id && r.groupId === id && r.from === 'them')).toBe(true);
    // A chapter with no line yet begins in the morning, and an answer takes a minute.
    expect(rows[0]).toMatchObject({ storyDay: 12, storyClock: 8 * 60 + 1 });
    expect(model.seen[0].messages[0].content).toBe('who is around saturday');
  });

  it('reacts to the message just before, and answers one in particular', async () => {
    const id = await createGroup(world, 'Saturday crew', ['mara', 'jo']);
    await sendToGroup(world, id, 'who is around saturday');
    await sendToGroup(world, id, 'and who drives');
    model.reply = 'Jo: [react: 🙄]\nMara: [re: who is around] me\nJo: [react: 🎉]\nJo: then she drives';
    const rows = await replyInGroup({ world, groupId: id });
    const kept = [...tables.messages.rows.values()] as unknown as TextMessage[];
    const by = (text: string) => kept.find((m) => m.text === text)!;
    expect(by('and who drives').reactions).toEqual([{ by: 'jo', emoji: '🙄' }]);
    expect(by('me')).toMatchObject({ reactions: [{ by: 'jo', emoji: '🎉' }], quote: { id: by('who is around saturday').id, text: 'who is around saturday' } });
    expect(rows.map((r) => r.text)).toEqual(['me', 'then she drives']);
  });

  it('a reaction can be all there is, and the player\'s own comes off when it is tapped again', async () => {
    const id = await createGroup(world, 'Saturday crew', ['mara', 'jo']);
    await sendToGroup(world, id, 'made it home');
    model.reply = 'Mara: [react: ❤️]\nJo: [react: 👍]';
    expect(await replyInGroup({ world, groupId: id })).toEqual([]);
    const said = () => [...tables.messages.rows.values()][0] as unknown as TextMessage;
    expect(said().reactions).toEqual([{ by: 'mara', emoji: '❤️' }, { by: 'jo', emoji: '👍' }]);
    await reactTo(said(), '😅');
    expect(said().reactions).toHaveLength(3);
    await reactTo(said(), '😅');
    expect(said().reactions?.map((r) => r.by)).toEqual(['mara', 'jo']);
  });
});
