import { describe, expect, it, vi } from 'vitest';

vi.mock('./engine', () => ({}));
vi.mock('../db', () => ({ db: {}, uid: () => 'x' }));

import type { Location } from '../types';
import { emptyCharacter, emptyLocation } from '../worldOps';
import { foundFixes, tidyChanges } from './tidyPlaces';

let made = 0;
const place = (id: string, name: string, patch: Partial<Location> = {}): Location =>
  ({ ...emptyLocation('w', { name, ...patch }), id, createdAt: ++made });
const people = [emptyCharacter('w', { id: 'ada', name: 'Ada Vane' }), emptyCharacter('w', { id: 'ben', name: 'Ben Okafor' })];

const town = place('town', 'Saltmere');
const flat = place('flat', 'Ada’s flat', { parentId: 'town', summary: 'Two rooms over the bakery.', residentIds: ['ada'] });
const kitchen = place('kitchen', 'Kitchen', { parentId: 'flat' });
const hook = place('hook', 'The Hook Tavern', { parentId: 'town', portrait: 'data:x' });
const nothing = { merge: [], move: [] };
const labels = (raw: unknown, places: Location[], found = foundFixes(places, people)) => tidyChanges(raw, places, people, found).changes.map((c) => c.label);

describe('what the names tell', () => {
  const fixes = (places: Location[], here?: string) => {
    const { merge, move } = foundFixes(places, people, here);
    return { merge: merge.map((m) => [m.from.id, m.into.id]), move: move.map((m) => [m.place.id, m.into.id]) };
  };

  it('finds nothing in a tidy world', () => {
    expect(fixes([town, flat, kitchen, hook, place('bens', 'Ben’s flat', { parentId: 'town' }), place('k2', 'Kitchen', { parentId: 'bens' })])).toEqual(nothing);
  });

  it('merges cards of one place into the fuller, and the rooms they both have', () => {
    const again = place('again', 'Ada’s apartment', { parentId: 'town' });
    expect(fixes([town, flat, kitchen, hook, again, place('k2', 'The kitchen', { parentId: 'again' }), place('bar', 'Hook Bar', { parentId: 'town' })]))
      .toEqual({ merge: [['again', 'flat'], ['bar', 'hook'], ['k2', 'kitchen']], move: [] });
  });

  it('keeps the card the story is at', () => {
    expect(fixes([town, flat, place('again', 'Ada’s apartment', { parentId: 'town' })], 'again').merge).toEqual([['flat', 'again']]);
  });

  it('leaves two cafés on two streets alone', () => {
    const [one, two] = [place('one', 'Mill Street', { parentId: 'town' }), place('two', 'Quay Street', { parentId: 'town' })];
    expect(fixes([town, one, two, place('c1', 'Café', { parentId: 'one' }), place('c2', 'The Café', { parentId: 'two' })])).toEqual(nothing);
  });

  it('puts a room named after its home inside it', () => {
    expect(fixes([town, flat, place('bed', 'Ada’s bedroom', { parentId: 'town' }), place('lost', 'Hallway', { parentId: 'town' })]).move).toEqual([['bed', 'flat']]);
  });
});

describe('what the AI adds', () => {
  const lost = place('lost', 'Hallway', { parentId: 'town' });
  const inn = place('inn', 'Dockside Inn', { parentId: 'town' });
  const all = [town, flat, kitchen, hook, lost, inn];

  it('reads merges, rooms and new homes by number, and says each plainly', () => {
    expect(labels({ same: [[4, 6]], inside: [{ n: 5, in: 2 }], homes: [] }, all)).toEqual(['Dockside Inn is the same place as The Hook Tavern', 'Hallway goes inside Ada’s flat']);
    const p = tidyChanges({ homes: [{ name: 'Ben’s house', rooms: [5] }] }, all, people, nothing);
    expect(p.changes.map((c) => [c.kind, c.label, c.ticked])).toEqual([['new-place', 'New place · Ben’s house', true], ['move-place', 'Hallway goes inside Ben’s house', true]]);
    expect(p.changes[1]).toMatchObject({ inside: 'Ben’s house', intoId: undefined, after: 'It is in Saltmere now.' });
    expect(labels({ homes: [{ name: 'Ada Vane’s place', rooms: [5] }] }, all)).toEqual(['Hallway goes inside Ada’s flat']);
  });

  it('turns down what cannot be', () => {
    expect(labels({ inside: [{ n: 5, in: 7 }] }, [...all, place('bed', 'Bedroom', { parentId: 'town' })])).toEqual([]);
    // A room is not its building, a number that is nobody's, a place already in there, one inside itself.
    expect(labels({ same: [[2, 3], [9, 4], 'x'], inside: [{ n: 3, in: 1 }, { n: 1, in: 3 }, { n: 3, in: 2 }], homes: [{ name: '', rooms: [5] }] }, all)).toEqual([]);
    expect(tidyChanges(null, all, people, nothing).reply).toContain('Nothing to tidy up');
  });
});
