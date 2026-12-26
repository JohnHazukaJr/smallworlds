import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, Episode, Location, Season, Turn, WalkOn, World } from '../types';
import { DEFAULT_AI, emptyLocation } from '../worldOps';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());

const model = vi.hoisted(() => ({
  scene: '', prompt: '', system: '', partial: [] as string[],
  keeper: {} as Record<string, unknown>, filing: {} as Record<string, unknown>,
  asked: { system: '', user: '', people: {} as Record<string, unknown> }, filed: { system: '', user: '' }
}));
vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  streamChat: async (req: { system: string; messages: Array<{ content: string }>; onDelta?: (d: string) => void }) => {
    if (req.system.startsWith('Summarize')) return { text: 'They talked.' };
    Object.assign(model, { system: req.system, prompt: req.messages.at(-1)!.content });
    for (const part of model.partial) req.onDelta?.(part);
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
  utilityCall: async ({ system, user, tool }: { system: string; user: string; tool?: { name: string; parameters: { properties: Record<string, { items?: { properties: Record<string, unknown> } }> } } }) => {
    if (system.startsWith('You are a continuity editor')) {
      model.filed = { system, user };
      return model.filing;
    }
    if (tool?.name !== 'keep_scene') return {};
    model.asked = { system, user, people: tool.parameters.properties.people.items!.properties };
    return model.keeper;
  }
}));

import { resetFakeDb, tables } from '../test/fakeDb';
import type { StreamMeta } from './engine';
import { turnChapterOver, waitForPostTurn, writeTurn } from './engine';

const tom: WalkOn = { id: 'tom', name: 'Old Tom', role: 'barman at the Long Room', brief: 'Polishes one glass all night.', voice: 'Grunts.', age: 'sixties', placeId: 'bar', past: ['Poured Rowan a free one.'], by: 'ai', createdAt: 1 };
const pip: WalkOn = { id: 'pip', name: 'Pip', role: 'third-year pupil', brief: 'Sells sweets out of a coat.', by: 'ai', createdAt: 2 };
const world = (over: Partial<World> = {}) => ({
  id: 'w', title: 'Harbour', line: 'A harbour town.', bible: '', ai: { ...DEFAULT_AI, chapterCurrents: false, offscreenLife: false },
  activeSeasonId: 's', calendar: { currentDay: 12, system: '' }, walkOns: [tom, pip], ...over
}) as unknown as World;
const season = { id: 's', worldId: 'w', number: 1, premise: '', plotTargets: [] } as unknown as Season;
const person = (id: string, name: string, over: Partial<Character> = {}) => ({
  id, worldId: 'w', name, isPlayer: false, age: '30', role: '', summary: '', backstory: '', traits: '', desires: '', fears: '', flaws: '',
  secrets: '', mustNotKnow: '', speechStyle: '', memories: [], relationships: [], hue: 1,
  state: { goal: '', emotion: '', location: '', condition: '' }, ...over
}) as unknown as Character;
const place = (id: string, name: string) => ({ ...emptyLocation('w', { name }), id }) as Location;

const now = async () => (await tables.episodes.get('e')) as unknown as Episode;
const kept = async () => ((await tables.worlds.get('w')) as unknown as World).walkOns ?? [];
let notices: string[] = [];
let shown: StreamMeta[] = [];
const say = async (input: string, scene: string, people: Array<Record<string, unknown>> = [], more: Record<string, unknown> = {}) => {
  notices = [];
  shown = [];
  Object.assign(model, { scene, keeper: { people, ...more } });
  await writeTurn({
    world: (await tables.worlds.get('w')) as unknown as World, season, episode: await now(), mode: 'play', input, length: 'beat',
    onDelta: (_text, meta) => shown.push(meta), onNotice: (n) => notices.push(n)
  });
  await waitForPostTurn();
  return now();
};
const lastLine = async () => ((await tables.turns.where('episodeId').equals('e').sortBy('createdAt')) as unknown as Turn[]).at(-1)!;

beforeEach(async () => {
  resetFakeDb();
  Object.assign(model, { partial: [], filing: {} });
  await tables.worlds.add(world() as never);
  await tables.seasons.add(season as never);
  await tables.episodes.add({
    id: 'e', worldId: 'w', seasonId: 's', number: 1, title: '', location: 'Long Room', locationId: 'bar', castIds: ['p', 'mara'],
    guests: [], wrap: null, storyDay: 12, status: 'active', createdAt: 1, updatedAt: 1
  } as never);
  for (const l of [place('bar', 'Long Room'), place('quay', 'Quay')]) await tables.locations.add(l as never);
  for (const c of [person('p', 'Rowan', { isPlayer: true }), person('mara', 'Mara', { role: 'nurse' })]) await tables.characters.add(c as never);
});

describe('background people in the prompt', () => {
  it('those of the place are named beside it, and nobody else is', async () => {
    await say('I sit down.', '@Mara\n"Finally."');
    expect(model.prompt).toContain('Others found here (one may step in under this name when the moment has a use for them):\n- Old Tom (barman at the Long Room, sixties): Polishes one glass all night.');
    expect(model.prompt).not.toContain('Pip');
  });

  it('one the player means has a card, by name or by the work only they do', async () => {
    for (const line of ['"Has anyone seen Pip?"', '"Where did Old Tom get to?"', 'I look for the barman.']) {
      await say(line, '@Mara\n"No idea."');
      expect(model.prompt.split('## Elsewhere')[1] ?? '', line).toContain(line.includes('Pip') ? '### Pip' : '### Old Tom');
    }
    expect(model.prompt.split('## Elsewhere')[1]).toContain('Remembers (let it colour what they do; do not recite it):\n- Poured Rowan a free one.');
    expect((await now()).guests).toEqual([]);
  });

  it('a pupil with no age is never part of an adult world’s sexual content', async () => {
    await tables.worlds.update('w', { ai: { ...world().ai, mature: true } });
    await say('I sit down.', '@Mara\n"Finally."');
    expect(model.system).toContain('Nobody who reads as under 18 is ever part of sexual content: here that is Pip.');
  });

  it('a world without any reads exactly as before', async () => {
    await tables.worlds.update('w', { walkOns: undefined });
    await say('I look for the barman.', '@Mara\n"No idea."');
    expect(model.prompt).not.toContain('Others found here');
    expect(model.prompt).not.toContain('## Elsewhere');
    expect(model.asked.user).not.toContain('New:');
    expect(Object.keys(model.asked.people)).toEqual(['name', 'now']);
  });
});

describe('stepping into the story', () => {
  it('a line makes one of them a walk-on, under the id the world knows them by', async () => {
    const e = await say('I wave at the bar.', '@Old Tom\n"Same again?"', [{ name: 'Old Tom', now: 'here' }]);
    expect(e.guests).toMatchObject([{ id: 'tom', name: 'Old Tom', past: ['Poured Rowan a free one.'] }]);
    expect(e.activeGuestIds).toEqual(['tom']);
    expect((await lastLine()).beats).toMatchObject([{ role: 'character', speakerId: 'tom', kind: 'guest', name: 'Old Tom' }]);
    // The reader sees them speak; nobody has to be told.
    expect(notices).toEqual([]);
    await say('"Thanks."', '@Old Tom\n"Mm."', [{ name: 'Old Tom', now: 'here' }]);
    expect(model.prompt.split('## Here')[1].split('\n## ')[0]).toContain('### Old Tom');
    expect(model.prompt).not.toContain('Others found here');
  });

  it('coming in without a word counts once the pass has read it', async () => {
    const e = await say('I wait.', '@narration\nOld Tom sets down two glasses.', [{ name: 'Old Tom', now: 'here' }]);
    expect(model.asked.user).toContain('Elsewhere before the Newest beats: Old Tom');
    expect(e.guests?.map((g) => g.id)).toEqual(['tom']);
    expect(e.activeGuestIds).toEqual(['tom']);
  });

  it('being talked about does not bring them in', async () => {
    const e = await say('"Is Old Tom any good?"', '@Mara\n"Old Tom? He waters it."', [{ name: 'Old Tom', now: 'away' }]);
    expect(e.guests).toEqual([]);
    expect(e.castIds).toEqual(['p', 'mara']);
  });

  it('someone the writer makes up is a person too, and the pass says who they are', async () => {
    model.partial = ['@Nell', ' Harrow\n*leans in* ', '"Got a light?"'];
    const e = await say('I go outside.', '@Nell Harrow\n*leans in* "Got a light?"', [{ name: 'Nell Harrow', now: 'here', who: 'dockhand off shift, two fingers short', age: 'forties' }]);
    expect((await lastLine()).text).toBe('Nell Harrow: *leans in* "Got a light?"');
    expect((await lastLine()).beats?.[0]).toMatchObject({ role: 'character', kind: 'guest', name: 'Nell Harrow' });
    expect(e.guests).toMatchObject([{ name: 'Nell Harrow', brief: 'dockhand off shift, two fingers short', age: 'forties' }]);
    expect(e.activeGuestIds).toEqual([e.guests![0].id]);
    expect(model.asked.user).toContain('New: Nell Harrow');
    expect(Object.keys(model.asked.people)).toEqual(['name', 'now', 'who', 'age']);
    // One person while the reply streams in, not a new one with every word.
    const ids = shown.flatMap((m) => m.beats ?? []).flatMap((b) => (b.speakerId ? [b.speakerId] : []));
    expect(new Set(ids)).toEqual(new Set([e.guests![0].id]));
  });

  it('a tag that is the player, two people, or not a name stays narration', async () => {
    for (const tag of ['Rowan', 'Player', 'Kit and Bell', 'letter']) {
      const e = await say('I wait.', `@${tag}\n"Hello."`);
      expect(e.guests, tag).toEqual([]);
      expect((await lastLine()).text, tag).toBe(`${tag}: "Hello."`);
    }
  });
});

describe('when the chapter closes', () => {
  it('who was in it is filed: the known remember, the new are kept, the passing are not', async () => {
    await say('I wave.', '@Old Tom\n"Same again?"\n@Nell\n"Got a light?"\n@Guard\n"Move along."', [
      { name: 'Old Tom', now: 'here' }, { name: 'Nell', now: 'here', who: 'dockhand', age: 'forties' }, { name: 'Guard', now: 'away', who: 'a guard' }
    ]);
    model.filing = {
      walkOns: [
        { name: 'Old Tom', happened: 'Put it on the slate for Rowan.' },
        { name: 'Nell', role: 'dockhand', place: 'Quay', voice: 'Low.', happened: 'Got a light off Rowan.', again: true },
        { name: 'Guard', again: false }
      ]
    };
    const turned = await turnChapterOver((await tables.worlds.get('w')) as unknown as World, season, 'e', { automatic: true });
    expect(model.filed.user).toContain('Walk-ons: Old Tom (barman at the Long Room, sixties); Nell (forties); Guard\nSaved places: Long Room, Quay');
    expect(model.filed.system).toContain('"happened":"<what passed between them and Rowan');
    const list = await kept();
    expect(list.map((w) => w.name)).toEqual(['Old Tom', 'Pip', 'Nell']);
    expect(list[0].past).toEqual(['Poured Rowan a free one.', 'Put it on the slate for Rowan.']);
    expect(list[2]).toMatchObject({ by: 'story', placeId: 'quay', age: 'forties', past: ['Got a light off Rowan.'] });
    // Only a page turned, so whoever was there still is, and knows what just happened.
    expect(turned?.next.guests?.map((g) => g.name)).toEqual(['Old Tom', 'Nell']);
    expect(turned?.next.guests?.[0].past).toHaveLength(2);
  });

  it('a chapter ended by hand opens the next one without them, and they can turn up again', async () => {
    await say('I wave.', '@Old Tom\n"Same again?"', [{ name: 'Old Tom', now: 'here' }]);
    const turned = await turnChapterOver((await tables.worlds.get('w')) as unknown as World, season, 'e');
    expect(turned?.next.guests).toEqual([]);
    expect((await kept())[0].lastEpisodeId).toBe('e');
  });

  it('nobody is asked about when no walk-on was there', async () => {
    await say('I wait.', '@Mara\n"Well?"');
    await turnChapterOver((await tables.worlds.get('w')) as unknown as World, season, 'e');
    expect(model.filed.system).not.toContain('walkOns');
    expect(model.filed.user).not.toContain('Walk-ons');
  });
});
