import { describe, expect, it } from 'vitest';
import { sceneTurnCue } from './ai/prompts';
import { titleAfterMove } from './places';
import { exitsFrom, freshWalk, planWalk } from './travel';
import type { Character, Episode, Location } from './types';
import { metPeople, whereIs, whoIsWhere } from './whoIsWhere';
import { walkCue } from './worldMove';
import { emptyCharacter, emptyLocation } from './worldOps';
import { waysOut } from './play/exits';

const place = (name: string, over: Partial<Location> = {}): Location => ({ ...emptyLocation('w', { name }), id: name.toLowerCase(), ...over });
const person = (name: string, location = '', over: Partial<Character> = {}): Character => {
  const c = emptyCharacter('w', { name });
  return { ...c, id: name.toLowerCase(), state: { ...c.state, location }, ...over };
};

const quay = place('The Quay', { id: 'quay', nearIds: ['light'] });
const office = place('Harbour Office', { id: 'office', parentId: 'quay' });
const light = place('The Lighthouse', { id: 'light', residentIds: ['wren'] });
const market = place('The Market', { id: 'market' });
const cellar = place('The Cellar', { id: 'cellar', parentId: 'office' });
const places = [quay, office, light, market, cellar];

const rowan = person('Rowan', '', { isPlayer: true });
const ada = person('Ada');
const cole = person('Cole');
const wren = person('Wren');
const pim = person('Pim', 'Harbour Office');
const people = [rowan, ada, cole, wren, pim];

const chapter = (over: Partial<Episode> = {}): Episode => ({
  id: 'e', seasonId: 's', worldId: 'w', number: 1, title: 'The Quay', location: 'The Quay', locationId: 'quay',
  castIds: ['rowan', 'ada', 'cole'], status: 'active', createdAt: 1, ...over
} as Episode);
const walk = (to: Location, withIds: string[] = [], episode = chapter(), characters = people, lastTurnId: string | null = 't1') =>
  planWalk({ episode, characters, places, to, withIds, lastTurnId });

describe('who is where', () => {
  it('goes by the scene, then where they were last seen, then where they belong', () => {
    const scene = { placeId: 'quay', castIds: ['ada'] };
    expect(whereIs(person('Ada', 'The Market'), places, scene)).toEqual({ placeId: 'quay', known: true });
    expect(whereIs(pim, places, scene)).toEqual({ placeId: 'office', known: true });
    expect(whereIs(wren, places, scene)).toEqual({ placeId: 'light', known: false });
    expect(whereIs(person('Wren', 'The Market'), places, scene)).toEqual({ placeId: 'market', known: true });
    expect(whereIs(person('Nobody'), places, scene)).toBeNull();
  });

  it('reads the innermost place out of a longer line', () => {
    expect(whereIs(person('Ada', 'behind the desk in the Harbour Office, on the Quay'), places)).toEqual({ placeId: 'office', known: true });
  });

  it('leaves out the player and anyone who left the story', () => {
    const at = whoIsWhere([rowan, person('Gone', 'departed — not in this season'), pim], places);
    expect([...at.values()].flat().map((p) => p.person.name)).toEqual(['Pim']);
  });

  it('finds staff at a workplace by their role', () => {
    const shop = place('The Bakery', { id: 'bakery', inhabitants: 'the baker and an apprentice' });
    expect(whereIs(person('Mott', '', { role: 'baker' }), [...places, shop])?.placeId).toBe('bakery');
  });
});

describe('who you have met', () => {
  it('is whoever shared a scene, spoke, or was spoken to', () => {
    const chapters = [chapter({ castIds: ['rowan', 'ada'], walkedFrom: { afterTurnId: 't1', from: '', with: [], before: { location: '', castIds: ['cole'] }, people: [] } })];
    const turns = [{ beats: [{ role: 'character' as const, text: '', speakerId: 'wren' }, { role: 'narrator' as const, text: '' }] }, { toCharacterId: 'pim' }, { characterId: 'mott' }];
    expect([...metPeople(chapters, turns)]).toEqual(['rowan', 'ada', 'cole', 'wren', 'pim', 'mott']);
  });
});

describe('the ways out of a place', () => {
  it('are what it is in, what is in it, what is near either way, and what lies beside it', () => {
    expect(exitsFrom(quay, places).map((p) => p.id)).toEqual(['office', 'light', 'market']);
    expect(exitsFrom(light, places).map((p) => p.id)).toEqual(['quay', 'market']);
    expect(exitsFrom(office, places).map((p) => p.id)).toEqual(['quay', 'cellar']);
    expect(exitsFrom(cellar, places).map((p) => p.id)).toEqual(['office']);
  });

  it('are shown on the side they have on the map, at most so many a side', () => {
    const at = new Map(places.map((p, i) => [p.id, { x: p.id === 'quay' ? 0.5 : i % 2 ? 0.2 : 0.8, y: 0.9 - i * 0.1 }]));
    expect(waysOut(quay, places, at).map((e) => [e.place.id, e.side])).toEqual([['market', -1], ['office', -1], ['light', 1]]);
    expect(waysOut(quay, places, at, 1).map((e) => e.place.id)).toEqual(['office', 'light']);
  });
});

describe('walking to another place', () => {
  it('leaves people where they are, takes along whoever is asked, and finds who is there', () => {
    const { scene, people: moves, meets } = walk(light, ['cole']);
    expect(scene.castIds).toEqual(['rowan', 'cole', 'wren']);
    expect(meets).toEqual(['wren']);
    expect(moves).toEqual([
      { id: 'ada', was: '', now: 'The Quay' }, { id: 'cole', was: '', now: 'The Lighthouse' }, { id: 'wren', was: '', now: 'The Lighthouse' }
    ]);
    expect(scene.walkedFrom).toMatchObject({ afterTurnId: 't1', from: 'The Quay', with: ['cole'] });
    expect(scene.walkedFrom!.before).toMatchObject({ locationId: 'quay', castIds: ['rowan', 'ada', 'cole'] });
  });

  it('finds nobody at an empty place', () => {
    expect(walk(market)).toMatchObject({ meets: [], scene: { castIds: ['rowan'] } });
  });

  it('leaves behind what belongs to the old place', () => {
    const noted = chapter({ sceneLedger: ['Ada holds the lamp'], atmosphereNote: 'Rain on the boards', suggestions: { afterTurnId: 't1', items: ['Ask Ada'] } });
    const { scene } = walk(market, [], noted);
    expect(scene).toMatchObject({ sceneLedger: [], atmosphereNote: undefined, suggestions: undefined });
    expect(scene.walkedFrom!.before).toMatchObject({ sceneLedger: ['Ada holds the lamp'], atmosphereNote: 'Rain on the boards' });
    const home = walk(quay, [], { ...noted, ...scene, locationId: 'market', location: 'The Market' }, people.map((c) => (['ada', 'cole'].includes(c.id) ? person(c.name, 'The Quay') : c)));
    expect(home.scene).toMatchObject({ sceneLedger: ['Ada holds the lamp'], atmosphereNote: 'Rain on the boards', suggestions: { items: ['Ask Ada'] } });
  });

  it('only sets where an empty chapter begins', () => {
    expect(walk(light, [], chapter(), people, null)).toMatchObject({ meets: [], scene: { castIds: ['rowan', 'wren'] } });
    expect(walk(light, [], chapter(), people, null).scene.walkedFrom).toBeUndefined();
  });

  /** The chapter and the people after a walk. */
  const after = (plan: ReturnType<typeof walk>, to: Location, episode = chapter(), characters = people) => ({
    episode: { ...episode, ...plan.scene, locationId: to.id, location: to.name },
    characters: characters.map((c) => {
      const move = plan.people.find((p) => p.id === c.id);
      return move ? { ...c, state: { ...c.state, location: move.now } } : c;
    })
  });

  it('finds the people you left when you come back, as if you had never gone', () => {
    const away = after(walk(market), market);
    const home = walk(quay, [], away.episode, away.characters);
    expect(home.scene.castIds).toEqual(['rowan', 'ada', 'cole']);
    expect(home.scene.walkedFrom).toBeUndefined();
    expect(home.meets).toEqual([]);
  });

  it('tells the writer when someone did not come back with you', () => {
    const away = after(walk(market, ['cole']), market);
    const home = walk(quay, [], away.episode, away.characters);
    expect(home.scene.castIds).toEqual(['rowan', 'ada']);
    expect(home.scene.walkedFrom).toMatchObject({ from: 'The Market', with: [], before: { locationId: 'quay', castIds: ['rowan', 'ada', 'cole'] } });
    expect(home.meets).toEqual(['ada']);
  });

  it('remembers where the last line left everyone, through more than one place', () => {
    const one = after(walk(market, ['cole']), market);
    const two = walk(light, [], one.episode, one.characters);
    expect(two.scene.castIds).toEqual(['rowan', 'wren']);
    expect(two.scene.walkedFrom).toMatchObject({ from: 'The Quay', before: { locationId: 'quay' } });
    expect(two.scene.walkedFrom!.people).toContainEqual({ id: 'cole', was: '', now: 'The Market' });
    // Once something was written there, the way starts from there.
    const later = walk(light, [], one.episode, one.characters, 't2');
    expect(later.scene.walkedFrom).toMatchObject({ afterTurnId: 't2', from: 'The Market', before: { locationId: 'market' } });
  });

  it('leaves walk-ons at their place too, and finds them there again', () => {
    const inn = chapter({ guests: [{ id: 'g1', name: 'A sailor', brief: '' }, { id: 'g2', name: 'A clerk', brief: '' }] });
    const away = after(walk(market, ['g2'], inn), market, inn);
    expect(away.episode.activeGuestIds).toEqual(['g2']);
    expect(away.episode.walkedFrom?.with).toEqual(['g2']);
    const home = walk(quay, ['g2'], away.episode, away.characters);
    expect(home.scene.activeGuestIds).toEqual(['g1', 'g2']);
    expect(home.scene.guests?.every((g) => g.placeId === undefined)).toBe(true);
    expect(home.scene.walkedFrom).toBeUndefined();
    expect(walk(quay, [], away.episode, away.characters).meets).toEqual(['ada', 'cole', 'g1']);
  });

  it('never fills a room past what a scene holds', () => {
    const crowd = Array.from({ length: 9 }, (_, i) => person(`P${i}`, 'The Market'));
    expect(walk(market, ['ada'], chapter(), [...people, ...crowd]).scene.castIds).toHaveLength(7);
  });
});

describe('the note about a walk', () => {
  const note = { afterTurnId: 't1', from: 'The Quay', with: [], before: { location: 'The Quay', castIds: [] }, people: [] };
  const line = (id: string, role: 'user' | 'narrator') => ({ id, role });
  it('counts until something newer is written, the line being answered aside', () => {
    const episode = { walkedFrom: note };
    expect(freshWalk(episode, [line('t1', 'narrator')])).toBe(note);
    expect(freshWalk(episode, [line('t1', 'narrator'), line('t2', 'user')], true)).toBe(note);
    expect(freshWalk(episode, [line('t1', 'narrator'), line('t2', 'user')])).toBeUndefined();
    expect(freshWalk(episode, [line('t1', 'narrator'), line('t2', 'narrator')], true)).toBeUndefined();
    expect(freshWalk(episode, [])).toBeUndefined();
    expect(freshWalk({}, [line('t1', 'narrator')])).toBeUndefined();
  });
});

describe('a chapter named after its place', () => {
  it('goes along with a move, and any other title stays', () => {
    expect(titleAfterMove({ title: 'The Quay', location: 'The Quay' }, 'The Market')).toBe('The Market');
    expect(titleAfterMove({ title: 'Old Quay', location: 'The Quay' }, 'The Market', 'Old Quay')).toBe('The Market');
    expect(titleAfterMove({ title: 'Low tide', location: 'The Quay' }, 'The Market')).toBe('Low tide');
    expect(titleAfterMove({ title: 'The Quay', location: 'The Quay' }, '')).toBe('The Quay');
  });
});

describe('what the writer is told', () => {
  const turn = { mode: 'play' as const, playerText: 'I look around.', length: 'scene' as const, speakers: [{ name: 'Wren' }] };
  const way = { from: 'The Quay', to: 'The Lighthouse', company: ['Cole'], back: false, met: true, arriving: false };
  it('hears of a walk only when there was one', () => {
    const plain = sceneTurnCue(turn);
    const walked = walkCue(way);
    expect(walked).toBe('Since the last passage the player has walked from The Quay to The Lighthouse with Cole, and is there now.');
    expect(sceneTurnCue({ ...turn, walked })).toBe(`${walked}\n\n${plain}`);
    expect(sceneTurnCue({ ...turn, walked: undefined })).toBe(plain);
  });

  it('is asked to write an arrival, and to leave the answer to the player', () => {
    const cue = walkCue({ ...way, arriving: true });
    expect(cue).toMatch(/^The player has just walked from The Quay to The Lighthouse with Cole\. Write them arriving/);
    expect(cue).toContain('busy with');
    expect(cue).toContain('Do not write the player\'s response');
    // Nobody there: no invitation to make someone up.
    expect(walkCue({ ...way, arriving: true, met: false })).not.toMatch(/whoever|busy/);
    expect(walkCue({ ...way, back: true, company: [] })).toContain('from The Quay back to The Lighthouse,');
  });
});
