/**
 * A small story to change in tests: the Long Room, Rowan (the player) and Mara, with the models
 * played by the test. In the test file, before anything that reads the database:
 *
 *   vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());
 *   vi.mock('./client', async (original) => ({ ...(await original<object>()), ...(await import('../test/storyRig')).writer }));
 *   vi.mock('./models', async (original) => ({ ...(await original<object>()), ...(await import('../test/storyRig')).models }));
 *   vi.mock('./utilityCall', async (original) => ({ ...(await original<object>()), ...(await import('../test/storyRig')).helper }));
 *
 * The mocks load this file, so nothing it needs may load them: worldOps is only read once a story opens.
 */
import type { Character, ContinuityFact, Episode, Season, Turn, World } from '../types';
import { resetFakeDb, tables } from './fakeDb';

type Answer = Record<string, unknown>;

/** What the models are given, and what they say. */
export const model = {
  /** Pages, in the order they are asked for. After those, `page`. */
  pages: [] as Array<string | Error>,
  page: '',
  /** After each reply: who is where, what time it is. */
  keeper: {} as Answer,
  /** What is filed for good. Read from the newest beats, so a page can be told by what it says. */
  archivist: (_newest: string): Answer => ({}),
  /** Everything else the helper model is asked. */
  rest: {} as Answer | (() => Promise<Answer>),
  /** Prompts for pages, whole. */
  asked: [] as string[],
  kept: [] as string[],
  filed: [] as string[],
  others: [] as Array<{ system: string; user: string }>
};

export const writer = {
  streamChat: async (req: { system: string; messages: { content: string }[] }) => {
    model.asked.push([req.system, ...req.messages.map((m) => m.content)].join('\n'));
    const page = model.pages.shift() ?? model.page;
    if (page instanceof Error) throw page;
    return { text: page };
  }
};
const provider = { id: 'or', label: 'OR', kind: 'openai', baseUrl: '', apiKey: 'k' };
export const models = {
  proseModelFor: () => ({ provider, model: 'test/writer' }),
  utilityModelFor: () => ({ provider, model: 'test/helper' })
};
export const helper = {
  utilityCall: async (req: { tool?: { name: string }; system: string; user: string }) => {
    if (req.tool?.name === 'keep_scene') {
      model.kept.push(req.user);
      return model.keeper;
    }
    if (req.tool?.name === 'file_canon') {
      const newest = req.user.slice(req.user.lastIndexOf('Newest beats'));
      model.filed.push(newest);
      return model.archivist(newest);
    }
    model.others.push({ system: req.system, user: req.user });
    return typeof model.rest === 'function' ? model.rest() : model.rest;
  }
};

const world = {
  id: 'w', title: 'Harbour', line: 'A harbour town.', bible: '', activeSeasonId: 's', messaging: { name: 'Messages', verb: 'text', style: 'phone', note: '' }, calendar: { currentDay: 12, system: '', episodeAdvanceDays: 1 }
} as unknown as World;
export const season = { id: 's', worldId: 'w', number: 1, premise: '', plotTargets: [] } as unknown as Season;
export const person = (id: string, name: string, over: Partial<Character> = {}) => ({
  id, worldId: 'w', name, isPlayer: false, age: '30', role: '', summary: '', backstory: '', traits: '', desires: '', fears: '', flaws: '',
  secrets: '', mustNotKnow: '', speechStyle: '', memories: [], relationships: [], hue: 1,
  state: { goal: '', emotion: '', location: '', condition: '' }, ...over
}) as unknown as Character;

/** Long enough that what a page says is filed as soon as it is there. */
export const RAIN = `${'The rain keeps on over the quay. '.repeat(75)}`.trim();
export const page = (said: string) => `@narration\n${RAIN}\n@Mara\n"${said}"`;

export async function openStory(over: Partial<Episode> = {}, ai: Partial<World['ai']> = {}): Promise<void> {
  resetFakeDb();
  Object.assign(model, {
    pages: [], page: page('You came.'), keeper: {}, archivist: () => ({}), rest: {}, asked: [], kept: [], filed: [], others: []
  });
  const { DEFAULT_AI } = await import('../worldOps');
  await tables.worlds.add({ ...world, ai: { ...DEFAULT_AI, chapterCurrents: false, offscreenLife: false, ...ai } } as never);
  await tables.seasons.add(season as never);
  await tables.episodes.add({
    id: 'e', worldId: 'w', seasonId: 's', number: 1, title: '', location: 'Long Room', locationId: null, castIds: ['p', 'mara'],
    guests: [], storyDay: 12, status: 'active', createdAt: 1, updatedAt: 1, ...over
  } as never);
  for (const c of [person('p', 'Rowan', { isPlayer: true }), person('mara', 'Mara'), person('ada', 'Ada')]) await tables.characters.add(c as never);
}

export const theWorld = async () => (await tables.worlds.get('w')) as unknown as World;
export const chapter = async (id = 'e') => (await tables.episodes.get(id)) as unknown as Episode;
export const lines = async (id = 'e') => (await tables.turns.where('episodeId').equals(id).sortBy('createdAt')) as unknown as Turn[];
export const mara = async () => (await tables.characters.get('mara')) as unknown as Character;
export const memories = async () => ((await mara()).memories ?? []).map((m) => m.text);
export const facts = async () => ((await tables.continuity.toArray()) as unknown as ContinuityFact[]).map((f) => f.text);
/** A page every few milliseconds, so that no two lines are of the same moment. */
export const aMoment = () => new Promise((resolve) => { setTimeout(resolve, 3); });
