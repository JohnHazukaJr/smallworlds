import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./db', async () => (await import('./test/fakeDb')).fakeDbModule());
vi.mock('./ai/client', async (original) => ({ ...(await original<object>()), ...(await import('./test/storyRig')).writer }));
vi.mock('./ai/models', async (original) => ({ ...(await original<object>()), ...(await import('./test/storyRig')).models }));
vi.mock('./ai/utilityCall', async (original) => ({ ...(await original<object>()), ...(await import('./test/storyRig')).helper }));

import { rewindTo, waitForPostTurn } from './ai/engine';
import { answerInvite, fileChat, maybeTextFirst } from './ai/messages';
import { deleteMessages } from './chatMemory';
import { saveCheckpoint } from './checkpoints';
import { settleInvites } from './storyTime';
import { tables } from './test/fakeDb';
import { model, openStory, theWorld } from './test/storyRig';
import type { Character, TextMessage } from './types';

const text = (id: string, from: 'player' | 'them', said: string, over: Partial<TextMessage> = {}) =>
  tables.messages.add({ id, worldId: 'w', characterId: 'ada', from, text: said, createdAt: Number(id.slice(1)) * 10, storyDay: 12, read: true, ...over } as never);
const ada = async () => (await tables.characters.get('ada')) as unknown as Character;
const tie = async () => (await ada()).relationships.find((r) => r.targetId === 'p')!;
const said = async () => ((await tables.messages.toArray()) as unknown as TextMessage[]).map((m) => m.id);

beforeEach(async () => {
  await openStory();
  await tables.characters.update('ada', { relationships: [{ targetId: 'p', kind: 'friend', note: 'since school', track: true, score: 50 }], inPhone: true } as never);
  model.rest = {
    text: 'Ada and Rowan agreed to meet at the pier on Friday.', feeling: 'giddy', facts: ['Ada and Rowan meet at the pier on Friday at eight.'],
    threads: ['Rowan owes Ada a drink.'], bond: { shift: 1, reason: 'she said yes at once' }
  };
});

describe('deleting a text', () => {
  beforeEach(async () => {
    await text('m1', 'player', 'pier friday at 8?');
    await text('m2', 'them', 'yes');
    await text('m3', 'player', 'good');
  });

  it('takes back what the story has from that chat, and files the rest again', async () => {
    expect(await fileChat(await theWorld(), 'ada')).toBe(true);
    expect((await ada()).memories).toMatchObject([{ via: 'text', fromChat: ['m1', 'm2', 'm3'], salience: 2 }]);
    expect((await tie()).score).toBeGreaterThan(50);
    expect((await tie()).note).toContain('she said yes at once');
    await saveCheckpoint('w', 'e', 40, {});

    await deleteMessages(['m1']);
    expect(await said()).toEqual(['m2', 'm3']);
    expect((await ada()).memories).toEqual([]);
    expect(await tie()).toMatchObject({ score: 50, note: 'since school' });
    expect(await tables.continuity.count()).toBe(0);
    expect(await tables.threads.count()).toBe(0);
    // What is left has not been filed any more: the next time it is, without the one that is gone.
    expect(((await tables.messages.toArray()) as unknown as TextMessage[]).every((m) => !m.remembered && !m.filed)).toBe(true);

    // A rewind does not bring it back either.
    await tables.turns.bulkAdd([
      { id: 't1', episodeId: 'e', worldId: 'w', role: 'narrator', text: 'Rain.', createdAt: 5 },
      { id: 't2', episodeId: 'e', worldId: 'w', role: 'narrator', text: 'More rain.', createdAt: 50 }
    ] as never);
    await rewindTo((await tables.turns.get('t1')) as never);
    await waitForPostTurn();
    expect((await ada()).memories).toEqual([]);
  });

  it('while the chat is being read files nothing of it, until the next time', async () => {
    const answer = model.rest as Record<string, unknown>;
    model.rest = async () => { await deleteMessages(['m1']); return answer; };
    expect(await fileChat(await theWorld(), 'ada')).toBe(false);
    expect((await ada()).memories ?? []).toEqual([]);
    expect(await tables.continuity.count()).toBe(0);
    expect(((await tables.messages.toArray()) as unknown as TextMessage[]).some((m) => m.remembered)).toBe(false);
  });

  it('finds the memory of a chat filed before memories said where they came from', async () => {
    for (const id of ['m1', 'm2', 'm3']) await tables.messages.update(id, { remembered: true });
    await text('m9', 'player', 'later on', { remembered: true });
    const memory = (id: string, at: number, over = {}) => ({ id, text: `memory ${id}`, salience: 1, episodeId: 'e', createdAt: at, ...over });
    await tables.characters.update('ada', { memories: [memory('scene', 32), memory('chat', 35, { via: 'text' }), memory('later', 95, { via: 'text' })] } as never);
    await deleteMessages(['m2']);
    expect((await ada()).memories!.map((m) => m.id)).toEqual(['scene', 'later']);
    expect((await tables.messages.get('m9'))!.remembered).toBe(true);
    expect((await tables.messages.get('m1'))!.remembered).toBeUndefined();
  });

  it('is no longer quoted by the message that answered it', async () => {
    await text('m4', 'them', 'yes, that', { quote: { id: 'm1', from: 'player', text: 'pier friday at 8?' } });
    await deleteMessages(['m1']);
    expect((await tables.messages.get('m4'))!.quote).toBeUndefined();
  });
});

describe('deleting a plan', () => {
  const invite = { what: 'Drinks', where: 'The pier', when: 'Friday 8pm', day: 14, status: 'open' as const };

  it('takes it off the calendar', async () => {
    await text('m1', 'them', 'friday?', { invite });
    await answerInvite(await theWorld(), 'm1', true);
    expect(await tables.calendarEvents.count()).toBe(1);
    await deleteMessages(['m1']);
    expect(await tables.calendarEvents.count()).toBe(0);
    expect(await tables.threads.count()).toBe(0);
  });

  it('and nobody was stood up any more', async () => {
    await text('m1', 'them', 'friday?', { invite });
    await answerInvite(await theWorld(), 'm1', true);
    await tables.turns.bulkAdd([
      { id: 't1', episodeId: 'e', worldId: 'w', role: 'narrator', text: 'Rain.', createdAt: 1, at: { day: 14 } },
      { id: 't2', episodeId: 'e', worldId: 'w', role: 'narrator', text: 'Morning.', createdAt: 2, at: { day: 15 } }
    ] as never);
    await tables.episodes.update('e', { storyDayEnd: 15 });
    expect(await settleInvites('w')).toBe(1);
    expect((await tie()).score).toBeLessThan(50);
    await deleteMessages(['m1']);
    expect((await ada()).memories).toEqual([]);
    expect(await tie()).toMatchObject({ score: 50, note: 'since school' });
  });
});

describe('a memory of a chat', () => {
  it('is kept by somebody who remembers as much as anyone can', async () => {
    const full = Array.from({ length: 40 }, (_, i) => ({ id: `old${i}`, text: `Something number ${i} happened on the quay ${i}.`, salience: 1, episodeId: 'e', createdAt: i }));
    await tables.characters.update('ada', { memories: full } as never);
    await text('m1', 'player', 'pier friday at 8?');
    await text('m2', 'them', 'yes');
    await text('m3', 'player', 'good');
    await fileChat(await theWorld(), 'ada');
    expect((await ada()).memories!.some((m) => m.via === 'text')).toBe(true);
    expect((await ada()).memories).toHaveLength(40);
  });

  it('of being left on read goes with the message that was', async () => {
    await text('m1', 'player', 'hi');
    await text('m2', 'them', 'are you coming tomorrow?', { storyDay: 9 });
    model.page = 'hello??';
    expect(await maybeTextFirst('w')).toBe(true);
    expect((await ada()).memories).toMatchObject([{ feeling: 'ignored', fromChat: ['m2'] }]);
    await deleteMessages(['m2']);
    expect((await ada()).memories).toEqual([]);
  });
});
