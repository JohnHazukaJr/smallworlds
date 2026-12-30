import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, Episode, Location, Season, Turn, World } from '../types';
import { DEFAULT_AI, emptyLocation } from '../worldOps';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());

const model = vi.hoisted(() => ({ scene: '', prompt: '', keeper: {} as Record<string, unknown>, asked: { system: '', user: '', required: [] as string[] } }));
vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  streamChat: async (req: { system: string; messages: Array<{ content: string }> }) => {
    model.prompt = req.messages.at(-1)!.content;
    return { text: model.scene };
  }
}));
vi.mock('./models', async (original) => ({
  ...(await original<typeof import('./models')>()),
  proseModelFor: () => ({ provider: { id: 'or', label: 'OR', kind: 'openai', baseUrl: '', apiKey: 'k' }, model: 'test/writer' }),
  utilityModelFor: () => ({ provider: { id: 'or', label: 'OR', kind: 'openai', baseUrl: '', apiKey: 'k' }, model: 'test/helper' })
}));
vi.mock('./utilityCall', async (original) => ({
  ...(await original<typeof import('./utilityCall')>()),
  utilityCall: async ({ system, user, tool }: { system: string; user: string; tool?: { name: string; parameters: { required?: string[] } } }) => {
    if (tool?.name !== 'keep_scene') return {};
    model.asked = { system, user, required: tool.parameters.required ?? [] };
    return model.keeper;
  }
}));

import { resetFakeDb, tables } from '../test/fakeDb';
import { waitForPostTurn, writeTurn } from './engine';

const world = {
  id: 'w', title: 'Harbour', line: 'A harbour town.', bible: '', ai: { ...DEFAULT_AI, chapterCurrents: false, offscreenLife: false },
  activeSeasonId: 's', calendar: { currentDay: 12, system: '' }
} as unknown as World;
const season = { id: 's', worldId: 'w', number: 1, premise: '', plotTargets: [] } as unknown as Season;
const person = (id: string, name: string, over: Partial<Character> = {}) => ({
  id, worldId: 'w', name, isPlayer: false, age: '30', role: '', summary: '', backstory: '', traits: '', desires: '', fears: '', flaws: '',
  secrets: '', mustNotKnow: '', speechStyle: '', memories: [], relationships: [], hue: 1,
  state: { goal: '', emotion: '', location: '', condition: '' }, ...over
}) as unknown as Character;
const place = (id: string, name: string, over: Partial<Location> = {}) => ({ ...emptyLocation('w', { name, ...over }), id }) as Location;

const now = async () => (await tables.episodes.get('e')) as unknown as Episode;
const lines = async () => (await tables.turns.where('episodeId').equals('e').sortBy('createdAt')) as unknown as Turn[];
let notices: string[] = [];
/** One line and its reply. `rows` is where the pass after it says everyone is. */
const say = async (input: string, scene = '@Mara\n"Go on."', rows: Record<string, string> = {}, more: Record<string, unknown> = {}) => {
  notices = [];
  Object.assign(model, { scene, keeper: { people: Object.entries(rows).map(([name, at]) => ({ name, now: at })), ...more } });
  await writeTurn({ world, season, episode: await now(), mode: 'play', input, length: 'beat', onDelta: () => undefined, onNotice: (n) => notices.push(n) });
  await waitForPostTurn();
  return now();
};

beforeEach(async () => {
  resetFakeDb();
  await tables.worlds.add(world as never);
  await tables.seasons.add(season as never);
  await tables.episodes.add({
    id: 'e', worldId: 'w', seasonId: 's', number: 1, title: '', location: 'Flat', locationId: 'flat', castIds: ['p', 'mara'],
    guests: [], storyDay: 12, status: 'active', createdAt: 1, updatedAt: 1
  } as never);
  for (const l of [place('flat', 'Flat'), place('cafe', 'Harbour Café', { residentIds: ['ada'] })]) await tables.locations.add(l as never);
  for (const c of [
    person('p', 'Rowan', { isPlayer: true }), person('mara', 'Mara', { role: 'nurse' }),
    person('ada', 'Ada', {
      role: 'barista', summary: 'Knows everybody.', secrets: 'Took the ledger.', state: { goal: '', emotion: 'afraid of Rowan', location: '', condition: '' } as Character['state'],
      relationships: [{ targetId: 'p', kind: 'best friend', note: 'Since school.' }]
    })
  ]) await tables.characters.add(c as never);
});

describe('saying a name', () => {
  it('brings nobody in, and tells the writer who is meant and that they are elsewhere', async () => {
    for (const line of ['"Don\'t tell Ada."', '"I told Ada everything."', '"What happened to Ada?"', '"Ada, of all people, got the job."']) {
      expect((await say(line)).castIds, line).toEqual(['p', 'mara']);
      expect(notices, line).toEqual([]);
      const [, about = ''] = model.prompt.split('## Elsewhere');
      expect(about.split('\n## ')[0], line).toContain('### Ada\nRole: barista');
    }
    expect(model.prompt).toContain('Talking about someone does not bring them in.');
    // What only Ada knows stays with her while others talk about her.
    expect(model.prompt).not.toContain('Took the ledger');
    expect(model.prompt).not.toContain('afraid of Rowan');
    // Nobody here was called by name, so the writer sees who the line is for.
    expect(model.prompt).toContain('Whoever this is for answers in their own voice.');
    expect(model.prompt).not.toContain('This is most for');
  });

  it('leaves the answer with whoever here is called by name', async () => {
    await say('"Mara, did you tell Ada?"');
    expect(model.prompt).toContain('This is most for Mara, who answers in their own voice.');
    expect(model.prompt).toContain('## Elsewhere');
  });

  it('says nothing about people nobody means', async () => {
    await say('I put the kettle on.');
    expect(model.prompt).not.toContain('## Elsewhere');
    expect(model.prompt).toContain('This is most for Mara');
    expect(model.asked.user).not.toContain('Elsewhere before');
  });
});

describe('coming in and leaving', () => {
  it('someone given a line is there at once', async () => {
    const e = await say('There is a knock. I open the door.', '@narration\nAda has two coffees.\n@Ada\n"Move, it is cold."', { Mara: 'here' });
    expect(e.castIds).toEqual(['p', 'mara', 'ada']);
    expect(notices).toEqual(['Ada is here now.']);
  });

  it('someone who comes in without a word is there once the pass has read it', async () => {
    const e = await say('I knock at Ada\'s until she opens.', '@narration\nThe lock turns. Ada opens in a cardigan.', { Mara: 'here', Ada: 'here' });
    expect(e.castIds).toEqual(['p', 'mara', 'ada']);
    expect(notices).toEqual(['Ada is here now.']);
    expect(model.asked.user).toContain('Elsewhere before the Newest beats: Ada');
    expect(model.asked.required).toEqual(expect.arrayContaining(['time', 'scene', 'people']));
  });

  it('whoever walks out is gone, a walk-on too', async () => {
    await tables.episodes.update('e', { guests: [{ id: 'g', name: 'Otto', brief: 'a plumber' }] } as never);
    const e = await say('"Thanks for coming."', '@Mara\n"Night."', { Mara: 'away', Otto: 'away' });
    expect(e.castIds).toEqual(['p']);
    expect(e.activeGuestIds).toEqual([]);
    expect(notices).toEqual(['Mara and Otto aren’t here any more.']);
    expect(model.asked.user).toContain('Also in the scene: Otto');
  });

  it('a stranger is a walk-on once the page gives them a line, and not before', async () => {
    expect((await say('"I met a guy named Otto at the pier."')).guests).toEqual([]);
    const e = await say('A man named Otto comes to the door. I let him in.', '@Otto\n"Where is the leak?"', { Mara: 'here' });
    expect(e.guests?.map((g) => g.name)).toEqual(['Otto']);
    expect(e.activeGuestIds).toEqual([e.guests![0].id]);
    expect(notices).toEqual(['Otto is here now.']);
  });
});

describe('on the phone', () => {
  const awake = '@narration\nThe phone rings twice.\n@Ada\n"Barely awake."';

  it('they answer and stay where they are, for as long as the call lasts', async () => {
    expect((await say('I call Ada. "Hey, are you awake?"', awake, { Mara: 'here', Ada: 'phone' })).castIds).toEqual(['p', 'mara']);
    // Nothing in the next line or its reply says that this is a call.
    expect((await say('"So what are you doing tonight?"', '@Ada\n"Working, mostly."', { Mara: 'here', Ada: 'phone' })).castIds).toEqual(['p', 'mara']);
    expect(model.prompt.split('## Elsewhere')[1]).toContain('### Ada');
    expect(notices).toEqual([]);
    // They heard what was said to them, and the reply.
    for (const t of await lines()) expect(t.seenBy).toEqual(['p', 'mara', 'ada']);
  });

  it('they are there when they come over', async () => {
    await say('I call Ada. "Come over?"', awake, { Mara: 'here', Ada: 'phone' });
    const e = await say('I wait for her.', '@Ada\n"Your stairs are a crime."', { Mara: 'here', Ada: 'here' });
    expect(e.castIds).toEqual(['p', 'mara', 'ada']);
    expect(notices).toEqual(['Ada is here now.']);
    // She had not come yet when the player said that.
    expect((await lines()).at(-2)?.seenBy).toEqual(['p', 'mara']);
  });

  it('a stranger is known by name and is not in the room', async () => {
    const e = await say('I call a guy named Otto about the boat.', '@Otto\n"Still for sale."', { Mara: 'here', Otto: 'phone' });
    expect(e.guests?.map((g) => g.name)).toEqual(['Otto']);
    expect(e.activeGuestIds).toEqual([]);
    expect(notices).toEqual([]);
    expect(model.asked.user).toContain('Elsewhere before the Newest beats: Otto');
    expect((await say('"How much?"', '@Otto\n"Eight."', { Mara: 'here', Otto: 'phone' })).activeGuestIds).toEqual([]);
    expect(model.prompt.split('## Elsewhere')[1]).toContain('### Otto');
  });
});

describe('going somewhere', () => {
  it('whoever the page shows there is there, and whoever stayed behind is not', async () => {
    const e = await say('I leave Mara to her eggs and walk to the café.', '@narration\nThe bell rings.\n@Ada\n"There you are."', { Mara: 'away', Ada: 'here' }, { movedTo: { place: 'Harbour Café' } });
    expect([e.locationId, e.castIds]).toEqual(['cafe', ['p', 'ada']]);
  });

  it('company comes along when the pass says nothing about people', async () => {
    const e = await say('We walk to the café.', '@Mara\n"Finally."', {}, { movedTo: { place: 'Harbour Café' } });
    expect([e.locationId, e.castIds]).toEqual(['cafe', ['p', 'mara']]);
  });

  it('asks where the scene is after every reply, and the same place again is no move', async () => {
    const start = (await now()).locationId;
    const e = await say('I look out of the window.', '@Mara\n"Rain."', {}, { movedTo: { place: (await now()).location } });
    expect(e.locationId).toBe(start);
    expect(model.asked.required).toContain('movedTo');
    expect(model.asked.system).toContain('movedTo: where the scene is at the end of the Newest beats. Always give it.');
  });

  it('asks only about a move while the chapter has no place', async () => {
    await tables.episodes.update('e', { location: '', locationId: null } as never);
    await say('I look out of the window.');
    expect(model.asked.required).not.toContain('movedTo');
    expect(model.asked.system).toContain('movedTo: only when the Newest beats take the scene somewhere');
  });

  it('a place that was never saved is not made by naming it again', async () => {
    await tables.episodes.update('e', { location: 'The Night Boat', locationId: null } as never);
    const places = await tables.locations.count();
    const e = await say('I look out of the window.', '@Mara\n"Rain."', {}, { movedTo: { newPlace: 'the Night Boat' } });
    expect([e.location, e.locationId ?? null, await tables.locations.count()]).toEqual(['The Night Boat', null, places]);
  });

  it('the writer knows who belongs to a place, and what they are to the player', async () => {
    await say('I look out of the window.');
    expect(model.prompt).toContain('- Harbour Café: Belongs to: Ada (barista; to Rowan: best friend)');
  });
});

describe('alone', () => {
  it('whoever the move reaches can speak', async () => {
    await tables.episodes.update('e', { castIds: ['p'] } as never);
    const e = await say('I open the door. Ada is there.', '@Ada\n"Happy new year."');
    expect(model.prompt).toContain('None of the cast is with the player.');
    expect(model.prompt).toContain('Someone speaks only when the move reaches them');
    expect(model.prompt).not.toContain('No quoted dialogue');
    expect(e.castIds).toEqual(['p', 'ada']);
  });
});
