import { describe, expect, it } from 'vitest';
import type { Character, ChapterIllustration, Episode, EpisodeGuest, WalkOn } from '../types';
import { emptyCharacter } from '../worldOps';
import { ageMissing, closeSceneOf, closeSince, closeTold, closeUpDue, closeUpsNow, closeWith, turnsIntimate, whyNoCloseUp, type CloseScene } from './closeUp';

const CLOSE = 'She unbuttons her coat by the stove. The lamplight is warm on her bare shoulders, and your hand rests at her waist.';
const QUIET = 'The tide is out and the stones are drying.';
const reply = (id: string, text: string) => ({ id, role: 'narrator' as const, text });
const you = (id: string, text = 'I nod.') => ({ id, role: 'user' as const, text });
const picture = (id: string, afterTurnId: string, createdAt: number, over: Partial<ChapterIllustration> = {}): ChapterIllustration =>
  ({ id, prompt: '', dataUrl: 'data:', createdAt, afterTurnId, closeUp: true, ...over });
const walkedAfter = (afterTurnId: string) => ({ walkedFrom: { afterTurnId } as never });

describe('when a scene turns intimate', () => {
  it('is when it says so, or when several signs of it come together', () => {
    expect(turnsIntimate('They make love until the candle gutters.')).toBe(true);
    expect(turnsIntimate(CLOSE)).toBe(true);
    expect(turnsIntimate('You kiss her. Her breath catches, and you fall back onto the bed.')).toBe(true);
  });

  it('is not one kiss, a coat, a fight or a sickbed', () => {
    for (const text of [
      QUIET, 'She kisses your cheek and goes.', 'He unbuttons his coat and sits down.', 'He has a hand on his hip.',
      'He throws you down and his knee is on your chest.', 'You sleep badly in the narrow bed.'
    ]) expect(turnsIntimate(text), text).toBe(false);
  });

  it('is not swearing, or a word that means something else', () => {
    for (const text of [
      '"What the fuck are you doing here?" Cole says. "Fuck off."', 'The captain has explicit orders.', 'The crack can’t be seen with the naked eye.',
      'A nude hangs over the bar, dark with smoke.', '"Get the fuck up," he gasps, and the wound at his waist opens again.'
    ]) expect(turnsIntimate(text), text).toBe(false);
  });

  it('is never what is done against someone’s will', () => {
    expect(turnsIntimate(`${CLOSE} She begs you to stop.`)).toBe(false);
    expect(turnsIntimate(`${CLOSE} It is against her will.`)).toBe(false);
  });

  it('goes on through one quiet reply, and has passed after two', () => {
    expect(closeSince({}, [reply('a', QUIET), you('b'), reply('c', CLOSE)])).toBe(2);
    expect(closeSince({}, [reply('a', CLOSE), you('b'), reply('c', CLOSE), you('d'), reply('e', QUIET)])).toBe(0);
    expect(closeSince({}, [reply('a', CLOSE), you('b'), reply('c', QUIET), you('d'), reply('e', QUIET)])).toBe(-1);
    expect(closeSince({}, [])).toBe(-1);
    // What the player types counts for nothing until the story answers it.
    expect(closeSince({}, [reply('a', QUIET), you('b', CLOSE)])).toBe(-1);
  });

  it('is left behind when you walk somewhere else', () => {
    const turns = [reply('a', CLOSE), you('b'), reply('c', CLOSE), reply('d', QUIET)];
    expect(closeSince({}, turns)).toBe(0);
    expect(closeSince(walkedAfter('c'), turns)).toBe(-1);
    // A walk whose line was rewound says nothing any more.
    expect(closeSince(walkedAfter('gone'), turns)).toBe(0);
  });
});

describe('the pictures of the moment', () => {
  const turns = [reply('a', CLOSE), you('b'), reply('c', QUIET), you('d'), reply('e', QUIET), you('f'), reply('g', CLOSE), you('h'), reply('i', CLOSE)];

  const now = (illustrations: ChapterIllustration[], told: Parameters<typeof closeUpsNow>[1] = turns) => closeUpsNow({ illustrations }, told).map((p) => p.id);

  it('are the ones made since it began, oldest first', () => {
    expect(now([picture('old', 'a', 1), picture('new', 'i', 5), picture('first', 'g', 3)])).toEqual(['first', 'new']);
    expect(now([picture('old', 'a', 1)])).toEqual([]);
  });

  it('are never the chapter’s other pictures, one from a line that was rewound, or one from a moment that has passed', () => {
    expect(now([picture('p', 'i', 1, { closeUp: undefined }), picture('q', 'gone', 2)])).toEqual([]);
    expect(now([picture('p', 'i', 1)], [...turns, you('j'), reply('k', QUIET), you('l'), reply('m', QUIET)])).toEqual([]);
  });

  it('come once by themselves, and again only at a big turn', () => {
    const has = { illustrations: [picture('p', 'g', 1)] };
    expect(closeUpDue({}, turns, null)).toBe(true);
    expect(closeUpDue(has, turns, null)).toBe(false);
    expect(closeUpDue(has, turns, 'big')).toBe(true);
    // One from an earlier moment doesn't stand in the way.
    expect(closeUpDue({ illustrations: [picture('old', 'a', 1)] }, turns, null)).toBe(true);
    // Not for a quiet reply, however big, and not for what was left behind.
    expect(closeUpDue({}, [...turns, you('j'), reply('k', QUIET)], 'big')).toBe(false);
    expect(closeUpDue(walkedAfter('i'), turns, 'big')).toBe(false);
  });
});

describe('only among adults', () => {
  const person = (name: string, age: string, over: Partial<Character> = {}) => emptyCharacter('w', { name, age, ...over });
  const [rowan, ada] = [person('Rowan', '30', { isPlayer: true }), person('Ada Voss', '34')];
  const scene = (over: Partial<CloseScene> = {}): CloseScene => ({
    world: { ai: { mature: true } } as CloseScene['world'], people: [rowan, ada], others: [], guests: [], elsewhere: [], ...over
  });
  const guest = (brief: string, name = 'Someone'): EpisodeGuest => ({ id: name, name, brief });
  const may = (over: Partial<CloseScene> = {}, told = CLOSE) => whyNoCloseUp(scene(over), told) === null;

  it('may be shown when every card says they are grown up, in a world that allows it', () => {
    expect(may()).toBe(true);
    expect(may({ world: { ai: { mature: false } } as CloseScene['world'] })).toBe(false);
    expect(may({ people: [] })).toBe(false);
  });

  it('is off as soon as one card in the scene is under 18, reads young, or says nothing', () => {
    for (const third of [
      person('Kit', '16'), person('Kit', '17 and a half'), person('Kit', 'late teens'), person('Kit', ''), person('Kit', 'unknown'),
      person('Kit', '25', { appearance: 'Looks 14.' }), person('Kit', '19', { appearance: 'A child, small and thin.' })
    ]) expect(may({ people: [rowan, ada, third] }), `${third.age} ${third.appearance}`).toBe(false);
    // The player's own card counts like any other.
    expect(may({ people: [person('Rowan', '15', { isPlayer: true }), ada] })).toBe(false);
    expect(may({ people: [person('Rowan', '', { isPlayer: true }), ada] })).toBe(false);
  });

  it('is off with a young walk-on there', () => {
    for (const brief of ['a boy of twelve who sells papers', 'Ada’s teenage daughter', 'a small boy on the steps', 'a pupil from the school', 'Ada’s son, 9']) {
      expect(may({ guests: [guest(brief)] }), brief).toBe(false);
    }
    expect(may({ guests: [guest('carries letters', 'Errand boy')] })).toBe(false);
    expect(may({ guests: [guest('a dock worker in his fifties')] })).toBe(true);
  });

  it('is off when it is about a walk-on nobody says is grown up', () => {
    const told = `${CLOSE} Mara laughs and pulls you closer.`;
    for (const brief of ['the barmaid', 'the innkeeper’s daughter', 'a girl who serves the old man', 'a young woman from the ferry', 'the maid, who works for a woman in town', '']) {
      expect(may({ guests: [guest(brief, 'Mara')] }, told), brief).toBe(false);
      // Someone who is only around has to not read as young, no more.
      expect(may({ guests: [guest(brief, 'Mara')] }), brief).toBe(true);
    }
    for (const brief of ['a tall woman with a scar', 'a sailor in her fifties', 'the widow from the point', 'a woman of the harbour']) {
      expect(may({ guests: [guest(brief, 'Mara')] }, told), brief).toBe(true);
    }
  });

  it('is off when the telling itself brings in someone young, by age, by word or by name', () => {
    expect(may({}, `${CLOSE} The 15-year-old next door coughs.`)).toBe(false);
    expect(may({}, `${CLOSE} A child laughs in the street.`)).toBe(false);
    expect(may({}, `${CLOSE} Two young girls run past the window.`)).toBe(false);
    const kit = person('Kit Voss', '15');
    expect(may({ others: [kit] }, `${CLOSE} Kit is asleep upstairs.`)).toBe(false);
    expect(may({ others: [kit] })).toBe(true);
    expect(may({ others: [person('The Kit', '15')] })).toBe(true);
    // A grown-up elsewhere is nobody's business.
    expect(may({ others: [person('Cole', '46')] }, `${CLOSE} Cole is asleep upstairs.`)).toBe(true);
  });

  it('is off when it names a background person who is somewhere else and young', () => {
    const pip = guest('a boy of twelve who sells papers', 'Pip');
    expect(may({ elsewhere: [pip] })).toBe(true);
    expect(may({ elsewhere: [pip] }, `${CLOSE} Pip’s whistle comes up from the street.`)).toBe(false);
    expect(may({ elsewhere: [guest('a first-year', 'Tilly Marsh')] }, `${CLOSE} Tilly’s essay is still on the desk.`)).toBe(false);
    // A name made of everyday words is not said by one of them.
    const tom = guest('sells matches, nine years old', 'Little Tom');
    expect(may({ elsewhere: [tom] }, `${CLOSE} She moves a little closer.`)).toBe(true);
    expect(may({ elsewhere: [tom] }, `${CLOSE} Tom is asleep.`)).toBe(false);
    expect(may({ elsewhere: [guest('a pupil', 'Will Sato')] }, `${CLOSE} “Will you stay?”`)).toBe(true);
    expect(may({ elsewhere: [guest('the barmaid', 'Mara')] }, `${CLOSE} Mara is still singing downstairs.`)).toBe(true);
  });

  it('never shows a background person nobody says is grown up, wherever they are', () => {
    const elsewhere = [guest('the barmaid', 'Mara'), guest('a sailor in his fifties', 'Bram'), guest('sits by the door', 'Night Porter')];
    const shown = (prompt: string) => whyNoCloseUp(scene({ elsewhere }), CLOSE, prompt);
    expect(shown('Ada and Rowan stand close together by a stove.')).toBeNull();
    expect(shown('Ada and Rowan stand close together by a stove, Bram asleep in the corner.')).toBeNull();
    expect(shown('Ada and Rowan stand close together by a stove, late at night.')).toBeNull();
    expect(shown('Ada and Rowan stand close together by a stove, Mara in the doorway.')).toMatch(/how old Mara is/);
    expect(shown('Ada and Rowan stand close together by a stove, the night porter in the doorway.')).toMatch(/how old Night Porter is/);
    expect(shown('Ada and Rowan stand close together by a stove, and a boy of ten watches.')).toMatch(/under 18/);
  });

  it('counts everyone the world knows as there or somewhere else', () => {
    const [pip, mara, tilly] = [guest('a boy of twelve', 'Pip'), guest('the barmaid', 'Mara'), guest('a first-year', 'Tilly')];
    const world = { ai: { mature: true }, walkOns: [pip, tilly] as WalkOn[] } as Parameters<typeof closeSceneOf>[0];
    const episode = { castIds: [ada.id], guests: [pip, mara], activeGuestIds: ['Mara'] } as unknown as Episode;
    const now = closeSceneOf(world, episode, [rowan, ada, person('Cole', '46')]);
    expect([now.people, now.others, now.guests, now.elsewhere].map((list) => list.map((p) => p.name)))
      .toEqual([['Rowan', 'Ada Voss'], ['Cole'], ['Mara'], ['Pip', 'Tilly']]);
  });

  it('says whose card keeps it off', () => {
    const [kit, wren] = [person('Kit', ''), person('Wren', '16')];
    expect(ageMissing([rowan, ada, kit, wren]).map((c) => c.name)).toEqual(['Kit', 'Wren']);
    expect(whyNoCloseUp(scene({ people: [rowan, kit, wren] }), CLOSE)).toBe('The cards of Kit and Wren don’t say 18 or over.');
    expect(whyNoCloseUp(scene({ people: [rowan, kit] }), CLOSE)).toBe('Kit’s card doesn’t say 18 or over.');
    expect(whyNoCloseUp(scene({ guests: [guest('the barmaid', 'Mara')] }), `${CLOSE} Mara laughs.`)).toMatch(/how old Mara is/);
  });

  it('looks at what the player said too, and at the reply before', () => {
    const turns = [reply('z', 'Long ago.'), reply('a', 'Kit, 15, waves from the pier.'), you('b', 'I take Ada’s hand.'), reply('c', CLOSE), you('d', 'I kiss her.'), reply('e', CLOSE)];
    expect(closeTold({}, turns)).toBe(turns.slice(1).map((t) => t.text).join('\n\n'));
    expect(may({}, closeTold({}, turns))).toBe(false);
  });
});

describe('whom the view closes in on', () => {
  const people = [{ id: 'r', name: 'Rowan', you: true }, { id: 'a', name: 'Ada Voss' }, { id: 'c', name: 'Cole' }];
  it('is the player and whoever the moment names, or everyone when it names nobody', () => {
    expect(closeWith(`${CLOSE} Ada smiles.`, people)).toEqual(['r', 'a']);
    expect(closeWith(CLOSE, people)).toEqual(['r', 'a', 'c']);
    expect(closeWith(`${CLOSE} Ada smiles.`, people.slice(1))).toEqual(['a']);
  });
});
