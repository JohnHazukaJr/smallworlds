import { describe, expect, it } from 'vitest';
import { DEPARTED_LOCATION } from './ai/characterWeight';
import { buildMessagePrompt, phoneShot, photoScene, safeReply, textVoicePrompt, type MessageScene } from './ai/messages';
import { captionOnPhoto } from './components/MessagesPhoto';
import { imageSizeCandidates, openRouterImageBody } from './ai/image';
import {
  DEFAULT_MEDIUM, answeredAfter, chatIntimacy, hasTheirNumber, inviteDay, invitesMissed, leftOnRead, nextInvite, readInvite, standingUp, unansweredRun, memoryDue, messageContacts, noNumberYet, normalizeMedium, nothingToSay, parseReply, photoAllowed, repeatedHabits, threadWith,
  typingPause, whoMightText, withYouNow, forwardable, forwardTargets
} from './messaging';
import type { Character, ContinuityFact, Episode, Season, TextMessage, Turn, World } from './types';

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
  it('is anyone they know and have a number for, still in the story', () => {
    expect(messageContacts([rowan, mara, ada, stranger, gone]).map((c) => c.id)).toEqual(['mara']);
    expect(noNumberYet([rowan, mara, ada, stranger, gone]).map((c) => c.id)).toEqual(['ada']);
  });

  it('has the number of close ties, anyone already written to, and whoever the story or the author says', () => {
    expect(hasTheirNumber(mara, rowan)).toBe(true);
    expect(hasTheirNumber(ada, rowan)).toBe(false);
    expect(hasTheirNumber(ada, rowan, [msg('player', 'hi', 1, { characterId: 'ada' })])).toBe(true);
    expect(hasTheirNumber({ ...ada, inPhone: true } as Character, rowan)).toBe(true);
    expect(hasTheirNumber({ ...mara, inPhone: false } as Character, rowan)).toBe(false);
    const tie = (kind: string) => person({ id: 'z', relationships: [{ targetId: 'you', kind, note: '' }] as Character['relationships'] });
    for (const kind of ['older sister', 'Coworker', 'ex-girlfriend', 'next-door neighbor', 'classmate']) expect(hasTheirNumber(tie(kind), rowan)).toBe(true);
    for (const kind of ['rival', 'acquaintance', 'stranger at the bar', 'creditor']) expect(hasTheirNumber(tie(kind), rowan)).toBe(false);
  });

  it('is nobody without a player character', () => {
    expect(messageContacts([mara, ada])).toEqual([]);
  });
});

const said = (text: string, style: Parameters<typeof parseReply>[1] = 'phone') => parseReply(text, style, 'Mara Vell').bubbles.map((b) => b.text);

describe('a reply as messages', () => {
  it('splits on blank lines and drops name tags and wrapping quotes', () => {
    expect(said('Mara: "you up?"\n\nthe mill flooded again')).toEqual(['you up?', 'the mill flooded again']);
  });

  it('keeps a letter whole', () => {
    expect(said('Dear Rowan,\n\nThe river is high.\n\nYours, M.', 'letter')).toEqual(['Dear Rowan,\n\nThe river is high.\n\nYours, M.']);
  });

  it('sends at most four messages', () => {
    expect(said('a\n\nb\n\nc\n\nd\n\ne\n\nf')).toEqual(['a', 'b', 'c', 'd\ne\nf']);
  });

  it('reads a photo, with the rest of its paragraph as the caption', () => {
    expect(parseReply('hang on\n\n[photo: Mara on the mill steps, wet hair, grinning] told you it flooded', 'phone', 'Mara').bubbles).toEqual([
      { text: 'hang on' },
      { text: 'told you it flooded', photo: 'Mara on the mill steps, wet hair, grinning' }
    ]);
    expect(parseReply('[Sends a selfie: Mara in bed, sleepy]', 'phone', 'Mara').bubbles).toEqual([{ text: '', photo: 'Mara in bed, sleepy' }]);
  });

  it('sends one photo at most, none by telegram, and encloses it with a letter', () => {
    expect(parseReply('[photo: one]\n\n[photo: two]\n\nok', 'phone', 'Mara').bubbles).toEqual([{ text: '', photo: 'one' }, { text: 'ok' }]);
    expect(parseReply('ARRIVED STOP [photo: the station]', 'telegram', 'Mara').bubbles).toEqual([{ text: 'ARRIVED STOP' }]);
    expect(parseReply('Dear Rowan,\n\n[sketch: the harbour at dawn]\n\nM.', 'letter', 'Mara').bubbles[1]).toEqual({ text: '', photo: 'the harbour at dawn' });
  });

  it('never shows a broken tag', () => {
    for (const raw of ['ok [photo]', 'ok [photo: ]', 'ok [react: ]', 'ok [react: banana]', 'ok [photo: Mara by the wa']) {
      expect(said(raw).join(' '), raw).not.toMatch(/\[|photo|react/i);
    }
    // Cut off by the length limit, it is still a photo, and what follows is still said.
    expect(parseReply('[photo: Mara by the water\n\nso yeah', 'phone', 'Mara').bubbles).toEqual([{ text: '', photo: 'Mara by the water' }, { text: 'so yeah' }]);
  });

  it('reads a reaction, alone or with words, and leaves other brackets be', () => {
    expect(parseReply('[react: thumbs up]', 'phone', 'Mara')).toEqual({ bubbles: [], reaction: 'thumbs' });
    expect(parseReply('[react: heart]\n\nyou idiot', 'phone', 'Mara')).toEqual({ bubbles: [{ text: 'you idiot' }], reaction: 'heart' });
    expect(said('it says [closed] on the door')).toEqual(['it says [closed] on the door']);
  });

  it('knows a person with nothing to say from one who says nothing much', () => {
    expect(nothingToSay('[nothing]')).toBe(true);
    expect(nothingToSay('nothing much, you?')).toBe(false);
    expect(said('Nothing.')).toEqual(['Nothing.']);
  });

  it('takes longer to type more, within reason', () => {
    expect(typingPause({ text: 'k' })).toBeLessThan(typingPause({ text: 'the mill flooded again' }));
    expect(typingPause({ text: 'x'.repeat(900) })).toBeLessThanOrEqual(2800);
  });
});

describe('who is in the room', () => {
  const scene = { status: 'active', castIds: ['you', 'mara'], storyDay: 5 } as const;
  const at = (over: object = {}) => withYouNow({ episode: { ...scene, castIds: [...scene.castIds] }, begun: true, playerId: 'you', ...over });

  it('is everyone in the scene but the player', () => {
    expect([...at()]).toEqual(['mara']);
  });

  it('is nobody once they leave, or the chapter is over', () => {
    expect(at({ episode: { ...scene, castIds: ['you'] } }).size).toBe(0);
    expect(at({ episode: { ...scene, castIds: ['you', 'mara'], status: 'ended' } }).size).toBe(0);
    expect(at({ episode: null }).size).toBe(0);
  });

  it('is nobody when days pass between chapters, until the new scene begins', () => {
    const previous = { storyDay: 3, storyDayEnd: 4 };
    expect(at({ previous, begun: false }).size).toBe(0);
    expect(at({ previous, begun: true }).size).toBe(1);
    // A chapter that closes on its own goes straight on in the same room.
    expect(at({ previous: { storyDay: 3, storyDayEnd: 5 }, begun: false }).size).toBe(1);
  });
});

describe('what a chat may hold', () => {
  const adult = person({ id: 'm', name: 'Mara', age: '34', sexting: true });
  const you = person({ id: 'you', name: 'Rowan', age: '30', isPlayer: true });
  const teen = person({ id: 'p', name: 'Pip Marsh', age: '15', sexting: true });

  it('is explicit only when switched on, between adults', () => {
    expect(chatIntimacy(adult, you)).toBe(true);
    expect(chatIntimacy({ ...adult, sexting: undefined }, you)).toBe(false);
    expect(chatIntimacy(teen, you)).toBe(false);
    expect(chatIntimacy(adult, { ...you, age: '16' })).toBe(false);
  });

  it('holds photos to the same rule', () => {
    expect(photoAllowed('Mara, topless in the mirror', adult, you)).toBe(true);
    expect(photoAllowed('Mara, topless in the mirror', { ...adult, sexting: false }, you)).toBe(false);
    expect(photoAllowed('Mara laughing on the pier', { ...adult, sexting: false }, you)).toBe(true);
    expect(photoAllowed('Pip in a sultry pose', teen, you)).toBe(false);
    expect(photoAllowed('Pip holding up a fish', teen, you)).toBe(true);
  });

  it('never lets someone under 18 into an explicit one', () => {
    expect(photoAllowed('Mara, naked, with Pip', adult, you, [adult, you, teen])).toBe(false);
    expect(photoAllowed('Mara, naked, with a schoolgirl', adult, you, [adult, you])).toBe(false);
  });
});

describe('who might write first', () => {
  const lover = person({ id: 'l', name: 'Lena', relationships: [{ targetId: 'you', kind: 'lover', note: '' }] as Character['relationships'] });
  const cast = [rowan, mara, ada, lover, gone];
  const ask = (over: Partial<Parameters<typeof whoMightText>[0]> = {}) =>
    whoMightText({ characters: cast, messages: [], here: new Set(), episodeId: 'e', ...over })?.id;
  const firstText = (id: string, at: number, over: Partial<TextMessage> = {}) =>
    msg('them', 'hey', at, { id: `f${id}`, characterId: id, read: true, first: { episodeId: 'e' }, ...over });

  it('is the closest person who is not in the room', () => {
    expect(ask()).toBe('l');
    expect(ask({ here: new Set(['l']) })).toBe('mara');
    expect(ask({ here: new Set(['l', 'mara', 'ada']) })).toBeUndefined();
  });

  it('is nobody whose last message is still waiting', () => {
    expect(ask({ messages: [msg('them', 'you there?', 1, { characterId: 'l', read: false })] })).toBe('mara');
    expect(ask({ messages: [firstText('l', 1, { first: { episodeId: 'old' } })] })).toBe('mara');
    expect(ask({ messages: [firstText('l', 1, { first: { episodeId: 'old' } }), msg('player', 'hi', 2, { characterId: 'l' })] })).toBe('l');
  });

  it('sends one nudge after a day unanswered, then waits', () => {
    const waiting = msg('them', 'you around?', 1, { characterId: 'l', read: true, storyDay: 10 });
    expect(ask({ messages: [waiting], today: 10 })).toBe('mara');
    expect(ask({ messages: [waiting], today: 11 })).toBe('l');
    const nudged = msg('them', 'hello??', 2, { characterId: 'l', read: true, storyDay: 11, followUp: true });
    expect(ask({ messages: [waiting, nudged], today: 14 })).toBe('mara');
    expect(ask({ messages: [waiting, nudged, msg('player', 'sorry!', 3, { characterId: 'l', storyDay: 14 })], today: 14 })).toBe('l');
  });

  it('texts mid-scene once a chapter, apart from the ones between chapters', () => {
    const between = [firstText('l', 1), msg('player', 'hi', 2, { characterId: 'l' }), firstText('mara', 3), msg('player', 'hi', 4)];
    expect(ask({ messages: between })).toBeUndefined();
    expect(ask({ messages: between, during: true })).toBe('l');
    expect(ask({ messages: [...between, firstText('ada', 5, { first: { episodeId: 'e', during: true } })], during: true })).toBeUndefined();
  });

  it('stops at two a chapter, never the same person twice', () => {
    expect(ask({ messages: [firstText('l', 1), msg('player', 'hi', 2, { characterId: 'l' })] })).toBe('mara');
    expect(ask({ messages: [firstText('l', 1), firstText('mara', 2)] })).toBeUndefined();
  });
});

describe('left on read', () => {
  it('counts story days since their last unanswered message, read or only delivered', () => {
    const t = [msg('player', 'hi', 1, { storyDay: 3 }), msg('them', 'hey', 2, { storyDay: 3, read: true }), msg('them', 'so?', 3, { storyDay: 4, read: false })];
    expect(leftOnRead(t, 6)).toEqual({ days: 2, seen: false });
    expect(leftOnRead(t.map((m) => ({ ...m, read: true })), 6)).toEqual({ days: 2, seen: true });
    expect(leftOnRead([...t, msg('player', 'sorry', 4, { storyDay: 6 })], 6)).toBeNull();
  });

  it('knows how long the player took to answer', () => {
    const t = [msg('them', 'hey', 1, { storyDay: 3 }), msg('player', 'sorry, busy', 2, { storyDay: 5 })];
    expect(answeredAfter(t)).toBe(2);
    expect(answeredAfter([msg('them', 'hey', 1, { storyDay: 3 }), msg('player', 'hi', 2, { storyDay: 3 })])).toBe(0);
    expect(answeredAfter([msg('them', 'hey', 1, { storyDay: 3 })])).toBe(0);
  });
});

describe('the light memory', () => {
  it('is due once both sides have said something since the last one, three messages in all', () => {
    const thread = [msg('player', 'meet at 8?', 1), msg('them', 'yes', 2)];
    expect(memoryDue(thread)).toBe(false);
    expect(memoryDue([...thread, msg('player', 'see you', 3)])).toBe(true);
    expect(memoryDue([msg('player', 'a', 1), msg('player', 'b', 2), msg('player', 'c', 3)])).toBe(false);
    expect(memoryDue([...thread, msg('them', 'see you', 3)].map((m) => ({ ...m, remembered: true })))).toBe(false);
  });

  it('reads one thread in order', () => {
    const all = [msg('them', 'b', 2), msg('player', 'a', 1), { ...msg('player', 'other', 0), characterId: 'ada' }];
    expect(threadWith(all, 'mara').map((m) => m.text)).toEqual(['a', 'b']);
  });
});

describe('habits they keep repeating', () => {
  it('names an opener used twice and an emoji used three times, only theirs', () => {
    const t = [
      msg('them', 'Honestly I think so 🙂', 1), msg('player', 'Honestly I think so too 🙂', 2),
      msg('them', 'honestly, I think not 🙂', 3), msg('them', 'fine 🙂', 4), msg('them', 'ok 😂', 5)
    ];
    expect(repeatedHabits(t)).toEqual(['"honestly i…"', '🙂']);
  });

  it('is empty when nothing repeats', () => {
    expect(repeatedHabits([msg('them', 'hey there you', 1), msg('them', 'what now then', 2)])).toEqual([]);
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
  const s2 = { id: 's2', number: 2, premise: '', bible: { recap: '', carriedBeats: [], offscreenChanges: '' } } as unknown as Season;
  const ch = (n: number, recap: string, status: Episode['status'] = 'ended') => ({
    id: `e${n}`, number: n, title: '', status, castIds: ['you', 'mara'], wrap: recap ? { recap, beats: [] } : undefined,
    storyDay: 38 + n, guests: []
  } as unknown as Episode);
  const scene: MessageScene = {
    world, season: s2, chapters: [ch(0, 'Rowan came home and the mill burned.'), ch(1, 'Mara took the ferry contract.'), ch(2, '', 'active')],
    episode: ch(2, '', 'active'), characters: [rowan, mara, ada], today: 40, began: new Map([['e0', 1], ['e1', 1]]),
    continuity: [{ id: 'f1', text: 'The ferry runs at dawn only.', pinned: true, createdAt: 1 } as unknown as ContinuityFact],
    threads: [], calendarEvents: [],
    lived: new Map([['mara', {
      chapters: new Set(['e1']), chats: new Set(),
      lastScene: { episodeId: 'e1', lines: [{ turn: { id: 't1', role: 'user', text: 'I pocket the ledger.', createdAt: 1 } as unknown as Turn }] }
    }]]),
    here: new Set()
  };

  it('has their voice, what they lived through and the world rules', () => {
    const { system, messages } = buildMessagePrompt(scene, mara, [msg('player', 'you up?', 1)], DEFAULT_MEDIUM);
    expect(system).toContain('- yesterday: Mara took the ferry contract.');
    expect(system).not.toContain('the mill burned');
    expect(system).toContain('The ferry runs at dawn only.');
    expect(system).toContain('Nobody swims the harbour and lives.');
    expect(system).toContain('The tide-court rules on every debt.');
    expect(system).toContain('[Rowan]: I pocket the ledger.');
    expect(system).toContain('clipped, dry');
    expect(system).toContain('Mara Vell and Rowan are apart.');
    expect(system).toContain('What is said here is real');
    expect(system).not.toMatch(/does not move the story|plan only in general terms/);
    expect(messages).toEqual([{ role: 'user', content: 'you up?' }]);
  });

  it('leaves the latest scene out for someone who was not in it', () => {
    const { system } = buildMessagePrompt(scene, ada, [msg('player', 'hi', 1)], DEFAULT_MEDIUM);
    expect(system).not.toContain('I pocket the ledger.');
    expect(system).toContain('does not know where Rowan is');
  });

  it('an answer to their story says which post it answers', () => {
    const { messages } = buildMessagePrompt(scene, mara, [msg('player', 'congrats!!', 2, { storyReply: 'a photo of the regatta cup' })], DEFAULT_MEDIUM);
    expect(messages[0].content).toBe('[replying to your story: a photo of the regatta cup] congrats!!');
  });

  it('shows a passed-on message for what it is, and asks for a reaction in step with the one who wrote it', () => {
    const shown = msg('player', '', 2, { characterId: 'ada', forwarded: { fromId: 'mara', fromName: 'Mara Vell', text: 'meet me at the mill' } });
    const { messages } = buildMessagePrompt(scene, ada, [shown], DEFAULT_MEDIUM);
    const said = messages.map((m) => m.content).join('\n');
    expect(said).toContain('[forwarded from Mara Vell: "meet me at the mill"]');
    expect(said).toContain('has just shown Ada a message Mara Vell sent Rowan');
    const later = buildMessagePrompt(scene, ada, [shown, msg('them', 'why show me this', 3, { characterId: 'ada' })], DEFAULT_MEDIUM);
    expect(later.messages.map((m) => m.content).join('\n')).not.toContain('has just shown');
  });

  it('sets what a chat may hold by the person, not the world', () => {
    const on = { ...mara, age: '34', looks: { bust: 'small', intimate: 'a scar below the hip' }, sexting: true } as Character;
    const ask = (p: Character, mature: boolean) =>
      buildMessagePrompt({ ...scene, world: { ...world, ai: { ...world.ai, mature } } }, p, [msg('player', 'hi', 1)], DEFAULT_MEDIUM).system;
    for (const mature of [true, false]) {
      expect(ask(on, mature)).toContain('can sext here');
      expect(ask(on, mature)).toContain('a scar below the hip');
      const off = ask({ ...on, sexting: false }, mature);
      expect(off).not.toContain('can sext here');
      expect(off).not.toContain('a scar below the hip');
      expect(off).not.toContain('private adult world');
      expect(off).toContain('Nothing explicit');
      const young = ask({ ...on, age: '16' }, mature);
      expect(young).toContain('Nothing romantic, suggestive or sexual');
      expect(young).not.toContain('a scar below the hip');
    }
  });

  it('knows how they look, and reads photos and reactions back', () => {
    const seen = { ...mara, appearance: 'Tall, cropped grey hair.' } as Character;
    const thread = [
      msg('them', 'look', 1, { photo: { shows: 'the flooded mill' }, reaction: 'wow' }),
      msg('player', 'is that the wheel?', 2, { reaction: 'laugh' })
    ];
    const { system, messages } = buildMessagePrompt(scene, seen, thread, DEFAULT_MEDIUM);
    expect(system).toContain('cropped grey hair');
    expect(messages.map((m) => m.content).join('\n')).toContain('[photo: the flooded mill] look');
    expect(messages.map((m) => m.content).join('\n')).toContain('(Rowan reacted to the photo: wow.)');
    expect(messages.map((m) => m.content).join('\n')).toContain('[react: laugh]');
  });

  it('tells them they were left on read, or answered late', () => {
    const left = buildMessagePrompt(scene, mara, [msg('them', 'drink later?', 1, { storyDay: 38, read: true })], DEFAULT_MEDIUM, { first: true });
    expect(left.messages.at(-1)?.content).toContain('Rowan read Mara Vell\'s last message 2 days ago and never answered');
    const unopened = buildMessagePrompt(scene, mara, [msg('them', 'drink later?', 1, { storyDay: 39 })], DEFAULT_MEDIUM, { first: true });
    expect(unopened.messages.at(-1)?.content).toContain('delivered, not read');
    const late = buildMessagePrompt(scene, mara, [msg('them', 'drink later?', 1, { storyDay: 37 }), msg('player', 'sorry', 2, { storyDay: 40 })], DEFAULT_MEDIUM);
    expect(late.messages.at(-1)?.content).toContain('Rowan answers 3 days after');
  });

  it('writes mid-scene from their own day, not told that Rowan has company', () => {
    const { messages } = buildMessagePrompt(scene, mara, [], DEFAULT_MEDIUM, { first: true, during: true });
    expect(messages.at(-1)?.content).toContain("out of Mara Vell's own day");
    expect(messages.at(-1)?.content).not.toMatch(/busy|other people/);
  });

  it('asks them whether they would write first', () => {
    const { messages } = buildMessagePrompt(scene, mara, [], DEFAULT_MEDIUM, { first: true });
    expect(messages).toHaveLength(1);
    expect(messages[0].content).toContain('[nothing]');
  });

  it('pictures a photo as they took it, where they are', () => {
    const asked = photoScene(mara, 'Mara grinning', 'phone');
    expect(asked).toContain('Mara Vell');
    expect(asked).toContain('Phone selfie');
    expect(asked).toContain("front camera at arm's length");
    expect(asked).toContain('no retouching');
    expect(asked).toContain('The Mill');
    expect(photoScene(mara, 'the flooded mill wheel', 'phone')).toContain('Quick phone snapshot');
    expect(photoScene(mara, 'in the bathroom mirror, black dress', 'phone')).toContain('phone held up and visible in hand');
    expect(photoScene(mara, 'Mara grinning', 'letter')).toContain('enclosed in a letter');
  });

  it('tells a selfie from a mirror shot from a snapshot', () => {
    expect(phoneShot(mara, 'Mara in her new coat')).toBe('selfie');
    expect(phoneShot(mara, 'selfie at the bus stop')).toBe('selfie');
    expect(phoneShot(mara, 'she is lying on the bed, smiling')).toBe('selfie');
    expect(phoneShot(mara, 'full-length mirror, gym clothes')).toBe('mirror');
    expect(phoneShot(mara, 'the sunset over the harbour')).toBe('snapshot');
    expect(phoneShot(mara, 'a plate of oysters at the Long Room')).toBe('snapshot');
  });

  it('sends phone photos as a phone screen', () => {
    expect(openRouterImageBody({ model: 'm', prompt: 'p', shape: 'story' }).aspect_ratio).toBe('9:16');
    expect(imageSizeCandidates('story')[0]).toBe('1024x1536');
  });

  it('puts a short one-line caption across a phone photo only', () => {
    expect(captionOnPhoto({ text: 'guess where 👀' }, 'phone')).toBe(true);
    expect(captionOnPhoto({ text: 'guess where' }, 'letter')).toBe(false);
    expect(captionOnPhoto({ text: '' }, 'phone')).toBe(false);
    expect(captionOnPhoto({ text: 'x'.repeat(41) }, 'phone')).toBe(false);
    expect(captionOnPhoto({ text: 'one\ntwo' }, 'phone')).toBe(false);
  });

  it('never tells them what they must not know, from the card, a note on it, or the story', () => {
    const noted = { ...mara, customInstructions: 'She is quick to laugh. She does not know Rowan forged the harbour ledger.' } as Character;
    const facts = [{ id: 'f2', text: 'Rowan forged the harbour ledger himself.', source: 'auto', knownBy: ['mara'], createdAt: 2 } as unknown as ContinuityFact];
    const { system } = buildMessagePrompt({ ...scene, continuity: facts }, noted, [msg('player', 'hi', 1)], DEFAULT_MEDIUM);
    expect(system).toContain('She is quick to laugh.');
    expect(system).not.toMatch(/forged/);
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

  it('types the way they do, and is told what they keep repeating', () => {
    const typed = { ...mara, textVoice: 'all lowercase, no full stops, sends three in a row' } as Character;
    const thread = [
      msg('them', 'okay so the ferry is late 😭', 1), msg('player', 'ha', 2),
      msg('them', 'okay so guess who called 😭', 3), msg('player', 'who', 4),
      msg('them', 'your uncle 😭', 5)
    ];
    const { system } = buildMessagePrompt(scene, typed, thread, DEFAULT_MEDIUM);
    expect(system).toContain('How Mara Vell types: all lowercase, no full stops, sends three in a row.');
    expect(system).toContain('"okay so…"');
    expect(system).toContain('😭');
    expect(system).not.toContain('usually one to three short ones');
    const plain = buildMessagePrompt(scene, mara, [msg('player', 'hi', 1)], DEFAULT_MEDIUM).system;
    expect(plain).toContain('as someone of their age and upbringing would');
    expect(plain).not.toContain('kept using');
  });

  it('asks how someone types from their age, card and world', () => {
    const teen = { ...mara, age: '16', role: 'student', exampleLines: ['no way, seriously?'] } as Character;
    const { system, user } = textVoicePrompt(world, teen, DEFAULT_MEDIUM);
    expect(system).toContain('a teenager writes like a teenager of their time');
    expect(system).toContain('No dialect or words from another language');
    expect(user).toContain('Mara Vell, 16 — student');
    expect(user).toContain('no way, seriously?');
    expect(user).toContain('floods every spring');
  });

  it('takes a leaked secret out of a reply and keeps the rest', () => {
    const reply = 'Ferry was late again.\n\nI know you forged the harbour ledger yourself, Rowan. Anyway, dinner?';
    const safe = safeReply(reply, mara);
    expect(safe).toContain('Ferry was late again.');
    expect(safe).toContain('Anyway, dinner?');
    expect(safe).not.toMatch(/forged/);
  });
});

describe('invites', () => {
  const week = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const weekdayOf = (d: number) => week[d % 7]; // day 10 is a Thursday

  it('reads what, where and when, with or without a place', () => {
    expect(readInvite('drinks · the Rusty Hook · Friday 8pm')).toEqual({ what: 'drinks', where: 'the Rusty Hook', when: 'Friday 8pm' });
    expect(readInvite('a walk | tomorrow')).toEqual({ what: 'a walk', where: '', when: 'tomorrow' });
    expect(readInvite('just this')).toBeUndefined();
  });

  it('works out the day from the words, and unclear means tomorrow', () => {
    expect(inviteDay('tonight at 9', 10, weekdayOf)).toBe(10);
    expect(inviteDay('tomorrow', 10, weekdayOf)).toBe(11);
    expect(inviteDay('in 3 days', 10, weekdayOf)).toBe(13);
    expect(inviteDay('Friday 8pm', 10, weekdayOf)).toBe(11);
    expect(inviteDay('next Thursday', 10, weekdayOf)).toBe(10);
    expect(inviteDay('next week', 10, weekdayOf)).toBe(17);
    expect(inviteDay('sometime', 10, weekdayOf)).toBe(11);
  });

  it('reads an invite out of a reply and keeps it on its bubble', () => {
    const { bubbles } = parseReply('come out with me\n[invite: drinks · the Rusty Hook · Friday 8pm]', 'phone', 'Mara');
    expect(bubbles.some((b) => b.invite?.where === 'the Rusty Hook')).toBe(true);
    expect(bubbles.map((b) => b.text).join(' ')).not.toContain('[invite');
  });

  it('finds the nearest plan said yes to, and the ones gone by', () => {
    const plan = (id: number, day: number, status: 'yes' | 'open' = 'yes') =>
      msg('them', 'x', id, { invite: { what: `p${id}`, where: '', when: '', day, status } });
    const all = [plan(1, 14), plan(2, 12), plan(3, 11, 'open'), plan(4, 9)];
    expect(nextInvite(all, 10)?.invite?.what).toBe('p2');
    expect(invitesMissed(all, 10).map((m) => m.invite?.what)).toEqual(['p4']);
  });

  it('a tapped answer counts as answering, and a no-show stays raised until the player writes', () => {
    const answered = msg('them', 'drinks?', 1, { invite: { what: 'drinks', where: '', when: '', day: 3, status: 'yes' } });
    expect(unansweredRun([answered])).toEqual([]);
    const missed = { ...answered, invite: { ...answered.invite!, status: 'missed' as const } };
    expect(standingUp([missed])?.what).toBe('drinks');
    expect(standingUp([missed, msg('player', 'sorry!!', 2)])).toBeNull();
  });
});

describe('passing a message on', () => {
  const lena = person({ id: 'mara', name: 'Mara Vell', age: '30' });
  const you = person({ id: 'you', name: 'Rowan', isPlayer: true, age: '31' });
  const kid = person({ id: 'mara', name: 'Mara Vell', age: '15' });

  it('their ordinary messages and photos can be passed on', () => {
    expect(forwardable(msg('them', 'the ferry is late again', 1), lena, you)).toBe(true);
    expect(forwardable(msg('them', '', 1, { photo: { shows: 'the flooded mill' } }), lena, you)).toBe(true);
  });

  it('never the player\'s own, an explicit photo, anything sexual, or anything from a chat with an under-18', () => {
    expect(forwardable(msg('player', 'hi', 1), lena, you)).toBe(false);
    expect(forwardable(msg('them', '', 1, { photo: { shows: 'Mara', explicit: true } }), lena, you)).toBe(false);
    expect(forwardable(msg('them', 'I want you naked in my bed', 1), lena, you)).toBe(false);
    expect(forwardable(msg('them', 'the ferry is late again', 1), kid, you)).toBe(false);
  });

  it('goes to anyone else in the phone who is not in the room', () => {
    expect(forwardTargets([lena, ada, stranger], lena, new Set(['st'])).map((c) => c.id)).toEqual(['ada']);
  });
});
