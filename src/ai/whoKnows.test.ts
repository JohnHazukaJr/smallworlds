import { describe, expect, it } from 'vitest';
import type { CalendarEvent, Character, ContinuityFact, Episode, OpenThread, Turn, TurnBeat } from '../types';
import {
  datesTheyKnow, inTheOpen, instructionFor, knowsFact, knowsThread, lastSeenIn, loreTheyKnow, ownCard, recapFor, sawAll, thereThroughout, untilTheyLeft,
  lastTogether, wasThere, whatTheyAllKnow, whatTheyKnow, worldTheyKnow, type Lived, type StoryOnFile
} from './whoKnows';

const person = (id: string, name: string, over: Partial<Character> = {}) => ({
  id, worldId: 'w', name, isPlayer: false, mustNotKnow: '', memories: [], relationships: [], ...over
}) as unknown as Character;
const you = person('you', 'Rowan Tate', { isPlayer: true });
const mara = person('mara', 'Mara Vell');
const jo = person('jo', 'Jo Park');
const ada = person('ada', 'Ada');
const everyone = [you, mara, jo, ada];

let at = 0;
const line = (over: Partial<Turn> = {}): Turn => ({
  id: `t${++at}`, episodeId: 'e1', worldId: 'w', role: 'narrator', mode: null, text: 'Rain.', createdAt: at, ...over
}) as Turn;
const says = (id: string, text = '"Hm."'): TurnBeat => ({ role: 'character', kind: 'cast', speakerId: id, text }) as TurnBeat;

describe('who was there', () => {
  it('goes by what the lines say, once they do', () => {
    const lines = [line({ seenBy: ['you', 'mara'] }), line({ seenBy: ['you', 'mara', 'jo'] }), line({ seenBy: ['you', 'jo'] })];
    expect(wasThere(lines, 'mara', ['you', 'jo'])).toEqual([true, true, false]);
    expect(sawAll(lines, ['you', 'jo'])).toEqual(['you']);
  });

  it('works it out for older lines: from the first they were heard in to the last', () => {
    const lines = [line(), line({ beats: [says('mara')] }), line(), line({ toCharacterId: 'mara', role: 'user' }), line(), line()];
    expect(wasThere(lines, 'mara', ['you'])).toEqual([false, true, true, true, false, false]);
    expect(wasThere(lines, 'mara', ['you', 'mara'])).toEqual([false, true, true, true, true, true]);
  });

  it('does not take someone silent for a long while to have stayed', () => {
    const lines = [line({ beats: [says('mara')] }), ...Array.from({ length: 10 }, () => line()), line({ beats: [says('mara')] })];
    expect(wasThere(lines, 'mara', ['you']).filter(Boolean)).toHaveLength(2);
  });

  it('never guesses for someone the lines never heard', () => {
    expect(wasThere([line(), line()], 'ada', ['you', 'ada'])).toEqual([false, false]);
  });

  it('a chapter is theirs when they were there for nearly all of it, not counting the author\'s directions', () => {
    const lines = [
      line({ role: 'user', mode: 'steer', text: 'Mara leaves soon.' }),
      line({ seenBy: ['you'] }), ...Array.from({ length: 11 }, () => line({ seenBy: ['you', 'mara'] }))
    ];
    expect(thereThroughout(lines, ['you', 'mara'])).toEqual(['you', 'mara']);
    expect(thereThroughout(lines.slice(0, 6), ['you', 'mara'])).toEqual(['you']);
  });

  it('what is filed is not credited to someone who left on the way', () => {
    const lines = [line({ seenBy: ['you', 'mara'] }), line({ seenBy: ['you', 'mara'] })];
    expect(sawAll(lines, ['you'])).toEqual(['you']);
  });
});

describe('the last they saw of a scene', () => {
  const chapter = (castIds: string[]) => ({ id: 'e1', castIds }) as Episode;

  it('stops where they left, and marks where they were away', () => {
    const lines = [
      line({ seenBy: ['you', 'mara'], text: 'one' }), line({ seenBy: ['you'], text: 'two' }),
      line({ seenBy: ['you', 'mara'], text: 'three' }), line({ seenBy: ['you'], text: 'four' })
    ];
    const seen = lastSeenIn(chapter(['you']), lines, 'mara');
    expect(seen?.lines.map((l) => (l ? [l.turn.text, !!l.left] : null))).toEqual([['one', true], null, ['three', true]]);
    expect(lastSeenIn(chapter(['you']), lines, 'jo')).toBeNull();
  });

  it('cuts the last line at the last thing they said, or where it leaves them', () => {
    const beats = [says('mara', '"Goodnight," she says.'), { role: 'narrator', text: 'The door shuts. You turn to Jo: the ledger is under the floor.' } as TurnBeat];
    expect(untilTheyLeft({ text: '', beats }, mara)).toBe('"Goodnight," she says.');
    expect(untilTheyLeft({ text: 'You leave Mara at the bar.\n\nAt the pier you read the letter.' }, mara)).toBe('You leave Mara at the bar.');
    expect(untilTheyLeft({ text: 'You walk to the pier and read the letter.' }, mara)).toBe('');
  });
});

describe('what may be told', () => {
  it('keeps what was said, and drops what was thought or hidden', () => {
    expect(inTheOpen('You pour her a drink. You wonder whether she knows. "It\'s a secret," you say. You slip the key into your coat without her noticing.'))
      .toBe('You pour her a drink. "It\'s a secret," you say.');
  });

  it('a recap leaves out what the player kept from the people there', () => {
    expect(recapFor([mara], 'Rowan and Mara crossed the river. Rowan lied about the ledger. He never told her, as she does not know the truth. They drank to it.'))
      .toBe('Rowan and Mara crossed the river. They drank to it.');
    expect(recapFor([person('m', 'Mara', { mustNotKnow: 'Rowan forged the harbour ledger.' })], 'They ate. Rowan spoke of the forged harbour ledger.')).toBe('They ate.');
  });

  it('what someone means to do is theirs until they say it', () => {
    expect(recapFor([mara], 'Rowan and Mara plan to meet at dawn. Rowan plans to propose. Mara wants to leave town.'))
      .toBe('Rowan and Mara plan to meet at dawn. Mara wants to leave town.');
  });

  it('their card comes without what it says they do not know, their own secrets kept', () => {
    const card = ownCard(person('mara', 'Mara', {
      summary: 'Runs the ferry. She doesn\'t know her brother is alive. Secretly paints.', customInstructions: 'Dry humour. Reveal the letter in season 2.',
      relationships: [{ targetId: 'you', kind: 'friend', note: 'Owes him. Unaware he forged the ledger.' }] as never
    }));
    expect(card.summary).toBe('Runs the ferry. Secretly paints.');
    expect(card.customInstructions).toBe('Dry humour.');
    expect(card.relationships[0].note).toBe('Owes him.');
  });

  it("an author's instruction stays, unless it gives the story away", () => {
    expect(instructionFor([mara], 'Keep it funny. The twist is that Jo is dead. Nobody knows who burned the mill.')).toBe('Keep it funny.');
  });

  it('the world is what people in it know', () => {
    const world = { line: '', bible: 'I play a heist here.\n\n## Setting\nA harbour town. Rowan owns half of it. Hidden: the mayor drowned the last one.\n\n## Tone\nWistful.' };
    const known = worldTheyKnow(world, everyone, [mara]);
    expect(known).toContain('A harbour town.');
    for (const gone of ['heist', 'Rowan', 'drowned', 'Wistful']) expect(known).not.toContain(gone);
  });

  it('and so is its lorebook, for what the last messages name', () => {
    const world = { lore: [
      { id: '1', name: 'Tide Court', text: 'It settles quarrels between boats. Rowan sat on it once. Hidden: it takes bribes. Jo is standing for the Tide Court.' },
      { id: '2', name: 'Skerry', text: 'A game with six flat stones.' }
    ] };
    const keptFrom = person('mara', 'Mara Vell', { mustNotKnow: 'Jo is standing for the Tide Court' });
    expect(loreTheyKnow(world, everyone, [keptFrom], 'did you hear about the tide court??')).toEqual(['Tide Court: It settles quarrels between boats.']);
    expect(loreTheyKnow(world, everyone, [mara], 'on my way')).toEqual([]);
  });
});

const fact = (text: string, over: Partial<ContinuityFact> = {}) => ({
  id: text, worldId: 'w', seasonId: 's', text, source: 'manual', createdAt: 50, ...over
}) as ContinuityFact;
const lived = (over: Partial<Lived> = {}): Lived => ({ chapters: new Set(), lastScene: null, chats: new Set(), ...over });

describe('who knows a fact', () => {
  const file = {
    characters: everyone, began: new Map([['e1', 10]]),
    lived: new Map([['mara', lived({ chapters: new Set(['e1']), chats: new Set(['m1']) })], ['jo', lived()]])
  };
  const know = (f: ContinuityFact) => [mara, jo].filter((p) => knowsFact(f, p, file)).map((p) => p.id);

  it('those who were there when it was filed', () => {
    expect(know(fact('The bridge is out.', { source: 'auto', episodeId: 'e1', knownBy: ['you', 'jo'] }))).toEqual(['jo']);
    expect(know(fact('The bridge is out.', { source: 'auto', episodeId: 'e1' }))).toEqual(['mara']);
    expect(know(fact('Rowan took the ledger without Mara noticing.', { source: 'auto', knownBy: ['you', 'mara'] }))).toEqual([]);
  });

  it('whoever was told, and nobody else', () => {
    expect(know(fact('Jo now knows: Rowan came from Hollin.', { source: 'auto', episodeId: 'e1' }))).toEqual(['jo']);
  });

  it('the people in the chat it came from, secrets told there included', () => {
    expect(know(fact('Mara told Rowan her secret: she is leaving.', { source: 'auto', episodeId: 'e1', fromChat: ['m1'] }))).toEqual(['mara']);
    expect(know(fact('They meet at the pier on Friday.', { source: 'auto', fromChat: ['gone'], knownBy: ['jo'] }))).toEqual(['jo']);
  });

  it('what the author wrote, or what came with the world: everyone when it names nobody, else those it names', () => {
    expect(know(fact('The ferry runs at dawn only.'))).toEqual(['mara', 'jo']);
    expect(know(fact('The ferry runs at dawn only.', { source: 'auto', episodeId: 'e1', createdAt: 5 }))).toEqual(['mara', 'jo']);
    expect(know(fact('Jo owes the Council two months.'))).toEqual(['jo']);
    expect(know(fact('Jo is in love with Mara.'))).toEqual([]);
    expect(know(fact('Rowan is wanted in three cities.'))).toEqual([]);
    expect(know(fact('The player is the lost heir.'))).toEqual([]);
    expect(know(fact('Nobody knows who burned the mill.'))).toEqual([]);
  });

  it('nobody who must not know it', () => {
    const walled = person('jo', 'Jo Park', { mustNotKnow: 'The ferry captain drowned in the harbour.' });
    expect(knowsFact(fact('The ferry captain drowned in March.'), walled, file)).toBe(false);
  });

  it('an open question only with whoever it says, or whose chat it is from', () => {
    const thread = (over: Partial<OpenThread>) => ({ id: 'q', text: 'Who pays for the boat?', status: 'open', openedLabel: '', createdAt: 1, ...over }) as OpenThread;
    expect([thread({}), thread({ knownBy: ['mara'] }), thread({ fromChat: ['m1'] })].map((t) => knowsThread(t, mara, file))).toEqual([false, true, true]);
  });
});

describe('dates', () => {
  const event = (title: string, storyDay: number, over: Partial<CalendarEvent> = {}) => ({
    id: title, title, summary: '', kind: 'festival', status: 'scheduled', visibility: 'spoiler', storyDay, ...over
  }) as CalendarEvent;
  const calendarEvents = [
    event('Harvest fair', 21, { summary: 'Everyone goes.' }), event('Quiet day', 20), event('Old news', 2),
    event('The flood', 22, { kind: 'disaster' }), event('Coup', 21, { visibility: 'hidden' }),
    event('Drinks with Jo', 23, { kind: 'personal', characterIds: ['jo', 'you'] }), event('Regatta', 17, { status: 'missed', visibility: 'title', summary: 'The mayor cheats.' })
  ];

  it('are the public ones around now, and their own plans', () => {
    expect(datesTheyKnow({ calendarEvents, today: 20 }, [mara])).toEqual(['3 days ago: Regatta', 'today: Quiet day', 'tomorrow: Harvest fair (Everyone goes.)']);
    expect(datesTheyKnow({ calendarEvents, today: 20 }, [jo])).toContain('in 3 days: Drinks with Jo');
    expect(datesTheyKnow({ calendarEvents, today: 20 }, [jo, mara])).not.toContain('in 3 days: Drinks with Jo');
  });
});

describe('what it comes to', () => {
  const chapter = (id: string, number: number, recap: string, storyDay: number) => ({
    id, number, title: '', status: 'ended', castIds: [], storyDay, wrap: { recap, beats: [], guestEffects: [] }
  }) as unknown as Episode;
  const file: StoryOnFile = {
    characters: everyone, threads: [], calendarEvents: [], today: 20, began: new Map([['e1', 1], ['e2', 2]]),
    chapters: [chapter('e1', 1, 'They crossed the river.', 13), chapter('e2', 2, 'Rowan kissed Jo on the roof.', 19)],
    continuity: [fact('The ferry runs at dawn only.'), fact('Jo has a new boat.', { source: 'auto', knownBy: ['jo'] })],
    lived: new Map([
      ['mara', lived({ chapters: new Set(['e1']), lastScene: { episodeId: 'e1', lines: [{ turn: line({ text: 'The boat rocks. You think of Jo.' }) }] } })],
      ['jo', lived({ chapters: new Set(['e1', 'e2']) })]
    ])
  };

  it('one person: what they lived, and how long ago, and that it is everything', () => {
    const text = [whatTheyKnow(file, mara, 'Rowan', ''), lastTogether(file, mara, 'Rowan', (_t, said) => said)].join('\n');
    expect(text).toContain('- last week: They crossed the river.');
    expect(text).toContain('## The last time Mara Vell and Rowan were together (last week)');
    expect(text).toContain('The boat rocks.');
    expect(text).toContain('hearing it for the first time');
    for (const gone of ['kissed', 'think of Jo', 'new boat']) expect(text).not.toContain(gone);
  });

  it('a group: what all of them know, then whose the rest is', () => {
    const both = [mara, { ...jo, memories: [{ id: 'm', text: 'He kissed her on the roof.', salience: 3, episodeId: 'e2', createdAt: 1 }] } as Character];
    const text = whatTheyAllKnow(file, both, both, 'Rowan', '');
    const [, all, own] = text.split(/All of them:|Only Jo Park, not the others:/);
    expect(all).toContain('They crossed the river.');
    expect(all).toContain('The ferry runs at dawn only.');
    expect(all).not.toContain('kissed');
    expect(own).toContain('yesterday: Rowan kissed Jo on the roof.');
    expect(own).toContain('He kissed her on the roof.');
    expect(own).toContain('Jo has a new boat.');
    expect(text).not.toContain('Only Mara');
  });
});
