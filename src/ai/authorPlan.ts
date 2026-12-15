/**
 * The author thinks before it writes. One call writes the whole reply, but it first sets down a
 * short private plan: what each person here knows, wants, and does now, and what happens. The
 * plan is never shown or stored; only the scene after it is. Deciding the outcome before the
 * prose is what keeps a turn coherent, and doing it in the same call loses nothing between a
 * planner and a writer.
 */

export type TurnSize = 'small' | 'moves' | 'big';

/** Extra room for the plan on top of the scene's own length. */
export const AUTHOR_PLAN_TOKENS = 350;

/** The instruction that asks for a plan, then the scene. Goes in the turn cue. */
export const AUTHOR_PLAN_FORMAT = [
  'Write the reply in two parts.',
  'First <plan>…</plan>: a few short private lines the reader never sees. For each person here who matters now: what they know, what they want, and what they do or say this turn. Then what happens. Last, one line: "Size: small" for a small exchange, "Size: moves" when something changes, or "Size: big" for a turning point.',
  'Then <scene>…</scene>: the reply itself, in the tag format, following the plan.'
].join('\n');

export interface AuthorReply {
  /** The private plan, without its tags. Empty when the model wrote none. */
  plan: string;
  /** The scene to show and store, without its tags. */
  scene: string;
  /** How much the plan says this turn changes, when it says. */
  size?: TurnSize;
}

const OPEN_PLAN = '<plan>';

/** A tag cut off at the very end of a streaming chunk: "<", "</sc", "<scen". */
const PARTIAL_TAG_AT_END = /<\/?[a-z]*$/i;

/**
 * Split what the model wrote into its plan and its scene. While streaming (`partial`), nothing
 * of the scene shows until the plan is closed, and a half-written tag is held back. A model that
 * skips the plan, or the tags, still has everything it wrote treated as the scene.
 */
export function splitAuthorReply(raw: string, partial = false): AuthorReply {
  const text = raw.replace(/^\s+/, '');
  const lower = text.toLowerCase();
  let plan = '';
  let rest = text;
  if (lower.startsWith(OPEN_PLAN)) {
    const close = lower.indexOf('</plan>');
    // A model that forgets to close the plan but opens the scene has still started the scene.
    const sceneOpen = close < 0 ? lower.indexOf('<scene>') : -1;
    if (close < 0 && sceneOpen < 0) {
      // Still planning (or the plan never closed): nothing to show yet.
      return { plan: text.slice(OPEN_PLAN.length).trim(), scene: '' };
    }
    const planEnd = close >= 0 ? close : sceneOpen;
    plan = text.slice(OPEN_PLAN.length, planEnd).trim();
    rest = close >= 0 ? text.slice(close + '</plan>'.length) : text.slice(sceneOpen);
  } else if (partial && OPEN_PLAN.startsWith(lower)) {
    // "<pl" so far: it may be the plan opening.
    return { plan: '', scene: '' };
  }
  let scene = rest.replace(/<\/?scene>/gi, '');
  if (partial) scene = scene.replace(PARTIAL_TAG_AT_END, '');
  const size = sizeOf(plan);
  return { plan, scene: scene.trim(), ...(size ? { size } : {}) };
}

/** The "Size:" line of a plan. */
export function sizeOf(plan: string): TurnSize | undefined {
  const m = plan.match(/size\s*:\s*\**\s*(small|moves|big)/i);
  return m ? (m[1].toLowerCase() as TurnSize) : undefined;
}
