import { describe, expect, it } from 'vitest';
import {
  mergeStateField, mergeLiveRelationshipPatch, capSceneLedger, capSoftWrapExtract,
  dedupeSoftWrapExtract, softWrapAlreadyFiled, SCENE_LEDGER_CAP,
  endStoryWrite, isEmptyRosterProposal, tryBeginStoryWrite,
  rememberedExtract, chapterMemoryClearPatch,
  chapterCloseDigest
} from './engine';
import {
  episodeContextPressure,
  episodeHistoryChars,
  HISTORY_CHAR_BUDGET,
  HISTORY_TAIL_CHAR_BUDGET,
  HISTORY_TAIL_MAX_TURNS,
  SPEAK_HISTORY_TAIL_CHAR_BUDGET,
  SPEAK_HISTORY_TAIL_MAX_TURNS,
  chooseHistoryTail,
  omittedTurnsForNarratorTail,
  packTurnsDetailed,
  selectFactsPinnedFirst,
  selectThreadsPinnedFirst
} from './prompts';
import { characterFitsPlace, maybeOnlyAVoice, namedElsewhere, namedNewcomer, openingFittingIds, stageSceneCast, whoMoved } from './sceneFit';
import { ARCHIVIST_TOOL, KEEPER_TOOL, LIVE_MEMORY_TOOL } from './utilityCall';
import type { Character, CharacterImportance, ContinuityFact, OpenThread, Turn } from '../types';

const npc = (id: string, name: string): Character => ({
  id, worldId: 'w', name, role: '', age: '', appearance: '', mannerisms: '', summary: '',
  backstory: '', speechStyle: '', exampleLines: [], traits: '', desires: '', fears: '', flaws: '',
  secrets: '', mustNotKnow: '', anchors: [], relationships: [],
  state: { goal: '', emotion: '', location: '', condition: '' },
  customInstructions: '', hue: 0, isPlayer: false, selfTag: false, createdAt: 0, updatedAt: 0
});

describe('mergeLiveRelationshipPatch', () => {
  it('merges kind and note, then no-ops when unchanged', () => {
    const ada = npc('c1', 'Ada');
    const ben = npc('c2', 'Ben');
    const first = mergeLiveRelationshipPatch(ada, ben, { kind: 'rival', note: 'after the ledger' }, ['c1', 'c2']);
    expect(first).toEqual([{ targetId: 'c2', kind: 'rival', note: 'after the ledger' }]);
    ada.relationships = first!;
    expect(mergeLiveRelationshipPatch(ada, ben, { kind: 'rival', note: 'after the ledger' }, ['c1', 'c2'])).toBeNull();
  });

  it('keeps a tie to someone who is not in the room', () => {
    const ada = npc('c1', 'Ada');
    const ben = npc('c2', 'Ben');
    ada.relationships = [{ targetId: 'c3', kind: 'family', note: 'sister' }];
    const next = mergeLiveRelationshipPatch(
      ada,
      ben,
      { kind: 'rival', note: 'after the ledger' },
      ['c1', 'c2', 'c3']
    );
    expect(next).toEqual([
      { targetId: 'c3', kind: 'family', note: 'sister' },
      { targetId: 'c2', kind: 'rival', note: 'after the ledger' }
    ]);
  });

  it('updates an untracked tie without giving it a score', () => {
    const ada = npc('c1', 'Ada');
    const ben = npc('c2', 'Ben');
    const next = mergeLiveRelationshipPatch(ada, ben, { kind: 'rival', note: 'after the ledger' }, ['c1', 'c2']);
    expect(next?.[0].track).toBeUndefined();
    expect(next?.[0].score).toBeUndefined();
  });

  it('ignores a kind rewrite on a tracked tie', () => {
    const ada = npc('c1', 'Ada');
    const ben = npc('c2', 'Ben');
    ada.relationships = [{
      targetId: 'c2', kind: 'wary', note: 'quiet', track: true, score: 22,
      marks: [{ at: 40, text: 'she shares the ledger' }]
    }];
    expect(mergeLiveRelationshipPatch(ada, ben, { kind: 'lover', note: 'suddenly' }, ['c1', 'c2'])).toBeNull();
    expect(ada.relationships[0].kind).toBe('wary');
    expect(ada.relationships[0].score).toBe(22);
  });
});

describe('capSceneLedger', () => {
  it('trims, de-duplicates, and caps the tracked details', () => {
    const ledger = capSceneLedger([
      '  Rain on the office glass  ',
      'rain on the office glass',
      ...Array.from({ length: 10 }, (_, i) => `detail ${i}`)
    ]);
    expect(ledger).not.toBeNull();
    expect(ledger).toHaveLength(SCENE_LEDGER_CAP);
    expect(ledger![0]).toBe('Rain on the office glass');
    expect(ledger!.filter((d) => /rain on the office glass/i.test(d))).toHaveLength(1);
  });

  it('returns null for unusable output so the prior ledger survives', () => {
    expect(capSceneLedger(undefined)).toBeNull();
    expect(capSceneLedger('rain')).toBeNull();
    expect(capSceneLedger([])).toBeNull();
    expect(capSceneLedger(['  ', 42])).toBeNull();
  });
});

describe('mergeStateField', () => {
  it('keeps the prior value when the tracker omits or blanks a field', () => {
    expect(mergeStateField(undefined, 'wary')).toBe('wary');
    expect(mergeStateField('   ', 'wary')).toBe('wary');
  });

  it('clears a mood or injury the tracker marks as finished', () => {
    expect(mergeStateField('none', 'furious')).toBe('');
    expect(mergeStateField('resolved.', 'bleeding')).toBe('');
    expect(mergeStateField('-', 'limping')).toBe('');
  });

  it('takes a real new value', () => {
    expect(mergeStateField('calm', 'furious')).toBe('calm');
  });
});

describe('packTurnsDetailed / pressure', () => {
  const mk = (n: number, size: number): Turn[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `t${i}`, episodeId: 'e', worldId: 'w', role: 'narrator' as const, mode: null,
      text: 'x'.repeat(size), createdAt: i
    }));

  it('keeps newest turns under budget', () => {
    const turns = mk(40, 3000);
    const { kept, omitted } = packTurnsDetailed(turns);
    expect(kept.length).toBeGreaterThan(0);
    expect(omitted.length).toBeGreaterThan(0);
    expect(kept.at(-1)?.id).toBe(turns.at(-1)?.id);
    expect(episodeHistoryChars(kept)).toBeLessThanOrEqual(HISTORY_TAIL_CHAR_BUDGET + 3000);
  });

  it('drops the 20k history floor when the system frame ate the window', () => {
    const turns = mk(20, 3000);
    const { kept } = packTurnsDetailed(turns, 90_000, 100_000);
    expect(episodeHistoryChars(kept)).toBeLessThan(20_000);
    expect(kept.length).toBeGreaterThanOrEqual(4);
    expect(kept.at(-1)?.id).toBe(turns.at(-1)?.id);
  });

  it('keeps at most one turn when the system frame fills the window', () => {
    const turns = mk(20, 3000);
    const { kept } = packTurnsDetailed(turns, 100_000, 100_000);
    expect(kept.length).toBeLessThanOrEqual(1);
    expect(kept.at(-1)?.id).toBe(turns.at(-1)?.id);
  });

  it('scales verbatim tails with the model window', () => {
    expect(chooseHistoryTail('some-local-chat', 'narrator')).toEqual({
      charBudget: HISTORY_TAIL_CHAR_BUDGET,
      maxTurns: HISTORY_TAIL_MAX_TURNS
    });
    expect(chooseHistoryTail('some-local-chat', 'speak')).toEqual(
      chooseHistoryTail('some-local-chat', 'narrator')
    );
    expect(chooseHistoryTail('claude-haiku-4-5', 'narrator')).toEqual({
      charBudget: 32_000,
      maxTurns: 32
    });
    expect(chooseHistoryTail('gpt-4o', 'speak')).toEqual(chooseHistoryTail('gpt-4o', 'narrator'));
    expect(chooseHistoryTail('my-model-64k', 'narrator')).toEqual({
      charBudget: 24_000,
      maxTurns: 24
    });
    expect(chooseHistoryTail('claude-sonnet-4', 'director').maxTurns).toBe(12);
    expect(chooseHistoryTail('unknown-chat', 'director').maxTurns).toBe(8);
  });

  it('omits running-summary source turns with the narrator tail', () => {
    const turns = mk(40, 800);
    const small = omittedTurnsForNarratorTail(turns, 'some-local-chat');
    const large = omittedTurnsForNarratorTail(turns, 'claude-haiku-4-5');
    expect(small.length).toBe(turns.length - HISTORY_TAIL_MAX_TURNS);
    expect(large.length).toBe(turns.length - 32);
    expect(large.length).toBeLessThan(small.length);
    expect(small.at(-1)?.id).not.toBe(turns.at(-1)?.id);
    expect(omittedTurnsForNarratorTail(turns, 'some-local-chat', 200_000).length).toBe(large.length);
  });

  it('caps speak history tighter than narrator', () => {
    const turns = mk(20, 600);
    const { kept } = packTurnsDetailed(turns, 0, 110_000, {
      charBudget: SPEAK_HISTORY_TAIL_CHAR_BUDGET,
      maxTurns: SPEAK_HISTORY_TAIL_MAX_TURNS
    });
    expect(kept.length).toBeLessThanOrEqual(SPEAK_HISTORY_TAIL_MAX_TURNS);
    expect(episodeHistoryChars(kept)).toBeLessThanOrEqual(SPEAK_HISTORY_TAIL_CHAR_BUDGET + 600);
    expect(kept.at(-1)?.id).toBe(turns.at(-1)?.id);
  });

  it('escalates pressure near budget', () => {
    expect(episodeContextPressure(HISTORY_CHAR_BUDGET * 0.2)).toBe('ok');
    expect(episodeContextPressure(HISTORY_CHAR_BUDGET * 0.4)).toBe('warm');
    expect(episodeContextPressure(HISTORY_CHAR_BUDGET * 0.6)).toBe('warn');
    expect(episodeContextPressure(HISTORY_CHAR_BUDGET * 0.8)).toBe('escalate');
  });
});

describe('fact and thread selection keeps pins', () => {

  it('agent fact selection honors pins at narrator cap', () => {
    const facts: ContinuityFact[] = Array.from({ length: 30 }, (_, i) => ({
      id: `f${i}`, worldId: 'w', seasonId: 's', episodeId: 'e',
      text: `Fact ${i}`, source: 'manual' as const,
      pinned: i === 27,
      createdAt: i, updatedAt: i
    }));
    const selected = selectFactsPinnedFirst(facts, ['e'], 24);
    expect(selected.some((f) => f.id === 'f27')).toBe(true);
    expect(selected.length).toBeLessThanOrEqual(24);
  });

  it('keeps a fact that matches the player line ahead of a newer unrelated fact', () => {
    const facts: ContinuityFact[] = [
      {
        id: 'key', worldId: 'w', seasonId: 's', episodeId: 'e',
        text: 'The brass key is under the pier', source: 'manual',
        pinned: false, createdAt: 1, updatedAt: 1
      },
      {
        id: 'weather', worldId: 'w', seasonId: 's', episodeId: 'e',
        text: 'Weather was mild on the hill', source: 'manual',
        pinned: false, createdAt: 80, updatedAt: 80
      }
    ];
    const selected = selectFactsPinnedFirst(facts, ['e'], 1, 'Where is the brass key');
    expect(selected.map((f) => f.id)).toEqual(['key']);
  });

  it('agent thread selection honors pins', () => {
    const threads: OpenThread[] = Array.from({ length: 20 }, (_, i) => ({
      id: `t${i}`, worldId: 'w', seasonId: 's',
      text: `Thread ${i}`, openedLabel: 'S1 · E2', status: 'open' as const,
      pinned: i === 15,
      createdAt: i, updatedAt: i
    }));
    const selected = selectThreadsPinnedFirst(threads, ['E2'], 12);
    expect(selected.some((t) => t.id === 't15')).toBe(true);
  });
});

describe('capSoftWrapExtract', () => {
  it('keeps in-scene facts and drops off-scene updates', () => {
    const capped = capSoftWrapExtract({
      facts: ['The ledger is forged.', 'Ada bought a bun.', 'x', 'y', 'z', 'a', 'b', 'too many'],
      threads: ['Who paid Ivo?', 't2', 't3', 't4', 't5'],
      characterUpdates: [
        { name: 'Ada', goal: 'Hide the books', emotion: 'tight' },
        { name: 'Offstage Mira', goal: 'should drop' }
      ]
    }, new Set(['ada']));
    expect(capped.facts).toHaveLength(6);
    expect(capped.facts[0]).toBe('The ledger is forged.');
    expect(capped.threads).toHaveLength(4);
    expect(capped.characterUpdates).toEqual([
      { name: 'Ada', goal: 'Hide the books', emotion: 'tight', location: undefined, condition: undefined }
    ]);
    expect(capped.place).toBeNull();
  });

  it('keeps a scene place patch on skip wrap', () => {
    const capped = capSoftWrapExtract({
      facts: [],
      threads: [],
      characterUpdates: [],
      place: { name: 'Harbour office', currentState: '  The lamp is smashed.  ' }
    }, new Set(['ada']));
    expect(capped.place).toEqual({
      name: 'Harbour office',
      currentState: 'The lamp is smashed.',
      atmosphere: undefined
    });
  });
});

describe('dedupeSoftWrapExtract', () => {
  it('does not re-file facts and threads already on file from play', () => {
    const capped = capSoftWrapExtract({
      facts: ['Ada still has the brass office key', 'The quay lock is forced'],
      threads: ['Who paid Ivo?', 'What happened to the lamp?'],
      characterUpdates: []
    }, new Set(['ada']));
    const deduped = dedupeSoftWrapExtract(
      capped,
      ['Ada still holds the brass office key'],
      ['Who paid Ivo the harbour fee?']
    );
    expect(deduped.facts).toEqual(['The quay lock is forced']);
    expect(deduped.threads).toEqual(['What happened to the lamp?']);
  });
});

describe('KEEPER_TOOL and ARCHIVIST_TOOL', () => {
  it('split the after-turn work: the scene every turn, the records now and then', () => {
    const keeper = Object.keys(KEEPER_TOOL.parameters.properties as object);
    const archivist = Object.keys(ARCHIVIST_TOOL.parameters.properties as object);
    expect(keeper).toEqual(expect.arrayContaining(['people', 'updates', 'scene', 'movedTo', 'currents', 'directionsDone']));
    expect(archivist).toEqual(expect.arrayContaining(['facts', 'threads', 'knowledge', 'memories', 'ties', 'bonds', 'goals']));
    expect(keeper.filter((k) => archivist.includes(k))).toEqual([]);
    for (const k of [...keeper, ...archivist]) expect((KEEPER_TOOL.parameters.properties as Record<string, unknown>)[k] ?? (ARCHIVIST_TOOL.parameters.properties as Record<string, unknown>)[k]).toBeTruthy();
  });
});

describe('LIVE_MEMORY_TOOL', () => {
  it('accepts live state and canon keys in one schema', () => {
    const props = LIVE_MEMORY_TOOL.parameters.properties as Record<string, unknown>;
    expect(LIVE_MEMORY_TOOL.name).toBe('update_live_memory');
    for (const key of ['updates', 'scene', 'ties', 'facts', 'threads', 'place', 'knowledge', 'bonds', 'goals']) {
      expect(props[key]).toBeTruthy();
    }
  });
});

describe('softWrapAlreadyFiled', () => {
  it('is true only when a recap is already on the episode', () => {
    expect(softWrapAlreadyFiled({ wrap: null })).toBe(false);
    expect(softWrapAlreadyFiled({ wrap: { recap: '', beats: [], guestEffects: [] } })).toBe(false);
    expect(softWrapAlreadyFiled({
      wrap: { recap: 'Previously on.', beats: [], guestEffects: [] }
    })).toBe(true);
  });
});

describe('chapterCloseDigest', () => {
  it('keeps the last turns after a long chapter', () => {
    const turns: Turn[] = Array.from({ length: 8 }, (_, i) => ({
      id: `t${i}`,
      episodeId: 'e',
      worldId: 'w',
      role: 'narrator',
      mode: null,
      text: `Beat ${i}.`,
      createdAt: i
    }));
    turns[7] = { ...turns[7], text: 'The lamp finally goes out.' };
    const digest = chapterCloseDigest(turns, []);
    expect(digest).toContain('End of the chapter');
    expect(digest).toContain('The lamp finally goes out.');
    expect(digest.indexOf('The lamp finally goes out.')).toBeGreaterThan(digest.indexOf('End of the chapter'));
  });
});

describe('isEmptyRosterProposal', () => {
  it('flags an empty roster when counts were requested', () => {
    expect(isEmptyRosterProposal({ characters: [], locations: [] }, { characters: 4, locations: 3 })).toBe(true);
    expect(isEmptyRosterProposal(
      { characters: [{ description: 'A registrar with a wet stamp.' }], locations: [] },
      { characters: 4, locations: 3 }
    )).toBe(false);
    expect(isEmptyRosterProposal({ characters: [], locations: [] }, { characters: 0, locations: 0 })).toBe(false);
  });
});

describe('chapterMemoryClearPatch', () => {
  it('always clears summary watermarks and scene ledger', () => {
    expect(chapterMemoryClearPatch()).toEqual({
      runningSummary: null,
      runningSummaryAtChars: 0,
      liveStateAtChars: 0,
      liveCanonAtChars: 0,
      sceneLedger: []
    });
  });
});

describe('rememberedExtract', () => {
  it('keeps the room air of a moment and drops durable canon', () => {
    const extract = rememberedExtract({
      facts: ['Ada took the key'],
      threads: ['Who paid Ivo?'],
      knowledge: [{ name: 'Ada', nowKnows: 'the debt' }],
      place: { name: 'Harbour office', currentState: 'The lamp is broken', atmosphere: 'wet wool' }
    }, false);
    expect(extract.facts).toEqual([]);
    expect(extract.threads).toEqual([]);
    expect(extract.knowledge).toEqual([]);
    expect(extract.place).toEqual({ name: 'Harbour office', atmosphere: 'wet wool' });
  });
});

describe('story write lock', () => {
  it('refuses a second write until the first releases', () => {
    const first = tryBeginStoryWrite();
    expect(first).not.toBeNull();
    expect(tryBeginStoryWrite()).toBeNull();
    endStoryWrite(first);
    const second = tryBeginStoryWrite();
    expect(second).not.toBeNull();
    endStoryWrite(second);
  });
});

describe('stageSceneCast', () => {
  const person = (
    id: string,
    name: string,
    patch: Partial<{ role: string; age: string; location: string; aliases: string[]; importance: CharacterImportance }>
  ) => {
    const c = npc(id, name);
    c.role = patch.role ?? '';
    c.age = patch.age ?? '';
    c.aliases = patch.aliases;
    c.importance = patch.importance;
    c.state = { ...c.state, location: patch.location ?? '' };
    return c;
  };

  const teacher = person('t', 'Mara', { role: 'history teacher', age: 'forties', location: 'the high school' });
  const student = person('s', 'Pip', { role: 'student', age: 'sixteen', location: 'the high school' });
  const merchant = person('m', 'Otto', { role: 'cloth merchant', age: 'late thirties', location: 'the market' });
  const ada = person('a', 'Ada', { role: 'harbour registrar', location: 'the harbour' });
  const player = npc('p', 'you');
  player.isPlayer = true;
  const classroom = { inhabitants: 'the teacher and the students' };
  const office = { inhabitants: 'the registrar' };
  const inn = { inhabitants: 'the keeper and whoever walks in' };

  it('a closed room holds its own people, and nobody who left the story', () => {
    const gone = person('g', 'Hale', { role: 'history teacher', age: 'fifties', location: 'departed — not in this season' });
    const there = stageSceneCast({ castIds: ['p'], characters: [player, teacher, student, merchant, gone], place: classroom });
    expect(there).toEqual(['p', 't', 's']);
    expect(stageSceneCast({ castIds: ['p'], characters: [player, ada, merchant], place: office })).toEqual(['p', 'a']);
  });

  it('whoever the page shows there comes along, into a closed room too, and nobody else does', () => {
    expect(stageSceneCast({ castIds: ['p', 'm'], characters: [player, merchant, teacher], place: classroom, company: ['m'] })).toEqual(['p', 'm', 't']);
    expect(stageSceneCast({ castIds: ['p', 'm'], characters: [player, merchant, ada], place: inn, company: [] })).toEqual(['p']);
    expect(stageSceneCast({ castIds: ['p'], characters: [player, merchant], place: inn, company: ['m'] })).toEqual(['p', 'm']);
  });

  it('someone who stayed behind is not there, even in a room that would hold them', () => {
    expect(stageSceneCast({ castIds: ['p', 't', 's'], characters: [player, teacher, student], place: classroom, company: ['s'] })).toEqual(['p', 's']);
  });

  it('when the page did not say, company comes along, except into a closed room they do not belong in', () => {
    expect(stageSceneCast({ castIds: ['p', 'm'], characters: [player, merchant], place: inn })).toEqual(['p', 'm']);
    expect(stageSceneCast({ castIds: ['p', 'm'], characters: [player, merchant, teacher], place: classroom })).toEqual(['p', 't']);
  });

  it('background and occasional people are not there by themselves, nor someone whose card only says the place', () => {
    const gus = person('g', 'Gus', { role: 'registrar', importance: 'background' });
    const nia = person('n', 'Nia', { role: 'assistant registrar', importance: 'occasional' });
    const rex = person('x', 'Rex', { role: 'sailor', location: 'Harbour office', importance: 'lead' });
    expect(stageSceneCast({ castIds: ['p'], characters: [player, ada, gus, nia, rex], place: office })).toEqual(['p', 'a']);
  });

  it('keeps leads when more people fit than the room can hold', () => {
    const regulars = Array.from({ length: 6 }, (_, i) => person(`r${i}`, `Reg${i}`, { role: 'clerk', importance: 'regular' }));
    const leads = [person('l0', 'Lark', { role: 'clerk', importance: 'lead' }), person('l1', 'Ivo', { role: 'clerk', importance: 'lead' })];
    expect(stageSceneCast({ castIds: ['p'], characters: [player, ...regulars, ...leads], place: { inhabitants: 'the clerks' } }))
      .toEqual(['p', 'l0', 'l1', 'r0', 'r1', 'r2', 'r3']);
  });
});

describe('whoMoved', () => {
  const [ada, ben, otto] = [npc('a', 'Ada Vell'), npc('b', 'Ben'), npc('o', 'Otto')];
  const ids = (people: Character[]) => people.map((p) => p.id);

  it('reads who has gone, who has come, and who is a voice on the phone', () => {
    const moved = whoMoved([{ name: 'Ada', now: 'away' }, { name: 'Ben', now: 'here' }, { name: 'Otto', now: ' Here ' }], [ada, ben], [otto]);
    expect([ids(moved.gone), ids(moved.came), ids(moved.onPhone), ids(moved.there)]).toEqual([['a'], ['o'], [], ['b', 'o']]);
    expect(ids(whoMoved([{ name: 'Otto', now: 'phone' }], [ada], [otto]).onPhone)).toEqual(['o']);
    expect(ids(whoMoved([{ name: 'Ada Vell', now: 'phone' }], [ada], []).gone)).toEqual(['a']);
  });

  it('someone it leaves out, or a name it made up, changes nothing', () => {
    for (const rows of [undefined, [], [{ name: 'Mira', now: 'here' }, { now: 'away' }]]) {
      const moved = whoMoved(rows, [ada, ben], [otto]);
      expect([ids(moved.gone), ids(moved.came), ids(moved.there)]).toEqual([[], [], ['a', 'b']]);
    }
  });
});

describe('maybeOnlyAVoice', () => {
  const said = (text: string) => ({ role: 'character' as const, speakerId: 'a', kind: 'cast' as const, name: 'Ada', text });
  const told = (text: string) => ({ role: 'narrator' as const, text });

  it('when a phone comes up before their first line', () => {
    expect(maybeOnlyAVoice('I call Ada.', [said('"Barely awake."')], 'a')).toBe(true);
    expect(maybeOnlyAVoice('"Is anybody up?"', [told('Your phone buzzes.'), said('"I am."')], 'a')).toBe(true);
    expect(maybeOnlyAVoice('I wait.', [said('*through the intercom* "Let me in."')], 'a')).toBe(true);
  });

  it('not when they simply walk in, whatever comes after', () => {
    expect(maybeOnlyAVoice('There is a knock. I open the door.', [told('Ada shakes the rain off.'), said('"Move, it is cold."'), told('Her phone buzzes.')], 'a')).toBe(false);
  });
});

describe('openingFittingIds', () => {
  const weighted = (id: string, name: string, importance: CharacterImportance) => {
    const c = npc(id, name);
    c.importance = importance;
    return c;
  };

  it('opens on leads before regulars and skips background', () => {
    const ids = openingFittingIds([
      weighted('g', 'Gus', 'background'),
      weighted('r', 'Rin', 'regular'),
      weighted('l', 'Lark', 'lead'),
      weighted('o', 'Nia', 'occasional')
    ]);
    expect(ids).toEqual(['l', 'r']);
  });

  it('uses occasionals when nobody more central fits', () => {
    expect(openingFittingIds([
      weighted('g', 'Gus', 'background'),
      weighted('o', 'Nia', 'occasional')
    ])).toEqual(['o']);
  });
});

describe('who a line means, and who is new', () => {
  const role = (id: string, name: string, r: string, age = '', aliases: string[] = []) => {
    const c = npc(id, name);
    c.role = r;
    c.age = age;
    c.aliases = aliases;
    return c;
  };
  const guardA = role('ga', 'Bram', 'night guard');
  const guardB = role('gb', 'Tess', 'gate guard');
  const mara = role('ma', 'Mara Quill', 'barista at the harbour café', '', ['Quilly']);
  const everyone = [guardA, guardB, mara];
  const meant = (line: string, here: string[] = [], people = everyone) => namedElsewhere(line, people, here).map((c) => c.name);

  it('by full name, first name or alias, in any case, and not inside another word', () => {
    for (const line of ['"Don\'t tell Mara."', 'where is mara', 'I look at Mara\'s photo.', '"Quilly knows."', 'Mara Quill waves.']) expect(meant(line), line).toEqual(['Mara Quill']);
    expect(meant('The marathon starts at noon.')).toEqual([]);
    expect(meant('I nod to Mara.', ['ma'])).toEqual([]);
  });

  it('by their work, when only one person does it', () => {
    for (const line of ['I ask the barista for a flat white.', '"Is your barista in?"', 'I wave to the harbour café\'s barista.']) expect(meant(line), line).toEqual(['Mara Quill']);
    expect(meant('I bring the guard along.')).toEqual([]);
    for (const line of ['I take the harbour road.', 'I walk into the café.', 'I take the night bus home.', 'Being a barista is hard.']) expect(meant(line), line).toEqual([]);
  });

  it('a name that is an ordinary word too counts where it stands as a name', () => {
    const will = [role('w', 'Will', '')];
    for (const line of ['Will you pass the salt?', '"I will, Dan."', '"Will this do?"']) expect(meant(line, [], will), line).toEqual([]);
    for (const line of ['"I told Will everything."', '"Will, come here."', '"Will\'s coat is wet."', '"Have you seen Will?"']) expect(meant(line, [], will), line).toEqual(['Will']);
  });

  it('a title or an article is not a first name', () => {
    const people = [role('l', 'Dr. Li Wen', ''), role('r', 'The Registrar', '')];
    expect(meant('"Dr. Hale was here."', [], people)).toEqual([]);
    expect(meant('"Is Li in?"', [], people)).toEqual(['Dr. Li Wen']);
    expect(meant('I knock at the registrar\'s door.', [], people)).toEqual(['The Registrar']);
  });

  it('a walk-on needs a person, and a known name is not a stranger', () => {
    expect(namedNewcomer('I called Mom.', [])).toBeNull();
    expect(namedNewcomer('We board a ship named Ariadne.', [])).toBeNull();
    expect(namedNewcomer('A woman named Ilse waves.', [])).toBe('Ilse');
    expect(namedNewcomer('I met Ada Vey at the door.', ['Ada'])).toBeNull();
    expect(namedNewcomer('I met Vey again.', ['Ada Vey'])).toBeNull();
    expect(namedNewcomer('I met Lila at the door.', ['Ada Vey'])).toBe('Lila');
  });

  it('an adult who is not staff does not fit a room of children, whatever their role says', () => {
    const coach = role('co', 'Pell', 'student mentor', '40');
    expect(characterFitsPlace(coach, { name: 'Year 3 classroom', inhabitants: 'students, children' })).toBe(false);
  });
});
