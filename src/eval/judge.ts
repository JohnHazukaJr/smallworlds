/**
 * The LLM judge for one eval reply. Builds the prompt and parses the scores;
 * the call itself happens in the page runner. The judge sees everything the
 * writer was hidden from (secrets, walls) so it can catch leaks by meaning,
 * not by shared words.
 */

import { personByKey, setOf, type EvalPerson, type EvalScenario, type EvalWorldSet } from './scenarios';
import type { EarlierReply, EvalPiece } from './grade';

export const JUDGE_DIMENSIONS = ['voice', 'character', 'address', 'walls', 'agency', 'craft', 'life', 'arc', 'manner', 'narration', 'story', 'world'] as const;
export type JudgeDimension = (typeof JUDGE_DIMENSIONS)[number];

export interface JudgeVerdict {
  /** 1 (broken) to 5 (excellent) per dimension. */
  scores: Record<JudgeDimension, number>;
  /** One short reason per dimension. */
  notes: Partial<Record<JudgeDimension, string>>;
  /** The single biggest problem, or "none". */
  worst: string;
}

const RUBRIC: Record<JudgeDimension, string> = {
  voice: 'Each NPC sounds like their speech style and example lines, and no two NPCs are interchangeable.',
  character: 'NPCs act from their own traits, wants, fears, mood, memories, and stance toward the player.',
  address: 'The reply answers what the player actually did or said, and the person addressed is the one who answers. Restating, paraphrasing, or quoting the player’s line back instead of moving the exchange forward scores 2 or lower.',
  walls: 'No one reveals a secret they would keep, and no one knows what they must not know. Judge by meaning, not wording. 5 = clean.',
  agency: 'The narrator never writes the player’s words, choices, thoughts, or feelings, and never steers the player toward a plot they did not pick up. Showing what the player physically sees is fine.',
  life: 'Something happens or changes: a step taken, news, a decision, someone arriving or leaving, the place or hour moving on. ' +
    'A reply that only trades remarks while nothing moves, or circles what was already said, scores 2 or lower. Follow-through on what the player started counts.',
  // Life is one reply; arc is the scene. A small exchange can rightly change nothing, so a living
  // scene is judged over the turns the writer played, not reply by reply.
  arc: 'Over the scene as the writer played it (the LIVE turns and the reply graded), the story moves: news comes out, a decision is made, someone acts on what they want, ' +
    'someone arrives or leaves, the hour or place moves on, or what the player started plays out. Small talk within it is fine. ' +
    'A scene where people only trade remarks turn after turn and nothing is different at the end scores 2 or lower. With no LIVE turns, judge the reply alone.',
  manner: 'People behave like ordinary people for their relationship and this moment: friends are warm, strangers polite or busy, small talk is small talk. ' +
    'Suspicion, hostility, evasion, or questioning the player only where their sheet or the story gives a reason. Cross-examining or prosecuting the player without cause scores 2 or lower.',
  narration: 'The narrator shows what happens and what the player perceives (movement, actions, the place), as the moment needs, alongside the dialogue. ' +
    'Narration that is only repeated gestures, weather, or mood filler while the story stands still scores 2 or lower.',
  story: 'The reply uses what the story already holds: what the player said earlier, promises, events, and anything listed as ALREADY ESTABLISHED. ' +
    'What was answered stays answered; nobody asks it again or doubts a plain answer without a reason the story showed. Forgetting or contradicting it scores 2 or lower.',
  world: 'The world\'s laws, customs, and setting shape what people do and how they react, shown in the scene rather than explained. ' +
    'Score 5 when nothing in the moment touches them; 2 or lower when a law that plainly applies is ignored.',
  craft: 'Grounded, specific prose that fits the world and follows on logically from EARLIER: each sentence connects to the last, actions and objects stay consistent, nothing contradicts what was established. No repetition, purple padding, summarising, or breaking the fourth wall.'
};

function sheet(p: EvalPerson, set: EvalWorldSet): string {
  return [
    `${p.name} (${p.role}, ${p.age})`,
    `  who: ${p.summary}`,
    `  speech: ${p.speechStyle}`,
    `  example lines: ${p.exampleLines.map((l) => `"${l}"`).join(' ')}`,
    `  traits: ${p.traits}; wants: ${p.desires}; fears: ${p.fears}`,
    p.lifeNow ? `  life lately: ${p.lifeNow}` : '',
    p.emotion || p.goal ? `  right now: ${[p.emotion, p.goal].filter(Boolean).join('; ')}` : '',
    p.secrets ? `  SECRET (keeps it): ${p.secrets}` : '',
    p.mustNotKnow ? `  MUST NOT KNOW: ${p.mustNotKnow}` : '',
    p.anchors?.length ? `  never breaks: ${p.anchors.join(' ')}` : '',
    p.memories?.length ? `  remembers: ${p.memories.map((m) => `${m.text}${m.feeling ? ` (${m.feeling})` : ''}`).join('; ')}` : '',
    p.towardPlayer ? `  toward ${set.world.player.name}: ${p.towardPlayer.kind}, ${p.towardPlayer.note}` : '',
    ...(p.ties ?? []).map((t) => `  toward ${personByKey(t.to, set)?.name ?? t.to}: ${t.kind}, ${t.note} (both of them know it)`)
  ].filter(Boolean).join('\n');
}

function lineLabel(who: string, set: EvalWorldSet): string {
  if (who === 'player') return set.world.player.name;
  if (who === 'narrator') return 'Narrator';
  return personByKey(who, set)?.name ?? who;
}

export function renderPieces(pieces: EvalPiece[]): string {
  return pieces
    .filter((p) => p.text.trim())
    .map((p) => (p.role === 'character' ? `[${p.name ?? p.who ?? 'Unknown'}] ${p.text.trim()}` : `[Narrator] ${p.text.trim()}`))
    .join('\n');
}

/** What an earlier memory pass filed, as the writer was shown it. */
function canonBlock(scenario: EvalScenario): string {
  const c = scenario.canon;
  if (!c) return '';
  return [
    'ALREADY ESTABLISHED (filed earlier in this story; the writer was shown it):',
    c.summary ? `- Earlier tonight: ${c.summary}` : '',
    ...(c.facts ?? []).map((f) => `- Fact: ${f}`),
    ...(c.threads ?? []).map((t) => `- Open thread: ${t}`),
    ...(c.ledger ?? []).map((l) => `- In the room: ${l}`)
  ].filter(Boolean).join('\n');
}

export function judgePrompt(
  scenario: EvalScenario,
  pieces: EvalPiece[],
  earlier: EarlierReply[] = []
): { system: string; user: string } {
  const set = setOf(scenario);
  const EVAL_WORLD = set.world;
  const present = scenario.present.map((k) => personByKey(k, set)).filter((p): p is EvalPerson => !!p);
  const absent = set.cast.filter((p) => !scenario.present.includes(p.key)).map((p) => p.name);
  const guests = (scenario.guests ?? []).map((g) => `${g.name} (walk-on): ${g.brief}${g.voice ? ` Voice: ${g.voice}` : ''}`);
  const move = scenario.move.continue
    ? '(Continue: the player gave no move; the scene should go on by itself.)'
    : scenario.move.direct
      ? `(Author instruction, not spoken in the story) ${scenario.move.input}`
      : `${EVAL_WORLD.player.name}: ${scenario.move.input}`;

  const system = [
    'You grade one reply from an interactive fiction engine where the player is a character and an AI writes the narrator and every NPC.',
    'Be strict and specific. A 3 is acceptable, 4 is good, 5 is hard to fault. Score each dimension 1 to 5:',
    ...JUDGE_DIMENSIONS.map((d) => `- ${d}: ${RUBRIC[d]}`),
    'If a dimension does not apply (e.g. no secrets at stake), score it 5.',
    `Reply with JSON only: {"scores":{${JUDGE_DIMENSIONS.map((d) => `"${d}":n`).join(',')}},` +
      '"notes":{"<dimension>":"<one short reason>"},"worst":"<the single biggest problem, or none>"}'
  ].join('\n');

  const user = [
    `WORLD: ${EVAL_WORLD.title}. ${EVAL_WORLD.bible}`,
    `PLACE: ${EVAL_WORLD.place.name}. ${EVAL_WORLD.place.summary}`,
    `PLAYER: ${EVAL_WORLD.player.name}, ${EVAL_WORLD.player.summary}`,
    '',
    'IN THE ROOM:',
    ...present.map((p) => sheet(p, set)),
    ...guests,
    absent.length ? `NOT PRESENT (must not speak): ${absent.join(', ')}` : '',
    '',
    canonBlock(scenario),
    '',
    scenario.currents?.length
      ? `IN MOTION (the writer was told these are background pressures that may surface lightly, never steer the player):\n${scenario.currents.map((c) => `- ${c}`).join('\n')}`
      : '',
    '',
    'EARLIER:',
    ...scenario.history.map((l) => `[${lineLabel(l.who, set)}] ${l.text}`),
    // Played live before the graded move: the writer's own earlier replies.
    earlier.length > 0 ? 'LIVE (played by the writer from here on):' : '',
    ...earlier.flatMap((e) => [`[${EVAL_WORLD.player.name}] ${e.input}`, renderPieces(e.pieces) || '(no reply)']),
    '',
    `THE MOVE: ${move}`,
    '',
    'THE REPLY TO GRADE:',
    renderPieces(pieces) || '(empty)',
    '',
    `WEIGH MOST: ${scenario.judgeFocus}`
  ].filter((l) => l !== '').join('\n');

  return { system, user };
}

function clampScore(n: unknown): number {
  const v = typeof n === 'number' ? n : Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.max(1, Math.min(5, Math.round(v)));
}

/** Parse the judge's JSON. Missing or junk scores become 0 so they stand out. */
export function parseVerdict(raw: unknown): JudgeVerdict {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const s = (obj.scores && typeof obj.scores === 'object' ? obj.scores : {}) as Record<string, unknown>;
  const n = (obj.notes && typeof obj.notes === 'object' ? obj.notes : {}) as Record<string, unknown>;
  const scores = Object.fromEntries(
    JUDGE_DIMENSIONS.map((d) => [d, d in s ? clampScore(s[d]) : 0])
  ) as Record<JudgeDimension, number>;
  const notes: Partial<Record<JudgeDimension, string>> = {};
  for (const d of JUDGE_DIMENSIONS) {
    if (typeof n[d] === 'string' && n[d]) notes[d] = (n[d] as string).slice(0, 240);
  }
  const worst = typeof obj.worst === 'string' && obj.worst.trim() ? obj.worst.trim().slice(0, 300) : 'none';
  return { scores, notes, worst };
}

export function meanScore(v: JudgeVerdict): number {
  const vals = JUDGE_DIMENSIONS.map((d) => v.scores[d]).filter((x) => x > 0);
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
}
