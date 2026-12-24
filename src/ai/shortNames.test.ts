import { describe, expect, it } from 'vitest';
import { emptyCharacter } from '../worldOps';
import type { Character } from '../types';
import { notesPeopleLeftOut } from './engine';
import { pickOffscreenCast } from './offscreenLife';
import { addressStrength, detectHardAddressee, type SpeakerCandidate } from './roomDynamics';
import { characterFitsPlace, lineBringsCharacter, stageSceneCast } from './sceneFit';
import { mentioned } from './sequel';
import { auditWorld } from './worldCheck';

const person = (name: string, patch: Partial<Character> = {}): Character =>
  ({ ...emptyCharacter('w', { name, ...patch }), id: name });
const brings = (line: string, name: string) => lineBringsCharacter(line, person(name));

describe('a two-letter name summons like any other', () => {
  it.each(['Jo', 'Al', 'Li', 'Joe'])('%s is called in and brought along', (name) => {
    for (const line of [
      `${name}, come over here!`, `"${name}! Over here."`, `*waves* ${name}, sit.`, `Hey ${name}, come in.`,
      `I call ${name} over.`, `I bring ${name} along.`, `I take ${name} to the gate.`, `I head out with ${name}.`
    ]) expect(brings(line, name), line).toBe(true);
  });

  it.each(['Jo', 'Al', 'Li', 'Joe'])('%s only talked about stays out', (name) => {
    for (const line of [
      `What do you make of ${name}?`, `Have you seen ${name}?`, `I was talking about ${name}!`,
      `${name} was late again.`, `I tell Ada that ${name} lied.`, `I took ${name}'s lantern.`,
      `I fight with ${name} over the price.`
    ]) expect(brings(line, name), line).toBe(false);
  });

  it('counts an alias, and initials, but not one letter with a full stop', () => {
    expect(lineBringsCharacter('I call Jo over.', person('Joanna Marsh', { aliases: ['Jo'] }))).toBe(true);
    expect(brings('TJ, come here.', 'TJ')).toBe(true);
    expect(brings('J., come here.', 'J.')).toBe(false);
  });

  it('puts them in the scene, and only when called', () => {
    const player = person('You', { isPlayer: true });
    const cast = (playerText: string) => stageSceneCast({
      castIds: ['You'], characters: [player, person('Jo')], placeName: 'Harbour', inhabitants: '', playerText, placeChanged: false
    }).castIds;
    expect(cast('Jo, come over here!')).toEqual(['You', 'Jo']);
    expect(cast('Have you seen Jo?')).toEqual(['You']);
  });
});

describe('everyday words are not two-letter people', () => {
  it.each([
    ['Al', 'I bring pasta al dente.'], ['Al', 'I take it al fresco.'], ['Al', 'Al dente, please.'], ['Al', 'Please! Al dente.'],
    ['Do', 'Do you know?'], ['Do', 'Hey! Do you know?'], ['Do', 'What should I do?'], ['Do', 'I bring what I do best.'],
    ['An', 'I bring an apple.'], ['An', 'I walk with an old man.'], ['An', 'Look! An apple.'],
    ['So', 'So, what now?'], ['So', 'I take it, and so, we go.'], ['So', '*nods* So, what now?'],
    ['No', 'No, I will not.'], ['Go', 'Go! Now!'],
    ['Li', 'I take Li-Wen along.'], ['Jo', 'I bring Mary-Jo along.'], ['do', 'I ask what to do.']
  ])('%s is not summoned by "%s"', (name, line) => {
    expect(brings(line, name)).toBe(false);
  });

  it('a person with such a name can still be called', () => {
    expect(brings('Do, come over here!', 'Do')).toBe(true);
    expect(brings('An, come over here!', 'An')).toBe(true);
    expect(brings('I call So over.', 'So')).toBe(true);
    expect(brings('I bring An along.', 'An')).toBe(true);
  });

  it('role words keep their minimum', () => {
    expect(lineBringsCharacter('I call the DJ over.', person('Mara', { role: 'DJ' }))).toBe(false);
  });
});

describe('two-letter names elsewhere', () => {
  it('the person spoken to in the room is heard', () => {
    const room: SpeakerCandidate[] = ['Ada', 'Jo', 'Al', 'Li'].map((name) => ({ id: name, name, kind: 'cast' }));
    for (const name of ['Jo', 'Al', 'Li']) {
      expect(addressStrength(`${name}, sit.`, name)).toBe('vocative');
      expect(detectHardAddressee(`Did you see it ${name}?`, room)?.id).toBe(name);
      expect(detectHardAddressee(`I ask ${name} about the ledger.`, room)?.id).toBe(name);
    }
    expect(addressStrength('I always eat also.', 'Al')).toBeNull();
  });

  it('a place that lists them holds them', () => {
    const at = (name: string, inhabitants: string) => characterFitsPlace(person(name), { name: 'Bar', inhabitants });
    expect(at('Jo', 'Jo and Al')).toBe(true);
    expect(at('Al', 'Jo and Al')).toBe(true);
    expect(at('An', 'An innkeeper')).toBe(false);
    expect(at('No', 'No one')).toBe(false);
  });

  it('a chapter that names them counts as naming them', () => {
    const order = (text: string) => pickOffscreenCast([person('Abe'), person('Jo')], [], text).map((c) => c.id);
    expect(order('Everyone asked where Jo had gone.')[0]).toBe('Jo');
    expect(order('A joke, and Major Jory left.')[0]).toBe('Abe');
    expect(mentioned('Jo', 'Everyone asked where Jo had gone.')).toBe(true);
    expect(mentioned('Do', 'Do you know what to do?')).toBe(false);
  });

  it('a sheet that names them is rooted in the world', () => {
    const unrooted = (summary: string) => auditWorld({
      bible: '', premise: '', locations: [], characters: [person('Jo'), person('Mara', { summary })]
    }).some((i) => i.kind === 'unrooted' && i.target === 'character:Mara');
    expect(unrooted('Grew up next door to Jo.')).toBe(false);
    expect(unrooted('Tells jokes for a living.')).toBe(true);
  });

  it('a person in the notes is missed when the plan leaves them out', () => {
    const plan = (names: string[]) => ({ characters: names.map((name) => ({ name })) }) as Parameters<typeof notesPeopleLeftOut>[1];
    expect(notesPeopleLeftOut(['Jo', 'Mr. Li', 'Al'], plan(['Al Marsh']), [])).toEqual(['Jo', 'Mr. Li']);
    expect(notesPeopleLeftOut(['Mr.', 'Dr. Li'], plan(['Li Wen']), [])).toEqual([]);
  });
});
