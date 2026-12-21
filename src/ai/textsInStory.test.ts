import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, Episode, TextMessage, World } from '../types';
import { DEFAULT_AI } from '../worldOps';

/** Just enough of the Dexie tables for what texts do in the story. */
const fake = vi.hoisted(() => {
  type Row = Record<string, unknown> & { id: string };
  const clone = <T>(v: T): T => (v === undefined ? v : structuredClone(v));
  class Table {
    rows = new Map<string, Row>();
    async get(id: string) { return clone(this.rows.get(id)); }
    async add(row: Row) { this.rows.set(row.id, clone(row)); return row.id; }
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
  const names = ['worlds', 'seasons', 'characters', 'locations', 'threads', 'episodes', 'turns', 'calendarEvents', 'messages', 'continuity', 'messagePhotos'] as const;
  const tables = Object.fromEntries(names.map((n) => [n, new Table()])) as Record<typeof names[number], Table>;
  return { db: tables, tables, reset: () => { for (const t of Object.values(tables)) t.rows.clear(); } };
});

vi.mock('../db', () => ({ db: fake.db, uid: () => crypto.randomUUID() }));

import { answerInvite, forwardMessage, goToInvite, settleInvites } from './messages';

const world = {
  id: 'w', title: 'Harbour', ai: { ...DEFAULT_AI }, activeSeasonId: 's',
  calendar: { currentDay: 12, system: '', episodeAdvanceDays: 3 }
} as unknown as World;
const person = (id: string, name: string, over: Partial<Character> = {}) => ({
  id, worldId: 'w', name, isPlayer: false, memories: [], relationships: [],
  state: { goal: '', emotion: '', location: '', condition: '' }, ...over
}) as unknown as Character;
const episode = {
  id: 'e1', worldId: 'w', seasonId: 's', number: 4, title: '', location: 'Long Room', locationId: null,
  castIds: ['p'], guests: [], storyDay: 12, status: 'active', directions: [], createdAt: 1, updatedAt: 1
} as unknown as Episode;
const invite = (status: 'open' | 'yes', day = 14): TextMessage => ({
  id: 'm1', worldId: 'w', characterId: 'lena', from: 'them', text: 'come out friday', createdAt: 1, storyDay: 12,
  invite: { what: 'Drinks', where: 'The Rusty Hook', when: 'Friday 8pm', day, status }
});

const card = async () => (await fake.db.messages.get('m1')) as unknown as TextMessage;

beforeEach(async () => {
  fake.reset();
  await fake.db.worlds.add(world as never);
  await fake.db.seasons.add({ id: 's', worldId: 'w', number: 1 } as never);
  await fake.db.episodes.add(episode as never);
  await fake.db.characters.add(person('p', 'Rowan', { isPlayer: true, relationships: [{ targetId: 'lena', kind: 'friend', note: '', score: 2 }] } as never) as never);
  await fake.db.characters.add(person('lena', 'Lena', { relationships: [{ targetId: 'p', kind: 'friend', note: '', score: 2 }] } as never) as never);
});

describe('a plan made by text', () => {
  it('yes puts it on the calendar for both of them, opens a thread, and marks the card', async () => {
    await fake.db.messages.add(invite('open') as never);
    await answerInvite(world, 'm1', true);
    const [event] = await fake.db.calendarEvents.where('worldId').equals('w').toArray();
    expect(event).toMatchObject({ storyDay: 14, kind: 'personal', promptPolicy: 'hard', characterIds: ['lena', 'p'] });
    const [thread] = await fake.db.threads.where('worldId').equals('w').toArray();
    expect(thread).toMatchObject({ fromChat: ['m1'], status: 'open' });
    expect(String(thread.text)).toContain('The Rusty Hook');
    expect((await card()).invite).toMatchObject({ status: 'yes', eventId: event.id });
  });

  it("can't only answers, and a card already answered is left alone", async () => {
    await fake.db.messages.add(invite('open') as never);
    await answerInvite(world, 'm1', false);
    await answerInvite(world, 'm1', true);
    expect((await card()).invite).toMatchObject({ status: 'no' });
    expect(await fake.db.calendarEvents.where('worldId').equals('w').count()).toBe(0);
  });

  it('a yes whose day has passed stands them up: missed, remembered, and the tie steps down', async () => {
    await fake.db.messages.add(invite('open', 10) as never);
    await answerInvite(world, 'm1', true);
    expect(await settleInvites('w')).toBe(1);
    expect((await card()).invite?.status).toBe('missed');
    const [event] = await fake.db.calendarEvents.where('worldId').equals('w').toArray();
    expect(event.status).toBe('missed');
    const lena = (await fake.db.characters.get('lena')) as unknown as Character;
    expect(lena.memories!.at(-1)).toMatchObject({ via: 'text', feeling: 'stood up' });
    expect(lena.memories!.at(-1)?.text).toContain('never showed up');
    expect(await settleInvites('w')).toBe(0);
  });

  it('go now opens the next chapter that day, there, with the two of them', async () => {
    await fake.db.messages.add(invite('yes') as never);
    let asked = -1;
    const next = await goToInvite(world, 'm1', async (day) => {
      asked = day;
      const row = { ...episode, id: 'e2', number: 5, storyDay: day, status: 'active', directions: [] };
      await fake.db.episodes.update('e1', { status: 'ended' });
      await fake.db.episodes.add(row as never);
      return row as unknown as Episode;
    });
    expect(asked).toBe(14);
    expect(next).toMatchObject({ castIds: ['p', 'lena'], location: 'The Rusty Hook' });
    expect(next?.directions?.at(-1)?.text).toContain('Lena');
    expect((await card()).invite?.status).toBe('played');
  });
});

describe('passing a message on', () => {
  beforeEach(async () => {
    await fake.db.characters.add(person('ada', 'Ada', { age: '31', mustNotKnow: 'Lena is leaving the harbour for good.' } as never) as never);
    await fake.db.characters.update('lena', { age: '29' });
    await fake.db.characters.update('p', { age: '30' });
    await fake.db.messages.add({ id: 'l1', worldId: 'w', characterId: 'lena', from: 'them', text: "I'm leaving the harbour for good next week", createdAt: 1 } as never);
  });

  it('goes to them as a card, and now they know: a fact naming who wrote it, and the wall comes down', async () => {
    const id = await forwardMessage(world, 'l1', 'ada');
    const sent = (await fake.db.messages.get(id)) as unknown as TextMessage;
    expect(sent).toMatchObject({ characterId: 'ada', from: 'player', text: '', forwarded: { fromId: 'lena', fromName: 'Lena' } });
    const [fact] = await fake.db.continuity.where('worldId').equals('w').toArray();
    expect(fact).toMatchObject({ fromChat: [id] });
    expect(String(fact.text)).toMatch(/^Ada now knows: Lena sent Rowan ".*harbour/);
    expect(String(fact.text)).toContain('Lena may find out');
    expect(((await fake.db.characters.get('ada')) as unknown as Character).mustNotKnow).toBe('');
  });

  it('will not pass on what was only for the player, or show someone in the room', async () => {
    await fake.db.messages.add({ id: 'l2', worldId: 'w', characterId: 'lena', from: 'them', text: '', createdAt: 2, photo: { shows: 'Lena on the bed', explicit: true } } as never);
    await expect(forwardMessage(world, 'l2', 'ada')).rejects.toThrow('between the two of you');
    await fake.db.episodes.update('e1', { castIds: ['p', 'ada'] });
    await fake.db.turns.add({ id: 't1', episodeId: 'e1' } as never);
    await expect(forwardMessage(world, 'l1', 'ada')).rejects.toThrow('right here');
  });
});
