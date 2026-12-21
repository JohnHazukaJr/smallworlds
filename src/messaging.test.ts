import { describe, expect, it } from 'vitest';
import { DEPARTED_LOCATION } from './ai/characterWeight';
import { buildMessagePrompt, safeReply, type MessageScene } from './ai/messages';
import { DEFAULT_MEDIUM, memoryDue, messageContacts, normalizeMedium, replyBubbles, threadWith } from './messaging';
import type { Character, ContinuityFact, Episode, Season, TextMessage, World } from './types';

const person = (over: Partial<Character>): Character => ({
  id: 'x', worldId: 'w', name: 'X', isPlayer: false, role: '', summary: '', backstory: '', traits: '', desires: '',
  fears: '', flaws: '', secrets: '', mustNotKnow: '', speechStyle: '', hue: 200,
  state: { goal: '', emotion: '', location: 'The Mill', condition: '' },
  relationships: [], memories: [],
  ...over
} as unknown as Character);

const rowan = person({ id: 'you', name: 'Rowan', isPlayer: true, relationships: [{ targetId: 'mara', kind: 'friend', note: '' }] as Character['relationships'] });
const mara = person({ id: 'mara', name: 'Mara Vell', speechStyle: 'clipped, dry', mustNotKnow: 'Rowan forged the harbour ledger himself.' });
const ada = person({ id: 'ada', name: 'Ada', relationships: [{ targetId: 'you', kind: 'rival', note: '' }] as Character['relationships'] });
const stranger = person({ id: 'st', name: 'The Stranger' });
const gone = person({ id: 'gone', name: 'Old Tom', relationships: [{ targetId: 'you', kind: 'uncle', note: '' }] as Character['relationships'], state: { goal: '', emotion: '', location: DEPARTED_LOCATION, condition: '' } as Character['state'] });

const msg = (from: TextMessage['from'], text: string, at: number, over: Partial<TextMessage> = {}): TextMessage => ({
  id: `${from}-${at}`, worldId: 'w', characterId: 'mara', from, text, createdAt: at, ...over
});

describe('who the player can write to', () => {
  it('is anyone sharing a tie either way, still in the story', () => {
    expect(messageContacts([rowan, mara, ada, stranger, gone]).map((c) => c.id)).toEqual(['mara', 'ada']);
  });

  it('is nobody without a player character', () => {
    expect(messageContacts([mara, ada])).toEqual([]);
  });
});

describe('a reply as messages', () => {
  it('splits on blank lines and drops name tags and wrapping quotes', () => {
    expect(replyBubbles('Mara: "you up?"\n\nthe mill flooded again', 'phone', 'Mara Vell')).toEqual(['you up?', 'the mill flooded again']);
  });

  it('keeps a letter whole', () => {
    expect(replyBubbles('Dear Rowan,\n\nThe river is high.\n\nYours, M.', 'letter', 'Mara')).toEqual(['Dear Rowan,\n\nThe river is high.\n\nYours, M.']);
  });

  it('sends at most four messages', () => {
    expect(replyBubbles('a\n\nb\n\nc\n\nd\n\ne\n\nf', 'phone', 'Mara')).toEqual(['a', 'b', 'c', 'd\ne\nf']);
  });
});

describe('the light memory', () => {
  it('is due once both sides have said two things since the last one', () => {
    const thread = [msg('player', 'hi', 1), msg('them', 'hey', 2), msg('player', 'busy?', 3)];
    expect(memoryDue(thread)).toBe(false);
    expect(memoryDue([...thread, msg('them', 'always', 4)])).toBe(true);
    expect(memoryDue([...thread, msg('them', 'always', 4)].map((m) => ({ ...m, remembered: true })))).toBe(false);
  });

  it('reads one thread in order', () => {
    const all = [msg('them', 'b', 2), msg('player', 'a', 1), { ...msg('player', 'other', 0), characterId: 'ada' }];
    expect(threadWith(all, 'mara').map((m) => m.text)).toEqual(['a', 'b']);
  });
});

describe('the medium', () => {
  it('falls back to a phone', () => {
    expect(normalizeMedium(null)).toEqual(DEFAULT_MEDIUM);
    expect(normalizeMedium({ style: 'carrier pigeon' }).style).toBe('phone');
  });

  it('keeps a fitting one', () => {
    const m = normalizeMedium({ name: 'Letters', verb: 'write to', style: 'Letter', note: '' });
    expect(m).toMatchObject({ name: 'Letters', verb: 'write to', style: 'letter' });
    expect(m.note).toMatch(/letter/i);
  });
});

describe('what the character knows', () => {
  const world = {
    id: 'w', title: 'Harbour', line: 'A drowned harbour town.', bible: '## Setting\nA harbour town that floods every spring.\n\n## How the world works\nThe tide-court rules on every debt.',
    activeSeasonId: 's2', calendar: { currentDay: 40 },
    ai: { mature: false, contentNotes: '', narratorRules: ['Nobody swims the harbour and lives.'], customInstructions: '', pov: 'second' }
  } as unknown as World;
  const s1 = { id: 's1', number: 1, bible: { recap: 'Rowan came home and the mill burned.' } } as unknown as Season;
  const s2 = { id: 's2', number: 2, premise: '', bible: { recap: '', carriedBeats: [], offscreenChanges: '' } } as unknown as Season;
  const ch = (n: number, recap: string, status: Episode['status'] = 'ended') => ({
    id: `e${n}`, number: n, title: '', status, castIds: ['you', 'mara'], wrap: recap ? { recap, beats: [] } : undefined,
    storyDay: 40, guests: []
  } as unknown as Episode);
  const scene: MessageScene = {
    world, season: s2, pastSeasons: [s1], chapters: [ch(1, 'Mara took the ferry contract.'), ch(2, '', 'active')],
    episode: ch(2, '', 'active'), characters: [rowan, mara, ada],
    continuity: [{ id: 'f1', text: 'The ferry runs at dawn only.', pinned: true, createdAt: 1 } as unknown as ContinuityFact],
    threads: [], calendarEvents: [],
    sceneTail: [{ id: 't1', role: 'user', text: 'I pocket the ledger.', createdAt: 1 } as unknown as MessageScene['sceneTail'][number]]
  };

  it('has their voice, the story so far and the world rules', () => {
    const { system, messages } = buildMessagePrompt(scene, mara, [msg('player', 'you up?', 1)], DEFAULT_MEDIUM);
    expect(system).toContain('Season 1: Rowan came home and the mill burned.');
    expect(system).toContain('Chapter 1: Mara took the ferry contract.');
    expect(system).toContain('The ferry runs at dawn only.');
    expect(system).toContain('Nobody swims the harbour and lives.');
    expect(system).toContain('The tide-court rules on every debt.');
    expect(system).toContain('[Rowan]: I pocket the ledger.');
    expect(system).toContain('clipped, dry');
    expect(system).toContain('quiet message across the room');
    expect(system).toMatch(/does not move the story/);
    expect(messages).toEqual([{ role: 'user', content: 'you up?' }]);
  });

  it('never tells them what they must not know', () => {
    const { system } = buildMessagePrompt(scene, mara, [msg('player', 'hi', 1)], DEFAULT_MEDIUM);
    expect(system).not.toContain('forged the harbour ledger');
  });

  it('reads the thread as a chat, theirs merged', () => {
    const thread = [msg('player', 'hi', 1), msg('them', 'hey', 2), msg('them', 'what', 3)];
    const { messages } = buildMessagePrompt(scene, mara, thread, DEFAULT_MEDIUM);
    expect(messages).toEqual([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hey\n\nwhat' },
      { role: 'user', content: '(Rowan waits for a reply.)' }
    ]);
  });

  it('takes a leaked secret out of a reply and keeps the rest', () => {
    const reply = 'Ferry was late again.\n\nI know you forged the harbour ledger yourself, Rowan. Anyway, dinner?';
    const safe = safeReply(reply, mara);
    expect(safe).toContain('Ferry was late again.');
    expect(safe).toContain('Anyway, dinner?');
    expect(safe).not.toMatch(/forged/);
  });
});
