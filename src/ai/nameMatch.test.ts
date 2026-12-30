import { describe, expect, it } from 'vitest';
import { findPerson, givenName } from './nameMatch';

const people = [
  { id: 'a', name: 'Ada Vey', aliases: ['the Registrar'] },
  { id: 'b', name: 'Ben Hale' },
  { id: 'c', name: 'Ben Ostrow' }
];

describe('givenName', () => {
  it('is the first name, or the name after a title others have too', () => {
    expect(['Ada Vey', 'Madam Rosmerta', 'Prof. Neville Longbottom', 'Old Tom', 'Duke Callahan', 'The Grey Lady', 'Mother', 'maisie bell'].map(givenName))
      .toEqual(['Ada', 'Rosmerta', 'Neville', 'Tom', 'Duke', 'The Grey Lady', 'Mother', 'maisie']);
  });
});

describe('findPerson', () => {
  it('matches a full name, an alias, or a first name only one person has', () => {
    expect(findPerson(people, ' ada vey ')?.id).toBe('a');
    expect(findPerson(people, 'The Registrar')?.id).toBe('a');
    expect(findPerson(people, 'Ada')?.id).toBe('a');
  });

  it('does not guess between two people who share a first name', () => {
    expect(findPerson(people, 'Ben')).toBeUndefined();
    expect(findPerson(people, 'Ben Ostrow')?.id).toBe('c');
  });

  it('finds nobody for an empty or unknown name', () => {
    expect(findPerson(people, '')).toBeUndefined();
    expect(findPerson(people, undefined)).toBeUndefined();
    expect(findPerson(people, 'Corin')).toBeUndefined();
  });
});
