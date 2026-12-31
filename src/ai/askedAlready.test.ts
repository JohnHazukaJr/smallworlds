import { describe, expect, it } from 'vitest';
import { echoesPlayer, endedAsking, parrots, pressesPlayer, sameAsk, settledAsks, trimAsking } from './askedAlready';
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

  it('passes a question that wants to know something about what they said', () => {
    expect(echoesPlayer('Where\'s the pizza?', 'I brought pizza.')).toBe(false);
    expect(echoesPlayer('So why Friday?', 'I\'m going on Friday.')).toBe(false);
    expect(echoesPlayer('What, Friday?', 'I\'m going on Friday.')).toBe(true);
    expect(echoesPlayer('Where\'s the pizza?', 'Where is the pizza?')).toBe(true);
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

describe('trimAsking leaves the rest as it was written', () => {
  const none = { settled: [], askedLastTime: true, playerSaid: 'What do I bring?' };
  const settled = { ...none, settled: ['Did you bring the book?'] };

  it('changes nothing when nothing is cut', () => {
    for (const line of [
      '"The first-year text is *The Standard Book of Spells, Grade 1*. Start there."',
      '"You *lied* to me."',
      '"It is O.W.L. year. Be there at 9.30."',
      '*taps the page* "…Fine.  Then we go."',
      '"First."\n\n*waits*\n\n"Second."',
      '"J. K. Marsh wrote it. All of it!" he says, "every... single... word."'
    ]) expect(trimAsking(line, none)).toBe(line);
  });

  it('takes only the sentence out, stars, stops and breaks kept', () => {
    expect(trimAsking('"You *lied* to me. Did you bring the *book*? It is O.W.L. year. Be there at 9.30."', settled))
      .toBe('"You *lied* to me. It is O.W.L. year. Be there at 9.30."');
    expect(trimAsking('"…No.\n\nNot now. Did you bring the book?" *shuts the door*', settled)).toBe('"…No.\n\nNot now." *shuts the door*');
  });

  it('leaves no star without its pair', () => {
    expect(trimAsking('"Sit. *Listen. Did you bring the book?*"', settled)).toBe('"Sit. Listen."');
  });

  it('leaves a quote the prose runs into or out of', () => {
    expect(trimAsking('"Sit down. Did you bring the book?" he asks, not looking up.', settled)).toBe('"Sit down. Did you bring the book?" he asks, not looking up.');
    expect(trimAsking('*sits* "Fine." He leans in and asks, "Did you bring the book?"', settled)).toBe('*sits* "Fine." He leans in and asks, "Did you bring the book?"');
  });
});

describe('trimAsking with the player\'s words', () => {
  const none = { settled: [], askedLastTime: false };

  it('drops a question that only hands the player\'s words back, and keeps the reaction', () => {
    const said = '"Dev, I finally fixed the truck. Three YouTube videos and a prayer."';
    expect(trimAsking('"Three videos and a prayer, hon? I\'m calling that a miracle." *wipes the counter*', { ...none, playerSaid: said }))
      .toBe('"I\'m calling that a miracle." *wipes the counter*');
  });

  it('drops every echo in the line, not only the first', () => {
    const said = '"I\'m going to the fair Friday. Thinking about braving the Ferris wheel."';
    expect(trimAsking('"Wait, Friday? Hon, you are going to the fair on a Friday? That is a death wish, but I respect the spirit."', { ...none, playerSaid: said }))
      .toBe('"That is a death wish, but I respect the spirit."');
  });

  it('keeps a question of their own, and a line that is only the echo', () => {
    const said = '"I\'m going to the fair Friday."';
    expect(trimAsking('"The one that stops at the top? I would never."', { ...none, playerSaid: said }))
      .toBe('"The one that stops at the top? I would never."');
    expect(trimAsking('"The fair, Friday?"', { ...none, playerSaid: said })).toBe('"The fair, Friday?"');
  });
});

describe('pressesPlayer', () => {
  const eli = ['Eli Navarro', 'Eli'];

  it('catches an answer to get out of the player', () => {
    expect(pressesPlayer('Get Eli to admit how he moved so fast across the orchard.', eli)).toBe(true);
    expect(pressesPlayer('Get Eli to talk about the fence line before it goes in the podcast notes.', eli)).toBe(true);
    expect(pressesPlayer("Get Eli to admit what he's hiding and to guest on the podcast.", eli)).toBe(true);
    expect(pressesPlayer('Figure out what Eli saw at the barn', eli)).toBe(true);
    expect(pressesPlayer('Find out whether Eli is hiding something', eli)).toBe(true);
  });

  it('leaves a person\'s own aims alone, even when they involve the player', () => {
    expect(pressesPlayer('Get Eli to guest on the podcast.', eli)).toBe(false);
    expect(pressesPlayer('Convince Eli to come to the fair Friday', eli)).toBe(false);
    expect(pressesPlayer('Tell Eli the truth about his father', eli)).toBe(false);
    expect(pressesPlayer("Keep Eli's birthday party a secret", eli)).toBe(false);
    expect(pressesPlayer('Get her to talk to the bank before Friday', eli)).toBe(false);
    expect(pressesPlayer('Finish the episode edit', eli)).toBe(false);
  });
});

describe('parrots', () => {
  const said = '"Dev, I finally fixed the truck. Three YouTube videos and a prayer."';

  it('catches the player\'s line copied out, and trimAsking takes it out of the line', () => {
    expect(parrots('Dev, I finally fixed the truck.', said)).toBe(true);
    expect(trimAsking('*sets the bottles down* "Dev, I finally fixed the truck. Three YouTube videos and a prayer. Until it gets you home."', {
      settled: [], askedLastTime: false, playerSaid: said
    })).toBe('*sets the bottles down* "Until it gets you home."');
  });

  it('leaves a reaction that only reuses a word or two', () => {
    expect(parrots('So you finally fixed the truck.', said)).toBe(false);
    expect(parrots('A prayer, sure.', said)).toBe(false);
  });

  it('hears an echo through a term of address', () => {
    expect(echoesPlayer('Friday, hon?', '"I\'m going to the fair Friday."')).toBe(true);
  });
});
