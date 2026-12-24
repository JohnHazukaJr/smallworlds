import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, TextMessage, World } from '../types';
import { DEFAULT_AI } from '../worldOps';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());

/** Stands in for the writing model: what it says next, how long it takes, and what it was asked. */
const model = vi.hoisted(() => ({
  says: [] as string[], to: {} as Record<string, string>, takes: 3000, asked: [] as string[], stopped: 0, filed: 0
}));
vi.mock('../ai/client', async (original) => ({
  ...(await original<typeof import('../ai/client')>()),
  streamChat: async (req: { messages: { content: string }[]; signal: AbortSignal; onDelta?: (t: string) => void }) => {
    model.asked.push(req.messages.map((m) => m.content).join('\n'));
    const last = req.messages.at(-1)!.content;
    const text = Object.entries(model.to).find(([words]) => last.includes(words))?.[1] ?? model.says.shift() ?? 'ok';
    req.signal.addEventListener('abort', () => { model.stopped++; }, { once: true });
    const wait = (ms: number) => new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, ms);
      req.signal.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
    });
    await wait(model.takes / 3);
    if (text === 'FAIL') throw new Error('no model');
    req.onDelta?.(text);
    await wait((model.takes * 2) / 3);
    return { text };
  }
}));
vi.mock('../ai/models', async (original) => ({
  ...(await original<typeof import('../ai/models')>()),
  proseModelFor: () => ({ provider: { id: 'or', label: 'OR', kind: 'openai', baseUrl: '', apiKey: 'k' }, model: 'test/writer' })
}));
vi.mock('../ai/utilityCall', async (original) => ({
  ...(await original<typeof import('../ai/utilityCall')>()),
  utilityCall: async () => { model.filed++; return { text: 'They made a plan.', feeling: 'glad' }; }
}));

import { sendMessage } from '../ai/messages';
import { sendToGroup } from '../ai/groupChat';
import { sameDice } from '../test/dice';
import { resetFakeDb, tables } from '../test/fakeDb';
import { useSettings } from './settings';
import { answer, hurry, lookAt, phoneLives, say, setDraft, stopAnswer, takeBack, useTextDesk } from './textDesk';

const world = {
  id: 'w', title: 'Harbour', line: 'A harbour town.', bible: '', ai: { ...DEFAULT_AI }, activeSeasonId: 's',
  messaging: { name: 'Messages', verb: 'text', style: 'phone', note: '' }, calendar: { currentDay: 12, system: '' },
  chatGroups: [{ id: 'g', name: 'Crew', memberIds: ['mara', 'jo'], createdAt: 1 }]
} as unknown as World;
const person = (id: string, name: string, over: Partial<Character> = {}) => ({
  id, worldId: 'w', name, isPlayer: false, age: '30', role: '', summary: '', backstory: '', traits: '', desires: '', fears: '', flaws: '',
  secrets: '', mustNotKnow: '', speechStyle: '', textVoice: 'Plain.', memories: [], relationships: [{ targetId: 'p', kind: 'friend', note: '' }], hue: 1,
  state: { goal: '', emotion: '', location: '', condition: '' }, ...over
}) as unknown as Character;

const all = () => ([...tables.messages.rows.values()] as unknown as TextMessage[]).sort((a, b) => a.createdAt - b.createdAt);
const inChat = (id: string) => all().filter((m) => m.characterId === id);
/** What the player can see of a chat. */
const shown = (id: string) => inChat(id).filter((m) => !useTextDesk.getState().unshown.has(m.id)).map((m) => m.text);
const coming = (id: string) => useTextDesk.getState().chats[id];
const text = (id: string, words: string) => say(world, id, () => sendMessage(world, id, words));
const forward = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** Until nothing is on its way in a chat, watching it: gives how long each new message took to come. */
const watch = async (id: string) => {
  const came: number[] = [];
  let seen = shown(id).length;
  for (let t = 0; coming(id) && t < 90_000; t += 50) {
    await forward(50);
    for (; seen < shown(id).length; seen++) came.push(t);
  }
  return came;
};

/** Every test is on another day, so nobody is still holding their phone from the one before. */
let day = 1;
beforeEach(async () => {
  vi.useFakeTimers({ now: ++day * 86_400_000 });
  vi.spyOn(Math, 'random').mockImplementation(sameDice(day));
  resetFakeDb();
  Object.assign(model, { says: [], to: {}, takes: 3000, asked: [], stopped: 0, filed: 0 });
  useTextDesk.setState({ chats: {}, unshown: new Set(), fleeting: new Set(), errors: {}, drafts: {}, replying: {} });
  useSettings.setState({ messagesFirst: false });
  await tables.worlds.add(world as never);
  await tables.seasons.add({ id: 's', worldId: 'w', number: 1 } as never);
  await tables.episodes.add({
    id: 'e', worldId: 'w', seasonId: 's', number: 1, status: 'active', castIds: ['p'], guests: [], storyDay: 12, clock: 23 * 60 + 30, createdAt: 1, updatedAt: 1
  } as never);
  await tables.turns.add({ id: 't', episodeId: 'e', worldId: 'w', role: 'narrator', text: 'Rain.', createdAt: 2, seenBy: ['p'], at: { day: 12, clock: 1410 } } as never);
  for (const c of [person('p', 'Rowan', { isPlayer: true, relationships: [] }), person('mara', 'Mara'), person('jo', 'Jo'), person('lena', 'Lena')]) {
    await tables.characters.add(c as never);
    // They have written before, so an answer can wait.
    if (c.id !== 'p') await tables.messages.add({ id: `old-${c.id}`, worldId: 'w', characterId: c.id, from: 'them', text: 'hey', createdAt: 5, storyDay: 11, read: true } as never);
  }
});
afterEach(async () => {
  for (const id of ['mara', 'jo', 'lena', 'g']) await stopAnswer(id);
  lookAt('w', null);
  vi.useRealTimers();
});

describe('an answer on its way', () => {
  it('several messages in a row get one answer, which comes in one message at a time', async () => {
    model.says = ['yes\n\nand bring the green jacket\n\nplease'];
    await text('mara', 'are you coming saturday');
    await forward(700);
    await text('mara', 'also have you got my jacket');
    setDraft('mara', 'the gre');
    await forward(2200);
    expect(model.asked).toHaveLength(0);
    setDraft('mara', '');
    await text('mara', 'the green one');
    const came = await watch('mara');
    expect(model.asked).toHaveLength(1);
    expect(model.asked[0]).toContain('Rowan sent those 3');
    expect(shown('mara')).toEqual(['hey', 'are you coming saturday', 'also have you got my jacket', 'the green one', 'yes', 'and bring the green jacket', 'please']);
    expect(came).toHaveLength(3);
    expect(new Set(came).size).toBe(3);
    expect(useTextDesk.getState().unshown.size).toBe(0);
  });

  it('one more message while they write, and they start over with both', async () => {
    model.says = ['to the first', 'to both'];
    await text('mara', 'first');
    await forward(3000);
    expect(model.asked).toHaveLength(1);
    await text('mara', 'second');
    await watch('mara');
    expect(model.stopped).toBe(1);
    expect(shown('mara').slice(1)).toEqual(['first', 'second', 'to both']);
  });

  it('what they had not sent yet when the player writes, they never send', async () => {
    model.says = ['one\n\ntwo two two two two two two two two\n\nthree three three three three three', 'new answer'];
    await text('mara', 'hello');
    while (shown('mara').length < 3) await forward(50);
    await text('mara', 'wait');
    expect(inChat('mara').map((m) => m.text)).toEqual(['hey', 'hello', 'one', 'wait']);
    await watch('mara');
    expect(shown('mara').slice(1)).toEqual(['hello', 'one', 'wait', 'new answer']);
  });

  it('stopped, nothing more comes in, and it can be asked for again', async () => {
    model.says = ['one\n\nand two', 'three'];
    await text('mara', 'hello');
    while (shown('mara').length < 3) await forward(50);
    await stopAnswer('mara');
    await forward(30_000);
    expect(inChat('mara').map((m) => m.text)).toEqual(['hey', 'hello', 'one']);
    expect(coming('mara')).toBeUndefined();
    answer(world, 'mara', { late: true });
    await watch('mara');
    expect(shown('mara').at(-1)).toBe('three');
  });

  it('two people at once, and a group', async () => {
    model.to = { 'hi mara': 'from mara', 'hi jo': 'from jo', anyone: 'Mara: here\nJo: also here' };
    await text('mara', 'hi mara');
    await text('jo', 'hi jo');
    await say(world, 'g', () => sendToGroup(world, 'g', 'anyone'));
    expect(Object.keys(useTextDesk.getState().chats).sort()).toEqual(['g', 'jo', 'mara']);
    for (const id of ['mara', 'jo', 'g']) await watch(id);
    const said = all().filter((m) => m.from === 'them' && m.text !== 'hey').map((m) => m.text).sort();
    expect(said).toEqual(['also here', 'from jo', 'from mara', 'here']);
  });

  it('is seen before the dots, and only once they are known to be writing', async () => {
    model.takes = 30_000;
    await text('mara', 'hi');
    await forward(9_000);
    expect(coming('mara')).toEqual({ seen: false, typing: [] });
    await forward(9_000);
    expect(coming('mara').seen).toBe(true);
    // The dots come and go while they think.
    const dots = new Set<boolean>();
    for (let t = 0; t < 14_000; t += 100) {
      await forward(100);
      dots.add(coming('mara')?.typing.length > 0);
    }
    expect([...dots].sort()).toEqual([false, true]);
  });

  it('a tap brings it all in as soon as it is there', async () => {
    model.says = ['a long one that takes a while to type out in full, as anyone can see\n\nand another one of them right behind it, just as long'];
    await text('mara', 'hi');
    hurry('mara');
    await forward(3_300);
    expect(shown('mara')).toHaveLength(4);
  });

  it('never takes the same time twice', async () => {
    const took: number[] = [];
    for (let i = 0; i < 8; i++) {
      model.says = ['same words\n\nevery time'];
      await text('mara', 'hi');
      const [first, second] = await watch('mara');
      took.push(second - first);
    }
    expect(new Set(took).size).toBeGreaterThan(5);
  });

  it('goes into the story once it is in, when nobody is looking at the chat', async () => {
    lookAt('w', 'mara');
    model.says = ['yes', 'see you'];
    await text('mara', 'saturday?');
    await watch('mara');
    expect(model.filed).toBe(0);
    await text('mara', 'at 8');
    lookAt('w', null);
    expect(model.filed).toBe(0);
    await watch('mara');
    await forward(100);
    expect(model.filed).toBe(1);
  });

  it('says what went wrong in its own chat, until the player writes again', async () => {
    model.says = ['FAIL'];
    await text('mara', 'hi');
    await watch('mara');
    expect(String(useTextDesk.getState().errors.mara)).toContain('no model');
    model.says = ['there'];
    await text('mara', 'hello?');
    expect(useTextDesk.getState().errors.mara).toBeUndefined();
    await watch('mara');
    expect(shown('mara').at(-1)).toBe('there');
  });
});

describe('taking a message back', () => {
  const lastOf = (id: string) => inChat(id).filter((m) => m.from === 'player').at(-1)!;

  it('theirs is there to read, and then it is not', async () => {
    model.says = ['i miss you [unsend]\n\nnvm'];
    await text('mara', 'hey you');
    const there: boolean[] = [];
    for (let t = 0; coming('mara') && t < 60_000; t += 50) {
      await forward(50);
      const m = inChat('mara').find((x) => x.unsent);
      if (m && !useTextDesk.getState().unshown.has(m.id)) there.push(useTextDesk.getState().fleeting.has(m.id));
    }
    expect(there[0]).toBe(true);
    expect(there.filter(Boolean).length * 50).toBeGreaterThan(700);
    expect(there.at(-1)).toBe(false);
    expect(inChat('mara').slice(-2).map((m) => [m.text, !!m.unsent])).toEqual([['i miss you', true], ['nvm', false]]);
  });

  it('can still be read when the rest was hurried along', async () => {
    model.says = ['i miss you [unsend]\n\nnvm'];
    await text('mara', 'hey you');
    hurry('mara');
    while (!useTextDesk.getState().fleeting.size) await forward(50);
    hurry('mara');
    await forward(1500);
    expect(useTextDesk.getState().fleeting.size).toBe(1);
    await watch('mara');
    expect(useTextDesk.getState().fleeting.size).toBe(0);
  });

  it('is gone at once if the player writes meanwhile', async () => {
    model.says = ['i miss you [unsend]\n\nnvm', 'ok'];
    await text('mara', 'hey you');
    while (!useTextDesk.getState().fleeting.size) await forward(50);
    await text('mara', 'what');
    expect(useTextDesk.getState().fleeting.size).toBe(0);
    await watch('mara');
  });

  it('the player\'s own, not read yet: nobody answers it, and what is left still gets an answer', async () => {
    model.says = ['which one'];
    await text('mara', 'i kissed Jo');
    await forward(300);
    await takeBack(world, 'mara', lastOf('mara'));
    expect(coming('mara')).toBeUndefined();
    expect(lastOf('mara').unsent).toEqual({ seen: false });
    await forward(20_000);
    expect(model.asked).toHaveLength(0);

    await text('mara', 'are you home');
    await forward(200);
    await text('mara', 'i lied about the boat');
    await forward(200);
    await takeBack(world, 'mara', lastOf('mara'));
    await watch('mara');
    expect(model.asked).toHaveLength(1);
    expect(model.asked[0]).toContain('are you home');
    expect(model.asked[0]).not.toMatch(/kissed|lied/);
    expect(shown('mara').at(-1)).toBe('which one');
  });

  it('read by then, they know, and their answer comes', async () => {
    model.takes = 12_000;
    model.says = ['wait what'];
    await text('mara', 'i kissed Jo');
    while (!coming('mara')?.seen) await forward(50);
    await takeBack(world, 'mara', lastOf('mara'));
    expect(lastOf('mara').unsent).toEqual({ seen: true });
    await watch('mara');
    expect(model.asked).toHaveLength(1);
    expect(shown('mara').at(-1)).toBe('wait what');
  });
});

describe('no answer for now', () => {
  const clockAt = (day: number, clock: number) => tables.episodes.update('e', { storyDay: 12, storyDayEnd: day > 12 ? day : null, clock });
  const lives = async () => {
    const checked = phoneLives('w');
    await forward(50);
    await checked;
  };

  it('asleep, it stays delivered, and the answer is written when the morning comes', async () => {
    model.says = ['[later: 8am · asleep]'];
    await text('mara', 'you up?');
    await watch('mara');
    const mine = inChat('mara').at(-1)!;
    expect(mine).toMatchObject({ text: 'you up?', quiet: { seen: false, why: 'asleep', until: { day: 13, clock: 480 } } });
    await lives();
    expect(coming('mara')).toBeUndefined();

    await clockAt(13, 8 * 60 + 5);
    model.says = ['morning! was dead to the world'];
    await lives();
    expect(coming('mara')).toBeDefined();
    await watch('mara');
    expect(model.asked[1]).toContain('(Mara did not see this then: asleep.)');
    expect(model.asked[1]).toContain('(Mara answers now, at 8:05 AM.)');
    expect(shown('mara').at(-1)).toBe('morning! was dead to the world');
    expect(inChat('mara').at(-1)).toMatchObject({ storyDay: 13, storyClock: 8 * 60 + 6 });
  });

  it('comes after a few more story replies when the clock hardly moves', async () => {
    model.says = ['[later: tomorrow · at work]', 'hey, back'];
    await text('mara', 'coffee?');
    await watch('mara');
    const reply = (i: number) => tables.turns.add({ id: `n${i}`, episodeId: 'e', worldId: 'w', role: 'narrator', text: '.', createdAt: Date.now() + i } as never);
    for (let i = 0; i < 4; i++) await reply(i + 1);
    await lives();
    expect(coming('mara')).toBeUndefined();
    for (let i = 4; i < 10; i++) await reply(i + 1);
    await lives();
    await watch('mara');
    expect(shown('mara').at(-1)).toBe('hey, back');
  });

  it('left on read, writing again always gets an answer', async () => {
    model.says = ['[read]', 'ok, ok. I am here'];
    await text('mara', 'fine. bye');
    await watch('mara');
    expect(inChat('mara').at(-1)).toMatchObject({ from: 'player', quiet: { seen: true } });
    await text('mara', 'sorry');
    await watch('mara');
    expect(model.asked[1]).toContain('(Mara read this and left it at that.)');
    expect(shown('mara').at(-1)).toBe('ok, ok. I am here');
  });

  it('someone who joined the scene meanwhile has no late answer to write', async () => {
    model.says = ['[later: 8am · asleep]'];
    await text('mara', 'you up?');
    await watch('mara');
    await tables.episodes.update('e', { castIds: ['p', 'mara'] });
    await clockAt(13, 9 * 60);
    await lives();
    expect(coming('mara')).toBeUndefined();
    expect(inChat('mara').at(-1)!.quiet).toEqual({ seen: false, why: 'asleep' });
  });

  it('a late answer that fails is not asked for over and over', async () => {
    model.says = ['[later: 8am · asleep]', 'FAIL'];
    await text('mara', 'you up?');
    await watch('mara');
    await clockAt(13, 9 * 60);
    await lives();
    await watch('mara');
    await lives();
    await lives();
    expect(model.asked).toHaveLength(2);
  });
});

describe('someone writes first', () => {
  it('comes in as typed, and not while the time set by hand is still open', async () => {
    useSettings.setState({ messagesFirst: true });
    for (const id of ['mara', 'jo', 'lena']) await tables.messages.update(`old-${id}`, { storyDay: 1, from: 'player' });
    await tables.worlds.update('w', { chatGroups: [] });
    await tables.episodes.update('e', { timeMoved: { afterTurnId: 't', from: { day: 11 } } });
    const lives = async () => {
      const checked = phoneLives('w');
      await forward(4_000);
      await checked;
    };
    await lives();
    expect(model.asked).toHaveLength(0);

    await tables.episodes.update('e', { timeMoved: undefined });
    model.says = ['guess who just walked in\n\nyour uncle'];
    await lives();
    const [who] = Object.keys(useTextDesk.getState().chats);
    await watch(who);
    expect(shown(who).slice(1)).toEqual(['guess who just walked in', 'your uncle']);
    expect(inChat(who).find((m) => m.first)?.first).toEqual({ episodeId: 'e' });
    // Nobody else right behind them.
    await lives();
    expect(model.asked).toHaveLength(1);
  });
});
