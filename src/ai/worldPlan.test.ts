import { describe, expect, it } from 'vitest';
import { notesPeopleLeftOut } from './engine';

const plan = (names: string[]) => ({ characters: names.map((name) => ({ name, role: '', age: '', description: '', line: '', want: '', fromAuthor: '', place: '' })) });

describe('notesPeopleLeftOut', () => {
  it('lists the people the notes describe that neither the plan nor the world has', () => {
    const left = notesPeopleLeftOut(['Rosa Navarro', 'Dev Okafor', 'Deputy Wade Hollis', 'Mother Sallow'], plan(['Dev Okafor', 'Wade Hollis']), ['Sallow']);
    expect(left).toEqual(['Rosa Navarro']);
  });

  it('counts somebody who is only around as there', () => {
    expect(notesPeopleLeftOut(['Rosa Navarro', 'Dev Okafor'], { ...plan(['Dev Okafor']), around: ['Rosa Navarro: his mother'] }, [])).toEqual([]);
  });

  it('matches a person by any of their names, and ignores a title alone', () => {
    expect(notesPeopleLeftOut(['Mr. Ueda'], plan(['Hiroshi Ueda']), [])).toEqual([]);
    expect(notesPeopleLeftOut(['the Deputy'], plan([]), [])).toEqual([]);
  });
});
