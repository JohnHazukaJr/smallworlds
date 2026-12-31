import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());
vi.mock('./client', async (original) => ({ ...(await original<object>()), ...(await import('../test/storyRig')).writer }));
vi.mock('./models', async (original) => ({ ...(await original<object>()), ...(await import('../test/storyRig')).models }));
vi.mock('./utilityCall', async (original) => ({ ...(await original<object>()), ...(await import('../test/storyRig')).helper }));

import { closingOf } from '../checkpoints';
import { tables } from '../test/fakeDb';
import { aMoment, chapter, facts, lines, mara, memories, model, openStory, page, RAIN, season, theWorld } from '../test/storyRig';
import { addAltPatch } from '../turnAlts';
import { changePassage, deletePassage, rewindTo, switchTurnAlt, turnChapterOver, undoStory, waitForPostTurn, writeTurn } from './engine';

/** A move, and the page that answers it. */
const say = async (input: string, answer = 'You came.', keeper: Record<string, unknown> = {}, id = 'e') => {
  model.pages = [page(answer)];
  model.keeper = keeper;
  await writeTurn({ world: await theWorld(), season, episode: await chapter(id), mode: 'play', input, length: 'beat', onDelta: () => undefined });
  await waitForPostTurn();
  await aMoment();
  return lines(id);
};
const feels = async () => (await mara()).state.emotion;
/** Files what was said, so that every page leaves one fact and one memory of its own. */
const fileWhatIsSaid = (newest: string) => {
  const said = /"([^"]+)"/.exec(newest)?.[1];
  return said ? { facts: [said], memories: [{ name: 'Mara', text: `Told Rowan. ${said}`, feeling: '', salience: 2 }] } : {};
};
const turnPage = async () => (await turnChapterOver(await theWorld(), season, 'e', { automatic: true }))!.next;

beforeEach(async () => {
  await openStory();
  model.archivist = fileWhatIsSaid;
});

describe('the last passage, deleted', () => {
  it('goes as if it had never been written, and Undo brings all of it back', async () => {
    await say('I sit down.', 'The kettle is on.', { time: '18:30', updates: [{ name: 'Mara', emotion: 'calm' }] });
    const all = await say('I ask about the ledger.', 'I burned the ledger.', { time: '19:10', updates: [{ name: 'Mara', emotion: 'ashamed' }] });
    expect([await feels(), (await chapter()).clock]).toEqual(['ashamed', 19 * 60 + 10]);
    expect(await facts()).toEqual(['The kettle is on.', 'I burned the ledger.']);

    const undo = await deletePassage(all[3]);
    expect((await lines()).map((t) => t.id)).toEqual(all.slice(0, 3).map((t) => t.id));
    expect([await feels(), (await chapter()).clock]).toEqual(['calm', 18 * 60 + 30]);
    expect(await facts()).toEqual(['The kettle is on.']);
    expect(await memories()).toEqual(['Told Rowan. The kettle is on.']);

    await undoStory(undo);
    expect(await lines()).toHaveLength(4);
    expect([await feels(), (await chapter()).clock]).toEqual(['ashamed', 19 * 60 + 10]);
    expect(await facts()).toHaveLength(2);
    expect(await memories()).toHaveLength(2);
  });

  it('takes a picture the story made of it, and leaves one the player asked for', async () => {
    const all = await say('I sit down.');
    const picture = (id: string, over = {}) => ({ id, prompt: '', dataUrl: 'data:,', createdAt: 5, afterTurnId: all[1].id, ...over });
    await tables.episodes.update('e', { illustrations: [picture('auto', { auto: true }), picture('mine'), picture('first', { auto: true, afterTurnId: all[0].id })] });
    const undo = await deletePassage(all[1]);
    expect((await chapter()).illustrations?.map((p) => p.id)).toEqual(['mine', 'first']);
    await undoStory(undo);
    expect((await chapter()).illustrations).toHaveLength(3);
  });

  it('and everything from a line on, the same way', async () => {
    await say('I sit down.', 'The kettle is on.');
    const all = await say('I ask about the ledger.', 'I burned the ledger.');
    await say('I ask why.', 'He asked me to.');
    const undo = await deletePassage(all[2], true);
    expect(await lines()).toHaveLength(2);
    expect(await facts()).toEqual(['The kettle is on.']);
    await undoStory(undo);
    expect(await lines()).toHaveLength(6);
    expect(await facts()).toHaveLength(3);
  });

  it('undone after the story went on, the lines written since go, with what they caused', async () => {
    await say('I sit down.', 'The kettle is on.');
    const all = await say('I ask about the ledger.', 'I burned the ledger.');
    const undo = await rewindTo(all[1]);
    await say('I ask about the boat.', 'I sold the boat.');
    expect(await facts()).toEqual(['The kettle is on.', 'I sold the boat.']);
    await undoStory(undo!);
    expect((await lines()).map((t) => t.id)).toEqual(all.map((t) => t.id));
    expect(await facts()).toEqual(['The kettle is on.', 'I burned the ledger.']);
    expect(await memories()).toHaveLength(2);
  });

  it('does not go back further than itself when the last reply came from another device', async () => {
    await say('I sit down.', 'The kettle is on.', { updates: [{ name: 'Mara', emotion: 'calm' }] });
    const all = await say('I ask about the ledger.', 'I burned the ledger.', { updates: [{ name: 'Mara', emotion: 'ashamed' }] });
    const points = (await tables.checkpoints.toArray()).sort((a, b) => Number(b.at) - Number(a.at));
    await tables.checkpoints.delete(points[0].id);
    await deletePassage(all[3]);
    expect(await facts()).toEqual(['The kettle is on.']);
    expect(await memories()).toEqual(['Told Rowan. The kettle is on.']);
  });
});

describe('a passage in the middle, deleted', () => {
  it('takes what only it told, and nothing the story told after it', async () => {
    await say('I sit down.', 'The kettle is on.');
    const all = await say('I ask about the ledger.', 'I burned the ledger.');
    await say('I ask about the boat.', 'I sold the boat.', { updates: [{ name: 'Mara', emotion: 'tired' }] });
    await tables.episodes.update('e', { runningSummary: 'She burned the ledger.', runningSummaryAtChars: 900 });
    const undo = await deletePassage(all[3]);
    expect(await lines()).toHaveLength(5);
    expect(await facts()).toEqual(['The kettle is on.', 'I sold the boat.']);
    expect(await memories()).toEqual(['Told Rowan. The kettle is on.', 'Told Rowan. I sold the boat.']);
    expect(await feels()).toBe('tired');
    expect(await chapter()).toMatchObject({ runningSummary: null, runningSummaryAtChars: 0, liveCanonAtChars: 0 });
    // A later rewind does not bring it back either.
    await deletePassage((await lines()).at(-1)!);
    expect(await memories()).toEqual(['Told Rowan. The kettle is on.']);
    expect(undo.tail).toBeUndefined();
  });

  it('in a chapter that has ended, its recap is told again', async () => {
    const all = await say('I sit down.', 'I burned the ledger.');
    await say('I ask about the boat.', 'I sold the boat.');
    await tables.episodes.update('e', { status: 'ended', wrap: { recap: 'Mara burned the ledger. Then she sold the boat.', beats: [], guestEffects: [] } });
    model.rest = { recap: 'Mara sold the boat, and Rowan asked why.', line: 'Mara sold the boat.' };
    const undo = await deletePassage(all[1]);
    await waitForPostTurn();
    expect((await chapter()).wrap).toMatchObject({ recap: 'Mara sold the boat, and Rowan asked why.', line: 'Mara sold the boat.' });
    expect(model.others.at(-1)!.user).toContain('I sold the boat.');
    expect(model.others.at(-1)!.user).not.toContain('I burned the ledger.');
    await undoStory(undo);
    expect((await chapter()).wrap?.recap).toBe('Mara burned the ledger. Then she sold the boat.');
    // Without the helper, the sentence nobody told any more is gone all the same.
    model.rest = {};
    await deletePassage(all[1]);
    await waitForPostTurn();
    expect((await chapter()).wrap?.recap).toBe('Then she sold the boat.');
  });
});

describe('a passage that says something else now', () => {
  it('the latest reply is read again, as if it had been written so', async () => {
    await say('I sit down.', 'The kettle is on.', { updates: [{ name: 'Mara', emotion: 'calm' }] });
    const all = await say('I ask about the ledger.', 'I burned the ledger.', { updates: [{ name: 'Mara', emotion: 'ashamed' }] });
    model.keeper = { updates: [{ name: 'Mara', emotion: 'proud' }] };
    const undo = await changePassage(all[3].id, { text: `${RAIN}\n\n"I hid the ledger well," Mara says.`, beats: undefined });
    await waitForPostTurn();
    expect(model.kept.at(-1)).toContain('I hid the ledger well');
    expect(await feels()).toBe('proud');
    expect(await facts()).toEqual(['The kettle is on.', 'I hid the ledger well,']);
    expect(await memories()).toEqual(['Told Rowan. The kettle is on.', 'Told Rowan. I hid the ledger well,']);

    // Undone, it says and causes what it did.
    model.keeper = { updates: [{ name: 'Mara', emotion: 'ashamed' }] };
    await undoStory(undo!);
    await waitForPostTurn();
    expect((await lines())[3].text).toBe(all[3].text);
    expect(await feels()).toBe('ashamed');
    expect(await facts()).toEqual(['The kettle is on.', 'I burned the ledger.']);
  });

  it('a slip put right changes the words and nothing else', async () => {
    const all = await say('I sit down.', 'I burned the ledger.');
    const calls = model.kept.length;
    expect(await changePassage(all[1].id, { text: all[1].text.replace('over the quay.', 'over the Quay,'), beats: undefined })).toBeNull();
    await waitForPostTurn();
    expect((await lines())[1].text).toContain('over the Quay,');
    expect(model.kept).toHaveLength(calls);
  });

  it('another version of the latest reply causes what that one says', async () => {
    const all = await say('I sit down.', 'I burned the ledger.');
    const other = `${RAIN}\n\n"I sold the boat."`;
    await tables.turns.update(all[1].id, addAltPatch(all[1], other, undefined, 50));
    await tables.turns.update(all[1].id, { text: all[1].text, beats: all[1].beats, altIndex: 0 });
    expect(await switchTurnAlt(all[1].id, 1)).toBe(true);
    await waitForPostTurn();
    expect((await lines())[1]).toMatchObject({ text: other, altIndex: 1 });
    expect(await facts()).toEqual(['I sold the boat.']);
    expect(await switchTurnAlt(all[1].id, 7)).toBe(false);
  });

  it('an older one loses only what it no longer tells', async () => {
    const all = await say('I sit down.', 'I burned the ledger.');
    await say('I ask about the boat.', 'I sold the boat.');
    const calls = model.kept.length;
    await changePassage(all[1].id, { text: `${RAIN}\n\n"Tea?" Mara says.`, beats: undefined });
    await waitForPostTurn();
    expect(await facts()).toEqual(['I sold the boat.']);
    expect(model.kept).toHaveLength(calls);
  });
});

describe('a page that turned by itself', () => {
  it('turns back when the last line of the chapter goes, and turns again with Undo', async () => {
    await say('I sit down.', 'The kettle is on.');
    const all = await say('I ask about the ledger.', 'I burned the ledger.');
    model.rest = { recap: 'She burned it.', facts: ['The mill reopens in spring.'] };
    const next = await turnPage();
    expect((await chapter()).status).toBe('ended');
    const undo = await deletePassage(all[3]);
    expect((await chapter()).status).toBe('active');
    expect(await tables.episodes.get(next.id)).toBeUndefined();
    expect(await facts()).toEqual(['The kettle is on.']);
    expect(await closingOf('e')).toBeUndefined();

    await undoStory(undo);
    expect((await chapter()).status).toBe('ended');
    expect(await tables.episodes.get(next.id)).toMatchObject({ number: 2, status: 'active' });
    expect(await facts()).toHaveLength(3);
    // And it can be turned back again.
    await rewindTo(all[1]);
    expect(await chapter()).toMatchObject({ status: 'active' });
    expect(await lines()).toHaveLength(2);
  });

  it('rewinding to its last line just opens the chapter again', async () => {
    const all = await say('I sit down.', 'The kettle is on.');
    const next = await turnPage();
    const undo = await rewindTo(all[1]);
    expect(undo).toMatchObject({ removed: [] });
    expect((await chapter()).status).toBe('active');
    expect(await tables.episodes.get(next.id)).toBeUndefined();
    expect(await rewindTo(all[1])).toBeNull();
  });

  it('stays turned once something is written on the next one, or when the player turned it', async () => {
    let all = await say('I sit down.', 'The kettle is on.');
    const next = await turnPage();
    await say('I look around.', 'Morning.', {}, next.id);
    await deletePassage(all[1]);
    expect((await chapter()).status).toBe('ended');
    expect(await lines()).toHaveLength(1);

    await openStory();
    all = await say('I sit down.', 'The kettle is on.');
    await turnChapterOver(await theWorld(), season, 'e');
    await deletePassage(all[1]);
    expect((await chapter()).status).toBe('ended');
  });
});
