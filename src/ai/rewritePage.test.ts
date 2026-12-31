import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Turn } from '../types';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());
vi.mock('./client', async (original) => ({ ...(await original<object>()), ...(await import('../test/storyRig')).writer }));
vi.mock('./models', async (original) => ({ ...(await original<object>()), ...(await import('../test/storyRig')).models }));
vi.mock('./utilityCall', async (original) => ({ ...(await original<object>()), ...(await import('../test/storyRig')).helper }));

import { tables } from '../test/fakeDb';
import { aMoment, chapter, facts, lines, mara, memories, model, openStory, page, RAIN, season, theWorld } from '../test/storyRig';
import { rewritePage, turnChapterOver, waitForPostTurn, writeTurn, type PageAgain, type WriteOptions } from './engine';

const write = async (over: Partial<WriteOptions>, answer: string) => {
  model.pages = [answer];
  await writeTurn({ world: await theWorld(), season, episode: await chapter(), mode: 'play', input: '', length: 'beat', onDelta: () => undefined, ...over });
  await waitForPostTurn();
  await aMoment();
  return lines();
};
const say = (input: string, answer: string, updates: unknown[] = []) => {
  model.keeper = { updates };
  return write({ input }, page(answer));
};
const again = async (turn: Turn, answer: string | Error, over: { wish?: string } & Omit<Partial<PageAgain>, 'turn'> = {}) => {
  const { wish, ...how } = over;
  model.pages = [answer];
  await rewritePage({ world: await theWorld(), length: 'beat', onDelta: () => undefined, ...(wish ? { wish } : {}), again: { turn, ...how } });
  await waitForPostTurn();
  return lines();
};
const feels = (emotion: string) => [{ name: 'Mara', emotion }];
const lastAsked = () => model.asked.at(-1)!;

beforeEach(async () => {
  await openStory();
  model.archivist = (newest) => {
    const said = /"([^"]+)"/.exec(newest)?.[1];
    return said ? { facts: [said], memories: [{ name: 'Mara', text: `Told Rowan. ${said}`, feeling: '', salience: 2 }] } : {};
  };
});

describe('the latest page, written again', () => {
  it('comes from the story as it was before it, goes the way the player asks, and only then replaces it', async () => {
    await say('I sit down.', 'The kettle is on.', feels('calm'));
    const all = await say('I ask about the ledger.', 'I burned the ledger.', feels('ashamed'));
    model.keeper = { updates: feels('amused') };
    const now = await again(all[3], page('Bees, mostly. I keep bees.'), { wish: 'She pretends not to understand.' });

    const asked = lastAsked();
    expect(asked).toContain('it to go like this: She pretends not to understand.');
    expect(asked).toContain('The version thrown out:\n@narration\n');
    // Her card is from before: neither how she felt after it nor what was filed from it.
    expect(asked).toContain('Now: calm');
    expect(asked).not.toContain('ashamed');
    expect(asked.split('I burned the ledger.')).toHaveLength(2);
    // The move is still the player's, and is there once.
    expect(asked.split('I ask about the ledger.')).toHaveLength(2);

    expect(now.map((t) => t.id)).toEqual(all.map((t) => t.id));
    expect(now[3]).toMatchObject({ role: 'narrator', altIndex: 1, createdAt: all[3].createdAt });
    expect(now[3].text).toContain('I keep bees');
    expect(now[3].alts?.map((a) => a.text)).toEqual([all[3].text, now[3].text]);
    expect(await facts()).toEqual(['The kettle is on.', 'Bees, mostly. I keep bees.']);
    expect(await memories()).toEqual(['Told Rowan. The kettle is on.', 'Told Rowan. Bees, mostly. I keep bees.']);
    expect((await mara()).state.emotion).toBe('amused');
  });

  it('with nothing asked for, it goes some other way; a third version starts from the same place', async () => {
    await say('I sit down.', 'The kettle is on.', feels('calm'));
    const all = await say('I ask about the ledger.', 'I burned the ledger.', feels('ashamed'));
    model.keeper = { updates: feels('cross') };
    const second = await again(all[3], page('Ask Ada.'));
    expect(lastAsked()).toContain('wants a different one, not the same one reworded');
    const third = await again(second[3], page('What ledger?'));
    expect(lastAsked()).toContain('Now: calm');
    expect(lastAsked()).toContain('Ask Ada.');
    expect(third[3]).toMatchObject({ altIndex: 2 });
    expect(await facts()).toEqual(['The kettle is on.', 'What ledger?']);
  });

  it('stopped or failed, everything is as it was', async () => {
    const all = await say('I sit down.', 'I burned the ledger.', feels('ashamed'));
    const was = [await lines(), await facts(), await memories(), (await mara()).state.emotion];
    await expect(again(all[1], new Error('The connection dropped.'))).rejects.toThrow('The connection dropped.');
    await expect(again(all[1], Object.assign(new Error('stop'), { name: 'AbortError' }))).rejects.toThrow('Aborted');
    await waitForPostTurn();
    expect([await lines(), await facts(), await memories(), (await mara()).state.emotion]).toEqual(was);
  });

  it('takes along who only the old version brought in, and brings in who the new one does', async () => {
    model.keeper = {};
    const all = await write({ input: 'I sit down.' }, '@narration\nThe door opens.\n@Otto\n"Any room?"');
    expect((await chapter()).guests?.map((g) => g.name)).toEqual(['Otto']);
    const now = await again(all[1], '@narration\nThe door opens.\n@Ada\n"Any room?"');
    expect(await chapter()).toMatchObject({ guests: [], castIds: ['p', 'mara', 'ada'] });
    expect(now[1].seenBy).toEqual(['p', 'mara', 'ada']);
    // And back: Otto is the same Otto.
    const back = await again(now[1], '@narration\nThe door opens.\n@Otto\n"Any soup?"');
    expect(await chapter()).toMatchObject({ castIds: ['p', 'mara'] });
    expect((await chapter()).guests?.map((g) => g.name)).toEqual(['Otto']);
    expect(back[1].alts).toHaveLength(3);
  });

  it('a page that let time pass does so again', async () => {
    await say('I sit down.', 'The kettle is on.');
    const all = await write({ mode: 'continue', worldMove: true }, page('That was an hour.'));
    expect(all[2]).toMatchObject({ timePass: true });
    const first = lastAsked();
    await again(all[2], page('It is late.'));
    const cue = (asked: string) => asked.slice(asked.lastIndexOf('\n---\n')).split('\n\n')[1];
    expect(cue(lastAsked())).toBe(cue(first));
  });

  it('keeps the roll its move already made', async () => {
    await openStory({}, { mechanics: 'light' } as never);
    const all = await say('I climb the wall.', 'You made it.');
    await tables.turns.update(all[0].id, { check: { stat: 'nerve', roll: 3, target: 12, tier: 'fail', reason: 'wet stone' } });
    const rulings = model.others.length;
    await again(all[1], page('You fell.'));
    expect(model.others).toHaveLength(rulings);
  });

  it('after the page has turned by itself, the chapter is open again', async () => {
    const all = await say('I sit down.', 'I burned the ledger.');
    model.rest = { recap: 'She burned it.' };
    const next = (await turnChapterOver(await theWorld(), season, 'e', { automatic: true }))!.next;
    await again(all[1], page('I keep bees.'));
    expect(await chapter()).toMatchObject({ status: 'active' });
    expect(await tables.episodes.get(next.id)).toBeUndefined();
    expect(await facts()).toEqual(['I keep bees.']);
  });
});

describe('a page in the middle, written again', () => {
  it('is written as of then, leads to what follows, and leaves the rest alone', async () => {
    await say('I sit down.', 'The kettle is on.', feels('calm'));
    const all = await say('I ask about the ledger.', 'I burned the ledger.', feels('ashamed'));
    await say('I ask about the boat.', 'I sold the boat.', feels('tired'));
    const calls = model.kept.length;
    const now = await again(all[3], page('Ada has it.'));

    const asked = lastAsked();
    expect(asked).toContain('Now: calm');
    expect(asked).toContain('so stop where this can follow:\nRowan: I ask about the boat.');
    expect(asked).not.toContain('tired');
    expect(now).toHaveLength(6);
    expect(now[3].text).toContain('Ada has it.');
    expect(await facts()).toEqual(['The kettle is on.', 'I sold the boat.']);
    expect(await memories()).toEqual(['Told Rowan. The kettle is on.', 'Told Rowan. I sold the boat.']);
    // Nothing has happened since, so nobody feels any different.
    expect((await mara()).state.emotion).toBe('tired');
    expect(model.kept).toHaveLength(calls);
  });

  it('with everything after it, once the new one is there', async () => {
    const all = await say('I ask about the ledger.', 'I burned the ledger.', feels('ashamed'));
    await say('I ask about the boat.', 'I sold the boat.', feels('tired'));
    await expect(again(all[1], new Error('The connection dropped.'), { dropLater: true })).rejects.toThrow();
    expect(await lines()).toHaveLength(4);
    model.keeper = { updates: feels('proud') };
    const now = await again(all[1], page('Ada has it.'), { dropLater: true });
    expect(lastAsked()).not.toContain('stays as it is');
    expect(now).toHaveLength(2);
    expect(await facts()).toEqual(['Ada has it.']);
    expect((await mara()).state.emotion).toBe('proud');
  });

  it('to a line that says something else now, the old version is nothing to go by', async () => {
    const all = await say('I ask about the ledger.', 'I burned the ledger.');
    await tables.turns.update(all[0].id, { text: 'I ask about the weather.' });
    await again(all[1], page('Wet.'), { dropLater: true, newLine: true });
    expect(lastAsked()).toContain('I ask about the weather.');
    expect(lastAsked()).not.toContain('thrown out');
  });

  it('a line from before scenes were written whole stays that person\'s, and becomes a page', async () => {
    const all = await say('I sit down.', 'The kettle is on.');
    await tables.turns.update(all[1].id, { role: 'character', characterId: 'mara', text: '"Sit where you like."', beats: undefined });
    const now = await again((await lines())[1], '@Mara\n"Not there."');
    expect(lastAsked()).toContain('Only Mara speaks or acts in it.');
    expect(now[1]).toMatchObject({ role: 'narrator', text: 'Mara: "Not there."' });
    expect(now[1].characterId).toBeUndefined();
    expect(now[1].alts?.[0]).toMatchObject({ text: '"Sit where you like."', beats: [{ speakerId: 'mara' }] });
  });

  it('is only for the story\'s own pages', async () => {
    const all = await say('I sit down.', 'The kettle is on.');
    await expect(again(all[0], page('No.'))).rejects.toThrow('Only the story');
    expect(RAIN.length).toBeGreaterThan(2240);
  });
});
