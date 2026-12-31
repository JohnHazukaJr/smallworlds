/**
 * The live-memory pass trusts the model's JSON shape, and models bend it: a list comes back
 * as an object keyed by name ({"Ada": {...}}), a string list as one string, a name as a number.
 * Any of those used to throw inside the pass ("(drafts ?? []) is not iterable"), which was
 * then reported as a network error and the turn's memory was lost. Everything is reshaped
 * here once, so the code after it can rely on the declared types.
 */

import type { MemoryDraft } from '../npcMemory';
import type { MovedTo } from '../samePlace';
import type { ThingRow } from '../things';
import type { CurrentMoveRow } from './currents';
import { cleanRow, isPlainObject, rowList, textList, type Row } from './modelShape';

export interface LiveMemoryResult {
  updates?: Array<{
    name?: string;
    goal?: string;
    emotion?: string;
    location?: string;
    condition?: string;
    wearing?: string;
  }>;
  scene?: string[];
  ties?: Array<{ from?: string; to?: string; kind?: string; note?: string }>;
  facts?: string[];
  threads?: string[];
  place?: { name?: string; currentState?: string; atmosphere?: string };
  movedTo?: MovedTo | null;
  /** Where everyone in the scene, and everyone the newest beats name, is at the end of them. */
  people?: Array<{ name?: string; now?: string; /** Someone new: what they are, and how old. */ who?: unknown; age?: unknown }>;
  /** In-scene people who swapped phone numbers with the player in the newest beats (Messages). */
  numbers?: string[];
  knowledge?: Array<{ name?: string; nowKnows?: string }>;
  memories?: MemoryDraft[];
  things?: ThingRow[];
  suggestions?: string[];
  bonds?: Array<{ name?: string; shift?: number; reason?: string }>;
  goals?: Array<{ index?: number; text?: string; shift?: number; reason?: string }>;
  currents?: CurrentMoveRow[];
  /** Numbers of listed directions that have played out. */
  directionsDone?: number[];
  /** Numbers of listed open threads the story has settled. */
  threadsDone?: number[];
  /** Numbers of listed open threads that restate an earlier listed one. */
  threadsRepeated?: number[];
  /** The newest beats closed a scene that ends the chapter. */
  chapterDone?: boolean;
  /** The story's clock at the end of the newest beats, "HH:MM", and how many days on (see storyClock.ts). */
  time?: string;
  daysLater?: number;
}

const ROW_FIELDS = ['people', 'updates', 'ties', 'knowledge', 'memories', 'things', 'bonds', 'goals', 'currents'] as const;
const TEXT_LIST_FIELDS = ['scene', 'suggestions', 'numbers'] as const;
/** Notes for good, each with whether it will still matter later. */
const LASTING_FIELDS = [['facts', 'fact'], ['threads', 'thread']] as const;
const OBJECT_FIELDS = ['place', 'movedTo'] as const;
/** Numbers into a list the prompt showed, counted from 1. */
const NUMBER_LIST_FIELDS = ['directionsDone', 'threadsDone', 'threadsRepeated'] as const;

/** Whole numbers from 1 up, whether the model sent a list, one number, or numbers as text. */
function listNumbers(v: unknown): number[] {
  return (Array.isArray(v) ? v : [v])
    .map((n) => Math.round(Number(n)))
    .filter((n) => Number.isFinite(n) && n >= 1);
}

const passing = (row: unknown) => isPlainObject(row) && /^\s*(?:no|false)\b/i.test(String(row.later ?? ''));

/** The texts worth keeping. One that says itself it will not matter later is left out; a bare text is taken as it is. */
function lastingTexts(v: unknown, key: string): string[] {
  const rows = Array.isArray(v) ? v : [v];
  return textList(rows.flatMap((row) => (isPlainObject(row) ? (passing(row) ? [] : [row[key] ?? row.text ?? row.note]) : [row])));
}

export function normalizeLiveMemory(raw: unknown): LiveMemoryResult {
  const src = isPlainObject(raw) ? raw : {};
  const out: Row = {};
  for (const k of ROW_FIELDS) if (k in src) out[k] = rowList(src[k]);
  if (Array.isArray(out.knowledge)) out.knowledge = out.knowledge.filter((row) => !passing(row));
  for (const k of TEXT_LIST_FIELDS) if (k in src) out[k] = textList(src[k]);
  for (const [k, key] of LASTING_FIELDS) if (k in src) out[k] = lastingTexts(src[k], key);
  if ('chapterDone' in src) out.chapterDone = src.chapterDone === true || src.chapterDone === 'true';
  if (typeof src.time === 'string') out.time = src.time;
  if (Number(src.daysLater) >= 1) out.daysLater = Math.floor(Number(src.daysLater));
  for (const k of NUMBER_LIST_FIELDS) if (k in src) out[k] = listNumbers(src[k]);
  for (const k of OBJECT_FIELDS) {
    if (!(k in src)) continue;
    const v = src[k];
    if (isPlainObject(v)) out[k] = cleanRow(v);
    else if (k === 'movedTo' && typeof v === 'string' && v.trim()) out[k] = { place: v };
    else if (k === 'movedTo') out[k] = null;
  }
  return out as LiveMemoryResult;
}
