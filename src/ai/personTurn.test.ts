import { describe, expect, it } from 'vitest';
import { asHeardBy, cleanPersonLine, creditPersonLines, personLinesCue, personTurnPrompt } from './personTurn';
import { sceneTurnCue } from './prompts';
import { exampleLineFor, firstHeardAt } from './engine';
import type { Turn } from '../types';

const input = {
  card: '### Tam Rook\nRole: ferryman\nKeeps hidden: he lost the mail sack.',
  name: 'Tam Rook',
  playerName: 'Rowan',
  worldTitle: 'Saltmere',
  place: 'The Long Room',
  others: ['Ada Vey'],
  story: ['Rowan: "Long day?"', 'Tam Rook: "Longer than most."'],
  mode: 'speak' as const,
  move: '"Fancy a drink at the Gull?"',
  happens: 'Tam agrees and they head out.'
};

describe('personTurnPrompt', () => {
  it('gives the person their own card, the story, and the player\'s exact words', () => {
    const { system, user } = personTurnPrompt(input);
    expect(system).toContain('You are Tam Rook');
    expect(system).toContain('he lost the mail sack');
    expect(system).toContain('respond the way a person would');
    expect(system).toContain('answered, not said back');
    expect(system).toContain('taken at face value');
    expect(system).not.toContain('ordinary day');
    expect(user).toContain('Rowan: "Fancy a drink at the Gull?"');
    expect(user).toContain('Tam Rook: "Longer than most."');
    expect(user).toContain('Also here: Ada Vey');
    expect(user).toContain('Tam agrees and they head out.');
  });

  it('a stranger is not given the player\'s name and is told they have never met', () => {
    const { system, user } = personTurnPrompt({ ...input, stranger: true, story: ['The door bangs open.'] });
    expect(system).toContain('You have never met the person in front of you');
    expect(user).toContain('The person in front of you: "Fancy a drink at the Gull?"');
    expect(`${system}\n${user}`).not.toContain('Rowan');
  });

  it('asks once: a dodge or a lie settles it too', () => {
    const { system } = personTurnPrompt(input);
    expect(system).toContain('You ask something once');
    expect(system).toContain('a lie settles it');
  });

  it('a stranger is not told to find out about the player', () => {
    expect(personTurnPrompt({ ...input, stranger: true }).system).not.toContain('anything about them');
  });

  it('marks the person\'s own lines as theirs', () => {
    expect(asHeardBy(['Rowan: "Hi."', 'The door opens.\n\nTam Rook: "Longer than most."'], 'Tam Rook'))
      .toEqual(['Rowan: "Hi."', 'The door opens.\n\nYou (Tam Rook): "Longer than most."']);
  });

  it('tells the person what they mean to do, in place of the broad plan', () => {
    const { user } = personTurnPrompt({ ...input, does: 'teases Rowan, then agrees' });
    expect(user).toContain('What you mean to do now: teases Rowan, then agrees');
    expect(user).not.toContain('Tam agrees and they head out.');
  });

  it('gives the person the story so far first', () => {
    const { user } = personTurnPrompt({ ...input, brief: 'The world:\nFog and debts.' });
    expect(user.indexOf('Fog and debts.')).toBeLessThan(user.indexOf('Where:'));
  });

  it('says what Continue and a direction are', () => {
    expect(personTurnPrompt({ ...input, mode: 'continue', move: '' }).user).toContain('the moment carries on');
    expect(personTurnPrompt({ ...input, mode: 'steer', move: 'A storm hits.' }).user).toContain('This just happened: A storm hits.');
  });
});

describe('firstHeardAt', () => {
  const t = (id: string, text: string, extra: Partial<Turn> = {}): Turn =>
    ({ id, episodeId: 'e', worldId: 'w', role: 'narrator', mode: null, text, createdAt: 0, ...extra });
  const before = [t('1', 'Rowan lays the forged page down.'), t('2', '"Not here," Ada says.')];

  it('a newcomer hears from where they come into the story', () => {
    const turns = [...before, t('3', 'The door bangs open. Nell Tarrant comes in from the rain.'), t('4', 'Ada turns.')];
    expect(firstHeardAt(turns, { id: 'n', name: 'Nell Tarrant' })).toBe(2);
  });
  it('someone not named yet has only just come in', () => {
    expect(firstHeardAt([...before, t('3', 'A stranger comes in.')], { id: 'n', name: 'Nell Tarrant' })).toBe(2);
  });
  it('their own line counts, whatever it says', () => {
    expect(firstHeardAt([t('1', 'x'), t('2', '"Evening."', { role: 'character', characterId: 'n' })], { id: 'n', name: 'Nell' })).toBe(1);
  });
});

describe('cleanPersonLine', () => {
  it('drops a name label and keeps the words', () => {
    expect(cleanPersonLine('Tam Rook: *grins* "Two ales."', 'Tam Rook')).toBe('*grins* "Two ales."');
    expect(cleanPersonLine('@Tam "Aye."', 'Tam Rook')).toBe('"Aye."');
    expect(cleanPersonLine('**Tam:** "Aye."', 'Tam Rook')).toBe('"Aye."');
  });

  it('drops planning text the model wrote after the line', () => {
    expect(cleanPersonLine('"Go to bed, mijo." **Turn size:** short moment, no new event.', 'Rosa Navarro')).toBe('"Go to bed, mijo."');
  });

  it('puts unquoted speech in quotes and keeps one action', () => {
    expect(cleanPersonLine('*slides a mug over* Bit rough, that one. *grunts*', 'Tam Rook')).toBe('*slides a mug over* "Bit rough, that one."');
    expect(cleanPersonLine('*nods*', 'Tam Rook')).toBe('*nods*');
  });

  it('takes speech out of asterisks, keeping a real action', () => {
    expect(cleanPersonLine("*Aye, I was there.* *glances at Ada* *Don't look at me like that.*", 'Brannoc Hale'))
      .toBe('*glances at Ada* "Aye, I was there. Don\'t look at me like that."');
  });

  it('reads holding back as no line', () => {
    expect(cleanPersonLine('(nothing)', 'Tam Rook')).toBe('');
    expect(cleanPersonLine('<think>hmm</think>', 'Tam Rook')).toBe('');
  });
});

describe('creditPersonLines', () => {
  const brannoc = { id: 'b', name: 'Brannoc Hale', kind: 'cast' as const, line: '"The tide\'s pulling, and the ferry is waiting."' };
  it('gives a person back the line the narrator tagged to someone else', () => {
    const beats = [
      { role: 'narrator' as const, text: 'Brannoc shifts.' },
      { role: 'character' as const, text: '"The tide’s pulling, and the ferry is waiting."', speakerId: 'a', name: 'Ada Vey', kind: 'cast' as const }
    ];
    const fixed = creditPersonLines(beats, [brannoc])!;
    expect(fixed[1]).toMatchObject({ speakerId: 'b', name: 'Brannoc Hale' });
    expect(beats[1].speakerId).toBe('a');
  });
  it('changes nothing when the credit is right', () => {
    const beats = [{ role: 'character' as const, text: brannoc.line, speakerId: 'b', name: 'Brannoc Hale', kind: 'cast' as const }];
    expect(creditPersonLines(beats, [brannoc])).toBeNull();
  });
  it('takes a copied line out of someone else\'s beat and keeps their action', () => {
    const beats = [
      { role: 'character' as const, text: brannoc.line, speakerId: 'b', name: 'Brannoc Hale', kind: 'cast' as const },
      { role: 'character' as const, text: '*slides the page into the ledger* "The tide’s pulling, and the ferry is waiting."', speakerId: 'a', name: 'Ada Vey', kind: 'cast' as const }
    ];
    const fixed = creditPersonLines(beats, [brannoc])!;
    expect(fixed).toHaveLength(2);
    expect(fixed[0]).toMatchObject({ speakerId: 'b', text: brannoc.line });
    expect(fixed[1]).toMatchObject({ speakerId: 'a', text: '*slides the page into the ledger*' });
  });
  it('drops a beat that was nothing but the copy', () => {
    const beats = [
      { role: 'character' as const, text: brannoc.line, speakerId: 'b', name: 'Brannoc Hale', kind: 'cast' as const },
      { role: 'character' as const, text: brannoc.line, speakerId: 'a', name: 'Ada Vey', kind: 'cast' as const }
    ];
    expect(creditPersonLines(beats, [brannoc])).toEqual([beats[0]]);
  });
});

describe('personLinesCue', () => {
  it('hands the narrator the lines to keep word for word', () => {
    const cue = personLinesCue([{ name: 'Tam Rook', line: '"Two ales."' }]);
    expect(cue).toContain('Tam Rook: "Two ales."');
    expect(cue).toContain('word for word');
    expect(personLinesCue([])).toBe('');
  });

  it('takes the place of the generic answer line in the scene cue', () => {
    const cue = sceneTurnCue({
      mode: 'speak', playerText: '"Drink?"', length: 'scene', speakers: [{ name: 'Tam Rook' }],
      personLines: personLinesCue([{ name: 'Tam Rook', line: '"Two ales."' }])
    });
    expect(cue).toContain('Tam Rook: "Two ales."');
    expect(cue).not.toContain('answers the player out loud');
  });
});

describe('exampleLineFor', () => {
  it('offers a statement before a question, since the card line sets the rhythm', () => {
    expect(exampleLineFor(['Who signed for it?', 'Ink dries. Excuses don\'t.'])).toBe('Ink dries. Excuses don\'t.');
    expect(exampleLineFor(['  ', 'Who signed for it?'])).toBe('Who signed for it?');
    expect(exampleLineFor([])).toBeUndefined();
  });
});
