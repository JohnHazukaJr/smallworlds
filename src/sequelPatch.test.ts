import { describe, expect, it } from 'vitest';
import { keepPictures } from './ai/redraft';
import { DEPARTED_LOCATION } from './ai/characterWeight';
import {
  bibleChanges, bibleWith, personChanges, personPatch, placeChanges, placePatch, settledThreadIds, threadChanges
} from './sequelPatch';
import type { Character, Location, OpenThread } from './types';

const person = (over: Partial<Character> = {}): Character => ({
  id: 'mara', worldId: 'w', name: 'Mara', isPlayer: false,
  role: 'smuggler', summary: 'Runs the night boats.', backstory: '', traits: 'wry', desires: 'a clean name', fears: '',
  flaws: '', secrets: 'She sold the map.', mustNotKnow: '', speechStyle: 'clipped', portraits: ['data:mara-1'],
  portrait: 'data:mara-1',
  state: { goal: 'pay the debt', emotion: 'wary', location: 'The Mill', condition: 'fine' },
  relationships: [{ targetId: 'ada', kind: 'rival', note: 'old grudge', score: 40 }],
  ...over
} as unknown as Character);

const ada = person({ id: 'ada', name: 'Ada', relationships: [] });
const player = person({ id: 'you', name: 'Rowan', isPlayer: true, relationships: [] });
const cast = [person(), ada, player];

describe('a sequel changes story text only', () => {
  it('drops pictures, the voice, the name and settings from a reply', () => {
    const rows = personChanges(person(), {
      changes: [
        { field: 'portraits', value: 'data:other' },
        { field: 'speechStyle', value: 'florid' },
        { field: 'name', value: 'Marra' },
        { field: 'ai', value: '{}' },
        { field: 'desires', value: 'to leave the river', why: 'the debt is paid' }
      ]
    }, cast);
    expect(rows.map((r) => r.fieldLabel)).toEqual(['Wants']);
    const patch = personPatch(person(), rows)!;
    expect(Object.keys(patch)).toEqual(['desires']);
    expect(patch.desires).toBe('to leave the river');
  });

  it('lists only fields that changed', () => {
    const rows = personChanges(person(), {
      changes: [
        { field: 'role', value: 'Smuggler ' },
        { field: 'emotion', value: 'wary' },
        { field: 'summary', value: 'Runs the night-boats' },
        { field: 'goal', value: 'find her brother' }
      ]
    }, cast);
    expect(rows.map((r) => r.id)).toEqual(['mara:state:goal']);
    expect(rows[0].before).toBe('pay the debt');
  });

  it('writes nothing that was unticked', () => {
    const rows = personChanges(person(), {
      changes: [{ field: 'desires', value: 'freedom' }, { field: 'condition', value: 'limping' }]
    }, cast);
    rows[0].on = false;
    const patch = personPatch(person(), rows)!;
    expect(patch.desires).toBeUndefined();
    expect(patch.state).toEqual({ goal: 'pay the debt', emotion: 'wary', location: 'The Mill', condition: 'limping' });
    rows[1].on = false;
    expect(personPatch(person(), rows)).toBeNull();
  });

  it('finds a tie by name and keeps its score', () => {
    const rows = personChanges(person(), {
      ties: [
        { to: 'ada', kind: 'ally', note: 'they buried the grudge', why: 'chapter 6' },
        { to: 'Nobody Here', kind: 'friend' }
      ]
    }, cast);
    expect(rows).toHaveLength(1);
    expect(rows[0].fieldLabel).toBe('Tie to Ada');
    const patch = personPatch(person(), rows)!;
    expect(patch.relationships).toEqual([{ targetId: 'ada', kind: 'ally', note: 'they buried the grudge', score: 40 }]);
  });

  it('leaves a locked tie alone', () => {
    const locked = person({ relationships: [{ targetId: 'ada', kind: 'sister', note: '', locked: true }] as Character['relationships'] });
    expect(personChanges(locked, { ties: [{ to: 'Ada', kind: 'stranger' }] }, cast)).toEqual([]);
  });

  it('can see someone leave, but never the player', () => {
    const gone = personChanges(person(), { gone: 'drowned at the weir' }, cast);
    expect(gone[0].kind).toBe('gone');
    expect(personPatch(person(), gone)!.state!.location).toBe(DEPARTED_LOCATION);
    expect(personChanges(player, { gone: 'left' }, cast)).toEqual([]);
  });
});

describe('places and world notes', () => {
  const mill = { id: 'mill', worldId: 'w', name: 'The Mill', summary: 'A mill.', currentState: 'busy', atmosphere: 'flour dust', inhabitants: '', hidden: '', portrait: 'data:mill' } as unknown as Location;

  it('patches only listed place fields', () => {
    const rows = placeChanges(mill, {
      changes: [
        { field: 'currentState', value: 'burned to the waterline', why: 'the fire in chapter 7' },
        { field: 'portrait', value: 'data:other' },
        { field: 'name', value: 'The Ruin' }
      ]
    });
    expect(placePatch(mill, rows)).toEqual({ currentState: 'burned to the waterline' });
  });

  it('replaces only the ticked sections and keeps the author\'s own notes', () => {
    const bible = 'Keep it grim.\n\n## Setting\nA river town.\n\n## Tensions now\nThe guilds circle.';
    const rows = bibleChanges(bible, [
      { section: 'tensions', text: 'The guild war is open now.', why: 'the mill burned' },
      { section: 'Setting', text: 'A river town.' },
      { section: 'nonsense', text: 'x' }
    ]);
    expect(rows.map((r) => r.id)).toEqual(['bible:tensions']);
    const next = bibleWith(bible, rows)!;
    expect(next.startsWith('Keep it grim.')).toBe(true);
    expect(next).toContain('## Setting\nA river town.');
    expect(next).toContain('## Tensions now\nThe guild war is open now.');
    expect(bibleWith(bible, rows.map((r) => ({ ...r, on: false })))).toBeNull();
  });

  it('closes threads by their number, never a pinned one', () => {
    const listed = [
      { id: 't1', text: 'Who sold the map?' },
      { id: 't2', text: 'Rowan\'s promise', pinned: true },
      { id: 't3', text: 'The debt' }
    ] as OpenThread[];
    const rows = threadChanges(listed, [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 3 }, { n: 9 }]);
    expect(settledThreadIds(rows)).toEqual(['t1', 't3']);
  });
});

describe('undo keeps pictures made after the change', () => {
  it('restores the old sheet with the photos there now', () => {
    const before = person() as unknown as { id: string } & Record<string, unknown>;
    const now = { ...before, desires: 'freedom', portraits: ['data:mara-1', 'data:mara-2'], portrait: 'data:mara-2' };
    const restored = keepPictures('characters', before, now);
    expect(restored.desires).toBe('a clean name');
    expect(restored.portraits).toEqual(['data:mara-1', 'data:mara-2']);
    expect(restored.portrait).toBe('data:mara-2');
  });

  it('keeps a place photo too', () => {
    const before = { id: 'mill', summary: 'A mill.', portrait: null };
    const restored = keepPictures('locations', before, { ...before, summary: 'Ruins.', portrait: 'data:new' });
    expect(restored).toEqual({ id: 'mill', summary: 'A mill.', portrait: 'data:new' });
  });
});
