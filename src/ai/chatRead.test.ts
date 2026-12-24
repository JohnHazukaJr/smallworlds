import { describe, expect, it } from 'vitest';
import type { Character, TextMessage, World } from '../types';
import { chatRecord, chatTurns, fitted, groupsLately, liveChat, splitChat, unanswered, withoutSexual } from './chatRead';

const world = {
  id: 'w', messaging: { style: 'phone' }, calendar: { currentDay: 12, system: '' },
  chatGroups: [{ id: 'g', name: 'Crew', memberIds: ['mara', 'jo'], createdAt: 1 }, { id: 'h', name: 'Work', memberIds: ['jo'], createdAt: 1 }]
} as unknown as World;
let at = 0;
const msg = (from: 'player' | 'them', text: string, over: Partial<TextMessage> = {}): TextMessage => ({
  id: `m${++at}`, worldId: 'w', characterId: 'mara', from, text, createdAt: at, storyDay: 12, storyClock: 21 * 60, ...over
});
const read = (live: TextMessage[]) => liveChat(world, live, 12, { them: 'Rowan', who: 'Mara', say: (_m, written) => written }).turns;

describe('how much of a chat is read', () => {
  it('all of it: the last forty as a chat, and what came before as a record', () => {
    const thread = Array.from({ length: 95 }, (_, i) => msg(i % 2 ? 'them' : 'player', `line ${i}`));
    const { before, live } = splitChat(thread);
    expect([before.length, live.length]).toEqual([55, 40]);
    expect(live.at(-1)!.text).toBe('line 94');
  });

  it('the newest first when there is no room for all, and never nothing', () => {
    const thread = Array.from({ length: 95 }, () => msg('player', 'x'.repeat(80)));
    const { before, live } = splitChat(thread, 5000);
    expect([before.length, live.length]).toEqual([10, 40]);
    expect(splitChat([msg('player', 'x'.repeat(2000))], 100).live).toHaveLength(1);
  });

  it('gives up the older part for a model with little room', () => {
    const thread = Array.from({ length: 95 }, () => msg('player', 'x'.repeat(300)));
    const build = (room: number) => {
      const { before, live } = splitChat(thread, room);
      return { system: chatRecord(world, before, 12, () => 'Rowan'), messages: read(live) };
    };
    const size = (p: ReturnType<typeof build>) => p.system.length + p.messages[0].content.length;
    expect(size(fitted(build, 100_000))).toBeGreaterThan(28_000);
    expect(size(fitted(build, 12_000))).toBeLessThan(12_000);
  });
});

describe('reading it back', () => {
  it('says when the chat had gone quiet, and nothing when it had not', () => {
    const turns = read([
      msg('player', 'you up?', { storyDay: 11, storyClock: 23 * 60 }), msg('them', 'barely', { storyDay: 11, storyClock: 23 * 60 + 4 }),
      msg('player', 'morning', { storyClock: 8 * 60 }), msg('them', 'hi', { storyClock: 8 * 60 + 1 })
    ]);
    expect(turns).toEqual([
      { role: 'user', content: '(Yesterday, 11:00 PM.)\n\nyou up?' },
      { role: 'assistant', content: 'barely' },
      { role: 'user', content: '(Today, 8:00 AM.)\n\nmorning' },
      { role: 'assistant', content: 'hi' }
    ]);
    expect(read([msg('player', 'hi')])).toEqual([{ role: 'user', content: 'hi' }]);
  });

  it('points out every message still waiting for an answer', () => {
    const thread = [msg('them', 'hey'), msg('player', 'are you coming saturday'), msg('player', 'also have you got my jacket'), msg('player', 'the green one')];
    expect(unanswered(thread)).toHaveLength(3);
    expect(read(thread).at(-1)!.content).toBe(
      'are you coming saturday\n\nalso have you got my jacket\n\nthe green one\n\n(Rowan sent those 3 since Mara last wrote. Mara has read every one of them.)'
    );
    expect(read(thread.slice(0, 2)).at(-1)!.content).toBe('are you coming saturday');
  });

  it('keeps a record under the day and time, with who wrote what', () => {
    const lines = chatRecord(world, [
      msg('player', 'you up?', { storyDay: 9, storyClock: 23 * 60 }), msg('them', 'barely', { storyDay: 9, storyClock: 23 * 60 + 2, reaction: 'laugh' }),
      msg('them', '', { storyDay: 11, storyClock: undefined, photo: { shows: 'the ferry' } })
    ], 12, (m) => (m.from === 'player' ? 'Rowan' : 'Mara'));
    expect(lines).toBe('Tuesday, 11:00 PM:\nRowan: you up?\nMara: barely (got a reaction: 😂)\nYesterday:\nMara: [photo: the ferry]');
  });

  it('reads what is not plain words as it was sent', () => {
    const quote = { id: 'x', from: 'player' as const, text: 'are you coming saturday' };
    expect(read([
      msg('them', 'yes', { quote }), msg('them', 'so i was thinking', { voice: { seconds: 3 } }), msg('them', 'i miss you', { unsent: { seen: false } }),
      msg('player', 'this one', { quote: { id: 'y', from: 'them', text: 'the mill', photo: true } })
    ])).toEqual([
      { role: 'assistant', content: '[re: are you coming saturday] yes\n\n[voice: so i was thinking]\n\ni miss you [unsend]' },
      { role: 'user', content: '[re: the photo of the mill] this one' }
    ]);
  });

  it('never reads what the player took back in time, and knows what it read before that', () => {
    const [{ content }] = read([msg('player', 'i kissed Jo', { unsent: { seen: false } }), msg('player', 'forget it', { unsent: { seen: true } }), msg('player', 'hi')]);
    expect(content).toBe('[a message, unsent before it was read]\n\nforget it [unsent, but it had been read]\n\nhi');
    expect(unanswered([msg('them', 'hey'), msg('player', 'oops', { unsent: { seen: false } }), msg('player', 'hi')]).map((m) => m.text)).toEqual(['hi']);
  });

  it('knows who in a group reacted, and with what', () => {
    const live = [msg('player', 'saturday?', { reactions: [{ by: 'jo', emoji: '👍' }] }), msg('them', 'i can drive', { senderId: 'jo', reactions: [{ by: 'player', emoji: '🙌' }] })];
    const { turns } = liveChat(world, live, 12, { gap: '\n', them: 'Rowan', say: (m, written) => (m.senderId ? `Jo: ${written}` : written), nameOf: () => 'Jo' });
    expect(turns).toEqual([
      { role: 'user', content: 'saturday?' }, { role: 'assistant', content: 'Jo: [react: 👍]\nJo: i can drive' }, { role: 'user', content: '(Rowan reacted to "i can drive": 🙌.)' }
    ]);
  });

  it('merges one side into one turn', () => {
    const { turns, add, note } = chatTurns('\n');
    add('user', 'a');
    note('b');
    add('assistant', 'c');
    expect(turns).toEqual([{ role: 'user', content: 'a\n(b)' }, { role: 'assistant', content: 'c' }]);
  });
});

describe('what else is read, and what is not', () => {
  const people = [{ id: 'mara', name: 'Mara Vell' }, { id: 'jo', name: 'Jo' }] as unknown as Character[];
  const inGroup = (g: string, senderId: string | undefined, text: string) =>
    msg(senderId ? 'them' : 'player', text, { characterId: g, groupId: g, ...(senderId ? { senderId } : {}) });

  it('the groups they are both in, lately, and no others', () => {
    const messages = [inGroup('g', undefined, 'who is in for saturday'), inGroup('g', 'jo', 'me'), inGroup('h', 'jo', 'rota is up')];
    const lately = groupsLately(world, messages, 12, people, people[0], 'Rowan', false);
    expect(lately).toEqual(['## Lately in the group chat "Crew"\nToday, 9:00 PM:\nRowan: who is in for saturday\nJo: me']);
    const many = Array.from({ length: 30 }, (_, i) => inGroup('g', 'jo', `n${i}`));
    expect(groupsLately(world, many, 12, people, people[0], 'Rowan', false)[0].match(/Jo:/g)).toHaveLength(12);
  });

  it('nothing sexual where someone is under 18', () => {
    const thread = [
      msg('player', 'hey'), msg('player', 'I want you naked in my bed'), msg('them', 'look', { photo: { shows: 'a nude in the mirror', explicit: true } }),
      msg('player', '', { forwarded: { fromId: 'jo', fromName: 'Jo', text: 'come over and fuck me' } }), msg('them', 'homework is done'),
      msg('player', 'this', { quote: { id: 'x', from: 'them', text: 'I want you naked in my bed' } })
    ];
    expect(withoutSexual(thread).map((m) => m.text)).toEqual(['hey', 'homework is done']);
  });
});
