/**
 * Who wrote a piece of the world: the author, or the AI.
 *
 * When the AI writes a field it stores a fingerprint of that text under the field's key.
 * A field whose current text still matches its fingerprint is the AI's draft and may be
 * rewritten freely. Once anyone edits it, the fingerprint no longer matches and the text
 * is the author's. This needs no hook on the editors and survives sync and import, because
 * the fingerprint travels with the row and a stale one simply stops matching.
 *
 * What play established (continuity facts) is a third kind, kept in its own table.
 */

import type { Character, Location, Season, World } from './types';
import { bibleMarkTexts } from './ai/worldBible';

export type DraftMarks = Record<string, string>;

export type Origin = 'empty' | 'drafted' | 'author';

function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** FNV-1a over the normalized text. Short, stable, and enough to tell an edit apart. */
export function fingerprint(text: string): string {
  const s = normalize(text);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(36)}.${s.length.toString(36)}`;
}

/** A list field (example lines, anchors, rules) as one text for fingerprinting. */
export function listText(items: readonly string[] | undefined): string {
  return (items ?? []).map((item) => item.trim()).filter(Boolean).join('\n');
}

export function originOf(marks: DraftMarks | undefined, key: string, text: string): Origin {
  if (!normalize(text)) return 'empty';
  const mark = marks?.[key];
  return mark && mark === fingerprint(text) ? 'drafted' : 'author';
}

/** Free for the AI to rewrite: empty, or still exactly what the AI wrote. */
export function aiMayRewrite(marks: DraftMarks | undefined, key: string, text: string): boolean {
  return originOf(marks, key, text) !== 'author';
}

/**
 * Record what the AI just wrote. Keys whose text is empty are dropped, and marks for
 * other keys are kept, so stamping one field never changes the origin of another.
 */
export function stampDrafted(marks: DraftMarks | undefined, written: Record<string, string>): DraftMarks {
  const next: DraftMarks = { ...(marks ?? {}) };
  for (const [key, text] of Object.entries(written)) {
    if (normalize(text)) next[key] = fingerprint(text);
    else delete next[key];
  }
  return next;
}

/** Story-facing character fields, by mark key. Lists are joined one item per line. */
export const CHARACTER_TEXT_FIELDS = [
  'name', 'role', 'age', 'pronouns', 'appearance', 'mannerisms', 'backstory', 'summary', 'speechStyle',
  'exampleLines', 'traits', 'desires', 'lifeNow', 'fears', 'flaws', 'secrets', 'mustNotKnow', 'anchors', 'intimacy'
] as const;
export type CharacterTextField = typeof CHARACTER_TEXT_FIELDS[number];

export const PLACE_TEXT_FIELDS = ['name', 'summary', 'atmosphere', 'inhabitants', 'rules', 'hidden', 'currentState'] as const;
export type PlaceTextField = typeof PLACE_TEXT_FIELDS[number];

export const LIST_FIELDS = new Set(['exampleLines', 'anchors', 'rules']);

export function characterTexts(c: Partial<Character>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of CHARACTER_TEXT_FIELDS) {
    const v = (c as Record<string, unknown>)[key];
    out[key] = Array.isArray(v) ? listText(v as string[]) : typeof v === 'string' ? v : '';
  }
  return out;
}

export function placeTexts(l: Partial<Location>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of PLACE_TEXT_FIELDS) {
    const v = (l as Record<string, unknown>)[key];
    out[key] = Array.isArray(v) ? listText(v as string[]) : typeof v === 'string' ? v : '';
  }
  return out;
}

export function worldTexts(w: Pick<World, 'title' | 'line' | 'bible' | 'ai'>): Record<string, string> {
  return {
    title: w.title,
    line: w.line,
    rules: listText(w.ai?.narratorRules),
    ...bibleMarkTexts(w.bible)
  };
}

export function seasonTexts(s: Pick<Season, 'premise'>): Record<string, string> {
  return { premise: s.premise };
}

/**
 * Marks after the AI writes `after` over `before`. A key counts as the AI's only when it was
 * empty or already the AI's before this write: enriching the author's text does not make it
 * the AI's.
 */
export function stampAiWrite(
  marks: DraftMarks | undefined,
  before: Record<string, string>,
  after: Record<string, string>
): DraftMarks {
  const written: Record<string, string> = {};
  for (const [key, text] of Object.entries(after)) {
    if ((before[key] ?? '') === text) continue;
    if (aiMayRewrite(marks, key, before[key] ?? '')) written[key] = text;
  }
  const next = stampDrafted(marks, written);
  // Drop stale marks only for the keys this write covers; marks for other fields stand.
  for (const key of Object.keys(after)) {
    if (next[key] && next[key] !== fingerprint(after[key])) delete next[key];
  }
  return next;
}

/** Marks after a person approved new text: those keys are the author's from now on. */
export function stampAuthorWrite(marks: DraftMarks | undefined, keys: string[]): DraftMarks {
  const next: DraftMarks = { ...(marks ?? {}) };
  for (const key of keys) delete next[key];
  return next;
}

/**
 * A character draft with its marks: what the AI changed is the AI's, the rest keeps its origin.
 * With no row yet (a brand-new draft), everything it wrote is the AI's.
 */
export function withCharacterMarks(before: Character | undefined, sheet: Partial<Character>): Partial<Character> {
  const texts = (c: Partial<Character>) => ({ ...characterTexts(c), ...tieTexts(c) });
  const aiDraft = before
    ? stampAiWrite(before.aiDraft, texts(before), texts({ ...before, ...sheet }))
    : stampDrafted(undefined, texts(sheet));
  return { ...sheet, aiDraft };
}

/**
 * Each tie as a markable text, under "tie:<target id>": kind and note. An edit to either makes
 * the tie the author's, like any other field.
 */
export function tieTexts(c: Partial<Character>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of c.relationships ?? []) out[`tie:${r.targetId}`] = tieText(r);
  return out;
}

function tieText(r: { kind?: string; note?: string }): string {
  return `${r.kind ?? ''}\n${r.note ?? ''}`;
}

/** A tie the AI may replace: still as the AI wrote it, and not carrying a score play has moved. */
export function tieIsDrafted(c: Pick<Character, 'aiDraft'>, r: { targetId: string; kind: string; note: string; track?: true; locked?: true }): boolean {
  if (r.track || r.locked) return false;
  return originOf(c.aiDraft, `tie:${r.targetId}`, tieText(r)) === 'drafted';
}

/** A place draft with its marks, as withCharacterMarks. */
export function withPlaceMarks(before: Location | undefined, sheet: Partial<Location>): Partial<Location> {
  const aiDraft = before
    ? stampAiWrite(before.aiDraft, placeTexts(before), placeTexts({ ...before, ...sheet }))
    : stampDrafted(undefined, placeTexts(sheet));
  return { ...sheet, aiDraft };
}

/** The season's marks after the AI wrote its premise (the opening). */
export function premiseMarks(season: Pick<Season, 'premise' | 'aiDraft'>, premise: string): DraftMarks {
  return stampAiWrite(season.aiDraft, seasonTexts(season), seasonTexts({ premise }));
}

/** The world's marks after the AI wrote its narrator rules. */
export function rulesMarks(world: Pick<World, 'title' | 'line' | 'bible' | 'ai' | 'aiDraft'>, rules: string[]): DraftMarks {
  return stampAiWrite(world.aiDraft, worldTexts(world), worldTexts({ ...world, ai: { ...world.ai, narratorRules: rules } }));
}
