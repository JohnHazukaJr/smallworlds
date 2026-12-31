import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());
vi.mock('./client', async (original) => ({ ...(await original<object>()), ...(await import('../test/storyRig')).writer }));
vi.mock('./models', async (original) => ({ ...(await original<object>()), ...(await import('../test/storyRig')).models }));
vi.mock('./utilityCall', async (original) => ({ ...(await original<object>()), ...(await import('../test/storyRig')).helper }));

import { onlyTheirWork, writeOut } from '../leaving';
import { tables } from '../test/fakeDb';
import { aMoment, chapter, facts, lines, model, openStory, RAIN, season, theWorld } from '../test/storyRig';
import type { OpenThread, Season } from '../types';
import { rewindTo, rewritePage, seeOff, turnChapterOver, undoStory, waitForPostTurn, writeTurn } from './engine';

/** A move, and the page that answers it. */
const say = async (input: string, answer: string, keeper: Record<string, unknown> = {}) => {
  model.pages = [`@narration\n${RAIN}\n${answer}`];
  model.keeper = keeper;
  await writeTurn({ world: await theWorld(), season, episode: await chapter(), mode: input ? 'play' : 'continue', input, length: 'beat', onDelta: () => undefined });
  await waitForPostTurn();
  await aMoment();
  return lines();
};
const here = async () => {
  const e = await chapter();
  return (e.guests ?? []).filter((g) => !e.activeGuestIds || e.activeGuestIds.includes(g.id)).map((g) => g.name);
};
const guest = async (name: string) => (await chapter()).guests!.find((g) => g.name === name)!;
const threads = async () => ((await tables.threads.toArray()) as unknown as OpenThread[]).map((t) => t.text);
const lastPage = async () => (await lines()).at(-1)!.text;
const told = () => /Out of the story: ([^\n]*)/.exec(model.asked.at(-1)!)?.[1];
const LUCA = '@Luca\n"Another coffee?"';

beforeEach(async () => { await openStory(); });

describe('taken out of the story', () => {
  it('nobody brings them back: the writer is told, and a line for them is cut', async () => {
    await say('I sit down.', LUCA);
    expect(await here()).toEqual(['Luca']);
    await seeOff('w', await chapter(), await guest('Luca'), true);
    expect(await here()).toEqual([]);

    await say('I look out at the rain.', `${LUCA}\n@Luca Moretti\n*wipes the table*\n@Mara\n"You are quiet."`);
    expect(told()).toBe('Luca. Nobody brings them up, and they do not come back.');
    expect(await lastPage()).toBe(`${RAIN}\n\nMara: "You are quiet."`);
    expect((await chapter()).guests).toEqual([]);
  });

  it('what the story kept of them goes, what the player wrote stays, and Undo brings it all back', async () => {
    model.archivist = () => ({ facts: ['Luca owes Rowan a coffee.', 'Mara sold the boat.'], threads: ['Will Luca tell Mara about the ledger?'] });
    await say('I sit down.', LUCA);
    await tables.continuity.add({ id: 'mine', worldId: 'w', seasonId: 's', text: 'Luca is my cousin.', source: 'manual', createdAt: 1 } as never);
    await tables.episodes.update('e', {
      sceneLedger: ['Luca leans on the counter', 'the lamp is lit'], suggestions: { afterTurnId: 'x', items: ['Ask Luca for the bill', 'Go home'] }
    });
    const before = await chapter();
    const undo = await seeOff('w', before, await guest('Luca'), true);
    expect(await facts()).toEqual(['Mara sold the boat.', 'Luca is my cousin.']);
    expect(await threads()).toEqual([]);
    expect(await chapter()).toMatchObject({ guests: [], sceneLedger: ['the lamp is lit'], suggestions: { items: ['Go home'] } });

    await undoStory(undo);
    expect((await theWorld()).writtenOut).toBeUndefined();
    expect((await facts()).sort()).toEqual(['Luca is my cousin.', 'Luca owes Rowan a coffee.', 'Mara sold the boat.']);
    expect(await threads()).toEqual(['Will Luca tell Mara about the ledger?']);
    expect({ ...await chapter(), updatedAt: 0 }).toEqual({ ...before, updatedAt: 0 });
  });

  it('nothing more is filed of them, even from the pages they were on', async () => {
    await say('I sit down.', LUCA);
    await seeOff('w', await chapter(), await guest('Luca'), true);
    model.archivist = () => ({ facts: ['Luca hates the rain.', 'The bridge is out.'], threads: ['What does Luca want?'] });
    await say('I wait.', '@Mara\n"The bridge is out."');
    expect(await facts()).toEqual(['The bridge is out.']);
    expect(await threads()).toEqual([]);
  });

  it('they are back when the player says their name', async () => {
    await say('I sit down.', LUCA);
    await seeOff('w', await chapter(), await guest('Luca'), true);
    await say('I wave Luca over.', LUCA);
    expect(told()).toBeUndefined();
    expect(await here()).toEqual(['Luca']);
    expect((await theWorld()).writtenOut).toEqual([]);
  });

  it('and when a page is written again with them in it', async () => {
    const all = await say('I sit down with Luca.', LUCA);
    await seeOff('w', await chapter(), await guest('Luca'), true);
    const again = async (wish?: string) => {
      model.pages = [`@narration\n${RAIN}\n${LUCA}\n@Mara\n"Order something."`];
      await rewritePage({ world: await theWorld(), length: 'beat', wish, again: { turn: (await lines()).at(-1)! }, onDelta: () => undefined });
      await waitForPostTurn();
    };
    // The line it answers named them, but that was before they were taken out.
    await again();
    expect([await here(), await lastPage()]).toEqual([[], `${RAIN}\n\nMara: "Order something."`]);
    await again('Luca is back after all.');
    expect(await here()).toEqual(['Luca']);
    expect(all).toHaveLength(2);
  });

  it('or when there is somebody of that name again', async () => {
    await say('I sit down.', LUCA);
    await seeOff('w', await chapter(), await guest('Luca'), true);
    await tables.worlds.update('w', { walkOns: [{ id: 'new', name: 'Luca Moretti', brief: 'A cook.', by: 'author', createdAt: 1 }] });
    const all = await say('I wait.', LUCA);
    expect(all.at(-1)!.beats?.at(-1)).toMatchObject({ speakerId: 'new', name: 'Luca Moretti' });
  });

  it('the page they were on, written again, is without them', async () => {
    await say('I sit down.', '@Mara\n"You came."');
    const all = await say('I look at the menu.', LUCA);
    await seeOff('w', await chapter(), await guest('Luca'), true);
    model.pages = [`@narration\n${RAIN}\n${LUCA}\n@Mara\n"Order something."`];
    await rewritePage({ world: await theWorld(), length: 'beat', again: { turn: all.at(-1)! }, onDelta: () => undefined });
    await waitForPostTurn();
    expect(await lastPage()).toBe(`${RAIN}\n\nMara: "Order something."`);
    expect((await chapter()).guests).toEqual([]);
  });

  it('a rewind to when they were there does not bring them back', async () => {
    const all = await say('I sit down.', LUCA);
    await say('I wait.', '@Mara\n"You came."', { people: [{ name: 'Luca', now: 'here' }] });
    await seeOff('w', await chapter(), await guest('Luca'), true);
    await rewindTo(all.at(-1)!);
    expect(await lines()).toHaveLength(2);
    expect((await chapter()).guests).toEqual([]);
  });

  it('a waiter is only gone from this chapter: the next place has its own', async () => {
    await say('I sit down.', '@narration\nThe waiter comes over.\n@Waiter\n"Another coffee?"');
    await seeOff('w', await chapter(), await guest('Waiter'), true);
    await say('I wait.', '@Waiter\n"Anything else?"\n@Mara\n"No."');
    expect(await lastPage()).not.toContain('Waiter:');
    const turned = await turnChapterOver(await theWorld(), season, 'e');
    model.pages = [`@narration\n${RAIN}\n@Waiter\n"A table for two?"`];
    await writeTurn({ world: await theWorld(), season, episode: turned!.next, mode: 'play', input: 'I go in.', length: 'beat', onDelta: () => undefined });
    await waitForPostTurn();
    expect(told()).toBeUndefined();
    expect((await chapter(turned!.next.id)).guests?.map((g) => g.name)).toEqual(['Waiter']);
  });

  it('one of the cast whose card was deleted does not come back as somebody new', async () => {
    await say('I sit down.', '@Mara\n"You came."');
    await tables.characters.delete('mara');
    await writeOut('w', { id: 'mara', name: 'Mara' });
    await say('I wait.', '@Mara\n"Still here."\n@narration\nThe door bangs.');
    expect(await lastPage()).toBe(`${RAIN}\n\nThe door bangs.`);
    expect(await chapter()).toMatchObject({ castIds: ['p'], guests: [] });
  });

  it('the outline and the season’s plan go on without them', async () => {
    const beat = (id: string, text: string, who: string[], source = 'outline') => ({ id, text, who, status: 'pending', source });
    const step = (id: string, text: string, over = {}) => ({ id, text, status: 'ahead', ...over });
    await say('I sit down.', LUCA);
    await tables.episodes.update('e', { currentsAt: 5, plotTargets: [beat('1', 'The waiter brings a sealed letter.', ['Luca']), beat('2', 'Luca must be paid.', [], 'manual')] });
    await tables.seasons.update('s', { storyline: { question: '?', ending: '', lines: [
      { id: 'l', kind: 'side', title: 'The letter', about: '', who: ['Luca', 'Mara'], steps: [
        step('a', 'Luca hides the letter.', { status: 'told' }), step('b', 'Luca is caught.'), step('c', 'Luca confesses.', { by: 'author' }), step('d', 'Mara burns it.')
      ] }
    ] } });
    await seeOff('w', await chapter(), await guest('Luca'), true);
    const e = await chapter();
    expect(e.plotTargets?.map((t) => t.id)).toEqual(['2']);
    expect(e.currentsAt).toBeUndefined();
    const plan = ((await tables.seasons.get('s')) as unknown as Season).storyline!;
    expect(plan.lines[0]).toMatchObject({ who: ['Mara'], steps: [{ status: 'told' }, { status: 'dropped' }, { status: 'ahead' }, { status: 'ahead' }] });
    expect(plan.off).toBe('Luca is out of the story for good.');
  });

  it('a name of somebody else in the story is left alone', async () => {
    await tables.characters.update('ada', { name: 'Luca Bianchi' });
    await tables.episodes.update('e', { guests: [{ id: 'lm', name: 'Luca Moretti', brief: '' }] });
    await tables.continuity.bulkAdd([
      { id: '1', worldId: 'w', seasonId: 's', text: 'Luca sold the boat.', source: 'auto', createdAt: 1 },
      { id: '2', worldId: 'w', seasonId: 's', text: 'Luca Moretti spilled the coffee.', source: 'auto', createdAt: 2 }
    ] as never[]);
    await seeOff('w', await chapter(), await guest('Luca Moretti'), true);
    expect(await facts()).toEqual(['Luca sold the boat.']);
  });
});

describe('whoever only has that work here', () => {
  it('is told by how the page puts it', () => {
    const page = 'The night nurse looks up. Rose hands a rose to Old Tom, and the barman nods.';
    expect(onlyTheirWork({ name: 'Nurse' }, page)).toBe(true);
    expect(onlyTheirWork({ name: 'The Barman' }, page)).toBe(true);
    expect(onlyTheirWork({ name: 'Barista', brief: 'barista with a nose ring' }, page)).toBe(true);
    expect(onlyTheirWork({ name: 'Old Tom', role: 'barman' }, page)).toBe(false);
    expect(onlyTheirWork({ name: 'Luca' }, page)).toBe(false);
  });
});

describe('out of the scene', () => {
  it('the next page opens without them, and they may come back later', async () => {
    await say('I sit down.', LUCA);
    await seeOff('w', await chapter(), await guest('Luca'), false);
    expect([await here(), (await chapter()).guests?.length]).toEqual([[], 1]);
    // Even a writer who does not listen brings nobody back into the room on that page.
    await say('I look at Mara.', LUCA, { people: [{ name: 'Luca', now: 'away' }] });
    expect(model.asked.at(-1)).toContain('Luca has left since the last passage: this one opens without them, and they do not come back in it.');
    expect(await here()).toEqual([]);
    await say('I wait.', LUCA, { people: [{ name: 'Luca', now: 'here' }] });
    expect(model.asked.at(-1)).not.toContain('has left since');
    expect(await here()).toEqual(['Luca']);
  });

  it('so it is for the cast, before the first line too, and Continue still goes on by itself', async () => {
    await seeOff('w', await chapter(), { id: 'mara', name: 'Mara' }, false);
    expect((await chapter()).castIds).toEqual(['p']);
    await say('', '@narration\nThe door shuts.');
    expect(model.asked.at(-1)).toContain('Mara has left since the last passage');
    expect(model.asked.at(-1)).toContain('No new player line.');
    expect((await chapter()).castIds).toEqual(['p']);
  });

  it('called back in the same breath, they come', async () => {
    await say('I sit down.', LUCA);
    await seeOff('w', await chapter(), await guest('Luca'), false);
    await say('"Luca, wait."', LUCA, { people: [{ name: 'Luca', now: 'here' }] });
    expect(model.asked.at(-1)).not.toContain('has left since');
    expect(await here()).toEqual(['Luca']);
  });

  it('Undo puts them back where they were', async () => {
    await say('I sit down.', LUCA);
    await undoStory(await seeOff('w', await chapter(), await guest('Luca'), false));
    expect(await here()).toEqual(['Luca']);
    await say('I wait.', '@Mara\n"Well?"');
    expect(model.asked.at(-1)).not.toContain('has left since');
  });
});

describe('a background person nobody has heard or named for a while', () => {
  it('has gone back to what they were doing', async () => {
    await say('I sit down.', LUCA);
    await say('I read.', '@Mara\n"One."');
    await say('I read on.', '@Mara\n"Two."');
    expect(await here()).toEqual(['Luca']);
    await say('I yawn.', '@Mara\n"Three."');
    expect(await here()).toEqual([]);
    // The same person when the story has a use for them again.
    const { id } = await guest('Luca');
    await say('I look round for a waiter.', LUCA);
    expect((await chapter()).guests).toMatchObject([{ id, name: 'Luca' }]);
    expect(await here()).toEqual(['Luca']);
  });

  it('unless they are young: then they are there until the story says they went', async () => {
    await say('I sit down.', '@Pip\n"Paper?"', { people: [{ name: 'Pip', who: 'a boy of twelve who sells papers', now: 'here' }] });
    for (const line of ['One.', 'Two.', 'Three.', 'Four.', 'Five.']) await say('I read.', `@Mara\n"${line}"`);
    expect(await here()).toEqual(['Pip']);
    await say('I read on.', '@Mara\n"Six."', { people: [{ name: 'Pip', now: 'away' }] });
    expect(await here()).toEqual([]);
  });

  it('stays for as long as somebody mentions them', async () => {
    await say('I sit down.', LUCA);
    for (const line of ['One.', 'Two.', 'Is Luca deaf?', 'Three.', 'Four.']) await say('I wait.', `@Mara\n"${line}"`);
    expect(await here()).toEqual(['Luca']);
  });

  it('and is not the one a page is for, unless they were spoken to', async () => {
    await say('I sit down.', `@Mara\n"You came."\n${LUCA}`);
    // It may be an answer to what they asked, or not: the writer can tell.
    await say('I shake the rain off my coat.', '@Mara\n"Sit."\n@Luca\n"There you go."');
    expect(model.asked.at(-1)).toContain('Whoever this is for answers in their own voice.');
    await say('I drink.', '@Mara\n"Sit."\n@Luca\n"There you go."');
    expect(model.asked.at(-1)).toContain('This is most for Mara, who answers');
    await say('"Luca, the bill please."', '@Mara\n"Sit."');
    expect(model.asked.at(-1)).toContain('This is most for Luca, who answers');
  });
});
