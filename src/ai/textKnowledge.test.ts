import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, World } from '../types';
import { DEFAULT_AI } from '../worldOps';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());

const model = vi.hoisted(() => ({ reply: 'hey', seen: [] as string[] }));
vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  streamChat: async (req: { system: string; messages: { content: string }[] }) => {
    model.seen.push([req.system, ...req.messages.map((m) => m.content)].join('\n\n'));
    return { text: model.reply };
  }
}));
vi.mock('./models', async (original) => ({
  ...(await original<typeof import('./models')>()),
  proseModelFor: () => ({ provider: { id: 'or', label: 'OR', kind: 'openai', baseUrl: '', apiKey: 'k' }, model: 'test/writer' })
}));

import { resetFakeDb, tables } from '../test/fakeDb';
import { replyInGroup } from './groupChat';
import { maybeTextFirst, replyAsMessage } from './messages';

/** What happened between Rowan and Jo on the roof. Mara was at the mill. */
const PRIVATE = /roof|kiss|sapphire|smuggl/i;

const world = {
  id: 'w', title: 'Harbour', line: 'A harbour town.', ai: { ...DEFAULT_AI, customInstructions: 'Keep it light. The twist is that Jo is smuggling sapphires.' },
  activeSeasonId: 's2', calendar: { currentDay: 30, system: '' }, messaging: { name: 'Messages', verb: 'text', style: 'phone', note: 'Texts.' },
  bible: 'I want a slow kiss on the roof with Jo.\n\n## Setting\nA harbour town of tin and brick. Hidden: Jo smuggles sapphires for the mayor.',
  chatGroups: [{ id: 'g', name: 'Crew', memberIds: ['mara', 'ada'], createdAt: 1 }]
} as unknown as World;
const person = (id: string, name: string, over: Partial<Character> = {}) => ({
  id, worldId: 'w', name, isPlayer: false, age: '30', role: '', summary: `${name} works the ferry.`, memories: [], textVoice: 'lowercase',
  relationships: [{ targetId: 'p', kind: 'friend', note: '' }],
  state: { goal: '', emotion: '', location: '', condition: '' }, hue: 200, ...over
}) as unknown as Character;

const turn = (id: string, episodeId: string, at: number, text: string, over: Record<string, unknown> = {}) =>
  tables.turns.add({ id, episodeId, worldId: 'w', role: 'narrator', mode: null, text, createdAt: at, ...over });

beforeEach(async () => {
  resetFakeDb();
  model.seen.length = 0;
  model.reply = 'hey';
  await tables.worlds.add(world as never);
  await tables.seasons.add({ id: 's1', worldId: 'w', number: 1, bible: { recap: 'Rowan and Jo kissed on the roof.' } } as never);
  await tables.seasons.add({ id: 's2', worldId: 'w', number: 2, bible: { recap: 'Before: the kiss on the roof.', carriedBeats: [] } } as never);
  const chapter = (id: string, seasonId: string, number: number, over: Record<string, unknown>) =>
    tables.episodes.add({ id, seasonId, worldId: 'w', number, title: '', status: 'ended', castIds: ['p', 'mara'], guests: [], updatedAt: 1, ...over } as never);
  await chapter('e1', 's1', 1, { storyDay: 9, location: 'The boatyard', wrap: { recap: 'Rowan and Mara fixed the boat together.', beats: [], guestEffects: [] } });
  await chapter('e2', 's2', 1, { storyDay: 29, location: 'The mill', castIds: ['p', 'jo'], wrap: { recap: 'Rowan kissed Jo on the roof.', beats: [], guestEffects: [] } });
  await chapter('e3', 's2', 2, { storyDay: 30, location: 'The sapphire vault', castIds: ['p', 'jo'], status: 'active' });
  await turn('a1', 'e1', 10, '"Hold the hull," Mara says.', { beats: [{ role: 'character', kind: 'cast', speakerId: 'mara', text: '"Hold the hull," Mara says.' }] });
  await turn('a2', 'e1', 11, 'You hold the hull.', { role: 'user', toCharacterId: 'mara' });
  // Mara leaves partway through this one; what follows is not hers.
  await turn('b1', 'e2', 20, '"See you," Mara says, and goes.\n\nJo pulls you up to the roof.', {
    seenBy: ['p', 'jo', 'mara'], beats: [
      { role: 'character', kind: 'cast', speakerId: 'mara', text: '"See you," Mara says, and goes.' },
      { role: 'narrator', text: 'Jo pulls you up to the roof.' }
    ]
  });
  await turn('b2', 'e2', 21, 'Jo kisses you on the roof.', { seenBy: ['p', 'jo'] });
  await turn('c1', 'e3', 30, 'On the roof again, Jo shows you a sapphire.', { seenBy: ['p', 'jo'] });
  const fact = (id: string, text: string, over: Record<string, unknown> = {}) =>
    tables.continuity.add({ id, worldId: 'w', seasonId: 's2', episodeId: 'e2', text, source: 'auto', createdAt: 25, ...over });
  await fact('f1', 'Rowan and Jo kissed on the roof.');
  await fact('f2', 'Jo smuggles sapphires.', { knownBy: ['p', 'jo'] });
  await fact('f3', 'Jo now knows: Rowan wants another kiss.');
  await fact('f4', 'The ferry runs at dawn only.', { source: 'manual', episodeId: undefined });
  await fact('f5', 'Mara owes Rowan a boat.', { episodeId: 'e1', knownBy: ['p', 'mara'] });
  await tables.threads.add({ id: 'q', worldId: 'w', seasonId: 's2', text: 'Will the kiss on the roof come out?', status: 'open', openedLabel: '', createdAt: 25 });
  await tables.calendarEvents.add({ id: 'ev', worldId: 'w', seasonId: 's2', title: 'Roof picnic with Jo', summary: '', kind: 'personal', status: 'scheduled', visibility: 'spoiler', storyDay: 31, characterIds: ['jo', 'p'] });
  await tables.characters.add(person('p', 'Rowan', { isPlayer: true, relationships: [{ targetId: 'mara', kind: 'friend', note: '' }] as never }) as never);
  await tables.characters.add(person('mara', 'Mara', { memories: [{ id: 'm', text: 'He helped me with the hull.', salience: 2, episodeId: 'e1', createdAt: 12 }] } as never) as never);
  await tables.characters.add(person('jo', 'Jo') as never);
  await tables.characters.add(person('ada', 'Ada') as never);
  const said = (id: string, characterId: string, from: string, text: string, at: number, over: Record<string, unknown> = {}) =>
    tables.messages.add({ id, worldId: 'w', characterId, from, text, createdAt: at, storyDay: 30, read: true, ...over });
  await said('m1', 'mara', 'player', 'what are you up to', 40);
  await said('g1', 'g', 'player', 'anyone around?', 41, { groupId: 'g' });
});

describe('what a person was not there for never reaches the model that writes them', () => {
  const heldBack = () => {
    expect(model.seen).toHaveLength(1);
    expect(model.seen[0].match(PRIVATE)?.[0]).toBeUndefined();
    return model.seen[0];
  };

  it('in an answer, which has what she did live through', async () => {
    await replyAsMessage({ world, characterId: 'mara' });
    const read = heldBack();
    expect(read).toContain('3 weeks ago: Rowan and Mara fixed the boat together.');
    expect(read).toContain('3 weeks ago: He helped me with the hull.');
    expect(read).toContain('Mara owes Rowan a boat.');
    expect(read).toContain('The ferry runs at dawn only.');
    expect(read).toContain('Keep it light.');
    expect(read).toContain('The last time Mara and Rowan were together (yesterday)');
    expect(read).toContain('"See you," Mara says, and goes.');
    expect(read).toContain('Places they know: The mill, The boatyard.');
  });

  it('in a text nobody asked for', async () => {
    await tables.messages.delete('m1');
    // Weeks have gone by, Jo is with Rowan and Ada has no number, so it is Mara who may write.
    await tables.episodes.update('e2', { storyDay: 1 });
    await maybeTextFirst('w');
    heldBack();
  });

  it('in a group', async () => {
    model.reply = 'Mara: me';
    await replyInGroup({ world, groupId: 'g' });
    const read = heldBack();
    expect(read).toContain('All of them:\n- The ferry runs at dawn only.');
    expect(read).toContain('Only Mara, not the others:');
  });

  it('while the one who was there has it all', async () => {
    await tables.episodes.update('e3', { castIds: ['p'] });
    await tables.messages.add({ id: 'j1', worldId: 'w', characterId: 'jo', from: 'player', text: 'hi', createdAt: 42, storyDay: 30 });
    await replyAsMessage({ world, characterId: 'jo' });
    expect(model.seen[0]).toContain('yesterday: Rowan kissed Jo on the roof.');
    expect(model.seen[0]).toContain('Jo smuggles sapphires.');
    expect(model.seen[0]).toContain('Rowan wants another kiss.');
    expect(model.seen[0]).toContain('tomorrow: Roof picnic with Jo');
  });
});

describe('somebody who writes first has a reason', () => {
  /** What Mara is told when her moment comes, months on. */
  const why = async () => {
    await tables.characters.delete('ada');
    await tables.episodes.update('e3', { storyDay: 90 });
    expect(await maybeTextFirst('w')).toBe(true);
    return model.seen.at(-1)!;
  };

  it('how it went when they were last together, when neither has written since', async () => {
    await tables.messages.delete('m1');
    expect(await why()).toContain('Neither has written since they were last together. Mara may write now because of that');
  });

  it('a plan for today or tomorrow nobody has mentioned', async () => {
    await tables.messages.add({
      id: 'm2', worldId: 'w', characterId: 'mara', from: 'them', text: 'pier?', createdAt: 43, storyDay: 30, read: true,
      invite: { what: 'Drinks', where: 'the pier', when: 'Friday 8pm', day: 91, status: 'yes' }
    } as never);
    expect(await why()).toContain('They have a plan, Drinks at the pier tomorrow (Friday 8pm), and nobody has said a word about it since.');
  });

  it('what they did and heard while the story was elsewhere, until they have written in this chapter', async () => {
    const offscreen = [{ characterId: 'mara', name: 'Mara', did: 'Mara sold the old hull.', heard: 'Ada told her about the storm.' }];
    await tables.episodes.update('e2', { wrap: { recap: '', beats: [], guestEffects: [], offscreen } });
    await tables.messages.update('m1', { createdAt: 25 });
    expect(await why()).toContain('Since they were last in touch: Mara sold the old hull. Ada told her about the storm.');
    // She has written now. Left at that and long after, it is her own day again.
    await tables.messages.add({ id: 'm3', worldId: 'w', characterId: 'mara', from: 'player', text: 'ha', createdAt: Date.now() + 5, storyDay: 90, read: true } as never);
    await tables.episodes.update('e3', { storyDay: 190 });
    expect(await maybeTextFirst('w')).toBe(true);
    expect(model.seen.at(-1)).toContain("Nothing has been said since. Mara may write now, out of Mara's own life");
  });
});
