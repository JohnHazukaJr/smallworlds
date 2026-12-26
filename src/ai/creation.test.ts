import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, ProviderConfig, Turn, World } from '../types';

const streamChat = vi.fn();
vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  streamChat: (req: unknown) => streamChat(req)
}));
const or = { id: 'or', label: 'OpenRouter', kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k' } as ProviderConfig;
vi.mock('./models', async (original) => ({
  ...(await original<typeof import('./models')>()),
  hasWritingModel: () => true,
  proseModelFor: () => ({ provider: or, model: 'test/writer' }),
  utilityModelFor: () => ({ provider: or, model: 'test/helper' })
}));

import { emptyCharacter, emptyLocation, DEFAULT_AI } from '../worldOps';
import { draftCharacter, draftLocation, fleshOutCharacter, fleshOutLocation, fleshOutNarratorRules, fleshOutPremise, fleshOutRelationships, fleshOutWorldLore, lorePatch, missingDepth, notYetSeen, planWorld, repitch, repitchCast, sceneVoiceFromCharacter } from './engine';
import type { PlannedPerson, WorldPlan } from './engine';
import { aroundNames, planLeft, planToBuild, tieToYou, withBrought, withoutPerson, type WorldCreation } from '../castDraft';
import { characterIntimacyLine } from './prompts';
import { authorWords, stockNamed } from './names';

const world = (mature: boolean, bible = 'A beach town in Florida.') =>
  ({ id: 'w', title: 'Palmetto', line: 'Summer.', bible, ai: { ...DEFAULT_AI, mature, contentNotes: 'no gore' } }) as unknown as World;
const person = (over: Partial<Character> = {}) => emptyCharacter('w', { name: 'Dana Pruitt', role: 'bartender', age: '34', ...over });
const reply = (o: unknown) => streamChat.mockResolvedValueOnce({ text: JSON.stringify(o) });
const systems = () => streamChat.mock.calls.map(([r]) => r.system as string);
const FULL = { name: 'X', role: 'r', appearance: 'Tall.', looks: { face: 'long', figure: 'curvy', intimate: 'details' }, summary: 's', intimacy: 'Flirts by arguing.', exampleLines: ['Hey.'] };

const card = (name: string, over: Partial<PlannedPerson> = {}): PlannedPerson =>
  ({ name, age: '30', role: 'cook', description: `${name} cooks.`, line: 'Hey.', want: 'sleep', fromAuthor: '', place: 'Bar', ...over });
const creationOf = (...characters: PlannedPerson[]): WorldCreation & { plan: WorldPlan } => ({
  step: 'cast',
  plan: {
    you: { name: 'Sam', age: '29', role: 'barback', description: 'You are new here.' }, feel: 'longform', characters, openingLocationIndex: 0,
    locations: [{ name: 'Bar', description: 'A bar.', inside: '', people: characters.map((c) => c.name) }],
    links: characters.map((c) => ({ from: c.name, to: 'you', kind: 'coworker', note: 'work together' }))
  }
});

beforeEach(() => streamChat.mockReset());

describe('every step that writes a world', () => {
  const steps: Array<[string, (w: World) => Promise<unknown>]> = [
    ['world text', (w) => fleshOutWorldLore(w)],
    ['opening', (w) => fleshOutPremise(w, { number: 1, premise: '' } as never)],
    ['rules', (w) => fleshOutNarratorRules(w)],
    ['plan', (w) => planWorld(w, '', { characters: 1, locations: 0 }, { characters: [], locations: [] })],
    ['first cards', (w) => planWorld(w, '', 'fit', { characters: [], locations: [] })],
    ['one card', (w) => repitch(w, creationOf(card('Cole')), { kind: 'swap', index: 0 })],
    ['new people', (w) => repitchCast(w, creationOf(card('Cole')))],
    ['new person', (w) => draftCharacter(w, 'a bartender')],
    ['sheet', (w) => fleshOutCharacter(w, person(), [], { opening: '' })],
    ['ties', (w) => fleshOutRelationships(w, person(), [person({ name: 'Cole' })])],
    ['new place', (w) => draftLocation(w, 'a bar')],
    ['place', (w) => fleshOutLocation(w, emptyLocation('w', { name: 'Bar' }))]
  ];
  it.each(steps)('%s: the writing model, with the brief and the world\'s content setting', async (_name, run) => {
    for (const mature of [true, false]) {
      streamChat.mockReset();
      streamChat.mockResolvedValue({ text: '{"name":"Dana","setting":"Hot.","premise":"p","rules":["r"],"characters":[{"name":"Dana","description":"d"}],"person":{"name":"Dana","description":"d"}}' });
      await run(world(mature));
      const [req] = streamChat.mock.calls[0];
      expect(req.model).toBe('test/writer');
      expect(req.temperature).toBeGreaterThan(0.7);
      expect(req.system).toContain('The author\'s idea decides');
      expect(req.system).toContain('no gore');
      expect(req.system.includes('private adult world')).toBe(mature);
    }
  });
});

describe('the day a new world opens on', () => {
  const answer = (opens: unknown) => reply({ title: 'T', line: 'L', opens, sections: { setting: 'A school.', life: 'Lessons.', tensions: 'Exams.', tone: 'Warm.' } });
  const drafted = async (w: World, opens: unknown) => {
    answer(opens);
    return lorePatch(w, await fleshOutWorldLore(w)).calendar;
  };
  const making = (over: Partial<World> = {}) => ({ ...world(false), creation: { step: 'cast' }, ...over }) as unknown as World;

  it('is written with the world, and the opening is written for that day', async () => {
    const calendar = await drafted(making(), { month: 'September', date: 1, year: '2017' });
    expect(systems()[0]).toContain('"opens": {"month": "<one of: January, February');
    expect(calendar).toMatchObject({ yearOne: 2017, dayOneMonth: 8, dayOneDate: 1, dayOneWeekday: 4, currentDay: 1 });
    reply({ premise: 'p' });
    await fleshOutPremise(making({ calendar }), { number: 1, premise: '' } as never);
    expect(streamChat.mock.calls[1][0].messages[0].content).toContain('It is Friday, 1 September 2017.\nSeason 1 current premise');
  });

  it('is left alone when it was picked, when the story is under way, and when no month came back', async () => {
    const picked = making({ calendar: { currentDay: 1, system: '', dayOneMonth: 3 } } as Partial<World>);
    expect(await drafted(picked, { month: 'September', date: 1 })).toBeUndefined();
    expect(systems()[0]).not.toContain('"opens"');
    expect(await drafted({ ...making(), creation: undefined }, { month: 'September', date: 1 })).toBeUndefined();
    expect(await drafted(making(), { month: 'someday' })).toBeUndefined();
    expect(await drafted(making(), 'September')).toBeUndefined();
    expect(await drafted(making(), { month: 'Oct' })).toMatchObject({ yearOne: 1, dayOneMonth: 9, dayOneDate: 1 });
  });
});

describe('love and sex on a sheet', () => {
  it('is drafted for an adult in an adult world', async () => {
    reply({ ...FULL, age: '34' });
    const c = await draftCharacter(world(true), 'a bartender');
    expect(systems()[0]).toContain('"intimacy"');
    expect(c.intimacy).toBe('Flirts by arguing.');
    expect(c.looks?.figure).toBe('curvy');
  });

  it('is never asked for in a general world, and dropped if it comes anyway', async () => {
    reply({ ...FULL, age: '34' });
    const c = await draftCharacter(world(false), 'a bartender');
    expect(systems()[0]).not.toContain('"intimacy"');
    expect(c.intimacy).toBeUndefined();
    expect(c.looks?.figure).toBeUndefined();
  });

  it('is never asked for, or kept, for anyone under 18', async () => {
    reply({ ...FULL, age: '19' });
    const described = await draftCharacter(world(true), 'Kayla, 16 years old, works at the snack bar');
    expect(systems()[0]).not.toMatch(/"intimacy"|"intimate"|"bust"/);
    expect(described.intimacy).toBeUndefined();
    expect(described.looks?.figure).toBeUndefined();

    reply({ ...FULL, age: '16' });
    const drafted = await draftCharacter(world(true), 'someone at the snack bar');
    expect(drafted.intimacy).toBeUndefined();
    expect(drafted.looks?.figure).toBeUndefined();

    reply({ ...FULL, age: '16' });
    const teen = person({ name: 'Kayla', age: '16', role: 'student', intimacy: 'old text' });
    const filled = await fleshOutCharacter(world(true), teen, [], { opening: '' });
    expect(systems()[2]).not.toMatch(/"intimacy"|"intimate"|"bust"/);
    expect(streamChat.mock.calls[2][0].messages[0].content).not.toContain('old text');
    expect(filled.intimacy).toBeUndefined();
    expect(characterIntimacyLine(world(true), teen)).toBe('');
  });

  it('reaches the story only for an adult in an adult world, and never speaks for the player', () => {
    const c = person({ intimacy: 'Flirts by arguing.' });
    expect(characterIntimacyLine(world(true), c)).toBe('Flirts by arguing.');
    expect(characterIntimacyLine(world(false), c)).toBe('');
    expect(characterIntimacyLine(world(true), { ...c, isPlayer: true })).toBe('');
  });
});

describe('sheets', () => {
  it('may leave a habit, a fear, and a secret empty', () => {
    const c = person({ looks: { face: 'long' }, backstory: 'Local.', lifeNow: 'A cold.', anchors: ['a', 'b'] });
    expect(missingDepth(c)).toEqual([]);
  });

  it('show the other people\'s lines, so nobody sounds the same', async () => {
    reply({ ...FULL, age: '34' });
    await fleshOutCharacter(world(true), person(), [person({ name: 'Cole Baker', exampleLines: ['Bro, no way.'] })], { opening: '' });
    expect(streamChat.mock.calls[0][0].messages[0].content).toContain('Bro, no way.');
  });
});

describe('a habit in play', () => {
  it('is on the card only until they have been seen in the chapter', () => {
    const c = person({ mannerisms: 'Snaps her gum.' });
    const turn = (episodeId: string, text: string, role = 'narrator') => ({ id: text, episodeId, role, text }) as unknown as Turn;
    const before = [turn('old', 'Dana waves.'), turn('now', 'Dana?', 'user'), turn('now', 'The bar is empty.')];
    expect(notYetSeen([c], before, 'now').has(c.id)).toBe(true);
    expect(notYetSeen([c], [...before, turn('now', 'Dana looks up.')], 'now').has(c.id)).toBe(false);
    expect(sceneVoiceFromCharacter(c, [], '', [], { habit: true }).personality).toContain('Snaps her gum');
    expect(sceneVoiceFromCharacter(c, []).personality ?? '').not.toContain('gum');
  });
});

describe('the cast plan', () => {
  const plan = (...names: string[]) => ({ characters: names.map((name) => ({ name, age: '30', description: 'd', line: 'l' })) });
  const run = (bible?: string) => planWorld(world(true, bible), '', { characters: 1, locations: 0 }, { characters: [], locations: [] });

  it('asks once more for a worn-out name', async () => {
    reply(plan('Kael Voss'));
    reply(plan('Cody Harmon'));
    expect((await run()).characters[0].name).toBe('Cody Harmon');
    expect(streamChat).toHaveBeenCalledTimes(2);
  });

  it('keeps such a name when the author chose it', async () => {
    reply(plan('Kael Voss'));
    expect((await run('My ex is called Kael Voss.')).characters[0].name).toBe('Kael Voss');
    expect(streamChat).toHaveBeenCalledTimes(1);
    expect(stockNamed(['Silas Reed', 'Dana Pruitt'], '')).toEqual(['Silas Reed']);
  });

  it('keeps what the author said about someone, and only what they said', async () => {
    const notes = 'My ex Cody tends bar at the Rusty Hook. He still has my dog.';
    reply({ characters: [{ name: 'Cody', age: 31, description: 'd', fromAuthor: 'My ex Cody tends bar at the Rusty Hook. He is secretly a spy.' }] });
    const [c] = (await run(notes)).characters;
    expect(c.fromAuthor).toBe('My ex Cody tends bar at the Rusty Hook.');
    expect(c.age).toBe('31');
    expect(authorWords('Totally made up line.', notes)).toBe('');
  });
});

describe('meeting the cast', () => {
  it('plans you and as many people as the idea needs, with you as "you" in the ties', async () => {
    reply({
      feel: 'person', you: { name: 'Sam', age: 29, role: 'barback', description: 'You are new here.' },
      characters: [{ name: 'Dana Pruitt', age: '34', description: 'd' }, { name: '', description: 'nameless' }],
      locations: [{ name: 'Bar', description: 'A bar.' }],
      links: [{ from: 'Dana Pruitt', to: 'Sam', kind: 'boss', note: 'hired you' }, { from: 'the protagonist', to: 'Dana Pruitt', kind: 'boss', note: 'owes her' }]
    });
    const plan = await planWorld(world(true), '', 'fit', { characters: [], locations: [] });
    expect(plan.you?.age).toBe('29');
    expect(plan.feel).toBe('intimate');
    expect(plan.characters.map((c) => c.name)).toEqual(['Dana Pruitt']);
    expect(plan.links.map((l) => [l.from, l.to])).toEqual([['Dana Pruitt', 'you'], ['you', 'Dana Pruitt']]);
    expect(tieToYou(plan, plan.characters[0])).toBe('hired you');
    expect(planToBuild(plan).links[0].to).toBe('Sam');
  });

  it('settles how big the world is, and keeps everyone the notes name who has no card', async () => {
    const places = Array.from({ length: 9 }, (_, i) => ({ name: `Hall ${'ABCDEFGHI'[i]}`, description: 'A hall.' }));
    reply({
      size: 'big', fromNotes: ['Dana Pruitt', 'Neville Longbottom'], characters: [{ name: 'Dana Pruitt', age: '14', description: 'd' }], locations: places,
      around: ['Neville Longbottom: teaches Herbology', 'Dana Pruitt: again', '']
    });
    const plan = await planWorld(world(false), '', 'fit', { characters: [], locations: [] });
    expect(plan.big).toBe(true);
    expect(plan.around).toEqual(['Neville Longbottom: teaches Herbology']);
    expect(plan.locations).toHaveLength(7);
    // Nobody the notes name is lost, so the plan is not asked for again.
    expect(streamChat).toHaveBeenCalledTimes(1);
    expect(aroundNames(plan)).toEqual(['Neville Longbottom']);
    expect(aroundNames({ ...plan, characters: [...plan.characters, card('Neville Longbottom')] })).toEqual([]);
    // It is kept while the build is picked up again, and a swap leaves it alone.
    expect(planLeft(planToBuild(plan), { people: ['Dana Pruitt'], places: [] })).toMatchObject({ big: true, around: plan.around });
    reply({ size: 'small', characters: [{ name: 'Holt', description: 'd' }] });
    const small = await planWorld(world(false), '', 'fit', { characters: [], locations: [] });
    expect(small.big).toBeUndefined();
    expect(small.around).toBeUndefined();
  });

  it('swaps one card for someone new, never the person passed on', async () => {
    const creation = creationOf(card('Cole'), card('Dana'));
    reply({ person: { name: 'Cole', description: 'again' } });
    reply({ person: { name: 'Rick', description: 'Loud.', place: 'Bar' }, links: [{ from: 'Rick', to: 'Sam', kind: 'boss', note: 'hired you' }] });
    const plan = await repitch(world(true), creation, { kind: 'swap', index: 0 });
    expect(plan.characters.map((c) => c.name)).toEqual(['Rick', 'Dana']);
    expect(plan.locations[0].people).toEqual(['Rick', 'Dana']);
    expect(plan.links.some((l) => l.from === 'Cole' || l.to === 'Cole')).toBe(false);
    expect(tieToYou(plan, plan.characters[0])).toBe('hired you');
  });

  it('changes a card as asked, remembers the request, and keeps the person', async () => {
    reply({ person: { name: 'Cole', description: 'Your ex.' }, links: [{ from: 'Cole', to: 'you', kind: 'ex', note: 'two years together' }] });
    const plan = await repitch(world(true), creationOf(card('Cole', { fromAuthor: 'Cole cooks.' })), { kind: 'change', index: 0, ask: 'he is my ex' });
    expect(streamChat.mock.calls[0][0].messages[0].content).toContain('he is my ex');
    expect(plan.characters[0]).toMatchObject({ kept: true, asked: ['he is my ex'], fromAuthor: 'Cole cooks.' });
    expect(plan.links).toEqual([{ from: 'Cole', to: 'you', kind: 'ex', note: 'two years together' }]);
  });

  it('adds someone in the author\'s words, and changes you', async () => {
    reply({ person: { name: 'Tyler', age: '15', description: 'Your brother.' } });
    const added = await repitch(world(true), creationOf(card('Cole')), { kind: 'add', ask: 'My little brother, 15, always broke' });
    expect(added.characters[1]).toMatchObject({ name: 'Tyler', kept: true, fromAuthor: 'My little brother, 15, always broke' });
    reply({ you: { name: 'Jo', age: '24', role: 'nurse', description: 'You just moved.' } });
    expect((await repitch(world(true), creationOf(card('Cole')), { kind: 'you', ask: 'I am Jo, a nurse' })).you?.name).toBe('Jo');
  });

  it('replaces everyone but the people kept', async () => {
    const creation = creationOf(card('Cole', { kept: true }), card('Dana'));
    reply({ characters: [{ name: 'Dana', description: 'again' }, { name: 'Rick', description: 'Loud.' }], links: [{ from: 'Rick', to: 'Cole', kind: 'friend', note: 'fish together' }] });
    const plan = await repitchCast(world(true), creation);
    expect(plan.characters.map((c) => c.name)).toEqual(['Cole', 'Rick']);
    expect(plan.links.map((l) => [l.from, l.to])).toEqual([['Cole', 'you'], ['Rick', 'Cole']]);
  });

  it('leaves only what is not built yet when a build is picked up again', () => {
    const { plan } = creationOf(card('Cole'), card('Dana'));
    expect(withoutPerson(plan, 0).locations[0].people).toEqual(['Dana']);
    const left = planLeft(plan, { people: ['Cole'], places: ['Bar'] });
    expect(left.characters.map((c) => c.name)).toEqual(['Dana']);
    expect(left.locations).toEqual([]);
  });
});

describe('people who come along from another world', () => {
  const you = emptyCharacter('w', { id: 'you', name: 'you', isPlayer: true });
  const mara = person({
    id: 'mara', name: 'Mara Voss', role: 'innkeeper', summary: 'Keeps the Hook open whatever the tide does.', desires: 'to buy the building',
    exampleLines: ['Shut the door, you’re letting the fog in.'], relationships: [{ targetId: 'you', kind: 'sister', note: 'She raised you.' }]
  });
  const hook = emptyLocation('w', { id: 'hook', name: 'The Hook', summary: 'A low bar on the quay.', residentIds: ['mara'] });

  it('are planned around, never planned again', async () => {
    reply({ feel: 'story', you: { name: '', description: 'You are home again.' }, characters: [{ name: 'Mara Voss', description: 'Another.' }, { name: 'Cole Pike', description: 'New.' }], links: [{ from: 'Cole Pike', to: 'Mara Voss', kind: 'regular', note: 'Runs a tab.' }] });
    const plan = await planWorld(world(false), '', 'fit', { characters: [{ ...mara, toYou: 'sister, She raised you.' }], locations: [hook] });
    const [req] = streamChat.mock.calls[0];
    const asked = JSON.stringify(req.messages);
    expect(asked).toContain('Mara Voss, 34, innkeeper: Keeps the Hook open whatever the tide does. To the protagonist: sister, She raised you.');
    expect(asked).toContain('The Hook: A low bar on the quay.');
    expect(req.system).toContain('most often 2 to 4');
    expect(req.system).toContain('Never plan them again');
    expect(plan.characters.map((c) => c.name)).toEqual(['Cole Pike']);
    expect(plan.links).toEqual([{ from: 'Cole Pike', to: 'Mara Voss', kind: 'regular', note: 'Runs a tab.' }]);
  });

  it('can be everyone there is, and a plan for nobody is as it was', async () => {
    reply({ feel: 'person', you: { description: 'You are home again.' }, characters: [], locations: [] });
    expect((await planWorld(world(false), '', 'fit', { characters: [mara], locations: [] })).characters).toEqual([]);
    expect(streamChat).toHaveBeenCalledTimes(1);
    streamChat.mockReset();
    reply({ you: { description: 'd' }, characters: [{ name: 'Cole Pike', description: 'New.' }] });
    await planWorld(world(false), '', 'fit', { characters: [], locations: [] });
    expect(systems()[0]).toContain('most often 3 to 5');
    expect(systems()[0]).not.toContain('Never plan them again');
  });

  it('keep your name and age when you came along too', async () => {
    reply({ you: { name: '', age: '', description: 'You are home again.' }, characters: [{ name: 'Cole Pike', description: 'New.' }], links: [{ from: 'Cole Pike', to: 'Rowan Hale', kind: 'friend', note: '' }] });
    const plan = await planWorld(world(false), '', 'fit', { characters: [{ ...you, name: 'Rowan Hale', age: '29' }], locations: [] });
    expect(plan.you).toMatchObject({ name: 'Rowan Hale', age: '29' });
    expect(plan.links).toEqual([{ from: 'Cole Pike', to: 'you', kind: 'friend', note: '' }]);
  });

  it('get a card that is written already, first in the cast, with how they know you', () => {
    const { plan } = creationOf(card('Cole'));
    const all = withBrought({ ...plan, links: [...plan.links, { from: 'Mara Voss', to: 'you', kind: 'boss', note: 'made up' }] }, [you, mara], [hook]);
    expect(all.characters.map((c) => [c.name, !!c.here, !!c.kept, c.place])).toEqual([['Mara Voss', true, true, 'The Hook'], ['Cole', false, false, 'Bar']]);
    expect(tieToYou(all, all.characters[0])).toBe('She raised you.');
    expect(all.links).toHaveLength(2);
    expect(all.locations.map((l) => [l.name, !!l.here, l.people])).toEqual([['Bar', false, ['Cole']], ['The Hook', true, ['Mara Voss']]]);
    // The build writes only the rest, and a second look changes nothing.
    expect(planLeft(all, { people: ['Mara Voss'], places: ['The Hook'] }).characters.map((c) => c.name)).toEqual(['Cole']);
    expect(withBrought(all, [you, mara], [hook])).toEqual(all);
  });

  it('lose their card when they are taken out again', () => {
    const all = withBrought(creationOf(card('Cole')).plan, [you, mara], [hook]);
    const gone = withBrought({ ...all, links: [...all.links, { from: 'Cole', to: 'Mara Voss', kind: 'regular', note: '' }] }, [you], []);
    expect(gone).toEqual(creationOf(card('Cole')).plan);
  });
});

describe('a draft over a sheet that has a name and an age', () => {
  const draft = (over: Partial<Character>, name: string, age: string) => {
    reply({ ...FULL, name, age });
    return fleshOutCharacter(world(true), person(over), [], { opening: '' });
  };

  it('never changes the age, so nothing adult opens up for a teenager', async () => {
    const teen = await draft({ age: '17' }, 'Dana Pruitt', '19');
    expect(teen.age).toBe('17');
    expect(teen.intimacy).toBeUndefined();
    expect(teen.looks?.intimate).toBeUndefined();
    expect((await draft({ age: '' }, 'Dana Pruitt', '31')).age).toBe('31');
  });

  it('completes a name but never replaces it, except a stand-in', async () => {
    expect((await draft({}, 'Mara Quill', '34')).name).toBe('Dana Pruitt');
    expect((await draft({ name: 'Dana' }, 'Dana Pruitt', '34')).name).toBe('Dana Pruitt');
    expect((await draft({ name: 'you', isPlayer: true }, 'Jo', '34')).name).toBe('Jo');
    expect((await draft({ name: 'a tired bartender', summary: 'a tired bartender' }, 'Dana', '34')).name).toBe('Dana');
  });
});
