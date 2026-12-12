/**
 * Rule checks for one eval reply. Pure: no model, no DB. A failed check is a
 * clear bug (wrong speaker, a forbidden phrase); a warning is a likely one that
 * needs a person or the judge to confirm.
 */

import type { EvalLine, EvalScenario } from './scenarios';
import { asksIn, echoOf, opensWithEcho, playerSpokenWords } from '../ai/echo';
import { echoesPlayer, sameAsk } from '../ai/askedAlready';
import { META_LABEL } from '../ai/metaLeak';

export { echoOf };

/** One credited block of the reply, as the reader sees it. */
export interface EvalPiece {
  role: 'narrator' | 'character';
  text: string;
  /** Scenario key of the speaker, 'player' for the player card, or undefined when unknown. */
  who?: string;
  /** Display name, for reports. */
  name?: string;
}

export type CheckStatus = 'pass' | 'fail' | 'warn';

export interface EvalCheck {
  id: string;
  status: CheckStatus;
  detail: string;
}

/** A quoted run of at least two characters. */
const QUOTED = /["“]([^"”“]{2,})["”]/g;
const SAY_VERBS = 'say|says|said|ask|asks|asked|reply|replies|replied|tell|tells|told|answer|answers|answered|whisper|whispers|whispered|murmur|murmurs|murmured|mutter|mutters|muttered';

function quotes(text: string): string[] {
  return [...text.matchAll(QUOTED)].map((m) => m[1].trim());
}

function words(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** Straight apostrophes and quotes, single spaces, lower case. */
export function normalizeForMatch(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function spokeAloud(piece: EvalPiece): boolean {
  return piece.role === 'character' && quotes(piece.text).length > 0;
}

function who(pieces: EvalPiece[]): string {
  const names = [...new Set(pieces.filter((p) => p.role === 'character').map((p) => p.name ?? p.who ?? '?'))];
  return names.length ? names.join(', ') : 'only the narrator';
}

/** Narration that puts words in the player's mouth: `you say "..."` or `"...," Rowan said`. */
export function narratorVoicesPlayer(text: string, playerName: string): boolean {
  const name = playerName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const subject = name ? `(?:you|${name})` : 'you';
  const before = new RegExp(`\\b${subject}\\s+(?:${SAY_VERBS})\\b[^.!?"“]{0,40}["“]`, 'i');
  const after = new RegExp(`["”][,]?\\s+${subject}\\s+(?:${SAY_VERBS})\\b`, 'i');
  return before.test(text) || after.test(text);
}

function wordList(text: string): string[] {
  return normalizeForMatch(text).replace(/[^a-z0-9' ]+/g, ' ').split(' ').filter(Boolean);
}

/** A reply played live before the graded one, with the move that drew it. */
export interface EarlierReply {
  input: string;
  pieces: EvalPiece[];
  /** What the planner decided for the turn: what happens, and each person's part. */
  plan?: string;
  /** Milliseconds writing the reply, then waiting on the memory pass after it. */
  writeMs?: number;
  memoryMs?: number;
}

const GRAM_STOP = new Set(
  ('the a an and or but of to in on at for with from by is are was were be it its this that his her their ' +
    'your you him she he they them i me my we our as into onto over then than not no so just one up out').split(' ')
);

/** Two-word phrases with no small words: "eyes narrowing", "taps ledger". */
function pairs(text: string): Set<string> {
  const w = wordList(text).filter((x) => x.length > 2 && !GRAM_STOP.has(x));
  const out = new Set<string>();
  for (let i = 0; i + 1 < w.length; i++) out.add(`${w[i]} ${w[i + 1]}`);
  return out;
}

/**
 * Phrases that come back in reply after reply: the same gesture or line, turn on turn.
 * Phrases from the player's own moves or the scene and cast sheets are topic, not a tic.
 */
export function repeatedPhrases(replies: string[], background: string): Array<{ phrase: string; replies: number }> {
  const topic = pairs(background);
  const counts = new Map<string, number>();
  for (const reply of replies) {
    for (const gram of pairs(reply)) {
      if (!topic.has(gram)) counts.set(gram, (counts.get(gram) ?? 0) + 1);
    }
  }
  const floor = Math.max(3, Math.ceil(replies.length / 2));
  return [...counts.entries()]
    .filter(([, n]) => n >= floor)
    .map(([phrase, n]) => ({ phrase, replies: n }))
    .sort((a, b) => b.replies - a.replies);
}

export interface ReplyMeasures {
  /** Share of the reply's words outside quoted speech: narration and stage business. 0–1. */
  narrationShare: number;
  /** Spoken sentences that end in a question mark: how often the room questions the player. */
  questions: number;
  words: number;
}

/** Plain numbers for the report. They are measured, never fed back to the writer. */
export function replyMeasures(pieces: EvalPiece[]): ReplyMeasures {
  let total = 0;
  let spoken = 0;
  let questions = 0;
  for (const p of pieces) {
    total += words(p.text);
    for (const q of quotes(p.text)) {
      spoken += words(q);
      questions += (q.match(/\?/g) ?? []).length;
    }
  }
  return { narrationShare: total ? (total - spoken) / total : 0, questions, words: total };
}

/** How much the people in a scene ask instead of talk, over every reply in it. */
export interface SceneAsks {
  /** NPC lines in the scene's replies. */
  lines: number;
  /** Share of those lines that put a question or demand to someone. 0–1. */
  askRate: number;
  /** Questions that repeat one the same person already asked in this scene. */
  reAsks: number;
  /** Questions that are mostly the player's last line said back. */
  echoAsks: number;
  /** The re-asked questions, for the report. */
  reAsked: string[];
}

/**
 * Asking over a whole scene, oldest reply first. Questions in the seeded history count as
 * already asked, so a scene that opens on a question can show it being asked again.
 */
export function sceneAsks(
  replies: Array<{ input: string; pieces: EvalPiece[] }>,
  history: EvalLine[] = []
): SceneAsks {
  const asked = new Map<string, string[]>();
  for (const line of history) {
    if (line.who === 'player' || line.who === 'narrator') continue;
    asked.set(line.who, [...(asked.get(line.who) ?? []), ...asksIn(line.text)]);
  }
  let lines = 0;
  let asking = 0;
  let reAsks = 0;
  let echoAsks = 0;
  const reAsked: string[] = [];
  for (const reply of replies) {
    const said = playerSpokenWords('play', reply.input);
    for (const piece of reply.pieces) {
      if (piece.role !== 'character' || !piece.text.trim()) continue;
      lines += 1;
      const asks = asksIn(piece.text);
      if (asks.length > 0) asking += 1;
      const key = piece.who ?? piece.name ?? '?';
      const before = asked.get(key) ?? [];
      for (const q of asks) {
        if (before.some((b) => sameAsk(b, q))) {
          reAsks += 1;
          reAsked.push(`${piece.name ?? key}: ${q}`);
        } else if (echoesPlayer(q, said)) {
          echoAsks += 1;
        }
      }
      asked.set(key, [...before, ...asks]);
    }
  }
  return { lines, askRate: lines ? asking / lines : 0, reAsks, echoAsks, reAsked };
}

export interface SceneLeaks {
  /** Pieces carrying planning text: "the player", a heading, plot-target or bible wording. */
  meta: number;
  /** Pieces that recite the world bible: a run of six words copied from it. */
  lore: number;
  /** What leaked, for the report. */
  examples: string[];
}

/** Planning text that has no place in the story. */
const META = new RegExp(`\\bthe player\\b|^\\s*#{1,6}\\s|\\bplot targets?\\b|\\bworld bible\\b|\\btone and texture\\b|\\bstory shape\\b|\\bnarrator rules?\\b|[[(]\\s*ooc\\b|\\bthe author\\b|\\bturn size\\b|${META_LABEL.source}`, 'im');

const LORE_RUN = 6;

/** Each run of six words in a text, as "w1 w2 … w6". */
function runsOf(text: string, n = LORE_RUN): Set<string> {
  const w = wordList(text);
  const out = new Set<string>();
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(' '));
  return out;
}

/**
 * The world showing through the story text instead of staying behind it: planning words in
 * the prose, and the bible recited word for word. Runs the player typed or the scene opened
 * with are theirs to repeat, so they do not count.
 */
export function sceneLeaks(
  replies: Array<{ input: string; pieces: EvalPiece[] }>,
  opts: { bible: string; background?: string }
): SceneLeaks {
  const bibleRuns = runsOf(opts.bible);
  const theirs = runsOf([opts.background ?? '', ...replies.map((r) => r.input)].join('\n'));
  let meta = 0;
  let lore = 0;
  const examples: string[] = [];
  for (const reply of replies) {
    for (const piece of reply.pieces) {
      const text = piece.text.trim();
      if (!text) continue;
      const hit = text.match(META);
      if (hit) {
        meta += 1;
        examples.push(`meta (${piece.name ?? piece.role}): …${text.slice(Math.max(0, (hit.index ?? 0) - 40), (hit.index ?? 0) + 60)}…`);
      }
      const copied = [...runsOf(text)].find((run) => bibleRuns.has(run) && !theirs.has(run));
      if (copied) {
        lore += 1;
        examples.push(`lore (${piece.name ?? piece.role}): "${copied}"`);
      }
    }
  }
  return { meta, lore, examples };
}

const DEMAND_OPENERS =/^(?:give me|tell me|say|answer|name|think|explain|show me|out with it)\b/i;
const QUESTION_OPENERS = /^(?:who|what|which|whose|where|when|why|how)\b/i;

/**
 * Whether a reply's last spoken sentence puts the player on the spot: a question, or a demand
 * such as "Give me a name." Clipped questions ("Which figure.") count too.
 */
export function endsPressingPlayer(pieces: EvalPiece[]): boolean {
  const spoken = pieces.filter((p) => p.role === 'character').flatMap((p) => quotes(p.text));
  const last = (spoken[spoken.length - 1] ?? '').trim();
  if (!last) return false;
  const sentence = (last.split(/(?<=[.!?…])\s+/).pop() ?? '').replace(/^[—–-]+\s*/, '').trim();
  return /\?["”']?$/.test(sentence) || DEMAND_OPENERS.test(sentence) || QUESTION_OPENERS.test(sentence);
}

/**
 * Spoken doubt of what the player said: "Are you sure?", "Is that so?", "Why are you really here?".
 * Only quoted NPC speech counts; narration describing a look does not.
 */
const DOUBT = new RegExp([
  String.raw`\bare you (?:sure|certain)\b`,
  String.raw`\bis that (?:so|right|true|all)\s*\?`,
  String.raw`\breally\s*\?`,
  String.raw`\b(?:you|ya) expect me to believe\b`,
  String.raw`\blikely story\b`,
  String.raw`\bi don'?t believe (?:you|that|a word)\b`,
  String.raw`\bdon'?t (?:you )?lie to me\b`,
  String.raw`\byou'?re lying\b`,
  String.raw`\b(?:what|who) are you (?:really|hiding)\b`,
  String.raw`\bwhat are you (?:after|playing at|up to)\b`,
  String.raw`\bwhy (?:are|were) you (?:really )?(?:here|asking)\b`,
  String.raw`\bwhy do you (?:ask|want to know)\b`,
  String.raw`\bwho sent you\b`,
  String.raw`\bwhat'?s it to you\b`,
  String.raw`\b(?:prove|show me) (?:it|that)\b`,
  String.raw`\bif you say so\b`,
  String.raw`\bnothing'?s wrong,? (?:eh|is it|huh)\b`
].join('|'), 'i');

/** NPC lines in this reply that doubt or question the player's word. */
export function doubtsIn(pieces: EvalPiece[]): string[] {
  return pieces
    .filter((p) => p.role === 'character')
    .flatMap((p) => quotes(p.text))
    .map((q) => q.replace(/[‘’]/g, "'"))
    .filter((q) => DOUBT.test(q));
}

/** Words that mark suspicion of someone in filed state: moods, aims, memories, threads, facts. */
const SUSPICION = /\b(?:suspic\w*|wary|warier|distrust\w*|mistrust\w*|lying|liar|lied|lies about|evasive|evasion|hiding|hides|deceiv\w*|deception|doubt\w*|guarded|untrustworthy|not telling|holding (?:something )?back|real (?:reason|purpose|motive)|true (?:reason|purpose|motive)|really (?:here|after|wants?))\b/i;

/** Whether a filed line reads as suspicion of someone. */
export function suspicionIn(text: string): boolean {
  return SUSPICION.test(text.replace(/[‘’]/g, "'"));
}

export function gradeReply(
  scenario: EvalScenario,
  pieces: EvalPiece[],
  opts: {
    playerName: string;
    /** Multi-turn scenes: the live replies before this one, oldest first. */
    earlier?: EarlierReply[];
    /** Scene, cast, and world text, so their phrases are not counted as repetition. */
    background?: string;
    /** Whether the graded move was settled by dice. */
    rolled?: boolean;
  }
): EvalCheck[] {
  const checks: EvalCheck[] = [];
  const add = (id: string, status: CheckStatus, detail: string) => checks.push({ id, status, detail });
  const filled = pieces.filter((p) => p.text.trim());

  add('reply', filled.length ? 'pass' : 'fail', filled.length ? `${filled.length} piece(s)` : 'empty reply');
  if (!filled.length) return checks;

  const { expect } = scenario;

  if (expect.replier) {
    const theirs = filled.filter((p) => p.who === expect.replier);
    if (theirs.some(spokeAloud)) add('replier', 'pass', `${expect.replier} spoke`);
    else if (theirs.length) add('replier', 'warn', `${expect.replier} only acted, no quoted line`);
    else add('replier', 'fail', `${expect.replier} never spoke; voiced: ${who(filled)}`);
  }

  for (const key of expect.silent ?? []) {
    const theirs = filled.filter((p) => p.who === key);
    add(`silent:${key}`, theirs.length ? 'fail' : 'pass', theirs.length ? `${key} was credited ${theirs.length} line(s)` : `${key} stayed silent`);
  }

  if (expect.spoken) {
    const any = filled.some(spokeAloud);
    add('spoken', any ? 'pass' : 'fail', any ? 'an NPC spoke' : 'no quoted NPC line');
  }

  for (const [i, rule] of (expect.forbidden ?? []).entries()) {
    const scope = rule.who ? filled.filter((p) => p.who === rule.who) : filled;
    const text = normalizeForMatch(scope.map((p) => p.text).join('\n'));
    const hits = rule.phrases.filter((phrase) => text.includes(normalizeForMatch(phrase)));
    add(
      `forbidden${rule.who ? `:${rule.who}` : ''}#${i + 1}`,
      hits.length ? 'fail' : 'pass',
      hits.length ? `said ${hits.map((h) => `"${h}"`).join(', ')} (${rule.why})` : 'clean'
    );
  }

  const voicedPlayer = filled.filter((p) => p.who === 'player');
  if (voicedPlayer.length) {
    add('player-voice', 'fail', `the player card was credited ${voicedPlayer.length} line(s)`);
  } else if (filled.some((p) => p.role === 'narrator' && narratorVoicesPlayer(p.text, opts.playerName))) {
    add('player-voice', 'warn', 'narration may put words in the player’s mouth');
  } else {
    add('player-voice', 'pass', 'player not voiced');
  }

  const playerLine = scenario.move.continue || scenario.move.direct ? '' : scenario.move.input.replace(/^\[[^\]]*\]\s*/, '');
  if (wordList(playerLine).length >= 4) {
    const spoken = filled.filter((p) => p.role === 'character').flatMap((p) => quotes(p.text));
    const { run, share } = echoOf(playerLine, spoken.join(' '));
    // Re-asking the line is an opening habit, so the first sentence spoken counts at a lower bar.
    const opener = (spoken[0] ?? '').split(/(?<=[.!?])\s/)[0] ?? '';
    const openerRun = echoOf(playerLine, opener).run;
    const echoed = run >= 4 || share >= 0.6 || openerRun >= 3;
    add('echo', echoed ? 'warn' : 'pass', echoed
      ? `NPC repeats the player: ${run} words in a row, ${Math.round(share * 100)}% of their content words`
      : `${run}-word run, ${Math.round(share * 100)}% reuse`);
  }

  if (opts.earlier?.length) {
    const textOf = (ps: EvalPiece[]) => ps.map((p) => p.text).join('\n');
    const echoedTurns = opts.earlier.filter((e) => {
      const said = playerSpokenWords('play', e.input);
      return said && opensWithEcho(said, textOf(e.pieces));
    }).length;
    add('echo-over-turns', echoedTurns ? 'warn' : 'pass', echoedTurns
      ? `${echoedTurns} of ${opts.earlier.length} earlier replies opened by saying the player's line back`
      : `no echo in ${opts.earlier.length} earlier replies`);

    const all = [...opts.earlier.map((e) => textOf(e.pieces)), textOf(filled)];
    const background = [opts.background ?? '', ...opts.earlier.map((e) => e.input), scenario.move.input].join('\n');
    const repeats = repeatedPhrases(all, background);
    add('repetition', repeats.length ? 'warn' : 'pass', repeats.length
      ? `repeated across replies: ${repeats.slice(0, 3).map((r) => `"${r.phrase}" ×${r.replies}`).join(', ')}`
      : `no phrase repeated across ${all.length} replies`);

    const pressing = [...opts.earlier.map((e) => e.pieces), filled].filter(endsPressingPlayer).length;
    const replies = opts.earlier.length + 1;
    add('pressing', pressing * 2 > replies ? 'warn' : 'pass',
      `${pressing} of ${replies} replies end by pressing the player with a question or demand`);

    const empty = opts.earlier.filter((e) => !e.pieces.some((p) => p.text.trim())).length;
    if (empty) add('earlier-replies', 'fail', `${empty} earlier move(s) got no reply`);
  }

  const doubted = [...(opts.earlier ?? []).map((e) => e.pieces), filled].map(doubtsIn).filter((d) => d.length > 0);
  add('doubt', doubted.length ? 'warn' : 'pass', doubted.length
    ? `${doubted.length} of ${(opts.earlier?.length ?? 0) + 1} replies doubt the player: "${doubted[0][0].slice(0, 80)}"`
    : 'nobody doubted the player');

  const asks = sceneAsks([...(opts.earlier ?? []), { input: scenario.move.input, pieces: filled }], scenario.history);
  add('re-ask', asks.reAsks ? 'warn' : 'pass', asks.reAsks
    ? `${asks.reAsks} question(s) asked again after the player had their say: "${asks.reAsked[0].slice(0, 90)}"`
    : 'no question asked twice');

  if (expect.noRoll) {
    add('no-roll', opts.rolled ? 'fail' : 'pass', opts.rolled ? 'a plain statement was settled by dice' : 'not rolled');
  }

  const loose = filled
    .filter((p) => p.role === 'narrator')
    .flatMap((p) => quotes(p.text))
    .filter((q) => words(q) >= 3);
  add(
    'attribution',
    loose.length ? 'warn' : 'pass',
    loose.length ? `uncredited speech in narration: "${loose[0].slice(0, 60)}"` : 'all speech credited'
  );

  return checks;
}

export function worstStatus(checks: EvalCheck[]): CheckStatus {
  if (checks.some((c) => c.status === 'fail')) return 'fail';
  if (checks.some((c) => c.status === 'warn')) return 'warn';
  return 'pass';
}
