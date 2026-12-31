import { describe, expect, it } from 'vitest';
import type { Character } from '../types';
import { withFamilyNames } from './family';

const one = (id: string, over: Partial<Character> = {}) => ({ id, name: id, age: '58', role: '', relationships: [], ...over }) as unknown as Character;
const you = (over: Partial<Character> = {}) => one('Rowan Hale', { isPlayer: true, age: '27', ...over });
const to = (kind: string, targetId = 'Rowan Hale') => ({ relationships: [{ targetId, kind, note: '' }] });
const called = (...cast: Character[]) => Object.fromEntries(withFamilyNames(cast).flatMap((c) => (c.aliases?.length ? [[c.id, c.aliases[0]]] : [])));

describe('what the player calls their family', () => {
  it('is another name for whoever it is, by the tie either way or by the role', () => {
    expect(called(you(), one('Carol', to('mother')))).toEqual({ Carol: 'Mum' });
    expect(called(you(to('Dad', 'Phil')), one('Phil'))).toEqual({ Phil: 'Dad' });
    expect(called(you(), one('Edna', { role: 'Rowan’s grandmother, retired' }), one('Joe', { role: 'your father' }))).toEqual({ Edna: 'Grandma', Joe: 'Dad' });
    expect(withFamilyNames([you(), one('Carol', { ...to('mother'), aliases: ['Caz'] })])[1].aliases).toEqual(['Caz', 'Mum', 'Mom', 'Mam', 'Mummy', 'Mommy']);
  });

  it('is nobody’s when it could be two people, or is not the player’s own', () => {
    expect(called(you(), one('Carol', to('mother')), one('Jean', to('mum')))).toEqual({});
    // Their child says "Mum" to them, a mother-in-law has a name, and Mia's father is Mia's.
    expect(called(you({ age: '44' }), one('Tess', { ...to('mother'), age: '12' }), one('Ann', to('mother-in-law')), one('Bob', { role: 'Mia’s father' }))).toEqual({});
  });
});
