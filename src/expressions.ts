import { readAge } from './ai/ageRead';
import { subjectAgeReading } from './ai/portrait';
import type { Character } from './types';

/**
 * Faces a person can make beside their lines. The main portrait is their calm face;
 * these are extra pictures of the same face, made on request.
 */
export const EXPRESSION_KEYS = ['happy', 'sad', 'angry', 'worried', 'surprised', 'flirty', 'aroused'] as const;
export type ExpressionKey = typeof EXPRESSION_KEYS[number];
export type Expressions = Partial<Record<ExpressionKey, string>>;

export const EXPRESSION_LABEL: Record<ExpressionKey, string> = {
  happy: 'Happy',
  sad: 'Sad',
  angry: 'Angry',
  worried: 'Worried',
  surprised: 'Surprised',
  flirty: 'Flirty',
  aroused: 'Heated'
};

type AgeSubject = Pick<Character, 'age' | 'appearance' | 'role' | 'looks'>;

/** A stated adult age, and nothing in how they are written reads as under 18. */
export function clearlyAdult(c: AgeSubject): boolean {
  const stated = readAge(c.age ?? '');
  if (!stated.adult || stated.minor) return false;
  const reading = subjectAgeReading({ age: c.age ?? '', appearance: c.appearance, role: c.role, looks: c.looks });
  return reading.adult && !reading.minor;
}

/**
 * Which faces this person can have. Flirty needs a clearly adult person.
 * Heated (a sex face) also needs an adult world.
 */
export function expressionsOffered(c: AgeSubject, opts: { mature: boolean }): ExpressionKey[] {
  const adult = clearlyAdult(c);
  return EXPRESSION_KEYS.filter((key) => {
    if (key === 'flirty') return adult;
    if (key === 'aroused') return adult && opts.mature;
    return true;
  });
}

/** Why a face is missing from the offer, or '' when every face is offered. */
export function expressionsWithheldNote(c: AgeSubject, opts: { mature: boolean }): string {
  if (!clearlyAdult(c)) return 'Flirty and heated faces need an adult age (18 or over) on their card.';
  if (!opts.mature) return 'The heated face is only for adult worlds.';
  return '';
}

/** What the picture asks for. Face and shoulders, the expression only. */
export function expressionPrompt(key: ExpressionKey, opts: { mature: boolean }): string {
  const face: Record<ExpressionKey, string> = {
    happy: 'a warm, genuine smile, eyes bright and creased with joy',
    sad: 'a sad expression, eyes glistening, mouth turned down',
    angry: 'an angry expression, brows drawn down hard, jaw tight, a glare',
    worried: 'a worried expression, brow creased, lips pressed together, uneasy eyes',
    surprised: 'a surprised expression, eyes wide, brows raised, lips parted',
    flirty: opts.mature
      ? 'a seductive, flirtatious look: a slow sultry smile, heavy-lidded eyes on the viewer'
      : 'a flirtatious, playful look: a slow knowing smile, one brow raised, eyes on the viewer',
    aroused: 'an aroused expression in the middle of sex: flushed cheeks, lips parted, eyes half-closed, breathless'
  };
  return `${face[key]}. Head and shoulders, close on the face, same face, hair and look as their main photo`;
}

// ---------- reading a line ----------

const P = '(?:her|his|their|its|my|your)';

/** Cues in what someone does. Each is matched on whole words, outside quoted speech. */
const ACTION_CUES: Record<ExpressionKey, RegExp[]> = {
  aroused: [
    /\bmoan(?:s|ed|ing)?\b/, /\bwrith(?:e|es|ed|ing)\b/, new RegExp(`\\barch(?:es|ed|ing)? ${P} back\\b`),
    /\bclimax(?:es|ed|ing)?\b/, /\borgasm\w*\b/, /\baroused\b/, /\bshudders? with (?:pleasure|need|desire)\b/
  ],
  flirty: [
    /\bwink(?:s|ed|ing)?\b/, new RegExp(`\\bbit(?:es|ing|e)? ${P} (?:lower )?lip\\b`), /\bleans? (?:in )?(?:close|closer)\b/,
    /\bflutter(?:s|ed|ing)? (?:\w+ )?lashes\b/, /\bthrough (?:her|his|their) lashes\b/, /\bcoy(?:ly)?\b/,
    /\bteas(?:e|es|ed|ing|ingly)\b/, /\bsultr(?:y|ily)\b/, /\bseductive(?:ly)?\b/, /\bflirt\w*\b/,
    /\bblows? (?:\w+ )?a kiss\b/, /\bpurr(?:s|ed|ing)?\b/, new RegExp(`\\bsway(?:s|ed|ing)? ${P} hips\\b`)
  ],
  angry: [
    /\bscowl\w*\b/, /\bglar(?:e|es|ed|ing)\b/, /\bsnarl\w*\b/, /\bslam(?:s|med|ming)?\b/, /\bgrowl\w*\b/,
    new RegExp(`\\bclench(?:es|ed|ing)? ${P} (?:fists?|jaw|teeth)\\b`), /\bseeth\w*\b/, /\bfum(?:es|ing)\b/,
    new RegExp(`\\bnarrow(?:s|ed|ing)? ${P} eyes\\b`)
  ],
  sad: [
    /\bcr(?:y|ies|ied|ying)\b/, /\btears?\b(?! (?:open|off|up|down|at|into|through|apart))/, /\bsob(?:s|bed|bing)?\b/,
    new RegExp(`\\bwip(?:e|es|ed|ing) ${P} eyes\\b`), /\bsniffl\w*\b/, /\bdowncast\b/, /\bvoice (?:breaks|cracks)\b/
  ],
  surprised: [
    /\bgasp(?:s|ed|ing)?\b/, /\bstartl\w*\b/, new RegExp(`\\b${P} eyes (?:go |went )?wid(?:e|en|ened|ening)\\b`),
    /\beyes wid(?:e|en|ened|ening)\b/, /\bjaw drops\b/, /\bblinks? in surprise\b/, /\bstunned\b/
  ],
  worried: [
    /\bfrown\w*\b/, /\bwring(?:s|ing)? (?:her|his|their) hands\b/, /\bfidget\w*\b/, /\bnervous(?:ly)?\b/,
    /\bswallow(?:s|ed)? hard\b/, /\bpal(?:es|ed)\b/, /\btrembl\w*\b/, new RegExp(`\\bbit(?:es|ing|e)? ${P} (?:nails?|thumbnail)\\b`),
    /\bglances? (?:anxiously|nervously|uneasily)\b/
  ],
  happy: [
    /\blaugh(?:s|ed|ing)?\b/, /\bgiggl\w*\b/, /\bgrin(?:s|ned|ning)?\b/, /\bsmil(?:e|es|ed|ing)\b/, /\bbeam(?:s|ed|ing)?\b/,
    /\bchuckl\w*\b/, /\bdelight(?:ed)?\b/
  ]
};

/** Words for how someone feels right now, as the live pass writes them. */
const MOOD_CUES: Record<ExpressionKey, RegExp> = {
  aroused: /\b(aroused|lustful|lust|turned on|in heat|heated|ecstatic with pleasure|ecstasy|breathless with (?:desire|need)|wanting)\b/,
  flirty: /\b(flirt\w*|coy|teasing|seductive|sultry|smitten|amorous|infatuated|besotted|enamou?red|playfully interested|charmed)\b/,
  angry: /\b(angry|anger|furious|fury|irritated|annoyed|enraged|livid|bitter|resentful|hostile|frustrated|indignant|irate)\b/,
  sad: /\b(sad|sadness|grief|grieving|heartbroken|melancholy|melancholic|sorrowful|despondent|gloomy|lonely|hurt|dejected|miserable|tearful)\b/,
  surprised: /\b(surprised|shocked|startled|astonished|stunned|amazed|taken aback)\b/,
  worried: /\b(worried|anxious|nervous|uneasy|afraid|scared|fearful|tense|apprehensive|wary|frightened|on edge|panicked)\b/,
  happy: /\b(happy|joyful|cheerful|amused|delighted|pleased|content|glad|elated|giddy|warm|relieved|excited|playful)\b/
};

/** When cues tie, the stronger face wins. */
const PRIORITY: ExpressionKey[] = ['aroused', 'flirty', 'angry', 'sad', 'surprised', 'worried', 'happy'];

const NEGATION = /\b(?:not|no|never|without|doesn't|does not|don't|didn't|isn't|stops?|stopped|tries not to|fights? (?:back|off)|hides?|hiding)\s+(?:\w+\s+){0,2}$/i;

/** The parts of a line that are not spoken words: actions and narration about them. */
export function nonSpeech(text: string): string {
  return text.replace(/"[^"]*"|“[^”]*”/g, ' ').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
}

function cueHits(text: string, cues: RegExp[]): { count: number; first: number } {
  let count = 0;
  let first = Infinity;
  for (const cue of cues) {
    const re = new RegExp(cue.source, 'gi');
    for (const m of text.matchAll(re)) {
      const at = m.index ?? 0;
      if (NEGATION.test(text.slice(Math.max(0, at - 40), at))) continue;
      count += 1;
      first = Math.min(first, at);
    }
  }
  return { count, first };
}

/** The face a line's own actions show, or null when nothing in it reads as one. */
export function expressionFromLine(text: string): ExpressionKey | null {
  const acts = nonSpeech(text).toLowerCase();
  if (!acts) return null;
  let best: { key: ExpressionKey; count: number; first: number } | null = null;
  for (const key of PRIORITY) {
    const hit = cueHits(acts, ACTION_CUES[key]);
    if (hit.count === 0) continue;
    if (!best || hit.count > best.count || (hit.count === best.count && hit.first < best.first)) {
      best = { key, ...hit };
    }
  }
  return best?.key ?? null;
}

/** The face a mood word reads as, or null. */
export function expressionFromMood(mood: string | undefined): ExpressionKey | null {
  const m = (mood ?? '').toLowerCase().replace(/[’‘]/g, "'").trim();
  if (!m) return null;
  for (const key of PRIORITY) {
    const re = MOOD_CUES[key];
    const hit = m.match(re);
    if (hit && !NEGATION.test(m.slice(0, hit.index ?? 0))) return key;
  }
  return null;
}

/**
 * The face for one line. Their own action decides it; for the latest reply only,
 * their current mood fills in. Older lines never change after the fact.
 */
export function expressionFor(text: string, opts: { mood?: string; latest?: boolean } = {}): ExpressionKey | null {
  return expressionFromLine(text) ?? (opts.latest ? expressionFromMood(opts.mood) : null);
}

/** Missing faces fall back to a near one before the calm portrait. */
const FALLBACK: Partial<Record<ExpressionKey, ExpressionKey>> = { aroused: 'flirty', flirty: 'happy' };

/**
 * The picture to show for a face, or undefined to use the main portrait.
 * A face this person may not have here (heated outside an adult world, flirty
 * for someone not clearly adult) is never shown, even if one was made earlier,
 * and nothing stands in for it.
 */
export function expressionPicture(
  c: AgeSubject & Pick<Character, 'expressions'>,
  key: ExpressionKey | null,
  opts: { mature: boolean }
): string | undefined {
  const made = c.expressions;
  if (!key || !made) return undefined;
  const allowed = new Set(expressionsOffered(c, opts));
  // A face they may not have here shows nothing special, not a milder one.
  if (!allowed.has(key)) return undefined;
  let at: ExpressionKey | undefined = key;
  while (at) {
    if (allowed.has(at) && made[at]) return made[at];
    at = FALLBACK[at];
  }
  return undefined;
}

/** Short fingerprint so cached lines refresh when faces are added or removed. */
export function expressionsKey(c: Pick<Character, 'expressions'>): string {
  const made = c.expressions;
  if (!made) return '';
  return EXPRESSION_KEYS.map((k) => (made[k] ? `${k}:${made[k]!.length}` : '')).filter(Boolean).join(',');
}
