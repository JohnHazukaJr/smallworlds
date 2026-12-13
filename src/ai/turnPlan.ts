import type { ComposeMode, Turn } from '../types';
import type { ToolSpec } from './client';
import type { MomentumRead } from './momentum';

/**
 * The turn planner: one short utility call before the prose call. It reads the story so far
 * and the player's move, and decides what this turn is. The writer then plays it out in the
 * people's own words. It replaces word-list guesses about pace and who answers.
 */
export type TurnKind = 'moment' | 'follow' | 'happen';

export interface TurnPlan {
  kind: TurnKind;
  /** The pace read the planner was given, for the record (eval): hold, follow, push, or initiative. */
  pace?: string;
  /** How the player's move lands and what happens this turn, in plain words. */
  happens: string;
  /** Who here responds, in order. Empty when the moment is better without words. */
  speakers: string[];
  /** What each of them does or gets at this turn, in a few words, in the same order. */
  people: TurnPlanAct[];
  /** People from elsewhere who walk in this turn. */
  arriving: string[];
  /** People here who go off this turn. */
  leaving: string[];
  /** Where the scene is by the end of the turn, when it changes. */
  moveTo: string;
  /** Who goes along with the player when the scene moves. */
  along: string[];
}

/** One person's part in the turn: what they do or get at, never their words. */
export interface TurnPlanAct {
  name: string;
  does: string;
}

export interface TurnPlanPerson {
  name: string;
  role?: string;
  /** How they stand with the player, in a few words. */
  tie?: string;
  /** Their ties to others here, or to someone the move names: "to Chad: lover". */
  ties?: string;
}

export interface TurnPlanInput {
  playerName: string;
  mode: ComposeMode;
  move: string;
  place: string;
  present: TurnPlanPerson[];
  elsewhere: string[];
  places: string[];
  /** The recent story, oldest first, as it reads. */
  story: string[];
  /** What the story holds so far: the world, the place, what was filed, what is in motion (see storyBrief). */
  brief?: string;
  /** How long the scene has gone quiet, read in code (momentum.ts). Hold and push settle the kind; follow leaves it to the planner. */
  pace?: MomentumRead | null;
}

/** The planner's line on pace, when the read settles the kind. */
export function paceLine(pace: MomentumRead | null | undefined): string {
  if (pace?.level === 'push') return `Pace: the scene is idling (${pace.why}). This turn is "happen": after the move lands, something changes that grows out of what is already here.`;
  if (pace?.level === 'hold') return `Pace: ${pace.why}. This turn is "moment".`;
  if (pace?.initiative) return 'Pace: the talk has run a while. After the move lands, one person here acts on something of their own this turn: their news, what they want, or a thread they carry. They offer, decide, do, or tell. Small and grounded, nothing out of nowhere.';
  return '';
}

/** The kind the pace read requires: a stalled scene moves, a marked moment stays one. */
export function kindForPace(kind: TurnKind, pace: MomentumRead | null | undefined): TurnKind {
  if (pace?.level === 'push' && kind === 'moment') return 'happen';
  if (pace?.level === 'hold') return 'moment';
  if (pace?.initiative && kind === 'moment') return 'follow';
  return kind;
}

export const TURN_PLAN_TOOL: ToolSpec = {
  name: 'plan_turn',
  description: 'Decide what happens on this turn of the story.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      kind: { type: 'string', enum: ['moment', 'follow', 'happen'] },
      happens: { type: 'string' },
      people: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: { name: { type: 'string' }, does: { type: 'string' } },
          required: ['name', 'does']
        }
      },
      arriving: { type: 'array', items: { type: 'string' } },
      leaving: { type: 'array', items: { type: 'string' } },
      moveTo: { type: 'string' },
      along: { type: 'array', items: { type: 'string' } }
    },
    required: ['kind', 'happens', 'people']
  }
};

const MOVE_LABEL: Partial<Record<ComposeMode, string>> = {
  speak: 'says',
  play: 'does',
  act: 'does',
  steer: 'The author directs (this happens; it is not a line anyone said)',
  continue: 'presses Continue (no new line; the scene carries on)'
};

export function turnPlanPrompt(input: TurnPlanInput): { system: string; user: string } {
  const who = input.playerName || 'The player';
  const system = [
    'You plan the next turn of a roleplay story, the way a good game master would. You do not write the prose; a writer does, from your plan.',
    `${who} is the player. What they say and choose counts: their answer or refusal is taken as given, and when they decide to go somewhere or do something, it happens.`,
    `What ${who} says and does is taken at face value, and a new subject is the talk moving on, not a dodge. A question gets asked once: an answer, a dodge, a refusal, a change of subject, or a lie settles it. A settled thing is let go: nobody presses it, hints at it, jokes about it, or keeps watching for it, unless something new gives them reason. The people here have their own lives, wants, and moods, and act on them.`,
    'Read each turn on its own. Most turns follow the player\'s lead, and a small exchange can just be answered. The story is never forced forward, but it never sits still for long: when the talk circles or stalls, or a scene has played out, something changes in a way that grows out of what is already here.',
    '',
    'Call plan_turn with:',
    '- kind: "moment" for a small exchange that just needs a natural reply; "follow" when the player is steering (asking, deciding, going somewhere) and their choice plays out; "happen" when the scene has stalled or played out and something should change (news, someone arrives or leaves, someone acts on what they want, or a cut to where things pick up).',
    `- happens: one or two plain sentences on how ${who}'s move lands (the answer they get, a refusal accepted) and what happens this turn. Never decide ${who}'s words, thoughts, or next choice.`,
    `- people: who here responds, in the order they would (usually one; none if the moment is better without words), each with does: what they do, tell, or feel this turn in a few words, from what they want, what they know, and what just happened ("hands over the roster, a page missing"; "teases Rowan about the ferry, then gets back to her sail"; "tells Brannoc the market gossip"). Not their words, and not a question to put to ${who}: whether they ask anything is theirs to decide.`,
    '- arriving / leaving: names of people who walk in or go off this turn, only when it fits the story.',
    '- moveTo: where the scene is by the end of this turn if that changes (one of the known places, or a short name for a new one); otherwise empty.',
    `- along: who goes with ${who} when the scene moves.`
  ].join('\n');
  const present = input.present.length > 0
    ? input.present.map((p) => `- ${p.name}${p.role ? ` (${p.role})` : ''}${p.tie ? `; to ${who}: ${p.tie}` : ''}${p.ties ? `; ${p.ties}` : ''}`).join('\n')
    : '(nobody else)';
  const move = input.mode === 'continue' && !input.move.trim()
    ? `${who} ${MOVE_LABEL.continue}.`
    : input.mode === 'steer'
      ? `${MOVE_LABEL.steer}: ${input.move.trim()}`
      : `${who} ${MOVE_LABEL[input.mode] ?? 'does'}: ${input.move.trim()}`;
  const user = [
    input.brief?.trim() ? `What the story holds so far:\n${input.brief.trim()}` : '',
    `Place: ${input.place || '(unnamed)'}`,
    `Here with ${who}:\n${present}`,
    input.elsewhere.length > 0 ? `People elsewhere who could turn up: ${input.elsewhere.join(', ')}` : '',
    input.places.length > 0 ? `Known places: ${input.places.join(', ')}` : '',
    `The story so far (most recent last):\n${input.story.length > 0 ? input.story.join('\n\n') : '(it begins here)'}`,
    `This turn: ${move}`,
    paceLine(input.pace)
  ].filter(Boolean).join('\n\n');
  return { system, user };
}

const str = (v: unknown, cap: number): string => (typeof v === 'string' ? v.trim().slice(0, cap) : '');
const names = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => str(x, 80)).filter(Boolean).slice(0, 6) : [];

/** Who responds and what each does. A plain list of names (the older shape) still reads. */
function acts(v: unknown): TurnPlanAct[] {
  if (!Array.isArray(v)) return [];
  const out: TurnPlanAct[] = [];
  for (const x of v) {
    const row = x && typeof x === 'object' ? (x as Record<string, unknown>) : null;
    const name = row ? str(row.name, 80) : str(x, 80);
    if (!name) continue;
    out.push({ name, does: row ? str(row.does, 240) : '' });
    if (out.length >= 6) break;
  }
  return out;
}

/** A usable plan, or null. */
export function parseTurnPlan(raw: unknown): TurnPlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const happens = str(r.happens, 400);
  if (!happens) return null;
  const kind: TurnKind = r.kind === 'moment' || r.kind === 'follow' || r.kind === 'happen' ? r.kind : 'moment';
  const people = acts(r.people ?? r.speakers);
  return {
    kind,
    happens,
    speakers: people.map((p) => p.name),
    people,
    arriving: names(r.arriving),
    leaving: names(r.leaving),
    moveTo: str(r.moveTo, 80),
    along: names(r.along)
  };
}

/** What the writer is told about this turn. People's words and the prose stay the writer's. */
export function turnPlanCue(plan: TurnPlan): string {
  const lines = [`What happens this turn: ${plan.happens}`];
  if (plan.arriving.length > 0) lines.push(`${plan.arriving.join(' and ')} ${plan.arriving.length > 1 ? 'arrive' : 'arrives'}.`);
  if (plan.leaving.length > 0) lines.push(`${plan.leaving.join(' and ')} ${plan.leaving.length > 1 ? 'leave' : 'leaves'}.`);
  if (plan.moveTo) lines.push(`By the end of this reply the scene is at ${plan.moveTo}: write the arrival and carry on from there.`);
  lines.push(
    plan.kind === 'moment'
      ? 'Play it out naturally, in the people\'s own words and actions. Keep it the size of the moment.'
      : 'Play it out naturally, in the people\'s own words and actions, with narration showing what happens.'
  );
  return lines.join(' ');
}

/** The recent story as plain lines for the planner. */
export function storyLines(turns: Turn[], nameOf: (t: Turn) => string, maxChars = 3500): string[] {
  const out: string[] = [];
  let used = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    const text = t.text.trim();
    if (!text) continue;
    const who = nameOf(t);
    const line = who ? `${who}: ${text}` : text;
    if (used + line.length > maxChars && out.length > 0) break;
    out.unshift(line.slice(-maxChars));
    used += line.length;
  }
  return out;
}

/** Whether a new place name is backed by the player's own words (planners invent places). */
export function newPlaceNamedIn(moveTo: string, move: string): boolean {
  const said = move.toLowerCase();
  return moveTo
    .toLowerCase()
    .split(/[^\p{L}\p{N}']+/u)
    .filter((w) => w.length >= 4 && !/^(the|that|this|with)$/.test(w))
    .some((w) => said.includes(w));
}
