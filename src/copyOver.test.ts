import { describe, expect, it } from 'vitest';
import { personHere, photosFor, placeChoices, placeHere, planCopy, yourCard, type Peopled, type Picked } from './copyOver';
import type { Character, Location, World } from './types';
import { DEFAULT_AI, emptyCharacter, emptyLocation, portraitKey } from './worldOps';

const photo = (n: number) => `data:image/jpeg;base64,${'A'.repeat(40)}${n}`;
const person = (id: string, name: string, patch: Partial<Character> = {}) => emptyCharacter('old', { id, name, ...patch });
const place = (id: string, name: string, patch: Partial<Location> = {}) => emptyLocation('old', { id, name, ...patch });

const rowan = person('rowan', 'Rowan Hale', {
  isPlayer: true, age: '29', pronouns: 'they/them', appearance: 'Tall, tired', looks: { hair: 'dark curls', face: 'freckles' },
  summary: 'You keep the harbour books.', role: 'harbour clerk', desires: 'to leave', portraits: [photo(1)], figures: [photo(2)],
  relationships: [{ targetId: 'mara', kind: 'sister', note: 'You raised each other.' }]
});
const mara = person('mara', 'Mara Voss', {
  role: 'innkeeper', age: '34', aliases: ['Mar'], hue: 200, importance: 'lead', backstory: 'Born over the bar.', secrets: 'Waters the gin.',
  speechStyle: 'Dry, short.', exampleLines: ['Shut the door, you’re letting the fog in.'], anchors: ['never begs'], lifeNow: 'The roof leaks.',
  textVoice: 'all lowercase', textVoiceKept: true, portraits: [photo(3), photo(4)], portraitStyles: { a: 'realistic' }, figures: [photo(5)],
  expressions: { happy: photo(6) }, avatarClipId: 'clip', sexting: true, inPhone: true,
  state: { goal: 'find the ledger', emotion: 'furious', location: 'The Hook', condition: 'cut hand', wearing: 'Rowan’s coat' },
  memories: [{ id: 'm', text: 'Rowan lied to me.', salience: 3, episodeId: 'e', createdAt: 1 }], inventory: [{ id: 'k', name: 'cellar key', qty: 1 }],
  stats: { might: 2, wits: 1 }, aiDraft: { backstory: 'x' },
  relationships: [
    { targetId: 'rowan', kind: 'sister', note: 'Rowan raised me.', track: true, score: 70, marks: [{ at: 60, text: 'would hide them' }] },
    { targetId: 'dan', kind: 'ex', note: 'He still owes me.' }, { targetId: 'ives', kind: 'rival', note: '' }
  ]
} as Partial<Character>);
const dan = person('dan', 'Dan Okafor', { relationships: [{ targetId: 'mara', kind: 'ex', note: '' }, { targetId: 'gone', kind: 'friend', note: '' }] });
const ives = person('ives', 'Ives');

const town = place('town', 'Saltmere', { summary: 'A fog harbour town.' });
const harbour = place('harbour', 'Harbour', { parentId: 'town' });
const hook = place('hook', 'The Hook Tavern', {
  parentId: 'harbour', summary: 'Low beams, a long bar.', atmosphere: 'Peat smoke', rules: ['no blades'], hidden: 'A tunnel.', portrait: photo(7),
  currentState: 'Glass everywhere.', mapAt: { x: 0.2, y: 0.3 }, residentIds: ['mara', 'ives'], nearIds: ['flat', 'harbour'], aliases: ['the bar']
});
const cellar = place('cellar', 'Cellar', { parentId: 'hook' });
const flat = place('flat', 'Dan’s flat', { parentId: 'town', residentIds: ['dan'], nearIds: ['hook'] });
const kitchen = place('kitchen', 'Kitchen', { parentId: 'flat' });

const old: Peopled = { people: [rowan, mara, dan, ives], places: [town, harbour, hook, cellar, flat, kitchen] };
const world = (patch: Partial<World> = {}): World => ({ id: 'new', title: 'Harlow', ai: DEFAULT_AI, ...patch }) as World;
const blankYou = emptyCharacter('new', { id: 'me', name: 'you', isPlayer: true });
const into = (patch: Partial<Peopled & { world: World }> = {}) => ({ world: world(), people: [blankYou], places: [], ...patch });
const copy = (picked: { people?: string[]; places?: string[] } & Pick<Picked, 'you' | 'knowYou'>, to = into(), from = old) => {
  let n = 0;
  return planCopy(from, to, { ...picked, people: new Set(picked.people), places: new Set(picked.places) }, () => `new${++n}`);
};

describe('copying someone into another world', () => {
  it('takes along who they are, and their pictures', () => {
    const [her] = copy({ people: ['mara'] }).people;
    expect(her).toMatchObject({
      id: 'new1', worldId: 'new', name: 'Mara Voss', role: 'innkeeper', age: '34', aliases: ['Mar'], hue: 200, importance: 'lead',
      backstory: 'Born over the bar.', secrets: 'Waters the gin.', speechStyle: 'Dry, short.', anchors: ['never begs'], lifeNow: 'The roof leaks.',
      textVoice: 'all lowercase', textVoiceKept: true, portrait: photo(3), portraits: [photo(3), photo(4)], portraitStyles: { a: 'realistic' },
      figures: [photo(5)], expressions: { happy: photo(6) }
    });
  });

  it('leaves behind what happened there', () => {
    const [her] = copy({ people: ['mara'] }).people;
    expect(her.state).toEqual({ goal: '', emotion: '', location: '', condition: '' });
    for (const part of ['memories', 'inventory', 'goals', 'sexting', 'inPhone', 'avatarClipId', 'aiDraft', 'stats'] as const) expect([part, her[part]]).toEqual([part, undefined]);
    expect(her.isPlayer).toBe(false);
  });

  it('keeps ties to those who come along, and to nobody else', () => {
    const { people } = copy({ people: ['mara', 'dan'] });
    expect(people.map((c) => c.relationships.map((r) => [r.targetId, r.kind]))).toEqual([[['new2', 'ex']], [['new1', 'ex']]]);
  });

  it('ties them to someone by that name who is there already, and does not copy them twice', () => {
    const there = into({ people: [blankYou, emptyCharacter('new', { id: 'dan2', name: 'dan okafor' })] });
    const { people } = copy({ people: ['mara', 'dan'] }, there);
    expect(people.map((c) => c.name)).toEqual(['Mara Voss']);
    expect(people[0].relationships.map((r) => r.targetId)).toEqual(['dan2']);
    expect(personHere(dan, there.people)?.id).toBe('dan2');
  });

  it('has them know you only when you say so: how it stands, not what led to it', () => {
    const strangers = copy({ people: ['mara'] });
    expect(strangers.people[0].relationships).toEqual([]);
    expect(strangers.you).toBeNull();
    const { people, you } = copy({ people: ['mara'], knowYou: true });
    expect(people[0].relationships).toEqual([{ targetId: 'me', kind: 'sister', note: 'Rowan raised me.', track: true, score: 70 }]);
    expect(you).toEqual({ relationships: [{ targetId: 'new1', kind: 'sister', note: 'You raised each other.' }] });
  });

  it('keeps the stats that world plays with', () => {
    const rules = { enabled: true, stats: [{ key: 'wits', name: 'Wits' }] } as World['mechanics'];
    expect(copy({ people: ['mara'] }, into({ world: world({ mechanics: rules }) })).people[0].stats).toEqual({ wits: 1 });
  });

  it('never copies you as someone else', () => {
    expect(copy({ people: ['rowan'] }).people).toEqual([]);
  });
});

describe('the order people were made in', () => {
  it('stays', () => {
    const people = [person('b', 'Bea', { createdAt: 9 }), person('a', 'Ada', { createdAt: 3 }), person('c', 'Cy', { createdAt: 20 })];
    const copies = copy({ people: ['a', 'b', 'c'] }, into(), { people, places: [] }).people;
    expect(copies.map((c) => c.name)).toEqual(['Ada', 'Bea', 'Cy']);
    expect(copies[0].createdAt < copies[1].createdAt && copies[1].createdAt < copies[2].createdAt).toBe(true);
  });
});

describe('bringing yourself', () => {
  it('brings your name, age, looks and photos to a card that has none, and not who you were there', () => {
    const { you, people, ids } = copy({ you: true });
    expect(people).toEqual([]);
    expect(you).toEqual({
      name: 'Rowan Hale', age: '29', pronouns: 'they/them', appearance: 'Tall, tired', looks: { hair: 'dark curls', face: 'freckles' },
      portrait: photo(1), portraits: [photo(1)], figures: [photo(2)]
    });
    expect(ids.get('rowan')).toBe('me');
  });

  it('changes nothing that is written there', () => {
    const me = { ...blankYou, name: 'Sam', age: '41', looks: { hair: 'grey' }, portraits: [photo(9)], portrait: photo(9) };
    expect(yourCard(old, { people: [me], places: [] })).toEqual({
      pronouns: 'they/them', appearance: 'Tall, tired', looks: { hair: 'grey', face: 'freckles' }, figures: [photo(2)]
    });
    const full = { ...me, pronouns: 'she/her', appearance: 'Small', looks: { hair: 'grey', face: 'round' }, figures: [photo(8)] };
    expect(yourCard(old, { people: [full], places: [] })).toEqual({});
  });
});

describe('single photos', () => {
  const kid = person('kid', 'Pip', { age: '9', portraits: [photo(20)] });
  const teen = person('teen', 'Jory', { age: '16', portraits: [photo(21)] });
  const shows = (who: Character) => photosFor(who, [rowan, { ...mara, portraitStyles: { [portraitKey(photo(4))]: 'comic' } }, dan, kid, teen]).map((g) => [g.name, g.photos.length]);

  it('are everyone’s photos and full pictures, each with the style it was made in', () => {
    const her = photosFor(dan, [{ ...mara, portraitStyles: { [portraitKey(photo(4))]: 'comic' } }])[0];
    expect(her.photos).toEqual([{ url: photo(3), figure: false, style: undefined }, { url: photo(4), figure: false, style: 'comic' }, { url: photo(5), figure: true }]);
  });

  it('never go from an adult to someone under 18, or the other way', () => {
    expect(shows(dan)).toEqual([['Rowan Hale', 2], ['Mara Voss', 3]]);
    expect(shows(person('x', 'Wren', { age: '15' }))).toEqual([['Pip', 1], ['Jory', 1]]);
    expect(shows(person('x', 'Wren', { role: 'schoolgirl' }))).toEqual([['Pip', 1], ['Jory', 1]]);
  });

  it('leave out what the card has', () => {
    expect(shows({ ...dan, portraits: [photo(1), photo(3)], figures: [photo(5)] })).toEqual([['Rowan Hale', 1], ['Mara Voss', 1]]);
  });
});

describe('copying places', () => {
  it('lists them as the map does: a home with its rooms is one', () => {
    expect(placeChoices(old.places).map((c) => [c.place.id, c.depth, c.rooms.map((r) => r.id)])).toEqual([
      ['town', 0, []], ['flat', 1, ['kitchen']], ['harbour', 1, []], ['hook', 2, ['cellar']]
    ]);
  });

  it('takes along what a place is, its picture and its rooms, and leaves its state and its spot on the map', () => {
    const { places } = copy({ places: ['hook'] });
    expect(places.map((p) => [p.id, p.name, p.parentId])).toEqual([['new1', 'The Hook Tavern', null], ['new2', 'Cellar', 'new1']]);
    expect(places[0]).toMatchObject({
      worldId: 'new', summary: 'Low beams, a long bar.', atmosphere: 'Peat smoke', rules: ['no blades'], hidden: 'A tunnel.', portrait: photo(7),
      aliases: ['the bar'], currentState: '', residentIds: [], nearIds: []
    });
    expect(places[0].mapAt).toBeUndefined();
  });

  it('puts it in the nearest thing around it that came along, with who lives there and what is near', () => {
    const { people, places } = copy({ people: ['mara'], places: ['town', 'hook', 'flat'] });
    const at = Object.fromEntries(places.map((p) => [p.name, p]));
    expect(at['The Hook Tavern'].parentId).toBe(at.Saltmere.id);
    expect(at['The Hook Tavern'].residentIds).toEqual([people[0].id]);
    expect(at['The Hook Tavern'].nearIds).toEqual([at['Dan’s flat'].id]);
    expect(at['Dan’s flat'].residentIds).toEqual([]);
  });

  it('makes no second one, and puts what is missing into the one that is there', () => {
    const there = into({ places: [emptyLocation('new', { id: 't2', name: 'Saltmere', summary: 'A town.' }), emptyLocation('new', { id: 'b2', name: 'The Low Bar', aliases: ['Hook Tavern'], parentId: 't2' })] });
    const { places } = copy({ places: ['town', 'hook', 'flat'] }, there);
    expect(places.map((p) => [p.name, p.parentId])).toEqual([['Dan’s flat', 't2'], ['Kitchen', 'new1'], ['Cellar', 'b2']]);
  });

  it('knows a kitchen from the kitchen of another home', () => {
    const theirs = [emptyLocation('new', { id: 'h', name: 'Mill House', summary: 'A narrow house.' }), emptyLocation('new', { id: 'k', name: 'Kitchen', parentId: 'h' })];
    expect(placeHere(kitchen, old.places, theirs)).toBeUndefined();
    expect(placeHere(kitchen, old.places, [{ ...theirs[0], name: 'Dan’s flat' }, theirs[1]])?.id).toBe('k');
  });
});
