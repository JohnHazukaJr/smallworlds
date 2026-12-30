import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderConfig, World } from '../types';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());

type Req = { system: string; messages: Array<{ content: string }> };
const sent = vi.hoisted(() => ({ calls: [] as Array<{ step: string; system: string; user: string }>, failing: new Set<string>() }));
vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  streamChat: async (req: Req) => {
    const [step, , answer] = STEPS.find(([, opening]) => req.system.includes(opening)) ?? ['?', '', {}];
    sent.calls.push({ step, system: req.system, user: req.messages.map((m) => m.content).join('\n') });
    if (sent.failing.has(step)) throw new Error('No answer.');
    return { text: JSON.stringify(answer) };
  }
}));
const or = { id: 'or', label: 'OpenRouter', kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k' } as ProviderConfig;
vi.mock('./models', async (original) => ({
  ...(await original<typeof import('./models')>()),
  hasWritingModel: () => true,
  proseModelFor: () => ({ provider: or, model: 'test/writer' }),
  utilityModelFor: () => ({ provider: or, model: 'test/helper' })
}));

import type { WorldPlan } from './engine';
import { fleshOutWorldEverything } from './engine';
import { REDRAFT_PARTS, redraftableParts, redraftWorld } from './redraft';
import { seasonTexts, stampDrafted } from '../provenance';
import { BIBLE_SECTIONS } from './worldBible';
import { resetFakeDb, tables } from '../test/fakeDb';
import { DEFAULT_AI, emptyCharacter } from '../worldOps';

const SHEET = {
  name: 'Ada', role: 'student', age: '17', summary: 'Ada keeps the boats.', backstory: 'Grew up by the lake.', lifeNow: 'Rows every morning.', appearance: 'Tall.',
  looks: { face: 'long', hair: 'red', build: 'tall', skin: 'freckled' },
  speechStyle: 'Talks fast.', desires: 'To row for the school.', fears: 'Deep water.', traits: 'Loud.', anchors: ['Never lies to a friend.', 'Hates waiting.'],
  exampleLines: ['Move over.', 'You are late.'], wound: '', secrets: ''
};
/** What each step's prompt opens with, and what the stand-in model answers. */
const STEPS: Array<[step: string, opening: string, answer: unknown]> = [
  ['plan', 'You plan who is in a story', {
    characters: [{ name: 'Ada', age: '17', role: 'student', description: 'Ada keeps the boats.' }], locations: [{ name: 'The Castle', description: 'A school by a lake.' }]
  }],
  ['bible', 'You write the reference notes', Object.fromEntries(['setting', 'laws', 'powers', 'life', 'history', 'tensions', 'tone'].map((k) => [k, `The school in winter: ${k}.`]))],
  ['premise', 'You flesh out season premises', { premise: 'Snow on the lake, and a boat is missing.' }],
  ['rules', 'You propose hard narrator rules', { rules: ['Nobody drowns.'] }],
  ['sheet', 'You write the sheet of one person', SHEET],
  ['place', 'You design deep location sheets', { name: 'The Castle', summary: 'A school by a lake.', inhabitants: 'Students.' }],
  ['ties', 'You design relationship links', { relationships: [{ targetName: 'Ada', kind: 'friend', note: 'share a boat' }] }],
  ['memory', 'You seed opening continuity', { facts: ['Term starts today.'], threads: ['Who took the boat?'] }],
  ['depth', 'You finish a story character sheet', SHEET],
  ['lorebook', 'You write the lorebook', { entries: [{ name: 'The Tide Cup', also: ['the Cup'], text: 'Four houses row for it every spring.' }] }],
  ['map', 'You fill in the map', { places: [{ name: 'Boathouse', inside: '', summary: 'Six boats and five oars.', inhabitants: 'Rowers.' }] }],
  ['background people', 'You write the background people', { people: [{ name: 'Professor Longbottom', role: 'teaches Herbology', age: 'forties', brief: 'Soil on his sleeves.', voice: 'Kind.', place: 'The Castle' }] }],
  ['things', 'You decide which things matter', { things: [{ name: 'boathouse key', who: 'Ada', note: 'opens the boathouse', qty: 1 }] }],
  ['check', 'You review a newly built story world', { problems: [{ target: 'lore:The Tide Cup', field: '', problem: 'There are three houses.', text: 'Three houses row for it every spring.' }] }],
  ['season', 'You plan a season of a long interactive story', {
    title: 'The Tide Cup', question: 'Who wins the Cup?', ending: 'The last race.',
    lines: [
      { kind: 'main', title: 'The race', about: 'Three houses want it.', who: 'Ada', steps: 'A boat is found holed the night before the first race.\nThe race is rowed a boat short.' },
      { kind: 'personal', title: 'Ada', about: 'She wants a seat in the boat.', who: 'Ada', steps: 'Ada is dropped from the crew.' }
    ],
    seeds: [{ show: 'A wet oar in the hall.', means: 'Somebody rows at night.' }]
  }],
  ['look', 'You are the book designer', { type: 'classic', hue: 200 }]
];

const plan = (over: Partial<WorldPlan> = {}): WorldPlan => ({
  you: { name: 'Sam', age: '17', role: 'student', description: 'You are new here.' }, feel: 'longform',
  characters: [{ name: 'Ada', age: '17', role: 'student', description: 'Ada keeps the boats.', line: 'Move over.', want: 'to row', fromAuthor: '', place: 'The Castle' }],
  locations: [{ name: 'The Castle', description: 'A school by a lake.', inside: '', people: ['Ada'] }],
  links: [{ from: 'Ada', to: 'Sam', kind: 'friend', note: 'share a boat' }], openingLocationIndex: 0, ...over
});

const build = async (approved: WorldPlan, opts: { bare?: boolean } = {}) => {
  const [world, season, episode] = await Promise.all([tables.worlds.get('w'), tables.seasons.get('s'), tables.episodes.get('e')]);
  sent.calls = [];
  return fleshOutWorldEverything(world as never, season as never, episode as never, { approved, ...opts });
};
const steps = () => sent.calls.map((c) => c.step);
const call = (step: string) => sent.calls.find((c) => c.step === step)!;
const world = async () => (await tables.worlds.get('w')) as unknown as World;

const startWorld = async () => {
  await tables.worlds.add({
    id: 'w', title: 'The Lake School', line: 'A school by a lake.', activeSeasonId: 's', storyStance: 'longform',
    bible: BIBLE_SECTIONS.map((d) => `## ${d.title}\n\nThe school stands by the lake, and everybody rows. This is plain text for ${d.title}.`).join('\n\n'),
    ai: { ...DEFAULT_AI, narratorRules: ['Nobody drowns.'] }
  } as never);
  await tables.seasons.add({ id: 's', worldId: 'w', number: 1, title: '', premise: 'Term starts, and a boat is missing.' } as never);
  await tables.episodes.add({ id: 'e', worldId: 'w', seasonId: 's', number: 1, status: 'active', castIds: [], location: '', locationId: null } as never);
  const you = emptyCharacter('w', { name: 'Sam', role: 'student', age: '17', isPlayer: true, summary: 'You are new here.' });
  await tables.characters.add({ ...you, id: 'you', state: { ...you.state, goal: 'to fit in' } } as never);
};

beforeEach(async () => {
  resetFakeDb();
  sent.failing.clear();
  await startWorld();
});

describe('building a big world', () => {
  it('has a lorebook, a crowd, things, and a season, each written from what came before it', async () => {
    const result = await build(plan({ big: true, around: ['Professor Longbottom: teaches Herbology'] }));
    expect(result.missed).toEqual([]);
    expect(steps()).not.toContain('?');
    const w = await world();
    expect(w.lore).toMatchObject([{ name: 'The Tide Cup', also: ['the Cup'], by: 'ai' }]);
    expect(w.walkOns).toMatchObject([{ name: 'Professor Longbottom', by: 'ai' }]);
    expect(w.things).toBe(true);
    const ada = (await tables.characters.toArray()).find((c) => c.name === 'Ada')!;
    expect(ada.inventory).toMatchObject([{ name: 'boathouse key', by: 'ai' }]);
    expect((await tables.locations.toArray()).map((p) => p.name).sort()).toEqual(['Boathouse', 'The Castle']);
    expect(result.locationIds).toHaveLength(2);

    // Everyone reads what was settled first: the notes' people, then the lorebook, then all of it.
    expect(call('sheet').user).toContain('Also around:\n- Professor Longbottom: teaches Herbology');
    expect(call('background people').user).toContain("The author's notes name these people");
    expect(call('background people').user).toContain('Write 14 to 18');
    const order = steps();
    expect(order.indexOf('lorebook')).toBeLessThan(order.indexOf('background people'));
    expect(order.indexOf('lorebook')).toBeLessThan(order.indexOf('things'));
    expect(call('map').user).toContain('- The Castle');
    expect(call('background people').user).toContain('- Boathouse: Six boats and five oars.');
    expect(order.indexOf('check')).toBeLessThan(order.indexOf('season'));
    expect(call('season').user).toContain('Professor Longbottom');
    expect(call('season').user).toContain('boathouse key');
  });

  it('is checked with its lorebook, which is put right like the rest', async () => {
    const result = await build(plan({ big: true }));
    expect(call('check').system).toContain('|lore:<exact name>');
    expect(call('check').user).toContain('The Tide Cup');
    expect(result.checked.repaired).toBe(1);
    expect((await world()).lore?.[0].text).toBe('Three houses row for it every spring.');
    // The season was planned from the text as it was put right.
    expect(((await tables.seasons.get('s')) as unknown as { storyline: { question: string } }).storyline.question).toBe('Who wins the Cup?');
  });

  it('is read again, as mended, only when the first read found several mistakes', async () => {
    await build(plan({ big: true }));
    expect(steps().filter((s) => s === 'check')).toHaveLength(1);

    resetFakeDb();
    await startWorld();
    const check = STEPS.find(([step]) => step === 'check')!;
    const before = check[2];
    check[2] = { problems: [
      ...(before as { problems: unknown[] }).problems,
      { target: 'background:Professor Longbottom', field: '', problem: 'He washes.', text: 'Clean sleeves.' },
      { target: 'place:Boathouse', field: 'summary', problem: 'Seven boats.', text: 'Seven boats and five oars.' }
    ] };
    try {
      const result = await build(plan({ big: true }));
      const [first, second, ...more] = sent.calls.filter((c) => c.step === 'check').map((c) => c.user);
      expect(more).toEqual([]);
      expect(first).toContain('Soil on his sleeves.');
      expect(second).toContain('Clean sleeves.');
      expect(second).toContain('Seven boats and five oars.');
      expect(result.checked.repaired).toBe(6);
      expect(result.missed).toEqual([]);
    } finally {
      check[2] = before;
    }
  });

  it('leaves an entry the author wrote as it is, whatever the check says of it', async () => {
    await tables.worlds.update('w', { lore: [{ id: 'l', name: 'The Tide Cup', text: 'Two houses row for it.' }] });
    const result = await build(plan({ big: true }));
    expect(steps()).not.toContain('lorebook');
    expect(call('check').user).toContain('(all of it rewritable, except The Tide Cup)');
    expect(result.checked.repaired).toBe(0);
    expect((await world()).lore?.[0].text).toBe('Two houses row for it.');
  });

  it('says what did not come, and pressing again writes only that', async () => {
    sent.failing.add('lorebook').add('season');
    const first = await build(plan({ big: true }));
    expect(first.missed).toEqual(['the lorebook', 'the season']);
    sent.failing.clear();
    const second = await build(plan({ big: true }));
    expect(second.missed).toEqual([]);
    expect(steps().filter((s) => s !== 'memory').sort()).toEqual(['check', 'lorebook', 'season']);
  });
});

describe('building a small world', () => {
  it('gets the few faces around it and a season, and is not made to carry a lorebook, a whole map or things', async () => {
    await build(plan());
    expect(steps()).not.toContain('lorebook');
    expect(steps()).not.toContain('map');
    expect(steps()).not.toContain('things');
    expect(call('background people').user).toContain('Write 4: the faces around a story between a few people.');
    expect(steps()).toContain('season');
    expect(call('check').system).not.toContain('lore:');
  });

  it('is not given a season plan when the story is about a person or a place', async () => {
    await tables.worlds.update('w', { storyStance: 'intimate' });
    await build(plan({ feel: 'intimate' }));
    expect(steps()).not.toContain('season');
  });

  it('gets only its people and places when that is all that was asked for', async () => {
    await build(plan({ big: true }), { bare: true });
    for (const step of ['lorebook', 'map', 'background people', 'things', 'season']) expect(steps()).not.toContain(step);
  });
});

describe('redrafting a big world', () => {
  const all = REDRAFT_PARTS.map((p) => p.id);
  const redraft = async (parts = all, note?: string) => {
    sent.calls = [];
    return redraftWorld('w', parts, { note });
  };

  it('a new opening begins where the first chapter does, until the story has moved on from there', async () => {
    await build(plan());
    const premise = 'Rain on the quay.';
    const again = async () => {
      await tables.seasons.update('s', { premise, aiDraft: stampDrafted(undefined, seasonTexts({ premise } as never)) } as never);
      await redraft(['opening']);
      return call('premise').user;
    };
    expect(await again()).toContain('The story opens at The Castle: its first scene is there.');
    await tables.turns.add({ id: 't', worldId: 'w', episodeId: 'e', role: 'player', text: 'I go down to the boats.', createdAt: 1 } as never);
    expect(await again()).not.toContain('The story opens at');
  });

  it('writes its lorebook, crowd, things and season again, in the order they read each other', async () => {
    await build(plan({ big: true }));
    expect(await redraftableParts('w')).toEqual(all);
    const result = await redraft(all, 'set in winter');
    expect(result.missed).toEqual([]);
    expect(result.redrafted).toEqual(expect.arrayContaining(['lorebook', 'background', 'things', 'season']));
    const order = steps();
    const at = (step: string) => order.lastIndexOf(step);
    expect([at('ties') < at('lorebook'), at('lorebook') < at('background people'), at('background people') < at('things'), at('things') < at('season')]).toEqual([true, true, true, true]);
    // The note steers each new draft: it is not a list of what to write.
    for (const step of ['lorebook', 'background people', 'things']) {
      expect(sent.calls.filter((c) => c.step === step).at(-1)!.user).toContain('The author asks this of the new draft: "set in winter".');
    }
    expect(call('season').user).toContain('The author asks: "set in winter".');
    expect((await world()).lore).toHaveLength(1);
    expect((await world()).walkOns).toHaveLength(1);
    // The new people carry the new things.
    expect((await tables.characters.toArray()).flatMap((c) => (c.inventory ?? []) as unknown[])).toHaveLength(1);
  });

  it('leaves what the author wrote and what the story has met, and says so', async () => {
    await build(plan({ big: true }));
    await tables.worlds.update('w', {
      lore: [{ id: 'l', name: 'The Tide Cup', text: 'Mine.' }], walkOns: [{ id: 'o', name: 'Professor Longbottom', brief: 'Kind.', by: 'ai', lastEpisodeId: 'e', createdAt: 1 }]
    });
    for (const c of await tables.characters.toArray()) {
      await tables.characters.update(c.id, { inventory: ((c.inventory ?? []) as object[]).map((i) => ({ ...i, by: undefined })) });
    }
    const result = await redraft(['lorebook', 'background', 'things']);
    expect(steps()).toEqual([]);
    expect(result).toEqual({ redrafted: [], untouched: ['lorebook', 'background', 'things'], missed: [] });
  });

  it('once the story has begun, what you carry stays with you', async () => {
    await build(plan({ big: true }));
    await tables.turns.add({ id: 't', worldId: 'w', episodeId: 'e', role: 'user', text: 'x', createdAt: 1 } as never);
    await tables.characters.update('you', { inventory: [{ id: 'scarf', name: 'school scarf', qty: 1, by: 'ai' }] });
    expect(await redraftableParts('w')).toEqual(all.filter((p) => p !== 'memory'));
    await redraft(['things']);
    expect(call('things').user).toContain('- school scarf: Sam has it');
    expect(call('things').user).not.toContain('- boathouse key');
    expect(((await tables.characters.get('you'))!.inventory as Array<{ name: string }>).map((i) => i.name)).toEqual(['school scarf']);
  });

  it('is not offered what a world does without', async () => {
    await build(plan());
    await tables.seasons.update('s', { storyline: null });
    expect(await redraftableParts('w')).toEqual(all.filter((p) => !['lorebook', 'things', 'season'].includes(p)));
  });
});
