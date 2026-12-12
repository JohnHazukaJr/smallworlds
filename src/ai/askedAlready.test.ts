import { describe, expect, it } from 'vitest';
import { echoesPlayer, endedAsking, sameAsk, settledAsks, trimAsking } from './askedAlready';
import type { Turn } from '../types';

describe('sameAsk', () => {
  it('matches the same question in other words', () => {
    expect(sameAsk('How did you get to the barn so fast?', 'Seriously, how\'d you get across to the barn that fast?')).toBe(true);
    expect(sameAsk('Where were you?', 'Where were you?')).toBe(true);
  });

  it('keeps different questions apart', () => {
    expect(sameAsk('How did you get to the barn so fast?', 'Can we stop for gas on the way to the lake?')).toBe(false);
    expect(sameAsk('How are you?', 'Are you hungry?')).toBe(false);
    expect(sameAsk('Wait, you\'re actually going?', 'Wait, the co-op? Like, actually close?')).toBe(false);
  });
});

describe('echoesPlayer', () => {
  it('flags a question made of the player\'s words', () => {
    expect(echoesPlayer('From Hollin, are we?', 'I\'m from Hollin, up the coast.')).toBe(true);
  });

  it('passes a real question of their own', () => {
    expect(echoesPlayer('Want me to drive?', 'I\'m from Hollin, up the coast.')).toBe(false);
  });
});

const turn = (id: string, extra: Partial<Turn>): Turn =>
  ({ id, episodeId: 'e', worldId: 'w', role: 'narrator', mode: null, text: '', createdAt: 0, ...extra });
const said = (id: string, text: string): Turn =>
  turn(id, { text: `Dev: ${text}`, beats: [{ role: 'character', text, speakerId: 'dev', kind: 'cast', name: 'Dev' }] });
const player = (id: string, text: string): Turn => turn(id, { role: 'user', mode: 'speak', text });

describe('what a person already asked', () => {
  const turns = [
    said('1', '"Dude. How did you get to the barn so fast?"'),
    player('2', '"I was by the barn the whole time."'),
    said('3', '*shrugs* "Okay. Want to hit the lake later?"'),
    player('4', '"Sure."')
  ];

  it('settles every question the player has had a turn to answer', () => {
    expect(settledAsks(turns, 'dev')).toEqual(['How did you get to the barn so fast?', 'Want to hit the lake later?']);
    expect(settledAsks(turns.slice(0, 3), 'dev')).toEqual(['How did you get to the barn so fast?']);
  });

  it('knows when their last line ended on a question', () => {
    expect(endedAsking(turns, 'dev')).toBe(true);
    expect(endedAsking([said('1', '"Episode twelve is huge."')], 'dev')).toBe(false);
    expect(endedAsking(turns, 'rosa')).toBe(false);
  });
});

describe('trimAsking', () => {
  const settled = ['How did you get to the barn so fast?'];

  it('takes out a question already asked and keeps everything else', () => {
    expect(trimAsking('*grabs the crate* "Fine, fine. But seriously, how\'d you get to the barn that fast?"', { settled, askedLastTime: false }))
      .toBe('*grabs the crate* "Fine, fine."');
  });

  it('breaks a streak: a closing question after something said goes when they asked last time too', () => {
    const line = '"Two months is still two months, mijo." *squeezes his wrist* "Does she know?"';
    expect(trimAsking(line, { settled: [], askedLastTime: true })).toBe('"Two months is still two months, mijo." *squeezes his wrist*');
    expect(trimAsking(line, { settled: [], askedLastTime: false })).toBe(line);
  });

  it('leaves a line that is only a fresh question', () => {
    expect(trimAsking('"Want pie?"', { settled: [], askedLastTime: true })).toBe('"Want pie?"');
  });

  it('keeps the line when taking the question out would leave nothing', () => {
    expect(trimAsking('"How did you get to the barn so fast?"', { settled, askedLastTime: false })).toBe('"How did you get to the barn so fast?"');
  });

  it('keeps a title and its name together', () => {
    expect(trimAsking('"Mr. Albers said so. Did he tell you?"', { settled: [], askedLastTime: true })).toBe('"Mr. Albers said so."');
  });
});
