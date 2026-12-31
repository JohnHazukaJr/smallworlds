import type { Turn } from '../types';
import { contentWords, isAsk, sentenceSpans, sentencesOf } from './echo';

/**
 * Questions a person has already put to someone. A question is asked once: whatever comes
 * back (an answer, a dodge, a joke, a lie) settles it. These helpers tell when a new
 * question is that same one again, or only the player's own words said back, and take a
 * person's looping questions out of their line before it reaches the page.
 */

/** Words that start or pad a question without saying what it is about. */
const FILLER = new Set(['wait', 'actually', 'really', 'okay', 'hold', 'seriously', 'well', 'right', 'gonna', 'yeah', 'honestly', 'literally', 'mean', 'hon', 'honey', 'dude', 'bro', 'mijo', 'sweetie', 'buddy', 'babe']);

const topic = (s: string) => contentWords(s).filter((w) => !FILLER.has(w));

const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Whether two questions ask the same thing: most of the shorter one's topic words are in the other. */
export function sameAsk(a: string, b: string): boolean {
  const A = new Set(topic(a));
  const B = new Set(topic(b));
  if (A.size === 0 || B.size === 0) return flat(a) === flat(b);
  let shared = 0;
  for (const w of A) if (B.has(w)) shared++;
  const small = Math.min(A.size, B.size);
  return shared >= Math.min(2, small) && shared / small >= 0.5;
}

/** "Where's the pizza?" asks for something. "What, pizza?" does not. */
const WANTS_TO_KNOW = /^\W*(?:(?:so|and|but|well|okay|ok|wait)\b\W*)*(who|what|where|when|why|how|which|whose)\b(?!\s*[,?!])/i;

/**
 * Whether a question is mostly the player's own words handed back ("Hollin, are we?"). One that
 * asks who, where or why about what they said is a question of its own, unless they asked it first.
 */
export function echoesPlayer(ask: string, playerLine: string): boolean {
  const q = topic(ask);
  if (q.length === 0 || !playerLine.trim()) return false;
  const wants = WANTS_TO_KNOW.exec(ask)?.[1];
  if (wants && !new RegExp(`\\b${wants}\\b`, 'i').test(playerLine)) return false;
  const said = new Set(contentWords(playerLine));
  return q.filter((w) => said.has(w)).length / q.length >= 0.6;
}

/** Each line this person spoke in these turns, oldest first, with the turn it is in. */
export function linesBy(turns: Turn[], personId: string): Array<{ at: number; text: string }> {
  const out: Array<{ at: number; text: string }> = [];
  turns.forEach((t, at) => {
    if (t.beats?.length) {
      for (const b of t.beats) if (b.role === 'character' && b.speakerId === personId && b.text.trim()) out.push({ at, text: b.text });
    } else if (t.role === 'character' && (t.characterId === personId || t.guestId === personId) && t.text.trim()) {
      out.push({ at, text: t.text });
    }
  });
  return out;
}

/** What this person has asked that the player has since had a turn to answer, dodge, or let go. */
export function settledAsks(turns: Turn[], personId: string): string[] {
  const lastMove = turns.map((t) => t.role).lastIndexOf('user');
  if (lastMove < 0) return [];
  return linesBy(turns, personId)
    .filter((l) => l.at < lastMove)
    .flatMap((l) => sentencesOf(l.text).filter(isAsk));
}

/** Whether this person's last line ended by asking something. */
export function endedAsking(turns: Turn[], personId: string): boolean {
  const lines = linesBy(turns, personId);
  const last = lines[lines.length - 1];
  if (!last) return false;
  const said = sentencesOf(last.text);
  return said.length > 0 && isAsk(said[said.length - 1]);
}

/** Whether a sentence is the player's own line copied out, nearly word for word. */
export function parrots(sentence: string, playerLine: string): boolean {
  const words = (s: string) => s.toLowerCase().match(/[a-z0-9']+/g) ?? [];
  const said = words(sentence);
  if (said.length < 5) return false;
  const theirs = new Set(words(playerLine));
  return said.filter((w) => theirs.has(w)).length / said.length >= 0.9;
}

const QUOTE = /(["“])([^"”“]*)(["”])/g;

/** A quote the prose goes on from ("Does she know?" he asks): cutting into it would leave a loose end. */
const RUNS_ON = /^\s*(?:\p{Ll}|,)/u;

/**
 * The line with its looping questions taken out: any question this person already asked
 * and the player has had their say on, any question that only hands the player's words
 * back ("Three videos and a prayer?"), and, when their last line also ended on a question,
 * a closing question after something they actually said. A line that is only a fresh question
 * is left alone. Only those sentences go: every other character stays as it was written.
 */
export function trimAsking(line: string, opts: { settled: string[]; askedLastTime: boolean; playerSaid?: string }): string {
  const quotes = [...line.matchAll(QUOTE)]
    .map((m) => ({ at: m.index ?? 0, whole: m[0], open: m[1], body: m[2], close: m[3] }))
    .filter((q) => !RUNS_ON.test(line.slice(q.at + q.whole.length)));
  const looping = (s: string) =>
    isAsk(s) && (opts.settled.some((a) => sameAsk(a, s)) || (!!opts.playerSaid && echoesPlayer(s, opts.playerSaid)));
  const said = quotes.map((q) => sentenceSpans(q.body).map((span) => {
    const text = q.body.slice(span.start, span.end);
    const plain = text.replace(/\*/g, '').trim();
    return { text, ask: isAsk(plain), cut: looping(plain) || (!!opts.playerSaid && parrots(plain, opts.playerSaid)) };
  }));
  if (opts.askedLastTime && said.flat().some((s) => !s.cut && !s.ask)) {
    for (let i = said.length - 1; i >= 0; i--) {
      const left = said[i].filter((s) => !s.cut);
      while (left.length > 0 && left[left.length - 1].ask) left.pop()!.cut = true;
      if (left.length > 0) break;
    }
  }
  let out = line;
  // From the end, so the places before a cut stay where they are.
  for (let i = quotes.length - 1; i >= 0; i--) {
    if (!said[i].some((s) => s.cut)) continue;
    const { at, whole, open, close } = quotes[i];
    let body = said[i].filter((s) => !s.cut).map((s) => s.text).join('').trim();
    // A stress that opened in what was cut has nothing to close it.
    if ((body.match(/\*/g)?.length ?? 0) % 2 === 1) body = body.replace(/\*/g, '');
    const before = out.slice(0, at);
    const after = out.slice(at + whole.length);
    if (body) out = `${before}${open}${body}${close}${after}`;
    // "She leans in and asks," needs what she asks.
    else if (!/[,:]\s*$/.test(before)) out = `${before.trimEnd()}${/\n\s*$/.test(before) || /^\s*\n/.test(after) ? '\n\n' : ' '}${after.trimStart()}`.trim();
  }
  // Nothing left to say or do: keep the line as written rather than leave them mute.
  return out.replace(/\*/g, '').trim() ? out : line;
}

/**
 * Whether a goal is only an answer to get out of the player ("Get Eli to admit how he moved
 * so fast", "Find out what Eli is hiding"). Those are not a person's own aims: once the player
 * has had their say, keeping one alive makes the person circle the same thing every turn.
 */
export function pressesPlayer(goal: string, playerNames: string[]): boolean {
  const names = [...new Set(playerNames.map((n) => n.trim()).filter((n) => n.length >= 2))]
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const who = `(?:${[...names, 'the player'].join('|')})`;
  const press = new RegExp(
    `\\b(?:get|make|push|press|convince|pressure|force|coax|nudge)\\s+${who}(?:'s)?\\s+(?:to\\s+)?` +
    `(?:admit|confess|explain|tell|talk|say|open up|come clean|own up|spill|answer|fess)`, 'i');
  const learn = new RegExp(`\\b(?:find out|figure out|work out|uncover|get to the bottom of)\\b.*\\b${who}\\b`, 'i');
  const hiding = new RegExp(`\\b${who}\\b.*\\b(?:hiding|hides|lied|lying)\\b|\\b(?:hiding|hides|lied|lying)\\b.*\\b${who}\\b`, 'i');
  return press.test(goal) || learn.test(goal) || hiding.test(goal);
}
