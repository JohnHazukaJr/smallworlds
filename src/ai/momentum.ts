/**
 * When the story should move. A roleplay that pushes a twist every turn tramples the
 * player; one that only ever reacts goes nowhere. This reads the recent scene and
 * says which this turn needs:
 *  - hold: the player marked this as just a moment. Answer them; nothing new.
 *  - follow: the usual. Answer, then go where the moment naturally leads. When the player is
 *    steering, carry out what they set in motion all the way (they go somewhere: they arrive).
 *  - push: the scene is idling. Answer, then one grounded development.
 */

import { parseDeliveryTone } from './deliveryTone';
import { asksIn } from './echo';
import type { ActionWeight, StoryStance } from '../types';

export type Momentum = 'hold' | 'follow' | 'push';

export interface MomentumRead {
  level: Momentum;
  /** Why, in a few words, for the cue and for anyone debugging a turn. */
  why: string;
  /** On an ordinary turn of chat, now and then: someone here acts on something of their own (see initiativeDue). */
  initiative?: true;
}

/** Words that only go along: agreeing, waiting, small gestures. */
const GOING_ALONG = new Set(
  ('ok okay k sure yes yeah yep yup aye no nope nah fine alright right hm hmm mm mhm uh huh oh ah ' +
    'i me we see go on continue and then so well still keep carry nod shrug smile sigh wait listen ' +
    'follow watch sit stand lean stay quiet quietly silent silently silence nothing say said just ' +
    'slowly softly back along them him her you it lead way after the a an too also thanks thank good great cool')
    .split(' ')
);

/** The player handing the story back: "what now?", "where should we go?" */
const ASKS_FOR_DIRECTION =
  /\b(?:what|so) (?:now|next)\b|\bnow what\b|\bthen what\b|\bwhat(?:'s| is) next\b|\bwhat happens (?:now|next)\b|\bwhat (?:do|should|shall|can) (?:we|i) do\b|\bwhere (?:do|should|shall|can) (?:we|i) go\b|\bwhat do you (?:want|suggest|think we should)\b/;

function lineWords(line: string): string[] {
  const { body } = parseDeliveryTone(line.trim());
  return body
    .replace(/[‘’]/g, "'")
    .toLowerCase()
    .replace(/[^a-z' ]+/g, ' ')
    .split(' ')
    .filter(Boolean);
}

function base(word: string): string {
  return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
}

/** A move that adds nothing of its own: "ok", "*nods*", "I wait.", or nothing at all. */
export function goesAlong(line: string): boolean {
  const w = lineWords(line);
  if (w.length === 0) return true;
  return w.length <= 6 && w.every((word) => GOING_ALONG.has(base(word)));
}

export function asksForDirection(line: string): boolean {
  return ASKS_FOR_DIRECTION.test(lineWords(line).join(' '));
}

/** A move that steers: a real question, or enough said or done to carry the moment. */
export function leads(line: string): boolean {
  if (goesAlong(line) || asksForDirection(line)) return false;
  return /\?/.test(line) || lineWords(line).length >= 10;
}

/** Words said and nothing done: chat ("Long day in the orchard."), not an action or a question. */
export function onlyTalk(line: string): boolean {
  const { body } = parseDeliveryTone(line.trim());
  if (!/["“”]/.test(body) || /\?/.test(body)) return false;
  return !/[\p{L}\p{N}]/u.test(body.replace(/["“][^"”“]*["”]/g, ' '));
}

/**
 * While the player is only chatting, now and then someone here acts on something of their own:
 * their news, what they want, a thread they carry. Seldom (every few lines more than the story's
 * quiet spell), never on a question, and never when the player is doing something themselves.
 */
export function initiativeDue(playerLines: string[], pacing: number, stance: StoryStance): boolean {
  const now = playerLines.at(-1) ?? '';
  const every = quietLimit(pacing, stance) + 2;
  return playerLines.length > 0 && playerLines.length % every === 0 && onlyTalk(now);
}

/** A reply that ends by putting a question or a demand to the player. */
function endsOnAsk(reply: string): boolean {
  const quotes = [...reply.matchAll(/["“]([^"”“]{2,})["”]/g)].map((m) => m[1]);
  const last = quotes.at(-1);
  if (!last) return false;
  // Narration after the last quote ("She waits.") does not change who holds the question.
  const lastSentence = last.trim().match(/[^.!?…]+[.!?…]*$/)?.[0] ?? '';
  return asksIn(`"${lastSentence}"`).length > 0;
}

/** How many quiet exchanges this story tolerates before it should move on its own. */
export function quietLimit(pacing: number, stance: StoryStance): number {
  const byPace = pacing < 34 ? 6 : pacing < 67 ? 4 : 3;
  return stance === 'longform' ? byPace : byPace + 1;
}

export function readMomentum(input: {
  /** The player's moves in this chapter, oldest first, this move last. */
  playerLines: string[];
  /** What came back after each earlier move, oldest first. */
  replies: string[];
  /** Player moves since the story last filed something new; undefined when nothing has been filed yet. */
  quietExchanges?: number;
  pacing: number;
  stance: StoryStance;
  weight?: ActionWeight;
}): MomentumRead {
  const now = input.playerLines.at(-1) ?? '';
  if (input.weight === 'moment') return { level: 'hold', why: 'the player marked this as just a moment' };
  if (asksForDirection(now)) return { level: 'push', why: 'the player is asking what happens next' };
  const limit = quietLimit(input.pacing, input.stance);
  if (leads(now)) {
    // A scene stuck for twice as long as this story tolerates moves on even while the player
    // steers, unless they just asked something: a question is answered first.
    const stuck = input.quietExchanges !== undefined && input.quietExchanges >= limit * 2 && !/\?\s*$/.test(now.trim());
    return stuck
      ? { level: 'push', why: `nothing new has happened in ${input.quietExchanges} exchanges` }
      : { level: 'follow', why: 'the player is steering' };
  }

  let along = 0;
  for (let i = input.playerLines.length - 1; i >= 0 && goesAlong(input.playerLines[i]); i--) along++;
  if (along >= 2) return { level: 'push', why: 'the player has been going along for a few turns' };

  const lastTwo = input.replies.slice(-2);
  if (lastTwo.length === 2 && lastTwo.every(endsOnAsk)) {
    return { level: 'push', why: 'the people here keep putting questions to the player instead of acting' };
  }

  if (input.quietExchanges !== undefined && input.quietExchanges >= limit) {
    return { level: 'push', why: `nothing new has happened in ${input.quietExchanges} exchanges` };
  }
  return { level: 'follow', why: along === 1 ? 'the player handed over the floor' : 'ordinary turn' };
}

/** The instruction this read becomes, placed after the answer instruction. */
export function momentumCue(read: MomentumRead): string {
  switch (read.level) {
    case 'hold':
      return 'This is just a moment. Answer what they said or did fully, in character, and let it breathe. ' +
        'Do not add a new arrival, twist, or development of your own, and do not move the scene.';
    case 'push':
      return `The scene is idling: ${read.why}. After answering, move the story on with one clear development ` +
        'that grows out of what is already here: someone acts on what they want, an open thread comes due, ' +
        'a consequence of earlier events lands, or someone proposes what to do next. Not a random crisis. ' +
        'If this scene has run its course, close it and cut to where things pick up next: another place, or later. ' +
        'Then stop and leave the player room to react.';
    default:
      return read.why === 'the player is steering'
        ? 'The player is steering. Carry out what they set in motion all the way and show how it lands: ' +
          'if they go somewhere, they arrive and the scene is there now; if they start something, it happens. ' +
          'Do not add a twist or arrival of your own.'
        : read.why === 'the player handed over the floor'
          ? 'The player has handed over the floor. Carry on: the people here pick up what they want, say what they think, or take the next natural step.'
          : 'Then let things go only where this moment naturally leads: a next step, a small reveal, someone acting on what they want. Nothing forced.';
  }
}

interface MomentumTurn {
  role: string;
  text: string;
  createdAt: number;
}

/**
 * The player's moves and the replies to them, from a chapter's turns. The last
 * player move is this one; its reply is not written yet.
 */
export function exchangesOf(turns: MomentumTurn[]): { playerLines: string[]; replies: string[] } {
  const playerLines: string[] = [];
  const replies: string[] = [];
  let open: string[] | null = null;
  for (const t of turns) {
    if (t.role === 'user') {
      if (open) replies.push(open.join('\n'));
      open = [];
      playerLines.push(t.text);
    } else if (open && (t.role === 'narrator' || t.role === 'character')) {
      open.push(t.text);
    }
  }
  return { playerLines, replies };
}

/**
 * The player's lines for the pace read, counting the move being answered once: a new line
 * is not in the transcript yet, but a rewrite of an earlier reply already has it there.
 */
export function playerLinesForPace(turns: MomentumTurn[], move: string, moveIsFiled: boolean): string[] {
  const { playerLines } = exchangesOf(turns);
  return moveIsFiled || !move.trim() ? playerLines : [...playerLines, move];
}

/**
 * Player moves since the story last filed a new fact or thread, counting this one.
 * Undefined until a filing pass has run this chapter, so a fresh chapter does not read as stalled.
 */
export function quietExchangesOf(
  turns: MomentumTurn[],
  lastFiledAt: number | undefined,
  filingHasRun: boolean
): number | undefined {
  if (!filingHasRun) return undefined;
  const since = lastFiledAt ?? turns[0]?.createdAt ?? 0;
  return turns.filter((t) => t.role === 'user' && t.createdAt > since).length;
}

/** Scene replies written since the player's last move, the reply to that move included. */
export function repliesSinceMove(turns: MomentumTurn[]): number {
  let n = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    if (turns[i].role === 'user') return n;
    if (turns[i].role === 'narrator') n++;
  }
  // No move yet: the chapter's opening stands where the reply to a move would.
  return n;
}

interface IdleInput {
  playerLines: string[];
  /** Every reply in the chapter so far, oldest first. */
  replies: string[];
  quietExchanges?: number;
  pacing: number;
  stance: StoryStance;
}

/** Why the scene reads as idle, or null when it does not. */
function idleReason(input: IdleInput): string | null {
  let along = 0;
  for (let i = input.playerLines.length - 1; i >= 0 && goesAlong(input.playerLines[i]); i--) along++;
  const last = input.playerLines.at(-1) ?? '';
  if (last && asksForDirection(last)) return 'the player asked what happens next';
  if (along >= 2) return 'the player has been going along for a few turns';
  const lastTwo = input.replies.slice(-2);
  if (lastTwo.length === 2 && lastTwo.every(endsOnAsk)) {
    return 'the people here keep putting questions to the player instead of acting';
  }
  if (input.quietExchanges !== undefined && input.quietExchanges >= quietLimit(input.pacing, input.stance)) {
    return `nothing new has happened in ${input.quietExchanges} exchanges`;
  }
  return null;
}

/**
 * Continue: the player wants to see what happens. The first press carries the scene on;
 * a second in a row moves the story, the next lets that land, and so on, so pressing
 * Continue never stalls and never stacks twist on twist. An idle scene moves on the first press.
 */
export function readContinue(input: IdleInput & { pressedInRow: number; weight?: ActionWeight }): MomentumRead {
  if (input.weight === 'moment') return { level: 'hold', why: 'the player marked this as just a moment' };
  const n = Math.max(1, input.pressedInRow);
  if (n >= 2) {
    return n % 2 === 0
      ? { level: 'push', why: 'the player keeps pressing Continue' }
      : { level: 'follow', why: 'a development just happened' };
  }
  const idle = idleReason(input);
  return idle ? { level: 'push', why: idle } : { level: 'follow', why: 'the player wants to see what happens' };
}

export function continueCue(read: MomentumRead): string {
  const close = 'Do not recap. Do not write the player\'s words or choices. End where the player can step in.';
  switch (read.level) {
    case 'hold':
      return `No new move from the player. Let the moment run on a little: small reactions, what people do with their hands, a line or two. No new development. ${close}`;
    case 'push':
      return `No new move from the player, and the scene is idling: ${read.why}. Continue from the last beat and move the story on ` +
        'with one clear development that grows out of what is already here: someone acts on what they want, an open thread comes due, ' +
        `a consequence lands, or someone proposes what to do next. Not a random crisis. ${close}`;
    default:
      return read.why === 'a development just happened'
        ? `No new move from the player. Let what just happened land: how the people here take it, what it costs, the next natural step. Do not add another twist. ${close}`
        : `No new move from the player: they want to see what happens. Continue from the last beat. The people here carry on with what they want, say what they think, or take the next natural step. Do not jump ahead or add a twist. ${close}`;
  }
}

/**
 * Let time pass always moves the world. How far depends on the scene: a short while
 * and a modest move while the player has been steering; later that day, with something
 * coming due, when the scene was idling or an event is due.
 */
export function timePassScale(input: IdleInput & { pressedInRow: number; dueSoon: boolean }): 'short' | 'long' {
  if (input.dueSoon || input.pressedInRow >= 2) return 'long';
  return idleReason(input) ? 'long' : 'short';
}
