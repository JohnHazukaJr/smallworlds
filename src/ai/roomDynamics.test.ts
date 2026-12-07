import { describe, expect, it } from 'vitest';
import {
  addressStrength,
  detectAddressee,
  detectHardAddressee,
  lastOpenQuestion,
  lastSpeaker,
  priorOpenQuestionText,
  rankReplySpeakers,
  roomDynamicsLines,
  selectAnswerers,
  speakerCandidates,
  turnsSinceSpoke,
  type SpeakerCandidate
} from './roomDynamics';
import type { Character, EpisodeGuest, Turn } from '../types';

const npc = (id: string, name: string): Character => ({
  id, worldId: 'w', name, role: '', age: '', appearance: '', mannerisms: '', summary: '',
  backstory: '', speechStyle: '', exampleLines: [], traits: '', desires: '', fears: '', flaws: '',
  secrets: '', mustNotKnow: '', anchors: [], relationships: [],
  state: { goal: '', emotion: '', location: '', condition: '' },
  customInstructions: '', hue: 0, isPlayer: false, selfTag: false, createdAt: 0, updatedAt: 0
});

const said = (id: string, text: string, guest = false): Turn => ({
  id: `t-${id}-${text.slice(0, 4)}`,
  episodeId: 'e1',
  worldId: 'w',
  role: 'character',
  mode: null,
  ...(guest ? { guestId: id } : { characterId: id }),
  text,
  createdAt: 0
});

const player = (text: string): Turn => ({
  id: `u-${text.slice(0, 6)}`,
  episodeId: 'e1',
  worldId: 'w',
  role: 'user',
  mode: 'speak',
  text,
  createdAt: 0
});

const narrator = (text: string): Turn => ({
  id: `n-${text.slice(0, 6)}`,
  episodeId: 'e1',
  worldId: 'w',
  role: 'narrator',
  mode: null,
  text,
  createdAt: 0
});

const trio: SpeakerCandidate[] = [
  { id: 'c1', name: 'Ada', kind: 'cast' },
  { id: 'c2', name: 'Ben', kind: 'cast' },
  { id: 'g1', name: 'Clerk', kind: 'guest' }
];

describe('addressStrength', () => {
  it('reads leading and trailing vocatives', () => {
    expect(addressStrength('Ada, put it down.', 'Ada')).toBe('vocative');
    expect(addressStrength('Where were you, Ben?', 'Ben')).toBe('vocative');
    expect(addressStrength('"Ada?"', 'Ada')).toBe('vocative');
    expect(addressStrength('*nods* Ada, sit.', 'Ada')).toBe('vocative');
    expect(addressStrength('Fine. Ada, sit.', 'Ada')).toBe('vocative');
    expect(addressStrength('Okay Ada, tell me.', 'Ada')).toBe('vocative');
  });

  it('in the room, a name before ?/! still counts as address, so the person answers', () => {
    expect(addressStrength('Did you see the ledger Ada?', 'Ada')).toBe('vocative');
    expect(addressStrength('Have you seen Ada?', 'Ada')).toBe('vocative');
  });

  it('strict (summoning): a name asked about mid-sentence is a topic, not address', () => {
    const strict = { strict: true };
    expect(addressStrength('What do you make of Councillor Corin Marsh?', 'Corin Marsh', strict)).toBe('mention');
    expect(addressStrength('Have you seen Ada?', 'Ada', strict)).toBe('mention');
    expect(addressStrength('I was talking about Ben!', 'Ben', strict)).toBe('mention');
    expect(addressStrength('What do you make of Ada and Ben?', 'Ben', strict)).toBe('mention');
    expect(addressStrength('Ada, Ben and Clerk, listen.', 'Clerk', strict)).toBe('vocative');
    expect(addressStrength('Ada, come here.', 'Ada', strict)).toBe('vocative');
    expect(addressStrength('*nods* Ada, sit.', 'Ada', strict)).toBe('vocative');
  });

  it('reads address verbs as directed', () => {
    expect(addressStrength('I ask Ada about the ledger.', 'Ada')).toBe('directed');
    expect(addressStrength('*turns to Ben*', 'Ben')).toBe('directed');
  });

  it('treats a discussed third party as a mention only', () => {
    expect(addressStrength('Tell Ada that Ben lied.', 'Ben')).toBe('mention');
  });

  it('does not treat a common word as a person', () => {
    expect(addressStrength('I will go.', 'Will')).toBeNull();
    expect(addressStrength('Will, come here.', 'Will')).toBe('vocative');
  });

  it('hears hey plus a role only one person holds', () => {
    const room: SpeakerCandidate[] = [
      { id: 'c1', name: 'Ada', kind: 'cast', role: 'harbour registrar', aliases: ['Red'] },
      { id: 'c2', name: 'Ben', kind: 'cast', role: 'night clerk' }
    ];
    expect(detectHardAddressee('Hey registrar', room)?.id).toBe('c1');
    expect(detectHardAddressee('Red, the ledger.', room)?.id).toBe('c1');
  });
});

describe('detectAddressee', () => {
  it('prefers the addressee over the person being discussed', () => {
    expect(detectAddressee('Tell Ada that Ben lied.', trio)?.id).toBe('c1');
  });

  it('prefers a vocative over an earlier directed mention', () => {
    expect(detectAddressee('I asked Ada already. Ben, your turn.', trio)?.id).toBe('c2');
  });

  it('returns null when nobody is named', () => {
    expect(detectAddressee('What now?', trio)).toBeNull();
  });
});

describe('turnsSinceSpoke', () => {
  it('counts character turns back to each speaker', () => {
    const turns = [said('c1', 'first'), player('hm'), said('g1', 'second'), said('c1', 'third')];
    const since = turnsSinceSpoke(turns, trio);
    expect(since.get('c1')).toBe(0);
    expect(since.get('g1')).toBe(1);
    expect(since.get('c2')).toBe(Number.POSITIVE_INFINITY);
  });

  it('reports the most recent voice', () => {
    const turns = [said('c1', 'first'), said('c2', 'second'), player('hm')];
    expect(lastSpeaker(turns, trio)?.id).toBe('c2');
    expect(lastSpeaker([], trio)).toBeNull();
  });

  it('counts a quoted line inside a scene reply', () => {
    const turns = [
      narrator('Ada said, "First."'),
      player('hm'),
      narrator('"Second," Ben said.')
    ];
    const since = turnsSinceSpoke(turns, trio);
    expect(since.get('c2')).toBe(0);
    expect(since.get('c1')).toBe(1);
    expect(lastSpeaker(turns, trio)?.id).toBe('c2');
  });

  it('does not treat a bare name in narration as a speaker', () => {
    const turns = [said('c2', 'second'), narrator('The Clerk looks up from the ledger.')];
    expect(lastSpeaker(turns, trio)?.id).toBe('c2');
  });
});

describe('rankReplySpeakers', () => {
  it('falls back to cast order when the room is fresh', () => {
    const ranked = rankReplySpeakers({ candidates: trio, playerText: 'Hello?' });
    expect(ranked[0].id).toBe('c1');
  });

  it('keeps the last voice ahead of someone who has not spoken', () => {
    const turns = [said('c1', 'a'), said('c1', 'b'), said('c1', 'c')];
    const ranked = rankReplySpeakers({ candidates: trio, playerText: 'Hello?', turns });
    expect(ranked[0].id).toBe('c1');
  });

  it('lets a direct address outrank silence', () => {
    const turns = [said('c1', 'a'), said('c1', 'b')];
    const ranked = rankReplySpeakers({ candidates: trio, playerText: 'Ada, answer me.', turns });
    expect(ranked[0].id).toBe('c1');
    expect(ranked[0].address).toBe('vocative');
  });

  it('keeps the last voice when everyone has spoken and nobody was named', () => {
    const turns = [said('c2', 'x'), said('g1', 'y'), said('c1', 'z')];
    const ranked = rankReplySpeakers({ candidates: trio, playerText: 'Go on.', turns });
    expect(ranked[0].id).toBe('c1');
  });

  it('does not hand the line to a name that only appears in narration', () => {
    const turns = [said('c1', 'a'), said('c2', 'b'), narrator('The Clerk looks up from the ledger.')];
    const ranked = rankReplySpeakers({ candidates: trio, playerText: 'Well?', turns });
    expect(ranked[0].id).toBe('c2');
  });
});

describe('roomDynamicsLines', () => {
  const cast = [npc('c1', 'Ada'), npc('c2', 'Ben')];
  const guests: EpisodeGuest[] = [{ id: 'g1', name: 'Clerk', brief: 'tired', voice: '' }];

  it('builds candidates from cast and active walk-ons', () => {
    expect(speakerCandidates(cast, guests).map((c) => c.id)).toEqual(['c1', 'c2', 'g1']);
  });

  it('names the last voice and the person addressed', () => {
    const turns = [said('c1', 'a'), said('c1', 'b'), said('c1', 'c'), said('c1', 'd'), said('c1', 'e')];
    const lines = roomDynamicsLines({
      candidates: speakerCandidates(cast, guests),
      playerText: 'Ben, say something.',
      turns
    }).join('\n');
    expect(lines).toMatch(/Last voice in the room: Ada\./);
    expect(lines).toMatch(/addressed to: Ben\./);
    expect(lines).not.toMatch(/Has not spoken/);
    expect(lines).not.toMatch(/Quiet for a while/);
  });

  it('does not recruit someone who has gone quiet', () => {
    const turns = [said('c2', 'x'), said('c1', 'a'), said('c1', 'b'), said('c1', 'c'), said('c1', 'd')];
    const lines = roomDynamicsLines({
      candidates: speakerCandidates(cast, guests),
      playerText: 'Go on.',
      turns
    }).join('\n');
    expect(lines).not.toMatch(/Quiet for a while/);
    expect(lines).toMatch(/Last voice in the room: Ada\./);
  });

  it('returns nothing for an empty room', () => {
    expect(roomDynamicsLines({ candidates: [], playerText: 'Hello?' })).toEqual([]);
  });

  it('flags when the last NPC line was a question the player just answered', () => {
    const turns = [
      said('c1', '*looks up* "Where were you last night?"'),
      player('At the quay. The tide was out.')
    ];
    const lines = roomDynamicsLines({
      candidates: speakerCandidates(cast, guests),
      playerText: 'At the quay. The tide was out.',
      turns
    }).join('\n');
    expect(lines).toMatch(/Ada asked a question/);
    expect(lines).toMatch(/Take the answer as heard/i);
    expect(lines).toMatch(/do not brief the same question/i);
  });

  it('keeps the heard-answer cue on Continue when playerText is empty', () => {
    const turns = [
      said('c1', '*looks up* "Where were you last night?"'),
      player('At the quay.')
    ];
    const lines = roomDynamicsLines({
      candidates: speakerCandidates(cast, guests),
      playerText: '',
      turns
    }).join('\n');
    expect(lines).toMatch(/Ada asked a question/);
  });
});

describe('lastOpenQuestion', () => {
  it('skips a trailing player beat and reads a question mark', () => {
    const turns = [said('c1', '"Who paid Ivo?"'), player('Marisol did.')];
    expect(lastOpenQuestion(turns, trio)?.id).toBe('c1');
  });

  it('is null when the last NPC line was not a question', () => {
    const turns = [said('c1', '"The ledger is closed."'), player('Alright.')];
    expect(lastOpenQuestion(turns, trio)).toBeNull();
  });

  it('is null when a later NPC line moved on from the question', () => {
    const turns = [
      said('c1', '"Who paid Ivo?"'),
      player('Marisol.'),
      said('c2', '"We already knew that."'),
      player('So what now?')
    ];
    expect(lastOpenQuestion(turns, trio)).toBeNull();
  });

  it('keeps the asker after later speak beats in the same Write', () => {
    const turns = [
      said('c1', '"Who paid Ivo?"'),
      player('Marisol did.'),
      said('c2', '"We already knew that."')
    ];
    expect(lastOpenQuestion(turns, trio)?.id).toBe('c1');
  });

  it('does not treat a question asked after the player as already answered', () => {
    const turns = [player('Hello.'), said('c1', '"Where were you?"')];
    expect(lastOpenQuestion(turns, trio)).toBeNull();
  });

  it('reads an open question from the scene prose', () => {
    const turns = [
      narrator('Ada looked up. "Where were you?" she said.'),
      player('At the quay.')
    ];
    expect(lastOpenQuestion(turns, trio)?.id).toBe('c1');
  });

  it('clears the question when a later voice in the same scene moved on', () => {
    const turns = [
      narrator('Ada looked up. "Where were you?" she said. Ben shrugged. "We already knew that," he said.'),
      player('So what now?')
    ];
    expect(lastOpenQuestion(turns, trio)).toBeNull();
  });
});

describe('story weight', () => {
  const lead: SpeakerCandidate = { id: 'c1', name: 'Ada', kind: 'cast', importance: 'lead' };
  const background: SpeakerCandidate = { id: 'c2', name: 'Gus', kind: 'cast', importance: 'background' };

  it('lets an addressed background answer ahead of an unaddressed lead', () => {
    const ranked = rankReplySpeakers({
      candidates: [lead, background],
      playerText: 'Gus, the rope.'
    });
    expect(ranked[0].id).toBe('c2');
  });

  it('prefers the lead when nobody was addressed and nobody has spoken', () => {
    const ranked = rankReplySpeakers({
      candidates: [background, lead],
      playerText: 'I wait.'
    });
    expect(ranked[0].id).toBe('c1');
  });

  it('keeps the last voice even when they are background and a lead is in the room', () => {
    const ranked = rankReplySpeakers({
      candidates: [lead, background],
      playerText: 'I wait.',
      turns: [said('c2', 'The rope is wet.')]
    });
    expect(ranked[0].id).toBe('c2');
  });

  it('passes weight through from the cast card', () => {
    const ada = npc('c1', 'Ada');
    ada.importance = 'lead';
    expect(speakerCandidates([ada], []).map((c) => c.importance)).toEqual(['lead']);
  });
});

describe('selectAnswerers', () => {
  it('gives a short reply to the one person addressed', () => {
    const ids = selectAnswerers({
      length: 'beat',
      playerText: 'Ada, put the ledger down.',
      candidates: trio
    }).map((c) => c.id);
    expect(ids).toEqual(['c1']);
  });

  it('answers only the person addressed, not the person discussed', () => {
    const ids = selectAnswerers({
      length: 'scene',
      playerText: 'Ada, tell Ben what you saw.',
      candidates: trio
    }).map((c) => c.id);
    expect(ids).toEqual(['c1']);
  });

  it('gives an unnamed line to the last voice alone', () => {
    const ids = selectAnswerers({
      length: 'scene',
      playerText: 'I wait.',
      candidates: trio,
      turns: [said('c2', '"The ledger is closed."')]
    }).map((c) => c.id);
    expect(ids).toEqual(['c2']);
  });

  it('on a long reply, includes everyone who was named', () => {
    const ids = selectAnswerers({
      length: 'episode',
      playerText: 'Ada, Ben, and Clerk, listen.',
      candidates: trio
    }).map((c) => c.id);
    expect(ids).toEqual(['c1', 'c2', 'g1']);
  });

  it('gives a first line to one person already in the chapter', () => {
    const ids = selectAnswerers({
      length: 'episode',
      playerText: 'I wait.',
      candidates: trio
    }).map((c) => c.id);
    expect(ids).toEqual(['c1']);
  });

  it('puts the To chip first when the line names nobody else', () => {
    const ids = selectAnswerers({
      length: 'beat',
      playerText: 'Look at this.',
      candidates: trio,
      preferId: 'c2'
    }).map((c) => c.id);
    expect(ids).toEqual(['c2']);
  });

  it('a name typed in the line is answered even with the To chip on someone else', () => {
    const short = selectAnswerers({ length: 'beat', playerText: 'Ada, look at this.', candidates: trio, preferId: 'c2' });
    expect(short.map((c) => c.id)).toEqual(['c1']);
    // A normal reply has room for both: the chip counts as addressing Ben.
    const normal = selectAnswerers({ length: 'scene', playerText: 'Ada, look at this.', candidates: trio, preferId: 'c2' });
    expect(normal.map((c) => c.id)).toEqual(['c1', 'c2']);
  });

  it('gives the unanswered asker the floor when the player did not name anyone', () => {
    const ids = selectAnswerers({
      length: 'scene',
      playerText: 'I was at the quay.',
      candidates: trio,
      turns: [said('c2', '"Where were you?"'), player('I was at the quay.')]
    }).map((c) => c.id);
    expect(ids[0]).toBe('c2');
  });
});

describe('detectHardAddressee', () => {
  it('ignores a bare mention when someone else is directed', () => {
    expect(detectHardAddressee('Ada, tell Ben what you saw.', trio)?.id).toBe('c1');
    expect(detectAddressee('Ada, tell Ben what you saw.', trio)?.id).toBe('c1');
  });

  it('does not hard-pin a topic-only mention', () => {
    expect(detectHardAddressee('I heard Ben lied about the ledger.', trio)).toBeNull();
    expect(detectAddressee('I heard Ben lied about the ledger.', trio)?.id).toBe('c2');
  });
});

describe('priorOpenQuestionText', () => {
  it('returns the asker and their question line', () => {
    const turns = [said('c1', '"Where is the key?"'), player('Under the blotter.')];
    const open = priorOpenQuestionText(turns, trio);
    expect(open?.asker.id).toBe('c1');
    expect(open?.text).toMatch(/Where is the key/);
  });

  it('reads the quoted question out of a scene reply', () => {
    const turns = [
      narrator('Ada looked up. "Where were you?" she said.'),
      player('At the quay.')
    ];
    const open = priorOpenQuestionText(turns, trio);
    expect(open?.asker.id).toBe('c1');
    expect(open?.text).toMatch(/Where were you/);
  });
});
