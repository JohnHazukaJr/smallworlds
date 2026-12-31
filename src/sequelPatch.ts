/**
 * The changes a sequel proposes, as rows to review, and how ticked rows are applied.
 *
 * A sequel may change only story text: who people are now, how they stand, their ties, whether
 * they have gone; what places are like now; the world notes' sections; how things in the lorebook
 * stand; and the background people, some of whom a new season brings. It can never touch a
 * picture, a voice, a name, the looks, or any setting: those fields are not on the lists below, so
 * a model reply naming them is ignored, and apply writes field patches only. How much older
 * everyone is comes from the calendar, never from a model (see ageing.ts).
 */
import { DEPARTED_LOCATION } from './ai/characterWeight';
import { rowList } from './ai/modelShape';
import { findPerson } from './ai/nameMatch';
import { BIBLE_SECTIONS, sectionBody, withSection, type BibleSectionKey } from './ai/worldBible';
import { yearsOn } from './ageing';
import { LORE_NOW_MAX, loreNamed } from './lore';
import { placeMeant } from './samePlace';
import type { Character, CharacterState, Location, LoreEntry, OpenThread, Relationship, WalkOn, World } from './types';
import { WALK_ON_MAX, walkOnsFrom, walkOnTag, withinCap, type WalkOnDraft } from './walkOns';
import { clip } from './words';

export const SEQUEL_SHEET_FIELDS = ['role', 'summary', 'backstory', 'lifeNow', 'traits', 'desires', 'fears', 'flaws', 'secrets', 'mustNotKnow'] as const;
export const SEQUEL_STATE_FIELDS = ['goal', 'emotion', 'location', 'condition'] as const;
export const SEQUEL_PLACE_FIELDS = ['summary', 'currentState', 'atmosphere', 'inhabitants', 'hidden'] as const;
/** Most new faces one season brings. */
const NEW_FACES = 4;

type SheetField = typeof SEQUEL_SHEET_FIELDS[number];
type StateField = typeof SEQUEL_STATE_FIELDS[number];
type PlaceField = typeof SEQUEL_PLACE_FIELDS[number];

const FIELD_LABEL: Record<string, string> = {
  role: 'Role', summary: 'Summary', backstory: 'Backstory', traits: 'Traits', desires: 'Wants', fears: 'Fears',
  flaws: 'Flaws', secrets: 'Secrets', mustNotKnow: 'Must not know', lifeNow: 'Life lately',
  goal: 'Working toward', emotion: 'Feeling', location: 'Where they are', condition: 'Condition',
  currentState: 'As it is now', atmosphere: 'Atmosphere', inhabitants: 'Who is here', hidden: 'History and secrets'
};

/** One proposed change, shown with its before and after; applied only while `on`. */
export type SequelChange = {
  id: string;
  /** Who or what it is about, as shown: "Mara", "The Mill", "World notes". */
  label: string;
  /** What changes, as shown: "Wants", "Tie to Ada", "Leaves the story". */
  fieldLabel: string;
  before: string;
  after: string;
  reason: string;
  on: boolean;
} & (
  | { kind: 'sheet'; personId: string; field: SheetField }
  | { kind: 'state'; personId: string; field: StateField }
  | { kind: 'tie'; personId: string; toId: string; tieKind: string; tieNote: string }
  | { kind: 'gone'; personId: string }
  | { kind: 'place'; placeId: string; field: PlaceField }
  | { kind: 'bible'; section: BibleSectionKey }
  | { kind: 'thread'; threadId: string }
  | { kind: 'ages'; people: Array<{ id: string; age: string }> }
  | { kind: 'walkOn'; walkOnId: string; field: 'role' | 'brief' | 'placeId'; value: string }
  | { kind: 'walkOnGone'; walkOnId: string }
  | { kind: 'walkOnNew'; draft: WalkOnDraft }
  | { kind: 'lore'; entryId: string }
);

const clean = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const wordsOf = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Word for word the same. A comma moved is no change to look at. */
const same = (a: string, b: string) => wordsOf(a) === wordsOf(b);
const byName = <T,>(name: string, items: T[], nameOf: (x: T) => string) => {
  const key = name.trim().toLowerCase();
  return key ? items.find((x) => nameOf(x).trim().toLowerCase() === key) : undefined;
};
const isSheetField = (f: string): f is SheetField => (SEQUEL_SHEET_FIELDS as readonly string[]).includes(f);
const isStateField = (f: string): f is StateField => (SEQUEL_STATE_FIELDS as readonly string[]).includes(f);
const isPlaceField = (f: string): f is PlaceField => (SEQUEL_PLACE_FIELDS as readonly string[]).includes(f);

/** A person's reply: `{ name, changes: [{ field, value, why }], ties: [{ to, kind, note, why }], gone: "why" }`. */
export function personChanges(person: Character, reply: Record<string, unknown>, cast: Character[]): SequelChange[] {
  const out: SequelChange[] = [];
  const label = person.name.trim() || 'Someone';
  for (const row of rowList<Record<string, unknown>>(reply.changes)) {
    const field = clean(row.field);
    const after = clean(row.value);
    const reason = clean(row.why);
    if (!after) continue;
    if (isSheetField(field)) {
      const before = clean(person[field]);
      if (same(before, after)) continue;
      out.push({ id: `${person.id}:${field}`, kind: 'sheet', personId: person.id, field, label, fieldLabel: FIELD_LABEL[field], before, after, reason, on: true });
    } else if (isStateField(field)) {
      const before = clean(person.state?.[field]);
      if (same(before, after)) continue;
      out.push({ id: `${person.id}:state:${field}`, kind: 'state', personId: person.id, field, label, fieldLabel: FIELD_LABEL[field], before, after, reason, on: true });
    }
    // Anything else (a picture, the voice, the name, a setting) is not the sequel's to change.
  }
  for (const row of rowList<Record<string, unknown>>(reply.ties)) {
    const to = byName(clean(row.to), cast, (c) => c.name);
    if (!to || to.id === person.id) continue;
    const tieKind = clean(row.kind);
    const tieNote = clean(row.note);
    if (!tieKind && !tieNote) continue;
    const had = person.relationships.find((r) => r.targetId === to.id);
    if (had?.locked) continue;
    const before = had ? [had.kind, had.note].filter(Boolean).join(': ') : '';
    const after = [tieKind || had?.kind || '', tieNote].filter(Boolean).join(': ');
    if (same(before, after)) continue;
    out.push({
      id: `${person.id}:tie:${to.id}`, kind: 'tie', personId: person.id, toId: to.id, tieKind: tieKind || had?.kind || 'linked', tieNote,
      label, fieldLabel: `Tie to ${to.name.trim()}`, before, after, reason: clean(row.why), on: true
    });
  }
  const gone = reply.gone;
  if (!person.isPlayer && (gone === true || clean(gone))) {
    out.push({
      id: `${person.id}:gone`, kind: 'gone', personId: person.id, label, fieldLabel: 'Leaves the story',
      before: 'In the story', after: 'Gone this season', reason: typeof gone === 'string' ? gone.trim() : '', on: true
    });
  }
  return out;
}

/** A place's reply: `{ name, changes: [{ field, value, why }] }`. */
export function placeChanges(place: Location, reply: Record<string, unknown>): SequelChange[] {
  const out: SequelChange[] = [];
  const label = place.name.trim() || 'A place';
  for (const row of rowList<Record<string, unknown>>(reply.changes)) {
    const field = clean(row.field);
    const after = clean(row.value);
    if (!after || !isPlaceField(field)) continue;
    const before = clean(place[field]);
    if (same(before, after)) continue;
    out.push({ id: `${place.id}:${field}`, kind: 'place', placeId: place.id, field, label, fieldLabel: FIELD_LABEL[field], before, after, reason: clean(row.why), on: true });
  }
  return out;
}

/** The world notes' reply: `[{ section, text, why }]`, one row per section that changed. */
export function bibleChanges(bible: string, reply: unknown): SequelChange[] {
  const out: SequelChange[] = [];
  for (const row of rowList<Record<string, unknown>>(reply)) {
    const def = BIBLE_SECTIONS.find((s) => s.key === clean(row.section) || [s.title.toLowerCase(), ...s.aliases].includes(clean(row.section).toLowerCase()));
    const after = clean(row.text);
    if (!def || !after) continue;
    const before = sectionBody(bible, def.key);
    if (same(before, after) || out.some((c) => c.kind === 'bible' && c.section === def.key)) continue;
    out.push({ id: `bible:${def.key}`, kind: 'bible', section: def.key, label: 'World notes', fieldLabel: def.title, before, after, reason: clean(row.why), on: true });
  }
  return out;
}

/** Everyone's age the years gone by later, as one change. Whoever would turn 18 is named and left as they are. */
export function agesChange(people: ReadonlyArray<{ id: string; name: string; age?: string }>, years: number): SequelChange | null {
  const older = people.flatMap((p) => {
    const next = p.name.trim() ? yearsOn(p.age ?? '', years) : null;
    return next ? [{ id: p.id, name: p.name.trim(), ...next }] : [];
  });
  const moved = older.filter((p) => !p.grown);
  const grown = older.filter((p) => p.grown).map((p) => p.name);
  if (moved.length === 0) return null;
  return {
    id: 'ages', kind: 'ages', people: moved.map(({ id, age }) => ({ id, age })), label: 'Everyone', fieldLabel: years === 1 ? 'A year older' : `${years} years older`,
    before: '', after: moved.map((p) => `${p.name}, ${p.age}`).join('; '), on: true,
    reason: grown.length ? `Not changed: ${grown.join(', ')}. Turning 18 is yours to write on their sheet.` : ''
  };
}

/** What became of the background people: `{ people: [{ name, changes: [{ field, value, why }], gone }], new: [{ name, role, age, brief, voice, place, why }] }`. */
export function backgroundChanges(
  world: Pick<World, 'walkOns' | 'writtenOut'>, reply: Record<string, unknown>, around: { cast: readonly Character[]; places: readonly Location[] }
): SequelChange[] {
  const walkOns = world.walkOns ?? [];
  const out: SequelChange[] = [];
  const placeOf = (name: string) => placeMeant(name, around.places, { people: around.cast });
  const short = (v: unknown, max: number) => clip(clean(v), max);
  for (const row of rowList<Record<string, unknown>>(reply.people)) {
    const w = findPerson(walkOns, clean(row.name));
    if (!w || out.some((c) => 'walkOnId' in c && c.walkOnId === w.id)) continue;
    const label = w.name.trim();
    if (row.gone === true || clean(row.gone)) {
      out.push({ id: `${w.id}:gone`, kind: 'walkOnGone', walkOnId: w.id, label, fieldLabel: 'Leaves the story', before: walkOnTag(w), after: 'Gone this season', reason: clean(row.gone), on: true });
      continue;
    }
    for (const change of rowList<Record<string, unknown>>(row.changes)) {
      const field = clean(change.field).toLowerCase();
      const reason = clean(change.why);
      if (field === 'place') {
        const place = placeOf(clean(change.value));
        if (!place || place.id === w.placeId) continue;
        const before = around.places.find((p) => p.id === w.placeId)?.name.trim() ?? '';
        out.push({ id: `${w.id}:place`, kind: 'walkOn', walkOnId: w.id, field: 'placeId', value: place.id, label, fieldLabel: 'Usually at', before, after: place.name.trim(), reason, on: true });
      } else if (field === 'role' || field === 'brief') {
        const before = clean(w[field]);
        const after = short(change.value, WALK_ON_MAX[field]);
        if (!after || same(before, after)) continue;
        out.push({ id: `${w.id}:${field}`, kind: 'walkOn', walkOnId: w.id, field, value: after, label, fieldLabel: field === 'role' ? 'Role' : 'Who they are', before, after, reason, on: true });
      }
    }
  }
  const faces = rowList<Record<string, unknown>>(reply.new, 'brief').slice(0, NEW_FACES * 2);
  const news = walkOnsFrom(faces as WalkOnDraft[], {
    taken: [...around.cast, ...walkOns, ...(world.writtenOut ?? [])], by: 'ai', now: 0, makeId: () => '', placeId: (name) => (name ? placeOf(name)?.id : undefined)
  }).slice(0, NEW_FACES);
  for (const w of news) {
    const place = around.places.find((p) => p.id === w.placeId)?.name.trim() ?? '';
    out.push({
      id: `new:${w.name.toLowerCase()}`, kind: 'walkOnNew', draft: { name: w.name, role: w.role, age: w.age, brief: w.brief, voice: w.voice, place }, label: walkOnTag(w), fieldLabel: 'New this season',
      before: '', after: [w.brief, place ? `Usually at ${place}.` : ''].filter(Boolean).join(' '), reason: clean(faces.find((f) => same(clean(f.name), w.name))?.why), on: true
    });
  }
  return out;
}

/** How things in the lorebook stand as the season opens: `[{ name, now, why }]`. What they are stays as it was written. */
export function loreChanges(lore: readonly LoreEntry[] | undefined, reply: unknown): SequelChange[] {
  const out: SequelChange[] = [];
  for (const row of rowList<Record<string, unknown>>(reply, 'now')) {
    const entry = loreNamed(lore, clean(row.name));
    const after = clip(clean(row.now), LORE_NOW_MAX);
    if (!entry || !after || same(entry.now ?? '', after) || same(entry.text, after) || out.some((c) => c.kind === 'lore' && c.entryId === entry.id)) continue;
    out.push({ id: `lore:${entry.id}`, kind: 'lore', entryId: entry.id, label: entry.name.trim(), fieldLabel: 'As it stands now', before: clean(entry.now), after, reason: clean(row.why), on: true });
  }
  return out;
}

/** Threads the plan calls settled, by their number in the list it was shown. */
export function threadChanges(listed: OpenThread[], reply: unknown): SequelChange[] {
  const out: SequelChange[] = [];
  for (const row of rowList<Record<string, unknown>>(reply)) {
    const t = listed[Math.round(Number(row.n)) - 1];
    if (!t || t.pinned || out.some((c) => c.kind === 'thread' && c.threadId === t.id)) continue;
    out.push({ id: `thread:${t.id}`, kind: 'thread', threadId: t.id, label: 'Thread', fieldLabel: 'Settled', before: t.text, after: 'Resolved', reason: clean(row.why), on: true });
  }
  return out;
}

/** The ages that were ticked, by whose they are. */
const agesOf = (rows: readonly SequelChange[]) => new Map(rows.flatMap((r) => (r.on && r.kind === 'ages' ? r.people.map((p) => [p.id, p.age] as const) : [])));

/** Everyone of the cast the ticked rows are about. */
export const changedPeople = (rows: readonly SequelChange[]): Set<string> =>
  new Set([...rows.flatMap((r) => (r.on && 'personId' in r ? [r.personId] : [])), ...agesOf(rows).keys()]);

/** The field patch for one person from the ticked rows about them. Only listed fields, never a whole row. */
export function personPatch(person: Character, rows: SequelChange[]): Partial<Character> | null {
  const mine = rows.filter((r) => r.on && 'personId' in r && r.personId === person.id);
  const age = agesOf(rows).get(person.id);
  if (mine.length === 0 && !age) return null;
  const patch: Partial<Character> = age ? { age } : {};
  let state: CharacterState | null = null;
  let ties: Relationship[] | null = null;
  for (const r of mine) {
    if (r.kind === 'sheet' && isSheetField(r.field)) patch[r.field] = r.after;
    else if (r.kind === 'state' && isStateField(r.field)) state = { ...(state ?? person.state), [r.field]: r.after };
    else if (r.kind === 'gone') state = { ...(state ?? person.state), location: DEPARTED_LOCATION };
    else if (r.kind === 'tie') {
      const list: Relationship[] = ties ?? [...person.relationships];
      const at = list.findIndex((x) => x.targetId === r.toId);
      if (at >= 0) {
        // Scores, pace and tracking stay as they are; only how the tie reads changes.
        if (!list[at].locked) list[at] = { ...list[at], kind: r.tieKind, note: r.tieNote };
      } else {
        list.push({ targetId: r.toId, kind: r.tieKind, note: r.tieNote });
      }
      ties = list;
    }
  }
  if (state) patch.state = state;
  if (ties) patch.relationships = ties;
  return Object.keys(patch).length > 0 ? patch : null;
}

/** The field patch for one place from the ticked rows about it. */
export function placePatch(place: Location, rows: SequelChange[]): Partial<Location> | null {
  const patch: Partial<Location> = {};
  for (const r of rows) {
    if (r.on && r.kind === 'place' && r.placeId === place.id && isPlaceField(r.field)) patch[r.field] = r.after;
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/** The world notes with the ticked sections replaced; the author's own notes above them stay. */
export function bibleWith(bible: string, rows: SequelChange[]): string | null {
  let next = bible;
  for (const r of rows) if (r.on && r.kind === 'bible') next = withSection(next, r.section, r.after);
  return next === bible ? null : next;
}

/** What the ticked rows change on the world's own row: its notes, its lorebook, its background people. Null when nothing. */
export function worldPatch(world: World, rows: SequelChange[], around: { cast: readonly Character[]; places: readonly Location[]; now: number }): Partial<World> | null {
  const patch: Partial<World> = {};
  const bible = bibleWith(world.bible, rows);
  if (bible !== null) patch.bible = bible;
  const on = rows.filter((r) => r.on);
  const now = new Map(on.flatMap((r) => (r.kind === 'lore' ? [[r.entryId, r.after] as const] : [])));
  if (now.size > 0) patch.lore = (world.lore ?? []).map((e) => (now.has(e.id) ? { ...e, now: now.get(e.id)! } : e));
  const ages = agesOf(rows);
  const gone = new Set(on.flatMap((r) => (r.kind === 'walkOnGone' ? [r.walkOnId] : [])));
  const before = world.walkOns ?? [];
  const list = before.filter((w) => !gone.has(w.id)).map((w): WalkOn => {
    const mine = on.flatMap((r) => (r.kind === 'walkOn' && r.walkOnId === w.id ? [[r.field, r.value] as const] : []));
    const age = ages.get(w.id);
    return mine.length || age ? { ...w, ...(age ? { age } : {}), ...Object.fromEntries(mine) } : w;
  });
  const placeId = (name: string) => around.places.find((p) => same(p.name, name))?.id;
  list.push(...walkOnsFrom(on.flatMap((r) => (r.kind === 'walkOnNew' ? [r.draft] : [])), { taken: [...around.cast, ...list], by: 'ai', now: around.now, placeId }));
  if (list.length !== before.length || list.some((w, i) => w !== before[i])) patch.walkOns = withinCap(list);
  return Object.keys(patch).length > 0 ? patch : null;
}

/** Threads to resolve: the ticked "settled" rows. */
export function settledThreadIds(rows: SequelChange[]): string[] {
  return rows.flatMap((r) => (r.on && r.kind === 'thread' ? [r.threadId] : []));
}
