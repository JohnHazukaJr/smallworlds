import { describe, expect, it } from 'vitest';
import { DEFAULT_AI } from '../worldOps';
import type { Character, Episode, Location, Season, Turn, World } from '../types';
import { tiesFor } from './engine';
import { buildSceneReply, sceneSpeakerCard, storySheet, type PromptContext } from './prompts';
import { splitSceneReply, type SceneSpeaker } from './sceneReply';

/** Everything the writer reads: the system prompt, the transcript, and the scene block with the cue. */
const promptText = (b: { system: string; messages: Array<{ content: string }> }) =>
  `${b.system}\n${b.messages.map((m) => m.content).join('\n')}`;

const npc = (id: string, name: string): Character => ({
  id, worldId: 'w', name, role: 'registrar', age: '', appearance: '', mannerisms: '', summary: 'Keeps the books.',
  backstory: '', speechStyle: 'clipped', exampleLines: ['"Ledger says otherwise."'], traits: '', desires: '',
  fears: '', flaws: '', secrets: '', mustNotKnow: '', anchors: [], relationships: [],
  state: { goal: 'Close the books', emotion: 'wary', location: 'harbour office', condition: '' },
  customInstructions: '', hue: 0, isPlayer: false, selfTag: false, createdAt: 0, updatedAt: 0
});

const world = (): World => ({
  id: 'w',
  title: 'Harbour',
  line: 'Fog and debts.',
  bible: 'A coastal city of ledgers.',
  hue: 200,
  visibility: 'private',
  ai: { ...DEFAULT_AI, narratorRules: ['Never describe the sea as wine-dark.'] },
  proseModel: null,
  utilityModel: null,
  activeSeasonId: 's',
  calendar: { currentDay: 12, system: '', episodeAdvanceDays: 1 },
  createdAt: 0,
  updatedAt: 0
});

const season = (): Season => ({
  id: 's',
  worldId: 'w',
  number: 1,
  title: '',
  premise: 'The forged ledger.',
  timeGap: null,
  bible: null,
  plotTargets: [],
  status: 'active',
  createdAt: 0,
  updatedAt: 0
});

const loc = (): Location => ({
  id: 'loc1', worldId: 'w', name: 'Harbour office', tagline: 'public desk', hue: 0,
  summary: 'A cramped registrar.', atmosphere: 'salt-rot wood and wet wool',
  features: '', history: '', inhabitants: 'the registrar', secrets: '',
  currentState: 'Quiet.', rules: [], customInstructions: '',
  createdAt: 0, updatedAt: 0
});

const episode = (): Episode => ({
  id: 'e', seasonId: 's', worldId: 'w', number: 2, title: '', location: 'Harbour office',
  locationId: 'loc1',
  castIds: ['c1', 'c2'], guests: [], wrap: null, storyDay: 12, status: 'active', createdAt: 0, updatedAt: 0
});

function ctx(): PromptContext {
  return {
    world: world(),
    season: season(),
    episode: episode(),
    characters: [npc('c1', 'Ada'), npc('c2', 'Ben')],
    locations: [loc()],
    continuity: [],
    threads: [],
    turns: []
  };
}

const mara: SceneSpeaker = { id: 'mara', name: 'Mara', kind: 'cast' };

describe('buildSceneReply', () => {
  it('cards every anchor, the deeper want, and what they hide', () => {
    const built = buildSceneReply({
      ctx: ctx(),
      mode: 'speak',
      playerText: 'Well?',
      length: 'beat',
      speakers: [{
        id: 'c1', name: 'Ada', kind: 'cast',
        anchors: ['Never lies about numbers.', 'Pays her debts.'],
        desires: 'To be trusted with the guild books',
        secret: 'She burned the second ledger'
      }],
      present: [{ name: 'Ada' }]
    });
    const text = promptText(built);
    expect(text).toContain('Never lies about numbers.');
    expect(text).toContain('Pays her debts.');
    expect(text).toContain('Deeper want: To be trusted with the guild books');
    expect(text).toContain('Keeps hidden');
    expect(text).toContain('She burned the second ledger');
  });

  it('names who should answer, cards the room, and keeps the player line last', () => {
    const built = buildSceneReply({
      ctx: ctx(),
      mode: 'speak',
      playerText: 'Where is the ledger?',
      length: 'beat',
      speakers: [{
        id: 'c1',
        name: 'Ada',
        kind: 'cast',
        role: 'registrar',
        voice: 'clipped',
        want: 'Close the books',
        example: 'Ledger says otherwise.',
        mustNotKnow: 'who forged it'
      }],
      present: [
        { name: 'Ada', role: 'registrar' },
        { name: 'Ben', role: 'clerk' }
      ]
    });
    const last = built.messages[built.messages.length - 1];
    expect(last?.role).toBe('user');
    const cue = last?.content ?? '';
    expect(cue).toContain('This is most for Ada, who answers in their own voice.');
    expect(cue).not.toContain('cut in');
    expect(cue).toContain('Where is the ledger?');
    expect(cue.lastIndexOf('Where is the ledger?')).toBeLessThan(cue.indexOf('This is most for Ada'));
    expect(cue).not.toContain('third of the reply');
    expect(cue).not.toContain('Only Ada may speak');
    expect(promptText(built)).toContain('## Here');
    expect(promptText(built)).toContain('### Ada');
    expect(promptText(built)).toContain('Also here: Ben (clerk).');
    expect(promptText(built)).not.toContain('do not get a line');
    expect(promptText(built)).toContain('Narration has no quoted dialogue.');
    expect(promptText(built)).toContain('@narration');
    expect(promptText(built)).toContain('@Name opens that person\'s beat');
    expect(promptText(built)).not.toContain('name the speaker in that same sentence');
    const blob = `${promptText(built)}\n${built.messages.map((m) => m.content).join('\n')}`;
    expect(blob).not.toMatch(/plan_turn|castDelta/);
  });

  it('puts recalled memories on the speaker card', () => {
    const built = buildSceneReply({
      ctx: ctx(),
      mode: 'speak',
      playerText: 'Remember the fire?',
      length: 'beat',
      speakers: [{
        id: 'c1', name: 'Ada', kind: 'cast',
        memories: ['The player pulled her from the warehouse fire (left them grateful)']
      }],
      present: [{ name: 'Ada' }]
    });
    expect(promptText(built)).toContain('Remembers:\n- The player pulled her from the warehouse fire');
    expect(promptText(built)).toContain('What they remember, and their news, comes up when it fits, never recited.');
    expect(promptText(built)).not.toContain('What someone carries');
  });

  it('what one person has learned is on their card, and nowhere else', () => {
    const base = ctx();
    const filed = (id: string, text: string, over = {}) => ({ id, worldId: 'w', seasonId: 's', episodeId: 'e1', text, source: 'auto', createdAt: 1, ...over }) as never;
    const text = promptText(buildSceneReply({
      ctx: { ...base, continuity: [filed('f1', 'The quay lock is forced.'), filed('f2', 'Ada now knows: Ivo paid in clipped coin'), filed('f3', 'Mira now knows: the tide is late')] },
      mode: 'speak', playerText: 'Hello', length: 'beat', speakers: [{ id: 'c1', name: 'Ada', kind: 'cast' }], present: [{ name: 'Ada' }]
    }));
    expect(text).toContain('Has learned: Ivo paid in clipped coin');
    expect(text).toContain('## What is so by now (never contradict it; no need to bring it up)\n- The quay lock is forced.');
    expect(text).not.toContain('now knows');
    expect(text).not.toContain('the tide is late');
  });

  it('ends the cue with a settled check and lists what the player carries', () => {
    const base = ctx();
    const withRules: PromptContext = {
      ...base,
      world: { ...base.world, mechanics: { enabled: true, stats: [], difficulty: 'fair' } },
      characters: [
        ...base.characters,
        { ...npc('p1', 'Rowan'), isPlayer: true, inventory: [{ id: 'i', name: 'lantern', qty: 1 }] }
      ]
    };
    const built = buildSceneReply({
      ctx: withRules,
      mode: 'act',
      playerText: 'I climb the wall.',
      length: 'beat',
      speakers: [],
      present: [],
      checkDirective: 'Partial success: it works, at a cost.'
    });
    const cue = built.messages[built.messages.length - 1]?.content ?? '';
    expect(cue.trim().endsWith('Partial success: it works, at a cost.')).toBe(true);
    expect(promptText(built)).toContain('Rowan carries: lantern.');
  });

  it('tells a pinned answerer the line is said to them', () => {
    const built = buildSceneReply({
      ctx: ctx(),
      mode: 'speak',
      playerText: 'Where were you?',
      length: 'beat',
      speakers: [
        { id: 'c1', name: 'Ada', kind: 'cast', role: 'registrar', voice: 'clipped' },
        { id: 'c2', name: 'Ben', kind: 'cast', role: 'clerk', voice: 'quiet' }
      ],
      answerers: [{ name: 'Ada' }],
      saidTo: 'Ada',
      present: [
        { name: 'Ada', role: 'registrar' },
        { name: 'Ben', role: 'clerk' }
      ]
    });
    const cue = built.messages[built.messages.length - 1]?.content ?? '';
    expect(cue).toContain('This is said to Ada.');
    expect(cue).toContain('This is most for Ada, who answers in their own voice.');
    expect(cue.indexOf('This is said to Ada.')).toBeLessThan(cue.indexOf('This is most for Ada'));
    expect(cue).toContain('Where were you?');
    expect(cue.lastIndexOf('Where were you?')).toBeLessThan(cue.indexOf('This is said to Ada.'));
  });

  it('keeps an injected line said to the player as narration', () => {
    const built = buildSceneReply({
      ctx: ctx(),
      mode: 'play',
      playerText: 'Ada: "You should have been honest."',
      length: 'beat',
      speakers: [],
      narrationOnly: true,
      saidTo: 'Sam',
      present: [
        { name: 'Ada', role: 'registrar' },
        { name: 'Sam', role: 'the player' }
      ]
    });
    const cue = built.messages[built.messages.length - 1]?.content ?? '';
    expect(cue).toContain('Nobody new speaks');
    expect(cue).toContain('It is said to Sam.');
    expect(cue).toContain('Do not quote a new speaker');
    expect(cue).toContain("do not write Sam's reply");
    expect(cue).not.toContain('Sam answers');
    expect(cue).toContain('Ada: "You should have been honest."');
  });

  it('cards the rest of the room and still names only the answerer', () => {
    const built = buildSceneReply({
      ctx: ctx(),
      mode: 'speak',
      playerText: 'Where is the ledger?',
      length: 'scene',
      speakers: [
        {
          id: 'c1', name: 'Ada', kind: 'cast', role: 'registrar', voice: 'clipped'
        },
        {
          id: 'c2', name: 'Ben', kind: 'cast', role: 'clerk', voice: 'quiet'
        }
      ],
      answerers: [{ name: 'Ada' }],
      present: [
        { name: 'Ada', role: 'registrar' },
        { name: 'Ben', role: 'clerk' }
      ]
    });
    const cue = built.messages[built.messages.length - 1]?.content ?? '';
    expect(cue).toContain('This is most for Ada, who answers in their own voice.');
    expect(cue).not.toContain('Only Ada');
    expect(cue).not.toContain('do not get a line');
    expect(promptText(built)).toContain('### Ada');
    expect(promptText(built)).toContain('### Ben');
    expect(promptText(built).indexOf('### Ada')).toBeLessThan(promptText(built).indexOf('### Ben'));
    expect(promptText(built)).not.toContain('do not get a line');
  });

  it('gives the writer the memory, the player, and the live room', () => {
    const prior = episode();
    prior.id = 'e0';
    prior.number = 1;
    prior.status = 'ended';
    prior.wrap = {
      recap: 'Ada hid the real ledger under the desk.', beats: [], guestEffects: [],
      offscreen: [{ characterId: 'c2', name: 'Ben', did: 'Bribed the night watch.', heard: 'Sam found the page, from a dockhand' }]
    };
    const live = episode();
    live.sceneLedger = ['Rain is already on the window.'];
    live.runningSummary = 'They argued about the missing page.';
    live.plotTargets = [{ id: 't1', text: 'Find who forged the page', status: 'pending', source: 'manual' }];
    const player = npc('you', 'Sam');
    player.isPlayer = true;
    player.role = 'the player';
    const built = buildSceneReply({
      ctx: {
        ...ctx(),
        world: { ...world(), storyStance: 'wander' },
        season: {
          ...season(),
          plotTargets: [{ id: 's1', text: 'The harbour still owes Ada', status: 'pending', source: 'season-raise' }]
        },
        episode: live,
        priorEpisodes: [prior],
        characters: [player, npc('c1', 'Ada'), npc('c2', 'Ben')]
      },
      mode: 'speak',
      playerText: 'Where is the ledger?',
      length: 'beat',
      speakers: [{
        id: 'c1',
        name: 'Ada',
        kind: 'cast',
        role: 'registrar',
        voice: 'clipped',
        want: 'Close the books',
        emotion: 'wary',
        condition: 'ink on her cuff',
        ties: 'Ben, rival: she will not share the desk'
      }],
      present: [
        { name: 'Ada', role: 'registrar' },
        { name: 'Sam', role: 'the player' }
      ]
    });
    expect(promptText(built)).toContain('This story wanders');
    expect(promptText(built)).toContain('Rain is already on the window.');
    expect(promptText(built)).toContain('They argued about the missing page.');
    expect(promptText(built)).toContain('Ada hid the real ledger under the desk.');
    expect(promptText(built)).toContain('Meanwhile, elsewhere');
    expect(promptText(built)).toContain('- Ben: Bribed the night watch. (Heard: Sam found the page, from a dockhand)');
    expect(promptText(built)).toContain('Find who forged the page');
    expect(promptText(built)).toContain('The harbour still owes Ada');
    expect(promptText(built)).toContain('The player is Sam.');
    expect(promptText(built)).toContain('Now: wary');
    expect(promptText(built)).toContain('Condition: ink on her cuff');
    expect(promptText(built)).toContain('Ties: Ben, rival: she will not share the desk');
    expect(promptText(built)).not.toContain('Sam (the player)');
    expect(promptText(built)).not.toContain('they may speak if the moment needs them: Sam');
  });

  it('a page written again answers the same move, and the move is in the cue once', () => {
    const base = ctx();
    const line = 'Where is the ledger?';
    const built = buildSceneReply({
      ctx: { ...base, turns: [...base.turns, { id: 'mine', role: 'user', mode: 'speak', text: line, createdAt: 99 } as never] },
      mode: 'speak',
      playerText: line,
      length: 'beat',
      speakers: [{ id: 'c1', name: 'Ada', kind: 'cast' }],
      present: [{ name: 'Ada', role: 'registrar' }],
      asked: { prior: 'Rain on the glass.' }
    });
    expect(promptText(built).split(line)).toHaveLength(2);
    expect(promptText(built)).toContain('The version thrown out:\nRain on the glass.');
  });
});

const ada: SceneSpeaker = { id: 'ada', name: 'Ada', kind: 'cast', role: 'registrar' };
const ben: SceneSpeaker = { id: 'ben', name: 'Ben', kind: 'cast', role: 'clerk' };

describe('splitSceneReply', () => {
  it('gives a named quote to that person and leaves an unnamed mutter in the narration', () => {
    const named = splitSceneReply(
      'Rain on the glass. Mara looked up. "You\'re late," Mara said.',
      [mara]
    );
    expect(named.some((piece) =>
      piece.role === 'character' && piece.speakerId === 'mara' && piece.text.includes("You're late")
    )).toBe(true);

    const unnamed = splitSceneReply('Someone muttered "maybe."', [mara]);
    expect(unnamed).toHaveLength(1);
    expect(unnamed[0]?.role).toBe('narrator');
    expect(unnamed[0]?.text).toContain('maybe');
  });

  it('credits the speech tag, not the nearest other name', () => {
    const introduced = splitSceneReply('Ada said, "The books are closed."', [ada, ben]);
    expect(introduced).toContainEqual(expect.objectContaining({
      role: 'character', speakerId: 'ada', kind: 'cast'
    }));

    const after = splitSceneReply('Ada watched Ben leave. "Fine," she said.', [ada, ben]);
    expect(after.find((piece) => piece.role === 'character')?.speakerId).toBe('ada');

    const closed = splitSceneReply('Ada watched Ben leave. "Fine," Ben said.', [ada, ben]);
    expect(closed.find((piece) => piece.role === 'character')?.speakerId).toBe('ben');

    const afterAPeriod = splitSceneReply('Ada said nothing. "Fine," Ben said.', [ada, ben]);
    expect(afterAPeriod.find((piece) => piece.role === 'character')?.speakerId).toBe('ben');
  });

  it('credits a role only that person owns', () => {
    const unique = splitSceneReply(
      'The registrar set the stamp down. "Closed," the registrar said.',
      [ada, ben]
    );
    expect(unique.find((piece) => piece.role === 'character')?.speakerId).toBe('ada');

    const shared = splitSceneReply(
      '"Closed," the registrar said.',
      [ada, { id: 'cal', name: 'Cal', kind: 'cast', role: 'registrar' }]
    );
    expect(shared).toHaveLength(1);
    expect(shared[0]?.role).toBe('narrator');
  });

  it('takes a screenplay line that names someone here', () => {
    const quoted = splitSceneReply('The lamp ticks.\nAda: "Closed."', [ada, ben]);
    expect(quoted.map((piece) => piece.role)).toEqual(['narrator', 'character']);
    expect(quoted[0]?.text).toContain('lamp');
    expect(quoted[0]?.text).not.toMatch(/Ada/);
    expect(quoted[1]).toMatchObject({ speakerId: 'ada', text: '"Closed."' });

    const bare = splitSceneReply('Ada: Closed.', [ada]);
    expect(bare).toEqual([expect.objectContaining({
      role: 'character', speakerId: 'ada', text: '"Closed."'
    })]);

    const gesture = splitSceneReply('Ada: *nods*', [ada]);
    expect(gesture).toEqual([expect.objectContaining({
      role: 'character', speakerId: 'ada', text: '*nods*'
    })]);
  });

  it('keeps a screenplay gesture with the spoken line', () => {
    const pieces = splitSceneReply('The lamp ticks.\nAda: *takes a sip* "Closed."', [ada, ben]);
    const spoken = pieces.find((piece) => piece.role === 'character');
    expect(spoken).toMatchObject({ speakerId: 'ada' });
    expect(spoken?.text).toContain('takes a sip');
    expect(spoken?.text).toContain('Closed');
    const narration = pieces.filter((piece) => piece.role === 'narrator').map((piece) => piece.text).join(' ');
    expect(narration).toContain('lamp');
    expect(narration).not.toContain('Closed');
    expect(narration).not.toContain('sip');

    const peeled = splitSceneReply('Ada: *takes a sip* "Closed," she said.', [ada]);
    expect(peeled.find((piece) => piece.role === 'character')?.text).toContain('takes a sip');
    expect(peeled.find((piece) => piece.role === 'character')?.text).toContain('Closed');
    const left = peeled.filter((piece) => piece.role === 'narrator').map((piece) => piece.text).join(' ');
    expect(left).not.toContain('Closed');
    expect(left).not.toContain('sip');

    const stranger = splitSceneReply('The lamp ticks.\nBob: *takes a sip* "Leave."', [ada]);
    expect(stranger.every((piece) => piece.role === 'narrator')).toBe(true);
    expect(stranger.map((piece) => piece.text).join(' ')).toContain('Leave');
  });

  it('leaves an unnamed quote in the narration, even when only one person is here', () => {
    const hers = splitSceneReply('The stamp came down. "Closed."', [ada]);
    expect(hers.every((piece) => piece.role === 'narrator')).toBe(true);
    expect(hers.map((piece) => piece.text).join(' ')).toContain('Closed');

    const namedOther = splitSceneReply('Ben said, "I heard you."', [ada, ben]);
    expect(namedOther.find((piece) => piece.role === 'character')?.speakerId).toBe('ben');

    const mutter = splitSceneReply('Someone muttered "maybe."', [ada]);
    expect(mutter).toHaveLength(1);
    expect(mutter[0]?.role).toBe('narrator');
    expect(mutter[0]?.text).toContain('maybe');

    const stranger = splitSceneReply('Bob said, "Leave."', [ada]);
    expect(stranger.every((piece) => piece.role === 'narrator')).toBe(true);

    const unnamed = splitSceneReply('The stamp came down. "Closed."', [ada, ben]);
    expect(unnamed).toHaveLength(1);
    expect(unnamed[0]?.role).toBe('narrator');
    expect(unnamed[0]?.text).toContain('Closed');
  });

  it('credits an action beat that opens with the speaker', () => {
    const lead = splitSceneReply('Ada set the stamp down. "Closed."', [ada, ben]);
    expect(lead.find((piece) => piece.role === 'character')?.speakerId).toBe('ada');
    expect(lead.find((piece) => piece.role === 'narrator')?.text).toContain('stamp');

    const trail = splitSceneReply('"Closed." Ben pushed the ledger across.', [ada, ben]);
    expect(trail.find((piece) => piece.role === 'character')?.speakerId).toBe('ben');

    const role = splitSceneReply('The registrar sighed. "Closed."', [ada, ben]);
    expect(role.find((piece) => piece.role === 'character')?.speakerId).toBe('ada');

    const pronoun = splitSceneReply('Ada looked up. She frowned. "You\'re late."', [ada, ben]);
    expect(pronoun.find((piece) => piece.role === 'character')?.speakerId).toBe('ada');

    const both = splitSceneReply('"Closed." Ada stamped it. "Come back Monday."', [ada, ben]);
    expect(both.filter((piece) => piece.role === 'character').map((piece) => piece.speakerId))
      .toEqual(['ada', 'ada']);
  });

  it('does not credit a beat whose subject is someone else', () => {
    const player = splitSceneReply('You hand Ada the form. "Here."', [ada, ben]);
    expect(player.every((piece) => piece.role === 'narrator')).toBe(true);

    const newParagraph = splitSceneReply('Ada set the stamp down.\n\n"Closed."', [ada, ben]);
    expect(newParagraph.every((piece) => piece.role === 'narrator')).toBe(true);

    const midParagraph = splitSceneReply('The lamp ticked. "Closed." Ben looked up.', [ada, ben]);
    expect(midParagraph.every((piece) => piece.role === 'narrator')).toBe(true);
  });

  it('keeps an open quote in the narration and credits an alias or a guest', () => {
    const open = splitSceneReply('Ada said, "Clos', [ada]);
    expect(open).toHaveLength(1);
    expect(open[0]?.role).toBe('narrator');

    const red: SceneSpeaker = { id: 'ada', name: 'Ada', kind: 'cast', aliases: ['Red'] };
    const alias = splitSceneReply('"Evening," Red said.', [red]);
    expect(alias.find((piece) => piece.role === 'character')).toMatchObject({
      speakerId: 'ada', kind: 'cast'
    });

    const guest: SceneSpeaker = { id: 'g1', name: 'Ned', kind: 'guest' };
    const walkOn = splitSceneReply('Ned said, "Just passing."', [ada, guest]);
    expect(walkOn.find((piece) => piece.role === 'character')).toMatchObject({
      speakerId: 'g1', kind: 'guest'
    });
  });
});

describe('bond meanings in the scene prompt', () => {
  it('names the current meaning and leaves the score out', () => {
    const player = npc('you', 'Sam');
    player.isPlayer = true;
    player.goals = [{
      id: 'g1',
      text: 'prove the forgery',
      score: 73,
      marks: [
        { at: 30, text: 'you know the office has a second book' },
        { at: 80, text: 'you can name the forger' }
      ]
    }];
    const ada = npc('c1', 'Ada');
    ada.relationships = [{
      targetId: 'you',
      kind: 'wary',
      note: 'she keeps the desk',
      track: true,
      score: 73,
      marks: [
        { at: 20, text: 'she will share the ledger' },
        { at: 80, text: 'she names who signed it' }
      ]
    }];
    const base = ctx();
    base.characters = [player, ada, npc('c2', 'Ben')];
    const ties = tiesFor(ada, base.characters);
    const built = buildSceneReply({
      ctx: base,
      mode: 'speak',
      playerText: 'Where is the ledger?',
      length: 'beat',
      speakers: [{ id: 'c1', name: 'Ada', kind: 'cast', ties }],
      present: [{ name: 'Ada', role: 'registrar' }, { name: 'Sam', role: 'the player' }]
    });
    expect(ties).toContain('she will share the ledger');
    expect(ties).toContain('Do not skip to the next meaning in this scene.');
    expect(ties).not.toMatch(/\b73\b/);
    expect(promptText(built)).toContain('she will share the ledger');
    expect(promptText(built)).toContain('you know the office has a second book');
    expect(promptText(built)).toContain('Do not skip to the next meaning in this scene.');
    expect(promptText(built)).not.toMatch(/\b73\b/);
  });
});

describe('buildSceneReply player line', () => {
  it('sends the player line once, in the cue, when it is already the last turn', () => {
    const c = ctx();
    c.turns = [{
      id: 't1', episodeId: 'e', worldId: 'w', role: 'user', mode: 'speak',
      text: '"Where is the ledger?"', createdAt: 1
    } as PromptContext['turns'][number]];
    const built = buildSceneReply({
      ctx: c,
      mode: 'speak',
      playerText: '"Where is the ledger?"',
      length: 'scene',
      speakers: [{ id: 'c1', name: 'Ada', kind: 'cast' }],
      answerers: [{ name: 'Ada' }],
      present: [{ name: 'Ada' }]
    });
    const all = built.messages.map((m) => m.content).join('\n');
    expect(all.split('Where is the ledger?').length - 1).toBe(1);
  });
});

describe('the player in the story text', () => {
  const withPlayer = (pov: World['ai']['pov'], pronouns?: string): PromptContext => {
    const base = ctx();
    const rowan: Character = { ...npc('p', 'Rowan'), isPlayer: true, ...(pronouns ? { pronouns } : {}) };
    return { ...base, world: { ...base.world, ai: { ...base.world.ai, pov } }, characters: [...base.characters, rowan] };
  };
  const system = (c: PromptContext, speakers = [{ id: 'c1', name: 'Ada', kind: 'cast' as const, pronouns: 'she/her' }]) =>
    promptText(buildSceneReply({ ctx: c, mode: 'speak', playerText: 'Where is it?', length: 'beat', speakers, present: [] }));

  it('names them by POV and forbids writing "the player"', () => {
    expect(system(withPlayer('third'))).toContain('In the story text, the player is "Rowan".');
    expect(system(withPlayer('second'))).toContain('the player is "you" (people who know them may call them Rowan)');
    expect(system(withPlayer('first'))).toContain('the player is "I"');
    expect(system(withPlayer('third'))).toContain('never write it in narration or dialogue');
  });

  it('uses set pronouns, and forbids guessing when there are none', () => {
    const set = system(withPlayer('third', 'they/them'));
    expect(set).toContain('Rowan uses they/them.');
    expect(set).not.toContain('Do not give the player a gender');
    expect(system(withPlayer('third'))).toContain('Do not give the player a gender');
  });

  it('puts pronouns on a speaker card', () => {
    expect(system(withPlayer('third'))).toMatch(/### Ada\nRole: .*\nPronouns: she\/her|### Ada\nPronouns: she\/her/);
  });
});

describe('a prompt the provider can cache', () => {
  const build = (emotion: string, line: string) => {
    const c = ctx();
    c.characters = c.characters.map((x) => x.id === 'c1' ? { ...x, state: { ...x.state, emotion } } : x);
    return buildSceneReply({
      ctx: c, mode: 'speak', playerText: line, length: 'beat',
      speakers: [{ id: 'c1', name: 'Ada', kind: 'cast', emotion }], present: [{ name: 'Ada' }]
    });
  };

  it('keeps the system prompt identical when the room changes between turns', () => {
    const a = build('wary', 'Where is the ledger?');
    const b = build('furious', 'Who signed this page?');
    expect(a.system).toBe(b.system);
    expect(a.system).not.toContain('### Ada');
  });

  it('puts the live room after the transcript, just before the cue', () => {
    const last = build('wary', 'Where is the ledger?').messages.at(-1)!.content;
    expect(last.startsWith('# The scene now')).toBe(true);
    expect(last.indexOf('### Ada')).toBeLessThan(last.indexOf('---'));
    expect(last.indexOf('Where is the ledger?')).toBeGreaterThan(last.indexOf('---'));
  });

  it('keeps the running summary before the transcript, where earlier events belong', () => {
    const c = ctx();
    c.episode = { ...c.episode, runningSummary: 'They argued about the missing page.' };
    const built = buildSceneReply({
      ctx: c, mode: 'speak', playerText: 'Where is the ledger?', length: 'beat',
      speakers: [{ id: 'c1', name: 'Ada', kind: 'cast' }], present: [{ name: 'Ada' }]
    });
    expect(built.system).toContain('They argued about the missing page.');
    expect(built.messages.at(-1)!.content).not.toContain('They argued about the missing page.');
  });
});

describe('the story so far', () => {
  const ended = (number: number, title: string, line: string, recap: string, castIds: string[] = []): Episode => ({
    ...episode(), id: `past${number}`, number, title, status: 'ended', castIds, wrap: { recap, line, beats: [], guestEffects: [] }
  });
  const chapters = [
    ended(1, 'The Forged Page', 'Ada finds a forged page and hides it from Sam.', 'Ada found a forged page. Ben sealed it in a tin box under the lighthouse stair.', ['c2']),
    ended(2, '', 'The Council sits all night and settles nothing.', 'The Council sat all night. Nothing was settled.'),
    ended(3, 'Harbour office', 'Ben is seen near the quay.', 'Ben was seen near the quay, and he denied it.')
  ];
  const build = (playerText: string, over: Partial<PromptContext> = {}) => buildSceneReply({
    ctx: { ...ctx(), episode: { ...episode(), number: 4 }, priorEpisodes: chapters, characters: [npc('c1', 'Ada'), npc('c2', 'Ben')], ...over },
    mode: 'play', playerText, length: 'beat', speakers: [{ id: 'c1', name: 'Ada', kind: 'cast' }], present: [{ name: 'Ada' }]
  });

  it('is every chapter in a line, and the one before in full, in the cached prompt', () => {
    const { system } = build('I sit down.');
    const told = system.slice(system.indexOf('## The story so far'));
    expect(told).toContain('1. The Forged Page: Ada finds a forged page and hides it from Sam.\n2. The Council sits all night and settles nothing.\n');
    expect(told).toContain('### Chapter 3 (the one before)\nBen was seen near the quay, and he denied it.');
    expect(told).not.toContain('tin box');
  });

  it('brings back a chapter the move looks back to, with who was there, beside the scene', () => {
    const built = build('"Where is the tin box from the lighthouse?"');
    expect(built.system).not.toContain('tin box');
    expect(promptText(built)).toContain('## Looking back: chapter 1, The Forged Page\nBen was there. Ada found a forged page.');
    expect(promptText(build('I sit down.'))).not.toContain('Looking back');
  });

  it('with no move, it is the next beat that looks back', () => {
    const beat = { ...episode(), number: 4, plotTargets: [{ id: 'o', text: 'Somebody has dug the tin box out from the lighthouse stair', status: 'pending' as const, source: 'outline' as const }] };
    expect(promptText(build('', { episode: beat }))).toContain('## Looking back: chapter 1');
  });

  it('keeps a line on the seasons long gone', () => {
    const seasons = [{ ...season(), id: 's1', number: 1, title: 'The Forged Ledger', inShort: 'The harbour nearly lost its charter.' }, { ...season(), id: 's2', number: 2 }];
    const third = { ...season(), id: 's3', number: 3, bible: { recap: 'The winter was hard.', carriedBeats: [], offscreenChanges: '' } };
    expect(build('I sit down.', { season: third, seasons: [...seasons, third] }).system)
      .toContain('## Previously (before this season)\nSeason 1, "The Forged Ledger": The harbour nearly lost its charter.\n\nThe winter was hard.');
  });
});

describe('the world in the scene prompt', () => {
  const sectioned = [
    'A port of public debts.',
    '## Setting\nSaltmere clings to a tidal shelf.',
    '## How the world works\nA spoken oath binds; breaking one costs your name in the ledger.',
    '## Power and factions\nThe Crane Lords own the docks and hate the Registry.',
    '## Tone and texture\nWet stone and ink.'
  ].join('\n\n');
  const build = (line: string) => {
    const c = ctx();
    c.world = { ...c.world, bible: sectioned };
    c.season = { ...c.season, bible: { recap: 'Last season the ledger burned.', carriedBeats: [], offscreenChanges: '' } };
    return buildSceneReply({
      ctx: c, mode: 'speak', playerText: line, length: 'beat',
      speakers: [{ id: 'c1', name: 'Ada', kind: 'cast' }], present: [{ name: 'Ada' }]
    });
  };

  it('gives the writer the world and its laws in the cached system prompt', () => {
    const built = build('Where is the ledger?');
    expect(built.system).toContain('## The world');
    expect(built.system).toContain('A spoken oath binds');
    expect(built.system).toContain('A port of public debts.');
    expect(built.system).toContain('Last season the ledger burned.');
    expect(built.system).toBe(build('Who runs the cranes now?').system);
  });

  it('brings in the factions only when the moment touches them, after the transcript', () => {
    const touching = build('Do the Crane Lords still own the docks?').messages.at(-1)!.content;
    expect(touching).toContain('The Crane Lords own the docks');
    const quiet = build('Pass the bread.').messages.at(-1)!.content;
    expect(quiet).not.toContain('The Crane Lords own the docks');
  });
});

describe('prompt size', () => {
  it('stays within the cap once the digest of dropped turns and the cue are counted', () => {
    const c = ctx();
    c.turns = Array.from({ length: 160 }, (_, i) => ({
      id: `t${i}`, episodeId: 'e', worldId: 'w', role: i % 2 ? 'narrator' : 'user', mode: i % 2 ? null : 'speak',
      text: `Line ${i}: ${'the fog rolls in over the ledgers and nobody says a word about it '.repeat(6)}`,
      createdAt: i
    } as Turn));
    const totalCap = 24000;
    const built = buildSceneReply({
      ctx: c, mode: 'speak', playerText: 'Where is the ledger?', length: 'beat',
      speakers: [mara], present: [], totalCap
    });
    const size = built.system.length + built.messages.reduce((n, m) => n + m.content.length, 0);
    expect(built.messages.some((m) => m.content.includes('Compressed earlier beats'))).toBe(true);
    expect(size).toBeLessThanOrEqual(totalCap + 600);
  });
});

describe('ties between people', () => {
  const pair = () => {
    const lana = npc('lana', 'Lana');
    const chad = npc('chad', 'Chad');
    const mia = npc('mia', 'Mia');
    lana.relationships = [{ targetId: 'chad', kind: 'lover', note: 'together since spring' }];
    mia.relationships = [{ targetId: 'lana', kind: 'mentor', note: '' }];
    return { lana, chad, mia, cast: [lana, chad, mia] };
  };

  it('shows a link to the person it points at, not only the one who filed it', () => {
    const { lana, chad, cast } = pair();
    expect(tiesFor(lana, cast)).toContain('Chad, lover: together since spring');
    expect(tiesFor(chad, cast)).toContain('Lana, lover: together since spring');
  });

  it('turns a one-sided kind around for the other person', () => {
    const { lana, cast } = pair();
    expect(tiesFor(lana, cast)).toContain('Mia, student');
  });

  it('keeps a tie to someone who is not here, marked so', () => {
    const { lana, cast } = pair();
    expect(tiesFor(lana, [lana], cast)).toContain('Chad (not here), lover');
  });

  it('lists a pair once when both filed it, and the person here first', () => {
    const { lana, chad, mia } = pair();
    chad.relationships = [{ targetId: 'lana', kind: 'partner', note: '' }];
    const ties = tiesFor(chad, [chad, lana], [lana, chad, mia]) ?? '';
    expect(ties.match(/Lana/g)).toHaveLength(1);
    expect(ties).toContain('Lana, partner');
  });
});

describe('sceneSpeakerCard', () => {
  it('carries age and history when set', () => {
    const card = sceneSpeakerCard({ id: 'c', name: 'Lana', kind: 'cast', age: '24', backstory: 'Grew up over the bakery.' });
    expect(card).toContain('Age: 24');
    expect(card).toContain('History: Grew up over the bakery.');
    expect(sceneSpeakerCard({ id: 'c', name: 'Lana', kind: 'cast' })).not.toMatch(/Age:|History:/);
  });

  it('carries what is going on in their life lately', () => {
    expect(sceneSpeakerCard({ id: 'c', name: 'Rosa', kind: 'cast', lifeNow: 'Pulling doubles; the dog is limping again.' }))
      .toContain('Lately (their own news, there to bring up when it fits): Pulling doubles; the dog is limping again.');
  });

  it('tells the narrator what a person must not know, and not the person', () => {
    const voice = { id: 'c', name: 'June', kind: 'cast' as const, mustNotKnow: 'The sheriff falsified the report' };
    expect(sceneSpeakerCard(voice)).toContain('Must not know or say: The sheriff falsified the report');
    expect(sceneSpeakerCard(voice, undefined, { forPerson: true })).not.toContain('falsified');
  });
});

describe('storySheet', () => {
  const staged = (): PromptContext => {
    const c = ctx();
    c.season.plotTargets = [{ id: 'a', text: 'The forger is unmasked', status: 'pending', source: 'manual' }];
    c.episode = {
      ...c.episode,
      sceneLedger: ['The archive door is barred'],
      plotTargets: [
        { id: 'o1', text: 'Ada hides the second ledger', status: 'hit', source: 'outline' },
        { id: 'o2', text: 'Ben is summoned before the Council', status: 'pending', source: 'outline' },
        { id: 'o3', text: 'The Council seals the harbour office', status: 'pending', source: 'outline' }
      ],
      directions: [{ id: 'd', text: 'From now on Ben avoids the player.', createdAt: 0 }]
    };
    return c;
  };

  it('sets out where the story stands, in order, with the next beat starred', () => {
    const sheet = storySheet(staged());
    const order = ['Already true in this room', "The author's aims", "The chapter's outline", 'Directions in force'];
    const at = order.map((h) => sheet.indexOf(h));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    expect(sheet).toContain('✓ Ada hides the second ledger');
    expect(sheet).toContain('★ Next: Ben is summoned before the Council');
    expect(sheet).toContain('- From now on Ben avoids the player.');
    expect(sheet).toContain('The ★ beat comes on when the player goes along');
  });

  it('how each person is right now is told once, on their card', () => {
    const text = promptText(buildSceneReply({
      ctx: staged(), mode: 'speak', playerText: 'Well?', length: 'beat',
      speakers: [{ id: 'c1', name: 'Ada', kind: 'cast', want: 'Close the books', emotion: 'wary' }], present: [{ name: 'Ada' }]
    }));
    expect(text.split('Close the books')).toHaveLength(2);
    expect(text).toContain('What someone wants they work toward themselves');
  });

  it('is the last thing before the turn\'s instruction, and the system prompt no longer carries targets', () => {
    const built = buildSceneReply({
      ctx: staged(), mode: 'speak', playerText: 'Well?', length: 'beat',
      speakers: [{ id: 'c1', name: 'Ada', kind: 'cast' }], present: [{ name: 'Ada' }]
    });
    const last = built.messages[built.messages.length - 1].content;
    expect(last.indexOf('Directions in force')).toBeGreaterThan(last.indexOf('## Here'));
    expect(last.indexOf('Directions in force')).toBeLessThan(last.indexOf('---'));
    expect(built.system).not.toContain('Ben is summoned');
    expect(built.system).not.toContain('sparingly');
    expect(built.system).not.toContain('Glue only');
  });

  it('says nothing about pacing when there is no outline, aim, or direction', () => {
    expect(storySheet(ctx())).not.toContain('★');
    expect(storySheet(ctx())).not.toContain('bring on');
  });
});
