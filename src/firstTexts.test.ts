import { describe, expect, it } from 'vitest';
import { groupMightWrite, whoMightText, type Meanwhile, type Moment } from './firstTexts';
import type { Character, ChatGroup, TextMessage } from './types';

const person = (id: string, kind = 'friend', over: Partial<Character> = {}) => ({
  id, name: id[0].toUpperCase() + id.slice(1), isPlayer: false, relationships: [{ targetId: 'you', kind, note: '' }], ...over
}) as unknown as Character;
const rowan = { id: 'you', name: 'Rowan', isPlayer: true, relationships: [] } as unknown as Character;
let n = 0;
const msg = (who: string, from: 'player' | 'them', day: number, clock: number, over: Partial<TextMessage> = {}): TextMessage => ({
  id: `m${++n}`, worldId: 'w', characterId: who, from, text: 'hey', createdAt: 1000 + n, storyDay: day, storyClock: clock, read: true, ...over
});
/** The story on day 12 at noon, begun long ago, with the clock doing the counting. */
const ask = (characters: Character[], over: Partial<Meanwhile> = {}) => whoMightText({
  characters: [rowan, ...characters], messages: [], taken: new Set(), now: { day: 12, clock: 720 }, replies: () => 0,
  began: { id: 'start', createdAt: 0, storyDay: 1, storyClock: 0 }, parted: new Map(), passed: new Map(), ...over
})?.id;

describe('whose moment it is', () => {
  it('the longer it has been, the likelier: nobody straight after, everybody some day', () => {
    const wrote = (minutes: number) => Array.from({ length: 300 }, (_, i) => ask([person(`p${i}`)], {
      messages: [msg(`p${i}`, 'player', 12, 0)], now: { day: 12 + Math.floor(minutes / 1440), clock: minutes % 1440 }
    })).filter(Boolean).length / 300;
    expect(wrote(30)).toBe(0);
    const [halfDay, twoDays, weeks] = [wrote(12 * 60), wrote(48 * 60), wrote(21 * 24 * 60)];
    expect(halfDay).toBeGreaterThan(0.2);
    expect(halfDay).toBeLessThan(0.6);
    expect(twoDays).toBeGreaterThan(halfDay + 0.2);
    expect(weeks).toBe(1);
  });

  it('sooner after they were together, or with a plan coming up, and never the moment they part', () => {
    const wrote = (over: (id: string) => Partial<Meanwhile>) =>
      Array.from({ length: 300 }, (_, i) => ask([person(`p${i}`)], over(`p${i}`))).filter(Boolean).length / 300;
    const together = (day: number, clock: number) => (id: string): Partial<Meanwhile> => ({
      messages: [msg(id, 'player', 3, 600)], parted: new Map([[id, { id: `scene ${id}`, createdAt: 9e9, storyDay: day, storyClock: clock }]])
    });
    const quiet = wrote((id) => ({ messages: [msg(id, 'player', 12, 120)] }));
    expect(wrote(together(12, 120))).toBeGreaterThan(quiet + 0.2);
    expect(wrote(together(12, 700))).toBe(0);
    const plan = (id: string, day: number) => msg(id, 'them', 11, 1320, { invite: { what: 'Drinks', where: '', when: 'Friday', day, status: 'yes' } });
    expect(wrote((id) => ({ messages: [plan(id, 13)] }))).toBeGreaterThan(wrote((id) => ({ messages: [plan(id, 18)] })) + 0.2);
  });

  it('is the closest person more often, not every time', () => {
    const first = Array.from({ length: 400 }, (_, i) => {
      const [lover, friend, other] = [person(`l${i}`, 'lover'), person(`f${i}`), person(`k${i}`, 'neighbour')];
      return ask([friend, other, lover])?.[0];
    });
    const share = (who: string) => first.filter((f) => f === who).length / 400;
    expect(share('l')).toBeGreaterThan(share('k'));
    expect(share('l')).toBeLessThan(0.75);
    expect(share('k')).toBeGreaterThan(0.03);
  });

  it('asked twice, it is the same', () => {
    const cast = [person('lena', 'lover'), person('mara'), person('ada')];
    expect(ask(cast)).toBe(ask(cast));
  });

  it('nobody in the room, nobody without a tie, and nobody who was just asked and had nothing to say', () => {
    expect(ask([person('mara')])).toBe('mara');
    expect(ask([person('mara')], { taken: new Set(['mara']) })).toBeUndefined();
    expect(ask([{ ...person('mara'), relationships: [] } as Character])).toBeUndefined();
    const passed = new Map<string, Moment>([['mara', { id: 'x', createdAt: 9e12, storyDay: 12, storyClock: 700 }]]);
    expect(ask([person('mara')], { passed })).toBeUndefined();
  });

  it('while the clock stands still, playing on counts', () => {
    const now = { day: 12, clock: 720 };
    const mara = person('mara', 'lover');
    const messages = [msg('mara', 'player', 12, 720)];
    expect(ask([mara], { messages, now })).toBeUndefined();
    expect(ask([mara], { messages, now, replies: () => 400 })).toBe('mara');
  });

  it('one at a time: not when somebody else only just wrote', () => {
    const justNow = msg('ada', 'them', 12, 700, { first: { episodeId: 'e' } });
    const cast = [person('mara'), person('ada')];
    expect(ask(cast, { messages: [justNow] })).toBeUndefined();
    expect(ask(cast, { messages: [justNow], now: { day: 12, clock: 700 + 301 } })).toBe('mara');
  });

  it('in the small hours only someone close', () => {
    const now = { day: 12, clock: 3 * 60 };
    expect(ask([person('mara')], { now })).toBeUndefined();
    expect(ask([person('lena', 'lover')], { now })).toBe('lena');
  });

  it('left unanswered they nudge once, a day or so later, and then wait', () => {
    const waiting = msg('mara', 'them', 10, 600);
    const mara = [person('mara')];
    expect(ask(mara, { messages: [waiting], now: { day: 10, clock: 1430 } })).toBeUndefined();
    expect(ask(mara, { messages: [waiting], now: { day: 20, clock: 600 } })).toBe('mara');
    const nudged = msg('mara', 'them', 12, 600, { followUp: true });
    expect(ask(mara, { messages: [waiting, nudged], now: { day: 40, clock: 600 } })).toBeUndefined();
    expect(ask(mara, { messages: [waiting, nudged, msg('mara', 'player', 40, 600)], now: { day: 70, clock: 600 } })).toBe('mara');
  });

  it('stood up, they say so the next day, and an answer they put off is not written twice', () => {
    const plan = msg('mara', 'them', 10, 600, { invite: { what: 'drinks', where: '', when: 'tomorrow', day: 11, status: 'missed' } });
    expect(ask([person('mara')], { messages: [plan], now: { day: 11, clock: 601 } })).toBe('mara');
    const asleep = msg('mara', 'player', 10, 600, { quiet: { seen: false, until: { day: 11, clock: 480 } } });
    expect(ask([person('mara')], { messages: [asleep], now: { day: 90, clock: 600 } })).toBeUndefined();
  });
});

describe('a group starting something', () => {
  const groups: ChatGroup[] = [
    { id: 'g1', name: 'Crew', memberIds: ['mara', 'jo'], createdAt: 1 }, { id: 'g2', name: 'Work', memberIds: ['ada', 'jo'], createdAt: 1 }
  ];
  const start = (messages: TextMessage[], over: Partial<Meanwhile> = {}) => groupMightWrite({
    groups, characters: [rowan, person('mara'), person('jo'), person('ada')], messages, taken: new Set(), now: { day: 40, clock: 720 },
    replies: () => 0, began: { id: 's', createdAt: 0, storyDay: 1 }, parted: new Map(), passed: new Map(), ...over
  })?.id;

  it('one that has been quiet long enough, and is not waiting on the player', () => {
    expect(start([msg('g1', 'player', 1, 600, { groupId: 'g1' }), msg('g2', 'player', 40, 719, { groupId: 'g2' })])).toBe('g1');
    expect(start([msg('g1', 'them', 1, 600, { groupId: 'g1', senderId: 'jo' }), msg('g2', 'player', 40, 719, { groupId: 'g2' })])).toBeUndefined();
    expect(start([msg('g1', 'player', 1, 600, { groupId: 'g1' })], { taken: new Set(['mara', 'jo']) })).toBeUndefined();
  });
});
