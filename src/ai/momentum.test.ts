import { describe, expect, it } from 'vitest';
import {
  asksForDirection, continueCue, exchangesOf, initiativeDue, momentumCue, onlyTalk, playerLinesForPace, goesAlong, leads, quietExchangesOf, readContinue, readMomentum, repliesSinceMove, timePassScale
} from './momentum';
import { worldMoveCue } from '../worldMove';

const read = (over: Partial<Parameters<typeof readMomentum>[0]>) =>
  readMomentum({ playerLines: [], replies: [], pacing: 50, stance: 'longform', ...over });

describe('reading the player', () => {
  it('knows going along from steering', () => {
    expect(goesAlong('ok')).toBe(true);
    expect(goesAlong('*nods quietly*')).toBe(true);
    expect(goesAlong('I wait.')).toBe(true);
    expect(goesAlong('I draw my knife.')).toBe(false);
    expect(leads('Who killed the ferryman?')).toBe(true);
    expect(leads('I climb the bell tower and look out over the harbour for the smugglers\' lights.')).toBe(true);
    expect(leads('ok')).toBe(false);
  });

  it('hears the player asking where things go', () => {
    expect(asksForDirection('So what now?')).toBe(true);
    expect(asksForDirection('Where should we go?')).toBe(true);
    expect(asksForDirection('What do you think we should do?')).toBe(true);
    expect(asksForDirection('What is that smell?')).toBe(false);
  });
});

describe('readMomentum', () => {
  it('follows a player who is steering, and answers a question first even in a quiet scene', () => {
    const steer = read({ playerLines: ['I climb the bell tower and look out over the harbour for the smugglers\' lights.'] });
    expect(steer).toEqual({ level: 'follow', why: 'the player is steering' });
    expect(momentumCue(steer)).toContain('they arrive');
    expect(read({ playerLines: ['Who killed the ferryman?'], quietExchanges: 9 }).level).toBe('follow');
  });

  it('a long steering line in a scene stuck for twice the limit still moves on', () => {
    const line = 'I keep sorting the ledgers by year and stacking them on the long table by the window.';
    expect(read({ playerLines: [line], quietExchanges: 7 }).level).toBe('follow');
    expect(read({ playerLines: [line], quietExchanges: 8 }).level).toBe('push');
    expect(momentumCue(read({ playerLines: [line], quietExchanges: 8 }))).toContain('cut to where things pick up next');
  });

  it('now and then, while the player only chats, lets someone act on something of their own', () => {
    const chat = '"Dev dragged me to the lake after. He talked about his podcast the entire time."';
    expect(onlyTalk(chat)).toBe(true);
    expect(onlyTalk('*sits down* "Long day."')).toBe(false);
    expect(onlyTalk('"Do people still talk about the fire?"')).toBe(false);
    const lines = (n: number, last = chat) => [...Array(n - 1).fill('"Hi."'), last];
    // Default pacing, longform: every sixth line.
    expect(initiativeDue(lines(5), 50, 'longform')).toBe(false);
    expect(initiativeDue(lines(6), 50, 'longform')).toBe(true);
    expect(initiativeDue(lines(12), 50, 'longform')).toBe(true);
    expect(initiativeDue(lines(6, 'I grab a plate and sit down.'), 50, 'longform')).toBe(false);
    expect(initiativeDue(lines(6, '"Peach?"'), 50, 'longform')).toBe(false);
  });

  it('holds on a turn marked as just a moment', () => {
    expect(read({ playerLines: ['ok'], weight: 'moment', quietExchanges: 9 }).level).toBe('hold');
  });

  it('carries on after a single nod', () => {
    const r = read({ playerLines: ['I tell her about the letter and the seal on it, every word.', '*nods*'] });
    expect(r.level).toBe('follow');
  });

  it('moves on when the player keeps going along', () => {
    expect(read({ playerLines: ['ok', '*nods*'] }).level).toBe('push');
  });

  it('moves on when the player asks what next', () => {
    expect(read({ playerLines: ['Alright. What now?'] }).level).toBe('push');
  });

  it('moves on when the people here keep asking instead of acting', () => {
    const replies = ['"Where were you last night?" He waits.', '"And who saw you there?"'];
    expect(read({ playerLines: ['a', 'b', 'At the docks.'], replies }).level).toBe('push');
  });

  it('moves on after a long quiet stretch, sooner on a fast story', () => {
    expect(read({ playerLines: ['I look around the room.'], quietExchanges: 3, pacing: 20 }).level).toBe('follow');
    expect(read({ playerLines: ['I look around the room.'], quietExchanges: 3, pacing: 90 }).level).toBe('push');
    expect(read({ playerLines: ['I look around the room.'], quietExchanges: 4, pacing: 50, stance: 'wander' }).level).toBe('follow');
  });
});

describe('exchangesOf', () => {
  it('pairs each earlier move with its reply', () => {
    const t = (role: string, text: string, createdAt: number) => ({ role, text, createdAt });
    const turns = [t('narrator', 'Opening.', 1), t('user', 'hi', 2), t('character', '"Hello."', 3), t('user', 'ok', 4)];
    expect(exchangesOf(turns)).toEqual({ playerLines: ['hi', 'ok'], replies: ['"Hello."'] });
    expect(quietExchangesOf(turns, 3, true)).toBe(1);
    expect(quietExchangesOf(turns, undefined, true)).toBe(2);
    expect(quietExchangesOf(turns, 3, false)).toBeUndefined();
  });
});

describe('Continue', () => {
  const scene = { playerLines: ['I tell her everything I know about the seal and the man who carried it.'], replies: [], pacing: 50, stance: 'longform' as const };

  it('carries on at first, then moves, then lets it land', () => {
    expect(readContinue({ ...scene, pressedInRow: 1 }).level).toBe('follow');
    expect(readContinue({ ...scene, pressedInRow: 2 }).level).toBe('push');
    const landing = readContinue({ ...scene, pressedInRow: 3 });
    expect(landing.level).toBe('follow');
    expect(continueCue(landing)).toMatch(/land/);
    expect(readContinue({ ...scene, pressedInRow: 4 }).level).toBe('push');
  });

  it('moves on the first press when the scene is already idle', () => {
    expect(readContinue({ ...scene, playerLines: ['ok', 'sure'], pressedInRow: 1 }).level).toBe('push');
    expect(readContinue({ ...scene, quietExchanges: 5, pressedInRow: 1 }).level).toBe('push');
  });

  it('stays small on a turn marked as just a moment', () => {
    expect(readContinue({ ...scene, pressedInRow: 2, weight: 'moment' }).level).toBe('hold');
  });

  it('counts presses since the player last moved', () => {
    const t = (role: string) => ({ role, text: '', createdAt: 0 });
    expect(repliesSinceMove([t('narrator')])).toBe(1);
    expect(repliesSinceMove([t('narrator'), t('user'), t('narrator')])).toBe(1);
    expect(repliesSinceMove([t('narrator'), t('user'), t('narrator'), t('narrator'), t('narrator')])).toBe(3);
  });
});

describe('Let time pass', () => {
  const scene = { playerLines: ['I tell her everything I know about the seal and the man who carried it.'], replies: [], pacing: 50, stance: 'longform' as const };

  it('is short while the player is steering', () => {
    expect(timePassScale({ ...scene, pressedInRow: 1, dueSoon: false })).toBe('short');
  });

  it('is long when idle, pressed again, or an event is due', () => {
    expect(timePassScale({ ...scene, playerLines: ['ok', '*nods*'], pressedInRow: 1, dueSoon: false })).toBe('long');
    expect(timePassScale({ ...scene, pressedInRow: 2, dueSoon: false })).toBe('long');
    expect(timePassScale({ ...scene, pressedInRow: 1, dueSoon: true })).toBe('long');
  });

  it('says how far time moves', () => {
    expect(worldMoveCue({ mover: { name: 'Ada' }, scale: 'short' })).toMatch(/few minutes/);
    expect(worldMoveCue({ mover: { name: 'Ada' }, scale: 'long' })).toMatch(/later the same day/);
    expect(worldMoveCue({ mover: null, scale: 'long' })).toMatch(/comes due/);
  });
});

describe('playerLinesForPace', () => {
  const turns = [
    { role: 'user', text: 'hi' },
    { role: 'narrator', text: '"Hello."' },
    { role: 'user', text: 'Who are you?' }
  ] as Parameters<typeof playerLinesForPace>[0];

  it('adds a new line that is not filed yet', () => {
    expect(playerLinesForPace(turns.slice(0, 2), 'Who are you?', false)).toEqual(['hi', 'Who are you?']);
  });

  it('counts a line already in the transcript once (rewrite from here)', () => {
    expect(playerLinesForPace(turns, 'Who are you?', true)).toEqual(['hi', 'Who are you?']);
  });

  it('adds nothing for an empty move', () => {
    expect(playerLinesForPace(turns.slice(0, 2), '  ', false)).toEqual(['hi']);
  });
});
