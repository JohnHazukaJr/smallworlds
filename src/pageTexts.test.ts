import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./db', async () => (await import('./test/fakeDb')).fakeDbModule());
vi.mock('./ai/client', async (original) => ({ ...(await original<object>()), ...(await import('./test/storyRig')).writer }));
vi.mock('./ai/models', async (original) => ({ ...(await original<object>()), ...(await import('./test/storyRig')).models }));
vi.mock('./ai/utilityCall', async (original) => ({ ...(await original<object>()), ...(await import('./test/storyRig')).helper }));

import { changePassage, deletePageText, deletePassage, rewindTo, rewritePage, undoStory, waitForPostTurn, writeTurn, type WriteOptions } from './ai/engine';
import { answersDue, takeBackReply } from './ai/messages';
import { messageContacts } from './messaging';
import { pageChatsOver } from './pageTexts';
import { useSettings } from './store/settings';
import { tables } from './test/fakeDb';
import { aMoment, chapter, lines, mara, model, openStory, RAIN, season, theWorld } from './test/storyRig';
import type { Character, TextMessage } from './types';

/** A page of the Long Room, with what comes in on the phone. */
const page = (...beats: string[]) => [`@narration\n${RAIN}`, ...beats].join('\n');
const fromAda = (...words: string[]) => `@Ada by text\n${words.join('\n')}`;
const write = async (input: string, answer: string, over: Partial<WriteOptions> = {}) => {
  model.pages = [answer];
  await writeTurn({ world: await theWorld(), season, episode: await chapter(), mode: 'play', input, length: 'beat', onDelta: () => undefined, ...over });
  await waitForPostTurn();
  await aMoment();
  return lines();
};
const phone = async () => ((await tables.messages.toArray()) as unknown as TextMessage[]).sort((a, b) => a.createdAt - b.createdAt);
/** What the phone shows, as "who: words". */
const said = async () => (await phone()).map((m) => `${m.from === 'them' ? m.characterId : `to ${m.characterId}`}: ${m.text}`);
const ada = async () => (await tables.characters.get('ada')) as unknown as Character;

beforeEach(async () => {
  await openStory();
  useSettings.setState({ messagesBeta: true });
});

describe('a text written in the story', () => {
  it('is in the phone, and does not bring whoever sent it into the scene', async () => {
    const [, reply] = await write('I sit down.', page(fromAda('on my way', 'don’t wait up'), '@Mara\n"Who is that?"'));
    expect(reply.text).toContain('Ada (by text): on my way\ndon’t wait up\n\nMara: "Who is that?"');
    expect(await said()).toEqual(['ada: on my way', 'ada: don’t wait up']);
    expect(await phone()).toMatchObject([
      { fromTurn: reply.id, createdAt: reply.createdAt, storyDay: 12, read: false, letGo: true }, { createdAt: reply.createdAt + 1 }
    ]);
    expect(reply.seenBy).toEqual(['p', 'mara']);
    expect((await chapter()).castIds).toEqual(['p', 'mara']);
    // Now that she has written, she is somebody to write to.
    expect(messageContacts((await tables.characters.toArray()) as unknown as Character[], await phone()).map((c) => c.id)).toEqual(['ada']);
    // The player has read it once they go on from there.
    await write('I put the phone away.', page());
    expect((await phone()).map((m) => m.read)).toEqual([true, true]);
  });

  it('is asked of the writer only where there is a phone', async () => {
    await write('I sit down.', page());
    expect(model.asked.at(-1)).toContain('@Name by text is a message from someone who is not here');
    await tables.characters.update('ada', { textVoice: 'all lowercase, no full stops' } as never);
    await write('I think about Ada.', page());
    expect(model.asked.at(-1)).toContain('Written to, any answer comes by text.');
    expect(model.asked.at(-1)).toMatch(/### Ada \(when they write: @Ada by text\)[^#]*How they write: all lowercase, no full stops/);
    useSettings.setState({ messagesBeta: false });
    await write('I think about Ada.', page(fromAda('hey')));
    expect(model.asked.at(-1)).not.toMatch(/by text|hen they write/);
    expect(await said()).toEqual([]);
  });

  it('goes by how the world sends word', async () => {
    await tables.worlds.update('w', { messaging: { name: 'Post', verb: 'write to', style: 'letter', note: '' } } as never);
    await write('I write to Ada: "Come home."', page('@Ada by letter\nDear Rowan,\n\nI will not.\n\nAda', fromAda('lol')));
    expect(model.asked.at(-1)).toContain('@Name by letter is a letter from someone who is not here: only its words, no quotes');
    expect(await said()).toEqual(['to ada: Come home.', 'ada: Dear Rowan,\nI will not.\nAda']);
  });

  it('is only a name on a screen when nobody has that name', async () => {
    const [, reply] = await write('I sit down.', page('@Mum by text\nring me'));
    expect(reply.text).toContain('Mum (by text): ring me');
    expect(await said()).toEqual([]);
    expect((await chapter()).guests).toEqual([]);
  });

  it('is not copied when it is not fit for somebody under 18', async () => {
    await tables.characters.update('ada', { age: '16' } as never);
    await write('I sit down.', page(fromAda('come to the pier', 'i want to undress you')));
    expect(await said()).toEqual(['ada: come to the pier']);
  });
});

describe('when its page changes', () => {
  it('an edit, another version and a page written again change the phone too', async () => {
    const [, reply] = await write('I sit down.', page(fromAda('on my way', 'don’t wait up')));
    const [first] = await phone();
    await changePassage(reply.id, { text: reply.text.replace('don’t wait up', 'wait for me'), beats: undefined });
    expect(await said()).toEqual(['ada: on my way', 'ada: wait for me']);
    // What stayed as it was is the same message.
    expect((await phone())[0].id).toBe(first.id);

    model.pages = [page(fromAda('can’t come'))];
    await rewritePage({ world: await theWorld(), length: 'beat', onDelta: () => undefined, again: { turn: (await lines())[1] } });
    await waitForPostTurn();
    expect(await said()).toEqual(['ada: can’t come']);
  });

  it('a deleted page takes it along, and Undo brings it back', async () => {
    const [, reply] = await write('I sit down.', page(fromAda('on my way')));
    await write('I wait.', page());
    const [was] = await phone();
    const undo = await deletePassage(reply);
    await waitForPostTurn();
    expect(await said()).toEqual([]);
    await undoStory(undo);
    expect(await phone()).toEqual([was]);
  });

  it('a rewind takes it along, with what was written back to it on the phone', async () => {
    const [sit] = await write('I sit down.', page());
    const all = await write('I text Ada "you up?"', page());
    const [mine] = await phone();
    await tables.messages.add({ id: 'late', worldId: 'w', characterId: 'ada', from: 'them', text: 'now i am', createdAt: all[3].createdAt + 1, read: true } as never);
    expect(await said()).toEqual(['to ada: you up?', 'ada: now i am']);
    const undo = await rewindTo(sit);
    expect(await said()).toEqual([]);
    await undoStory(undo!);
    expect(await said()).toEqual(['to ada: you up?', 'ada: now i am']);
    expect((await phone())[0].id).toBe(mine.id);
  });

  it('stays theirs when they go by another name', async () => {
    const [, reply] = await write('I sit down.', page(fromAda('on my way')));
    // An edited page only has the name that is written on it.
    await changePassage(reply.id, { text: reply.text.replace('The rain keeps on', 'The rain falls'), beats: undefined });
    await tables.characters.update('ada', { name: 'Adelaide' } as never);
    await write('I wait.', page());
    expect(await said()).toEqual(['ada: on my way']);
  });
});

describe('a text the player sends in the story', () => {
  it('is in the phone with the answer to it', async () => {
    const [mine, reply] = await write('I text Ada "you up?" and pour a drink.', page(fromAda('barely')));
    expect(mine.texted).toEqual({ text: 'you up?', to: 'ada' });
    expect(await said()).toEqual(['to ada: you up?', 'ada: barely']);
    expect(await phone()).toMatchObject([{ fromTurn: mine.id, read: true }, { fromTurn: reply.id, read: false }]);
    expect(await answersDue('w')).toEqual([]);
    // Whoever they are writing with is who "her" is, and has a card.
    await write('I text her back "come over"', page(fromAda('ok')));
    expect(model.asked.at(-1)).toMatch(/## Elsewhere[\s\S]*### Ada/);
    expect(await said()).toEqual(['to ada: you up?', 'ada: barely', 'to ada: come over', 'ada: ok']);
    // Both are on the pages the writer reads, and not told a second time.
    await write('I wait.', page());
    expect(model.asked.at(-1)!.split('barely')).toHaveLength(2);
  });

  it('is answered on the phone when the page does not', async () => {
    await write('I text Ada "you up?"', page('@Mara\n"Who are you writing to?"'));
    expect(await phone()).toMatchObject([{ text: 'you up?', quiet: { seen: false } }]);
    expect((await answersDue('w')).map((m) => m.characterId)).toEqual(['ada']);
    // She calls instead: nothing is left to answer.
    await write('I wait.', page('@Ada\n"I hate texting. What is it?"'));
    expect((await phone())[0].quiet).toBeUndefined();
    expect(await answersDue('w')).toEqual([]);
  });

  it('finds "Mum", who is one of the cast', async () => {
    await tables.characters.update('ada', { age: '58', relationships: [{ targetId: 'p', kind: 'mother', note: '' }] } as never);
    const [mine, reply] = await write('I text Mum: don’t be mad', page('@Mum by text\nwhat did you break'));
    expect(mine.texted).toEqual({ text: 'don’t be mad', to: 'ada' });
    expect(model.asked.at(-1)).toMatch(/## Elsewhere[\s\S]*### Ada/);
    expect(reply.text).toContain('Ada (by text): what did you break');
    expect(await said()).toEqual(['to ada: don’t be mad', 'ada: what did you break']);
    // Said out loud, she is still nobody new.
    await write('I ring Mum.', page('@Mum\n"What did you break?"'));
    expect((await chapter()).guests).toEqual([]);
    // What the player calls her is not kept on her card.
    expect((await ada()).aliases).toBeUndefined();
  });

  it('to somebody the line does not name, it goes to whoever writes back', async () => {
    const [mine] = await write('I text my sister "you up?"', page(fromAda('barely')));
    expect((await lines()).find((t) => t.id === mine.id)?.texted).toEqual({ text: 'you up?', to: 'ada' });
    expect(await said()).toEqual(['to ada: you up?', 'ada: barely']);
  });

  it('says what the line says once it is edited, and nothing when it sends nothing any more', async () => {
    const [mine] = await write('I text Ada "you up?"', page(fromAda('barely')));
    await changePassage(mine.id, { text: 'I text Ada "come over"', beats: undefined });
    expect(await said()).toEqual(['to ada: come over', 'ada: barely']);
    await changePassage(mine.id, { text: 'I put the phone away.', beats: undefined });
    expect(await said()).toEqual(['ada: barely']);
  });
});

describe('from the phone', () => {
  it('deleting one takes it off its page', async () => {
    const [mine, reply] = await write('I pour a drink and text Ada "you up?"', page(fromAda('barely', 'why'), '@Mara\n"Hm."'));
    const [asked, barely] = await phone();
    await deletePageText(barely);
    await waitForPostTurn();
    expect(await said()).toEqual(['to ada: you up?', 'ada: why']);
    expect((await lines())[1].text).toBe(reply.text.replace('barely\n', ''));
    await deletePageText(asked);
    expect((await lines())[0]).toMatchObject({ id: mine.id, text: 'I pour a drink and text Ada' });
    expect((await lines())[0].texted).toBeUndefined();
    expect(await said()).toEqual(['ada: why']);
  });

  it('a line or a page that was nothing else goes whole', async () => {
    await write('I text Ada "you up?"', page());
    const [, , , reply] = await write('I wait.', fromAda('barely'));
    await deletePageText((await phone())[1]);
    expect((await lines()).map((t) => t.id)).not.toContain(reply.id);
    await deletePageText((await phone())[0]);
    expect((await lines()).map((t) => t.role)).toEqual(['narrator', 'user']);
    expect(await said()).toEqual([]);
  });

  it('takes it off an edited page, and only it', async () => {
    const [, reply] = await write('I sit down.', page(fromAda('look', 'ok'), '@Mara\n"Ok?"'));
    const edited = `${reply.text.replace('The rain keeps on', 'The rain falls')}\n\nMara looks away. Ok.`;
    await changePassage(reply.id, { text: edited, beats: undefined });
    await deletePageText((await phone())[1]);
    expect((await lines())[1].text).toBe(edited.replace('look\nok', 'look'));
    await deletePageText((await phone())[0]);
    expect((await lines())[1].text).toBe(edited.replace('Ada (by text): look\nok\n\n', ''));
    expect(await said()).toEqual([]);
  });

  it('“Try again” leaves what is on a page', async () => {
    const [, reply] = await write('I sit down.', page(fromAda('on my way')));
    await tables.messages.add({ id: 'more', worldId: 'w', characterId: 'ada', from: 'them', text: 'traffic', createdAt: reply.createdAt + 50, read: true } as never);
    await takeBackReply('w', 'ada');
    expect(await said()).toEqual(['ada: on my way']);
  });

  it('a chat the story had is remembered once the story has gone on from it', async () => {
    await write('I text Ada "you up?"', page(fromAda('barely', 'why')));
    expect(await pageChatsOver('w')).toEqual([]);
    await write('I wait.', page());
    expect(await pageChatsOver('w')).toEqual(['ada']);
    expect((await ada()).inPhone).toBe(true);
    expect((await mara()).inPhone).toBeUndefined();
  });
});
