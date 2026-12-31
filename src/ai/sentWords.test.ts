import { describe, expect, it } from 'vitest';
import { beatsToProse, beatsToTagged, joinContinuation, parseBeats, scenePiecesOf, validBeats } from './beatProtocol';
import type { SceneSpeaker } from './sceneReply';
import { sentInLine, sentTag, sentWords } from './sentWords';

const ada: SceneSpeaker = { id: 'ada', name: 'Ada Vell', aliases: ['Ada'], kind: 'cast' };
const ben: SceneSpeaker = { id: 'ben', name: 'Ben', kind: 'cast' };
const here = [ben];
const read = (raw: string, opts: Parameters<typeof parseBeats>[2] = {}) => parseBeats(raw, here, { offstage: [ada], ...opts })!;
const said = (raw: string, opts?: Parameters<typeof parseBeats>[2]) => read(raw, opts).beats.map((b) => [b.name ?? null, b.via ?? null, b.text]);

describe('the tag of a message', () => {
  it('is read however a model writes it', () => {
    for (const tag of ['Ada by text', 'Ada (by text)', 'Ada [text]', 'Ada, by text', 'Ada via text message', 'Ada — by text', 'Ada (texting)', 'Ada by text:']) {
      expect(sentTag(tag), tag).toMatchObject({ name: 'Ada', via: 'text' });
    }
    expect(sentTag('Ada by letter')).toMatchObject({ name: 'Ada', via: 'letter' });
    expect(sentTag('Ada by message')).toMatchObject({ via: 'message' });
    expect(sentTag('Ada by telegram')).toMatchObject({ via: 'telegram' });
  });

  it('is a call when it says phone, and nothing when it is only a name or already her words', () => {
    expect(sentTag('Ada on the phone')).toEqual({ name: 'Ada', rest: '' });
    expect(sentTag('Ada')).toBeNull();
    expect(sentTag('Ada: I came by text')).toBeNull();
    expect(sentTag('Ada "send it by letter"')).toBeNull();
    expect(sentTag('The Text Collector')).toBeNull();
  });
});

describe('what was sent', () => {
  it('is a text a line, without the page’s quotes and gestures', () => {
    expect(sentWords(['"on my way"', '', 'don’t wait up', '👍'], 'text').map((w) => w.text)).toEqual(['on my way', 'don’t wait up', '👍']);
    expect(sentWords(['"on my way" "don’t wait up"'], 'text').map((w) => w.text)).toEqual(['on my way', 'don’t wait up']);
    expect(sentWords(['*three dots, then nothing* "fine."'], 'text')).toEqual([{ text: 'three dots, then nothing', aside: true }, { text: 'fine.' }]);
    expect(sentWords(['she said "no" and i *meant* it', '*there'], 'text').map((w) => w.text)).toEqual(['she said "no" and i *meant* it', '*there']);
    expect(sentWords(['*fine*'], 'text')).toEqual([{ text: '*fine*' }]);
  });

  it('is a letter whole', () => {
    expect(sentWords(['Dear Rowan,', '', 'I am well.', 'Ada'], 'letter')).toEqual([{ text: 'Dear Rowan,\nI am well.\nAda' }]);
  });
});

describe('a text in a reply', () => {
  const raw = '@narration\nYour phone buzzes.\n@Ada by text\non my way\ndon’t wait up\n@Ben\n"Who is it?"';

  it('is hers, one message a line, and she is not in the room for it', () => {
    expect(said(raw)).toEqual([
      [null, null, 'Your phone buzzes.'], ['Ada Vell', 'text', 'on my way'], ['Ada Vell', 'text', 'don’t wait up'], ['Ben', null, '"Who is it?"']
    ]);
  });

  it('is kept as prose that reads back the same, with its beats and without them', () => {
    const { prose, beats } = read(raw);
    expect(prose).toBe('Your phone buzzes.\n\nAda Vell (by text): on my way\ndon’t wait up\n\nBen: "Who is it?"');
    expect(validBeats({ text: prose, beats })).toBe(beats);
    const pieces = (turn: Parameters<typeof scenePiecesOf>[0]) => scenePiecesOf(turn, [ada, ben]).map((p) => [p.speakerId ?? null, p.via ?? null, p.text]);
    expect(pieces({ text: prose })).toEqual(pieces({ text: prose, beats }));
  });

  it('goes back to the writer in the form it was asked for', () => {
    expect(beatsToTagged(read(raw).beats)).toBe(raw.replace('@Ada', '@Ada Vell'));
  });

  it('may follow its tag on the same line, or come from somebody nobody knows', () => {
    expect(said('@Ada by text: on my way')).toEqual([['Ada Vell', 'text', 'on my way']]);
    const newcomer = () => { throw new Error('a name on a screen makes nobody new'); };
    expect(said('@Mum by text\n"call me"', { newcomer })).toEqual([['Mum', 'text', 'call me']]);
    expect(scenePiecesOf({ text: 'Mum (by text): call me' }, [ada])).toEqual([{ role: 'character', name: 'Mum', via: 'text', text: 'call me' }]);
    expect(said('@Pell by text\nhey', { out: (name) => name === 'Pell' })).toEqual([]);
  });

  it('is read from a page that uses no tags at all', () => {
    expect(said('Your phone buzzes.\n\nAda (by text): on my way\n\nBen looks up.', { answerer: ben })).toEqual([
      [null, null, 'Your phone buzzes.'], ['Ada Vell', 'text', 'on my way'], [null, null, 'Ben looks up.']
    ].map((row) => (row[0] === 'Ada Vell' ? ['Ada', 'text', row[2]] : row)));
  });

  it('leaves a call said out loud, without the words on its tag', () => {
    expect(said('@Ada by phone\n"Hello?"')).toEqual([['Ada Vell', null, '"Hello?"']]);
  });

  it('does not take the answer from whoever was asked', () => {
    expect(said('@narration\nBen shrugs. "Maybe."\n@Ada by text\nhey', { answerer: ben })).toContainEqual(['Ben', null, '"Maybe."']);
  });

  it('keeps a letter in one piece, with its lines and its colons', () => {
    const letter = '@Ada by letter\nDear Rowan,\n\nBen: he is well.\n\nYours, Ada';
    const { prose, beats } = read(letter);
    expect(beats).toEqual([{ role: 'character', text: 'Dear Rowan,\nBen: he is well.\nYours, Ada', speakerId: 'ada', kind: 'cast', name: 'Ada Vell', via: 'letter' }]);
    expect(scenePiecesOf({ text: `${prose}\n\nIt smells of rain.` }, [ada, ben]).map((p) => [p.via ?? null, p.text])).toEqual([
      ['letter', 'Dear Rowan,\nBen: he is well.\nYours, Ada'], [null, 'It smells of rain.']
    ]);
  });

  it('goes on in the same message when the reply was cut off inside it', () => {
    const first = read('@Ada by text\nthe thing about ben is');
    const rest = parseBeats('he never asks', here, { offstage: [ada], carry: first.beats[0] })!;
    expect(joinContinuation({ text: first.prose, beats: first.beats }, { text: rest.prose, beats: rest.beats }).text)
      .toBe('Ada Vell (by text): the thing about ben is he never asks');
    const spoken = parseBeats('@Ben\n"Ada again?"', here, { offstage: [ada], carry: first.beats[0] })!;
    expect(beatsToProse(joinContinuation({ text: first.prose, beats: first.beats }, { text: spoken.prose, beats: spoken.beats }).beats!))
      .toBe('Ada Vell (by text): the thing about ben is\n\nBen: "Ada again?"');
  });
});

describe('what the player’s line sends', () => {
  const people = [
    { id: 'ada', name: 'Ada Vell', aliases: ['Bee'], pronouns: 'she/her' }, { id: 'ben', name: 'Ben Marsh', pronouns: 'he/him' }, { id: 'will', name: 'Will' }
  ];
  const sent = (line: string, last?: string, by: 'text' | 'letter' = 'text') => sentInLine(line, by, people, last);

  it('is found however it is put', () => {
    for (const line of [
      'I text Ada "on my way"', 'text Ada: on my way', '*texts Ada* "on my way"', 'I pull out my phone and text Ada Vell. "on my way"',
      'I send Ada a quick text: "on my way"', 'I send a message to Bee, "on my way"', 'Text to Ada: on my way', 'I text Ada and say "on my way"',
      '"Hang on," I tell Ben, and text Ada under the table: "on my way"', 'I message Ada back “on my way” and put the phone away.', 'I shoot Ada a text - "on my way"'
    ]) expect(sent(line), line).toEqual({ to: 'ada', text: 'on my way' });
  });

  it('goes to whoever they were writing with, or says that it does not say', () => {
    expect(sent('I text her back "ok"', 'ada')).toEqual({ to: 'ada', text: 'ok' });
    expect(sent('I text back: ok', 'ben')).toEqual({ to: 'ben', text: 'ok' });
    expect(sent('I reply to her message: "ok,"', 'ada')).toEqual({ to: 'ada', text: 'ok' });
    expect(sent('I reply to Ada’s text "ok"', 'ben')).toEqual({ to: 'ada', text: 'ok' });
    // Whoever was just named, unless it cannot be them.
    expect(sent('I wave at Ben and text him "ok"', 'ada')).toEqual({ to: 'ben', text: 'ok' });
    expect(sent('I wave at Ben and text her "ok"', 'ada')).toEqual({ to: 'ada', text: 'ok' });
    expect(sent('I text her "ok"', 'ben')).toEqual({ text: 'ok' });
    expect(sent('I text her "ok"')).toEqual({ text: 'ok' });
    expect(sent('I text my landlord "the heating is out again"')).toEqual({ text: 'the heating is out again' });
  });

  it('finds "my sister" by what somebody is, when only one person is that', () => {
    const cast = [
      { id: 'tess', name: 'Tess Hale', role: 'night nurse · your older sister' }, { id: 'ben', name: 'Ben', role: 'landlord of the Anchor — your friend' },
      { id: 'ada', name: 'Ada', role: 'registrar, your friend' }
    ];
    const to = (line: string) => sentInLine(line, 'text', cast)?.to;
    expect(to('I text my sister "you up?"')).toBe('tess');
    expect(to('I text my older sister about Ben: he is late again')).toBe('tess');
    expect(to('I send the night nurse a text: "any news?"')).toBe('tess');
    expect(to('I text the landlord: the heating is out')).toBe('ben');
    expect(to('I text my Ada "come home"')).toBe('ada');
    // Two friends, or nobody who is that.
    expect(to('I text my friend "you up?"')).toBeUndefined();
    expect(to('I text my boss "sick today"')).toBeUndefined();
  });

  it('is nothing when they only talk, report it, or do not send it', () => {
    for (const line of [
      '"Text me when you get there," I tell Ada.', 'I text Ada that I am running late.', 'I text Ada and look up. "Sorry," I say.',
      'I put down the text from Ada. "She is fine."', 'Ada texts Ben "where are you"', 'I almost text Ada "I miss you".', 'I write "I miss you" to nobody.',
      'I text Ada "I miss you" and delete it before it goes.', 'I ask Ada "did you text Ben?"', 'I told Ada: we should go', 'I don’t text Ada "sorry".',
      'I wrote Ada a song. "It goes like this," I say.', 'I text Ada, laughing. "Like that," I say.', 'I write Ada a letter: "Dear Ada"', '"I will text Ada," I say. "Tonight."', 'Ada texts me "come home"', 'I hand Ada the note. "Read it."'
    ]) expect(sent(line), line).toBeUndefined();
  });

  it('is a letter where people write letters', () => {
    expect(sent('I write Ada a letter: "Dear Ada,\nI am well."', undefined, 'letter')).toEqual({ to: 'ada', text: 'Dear Ada,\nI am well.' });
    expect(sent('I write to Ada. "Come at once."', undefined, 'letter')).toEqual({ to: 'ada', text: 'Come at once.' });
  });
});
