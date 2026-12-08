import { describe, expect, it } from 'vitest';
import { cleanPersonLine, creditPersonLines, personLinesCue, personTurnPrompt } from './personTurn';
import { sceneTurnCue } from './prompts';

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
    expect(system).toContain('take it and get on with things');
    expect(system).toContain('ordinary day');
    expect(user).toContain('Rowan: "Fancy a drink at the Gull?"');
    expect(user).toContain('Tam Rook: "Longer than most."');
    expect(user).toContain('Also here: Ada Vey');
    expect(user).toContain('Tam agrees and they head out.');
  });

  it('says what Continue and a direction are', () => {
    expect(personTurnPrompt({ ...input, mode: 'continue', move: '' }).user).toContain('the moment carries on');
    expect(personTurnPrompt({ ...input, mode: 'steer', move: 'A storm hits.' }).user).toContain('This just happened: A storm hits.');
  });
});

describe('cleanPersonLine', () => {
  it('drops a name label and keeps the words', () => {
    expect(cleanPersonLine('Tam Rook: *grins* "Two ales."', 'Tam Rook')).toBe('*grins* "Two ales."');
    expect(cleanPersonLine('@Tam "Aye."', 'Tam Rook')).toBe('"Aye."');
    expect(cleanPersonLine('**Tam:** "Aye."', 'Tam Rook')).toBe('"Aye."');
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
