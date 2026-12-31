import { describe, expect, it } from 'vitest';
import { filedSince } from '../checkpoints';
import { addMemories, recallMemories } from '../npcMemory';
import type { Character, Episode, NpcMemory, TextMessage, World } from '../types';
import { chatsLately } from './chatRead';
import { chatFilingPrompt, readChatFiling } from './messages';
import { DEFAULT_MEDIUM } from '../messaging';

const mara = { id: 'mara', name: 'Mara Vell', isPlayer: false, memories: [] } as unknown as Character;
const mem = (id: string, at: number, over: Partial<NpcMemory> = {}): NpcMemory =>
  ({ id, text: `memory ${id}`, salience: 1, episodeId: 'e2', createdAt: at, ...over });

describe('what the story keeps from a chat', () => {
  it('asks for a memory, plans as facts and a thread, and a graded move between them', () => {
    const p = chatFilingPrompt(mara, 'Jo', DEFAULT_MEDIUM);
    expect(p).toContain("Mara Vell's memory of it");
    expect(p).toContain('a plan with its time and place');
    expect(p).toContain('Only what both clearly said or agreed');
    expect(p).toContain('never the details, and never as a fact');
    expect(p).toContain('"bond":{"shift":0,"reason":""}');
  });

  it('files plans once, keeps intimate detail out, and grades the move within bounds', () => {
    const filed = readChatFiling({
      text: 'Mara agreed to meet Jo.',
      feeling: 'giddy',
      facts: ['Mara and Jo agreed to meet at the pier on Friday at 8.', 'The ferry runs at dawn only.', 'Jo sent Mara a nude photo.', 'They sexted for an hour.'],
      threads: ['Mara and Jo meet at the pier on Friday at 8.', 'Jo owes Mara a drink.'],
      bond: { shift: 5, reason: 'a date' }
    }, { facts: ['The ferry runs at dawn only.'], threads: [] });
    expect(filed.memory).toBe('Mara agreed to meet Jo.');
    expect(filed.facts).toEqual(['Mara and Jo agreed to meet at the pier on Friday at 8.']);
    expect(filed.threads).toHaveLength(1);
    expect(filed.threads[0]).not.toContain('pier');
    expect(filed.bond).toEqual({ shift: 2, reason: 'a date' });
  });

  it('files nothing from small talk, and no move for a shift of 0 or nonsense', () => {
    const filed = readChatFiling({ text: 'They chatted.', facts: [], threads: [], bond: { shift: 0 } }, { facts: [], threads: [] });
    expect(filed.facts).toEqual([]);
    expect(filed.threads).toEqual([]);
    expect(filed.bond).toBeNull();
    expect(readChatFiling({ facts: 'x', bond: { shift: 'lots' } }, { facts: [], threads: [] })).toMatchObject({ facts: [], bond: null, memory: '' });
  });

  it('marks the memory as from a chat', () => {
    const next = addMemories([], [{ text: 'Mara texted Jo about Friday.', via: 'text' }], { episodeId: 'e2', now: 5, makeId: () => 'm1' });
    expect(next[0].via).toBe('text');
  });
});

describe('the story remembers a chat', () => {
  it('keeps a chat since they last saw the player on their card', () => {
    const list = [mem('a', 1, { salience: 3 }), mem('b', 2, { salience: 3 }), mem('c', 3, { salience: 3 }), mem('t', 4, { via: 'text', text: 'zzz' })];
    expect(recallMemories(list, 'memory a b c', 3).map((m) => m.id)).toContain('t');
    const seen = [...list, mem('d', 5, { salience: 3 })];
    expect(recallMemories(seen, 'memory a b c d', 3).map((m) => m.id)).not.toContain('t');
  });

  it('tells the writer about chats this chapter or since someone was last seen, newest first, up to three', () => {
    const episode = { id: 'e2' } as Episode;
    const person = (id: string, memories: NpcMemory[]) => ({ id, name: id.toUpperCase(), isPlayer: false, memories }) as unknown as Character;
    const lines = chatsLately({
      episode, world: { ai: {} } as World,
      characters: [
        person('a', [mem('a1', 10, { via: 'text', text: 'A planned Friday by text.' })]),
        person('b', [mem('b1', 5, { via: 'text', episodeId: 'e1', text: 'B texted last chapter.' })]),
        person('c', [mem('c1', 3, { via: 'text', episodeId: 'e1', text: 'C texted long ago.' }), mem('c2', 4, { text: 'C saw them.' })]),
        person('d', [mem('d1', 1, { text: 'D in a scene.' })]),
        { ...person('p', [mem('p1', 20, { via: 'text' })]), isPlayer: true } as Character
      ]
    });
    expect(lines).toEqual(['- A: A planned Friday by text.', '- B: B texted last chapter.']);
  });

  it('and gives them the end of each chat word for word, with what is private left out of a story for everyone', () => {
    const texts = [
      ...Array.from({ length: 8 }, (_, i) => ({ id: `a${i}`, characterId: 'a', from: i % 2 ? 'them' : 'player', text: `line ${i}`, createdAt: 10 + i, storyDay: 4, storyClock: 600 + i })),
      { id: 'g1', characterId: 'g', groupId: 'g', senderId: 'b', from: 'them', text: 'who is driving', createdAt: 30, storyDay: 5, storyClock: 540 },
      { id: 'b1', characterId: 'b', from: 'them', text: 'send me a nude', createdAt: 5, storyDay: 5, storyClock: 540 }
    ] as unknown as TextMessage[];
    const person = (id: string, memories: NpcMemory[] = []) => ({ id, name: id.toUpperCase(), isPlayer: id === 'p', memories }) as unknown as Character;
    const tell = (mature: boolean) => chatsLately({
      episode: { id: 'e2', storyDay: 5 } as Episode, texts,
      world: { ai: { mature }, calendar: { currentDay: 5, system: '' }, chatGroups: [{ id: 'g', name: 'Crew', memberIds: ['a', 'b'], createdAt: 1 }] } as unknown as World,
      characters: [person('p'), person('a', [mem('m', 17, { via: 'text', text: 'A planned Friday by text.' })]), person('b')]
    });
    expect(tell(false)).toEqual([
      '- The group "Crew" (A, B):\nToday, morning:\nB: who is driving',
      '- A: A planned Friday by text.\nYesterday, morning:\nP: line 2\nA: line 3\nP: line 4\nA: line 5\nP: line 6\nA: line 7',
      '- B:\nToday, morning:\nB: (something private)'
    ]);
    expect(tell(true).at(-1)).toContain('send me a nude');
  });

  it('tells the writer the player has been on the phone in company', async () => {
    const { storySheet } = await import('./prompts');
    const ctx = {
      episode: { id: 'e2', castIds: ['you'], phoneUse: ['Lena'], plotTargets: [], directions: [] },
      characters: [{ id: 'you', name: 'Rowan', isPlayer: true, memories: [] }],
      world: { ai: {} }, season: {}
    } as unknown as Parameters<typeof storySheet>[0];
    expect(storySheet(ctx)).toContain('Rowan has been texting Lena during this scene');
  });

  it('keeps what a chat filed when story turns are taken back', () => {
    expect(filedSince({ source: 'auto', createdAt: 10 }, 5)).toBe(true);
    expect(filedSince({ source: 'auto', createdAt: 10, fromChat: ['m1'] }, 5)).toBe(false);
  });
});
