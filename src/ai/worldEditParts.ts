/**
 * "Suggest a change" for what a world keeps beside its people and places: the lorebook, background
 * people, the things that matter, and the season's plan. What the AI is shown of them, what it may
 * change, and how a ticked change is made. worldEdit.ts asks, lists the changes, and takes them back.
 */
import { db, uid } from '../db';
import { alsoOut } from '../leaving';
import { LORE_CAP, LORE_NAME_MAX, LORE_NOW_MAX, LORE_TEXT_MAX, loreEdited, loreFor, loreNamed } from '../lore';
import { placeMeant } from '../samePlace';
import { planParts, withPart } from '../storyline';
import { keepsThings, thingCalled, thingChanged, thingLists, thingsByName, whereItIs, whereNow, withinCap as roomForThings } from '../things';
import type { Episode, InventoryItem, Location, LoreEntry, Season, Storyline, WalkOn, World } from '../types';
import { WALK_ON_MAX, walkOnsFrom, walkOnTag, withinCap, withoutGuest } from '../walkOns';
import { clip } from '../words';
import { findPerson } from './nameMatch';
import type { Proposed, WorldChange, WorldSnapshot } from './worldEdit';

type Snap = Pick<WorldSnapshot, 'world' | 'season' | 'characters' | 'locations'>;

/** What one request shows in full of a long list, in characters. */
const LORE_SHOWN = 14_000;
const PEOPLE_SHOWN = 8_000;

const flat = (text: string | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();
const placeOf = (snap: Snap, id: string | null | undefined) => snap.locations.find((p) => p.id === id)?.name.trim() ?? '';
const thingsOf = (snap: Snap) => (keepsThings(snap.world, snap.characters, snap.locations) ? thingsByName(snap.characters, snap.locations) : []);

// ---------- what the AI is told ----------

const loreLine = (e: LoreEntry) => `${e.name.trim()}: ${[flat(e.text), e.now?.trim() ? `Now: ${flat(e.now)}` : ''].filter(Boolean).join(' ')}`;
const personLine = (w: WalkOn, snap: Snap) => {
  const at = placeOf(snap, w.placeId);
  return `${walkOnTag(w)}${at ? `, at ${at}` : ''}: ${[flat(w.brief), w.voice?.trim() ? `Voice: ${flat(w.voice)}` : ''].filter(Boolean).join(' ')}`;
};

/** As many as fit, those the request is about first. The rest are only named, so nothing is rewritten that was not read. */
function inFull<T>(all: readonly T[], line: (x: T) => string, terms: readonly string[], max: number): { full: T[]; rest: T[] } {
  const about = (x: T) => { const said = line(x).toLowerCase(); return terms.some((t) => said.includes(t.toLowerCase())); };
  const full: T[] = [];
  const rest: T[] = [];
  let left = max;
  for (const x of [...all].sort((a, b) => Number(about(b)) - Number(about(a)))) {
    left -= line(x).length;
    (left >= 0 ? full : rest).push(x);
  }
  return { full, rest };
}
const loreShown = (snap: Snap, terms: readonly string[]) => inFull(snap.world.lore ?? [], loreLine, terms, LORE_SHOWN);
const peopleShown = (snap: Snap, terms: readonly string[]) => inFull(snap.world.walkOns ?? [], (w) => personLine(w, snap), terms, PEOPLE_SHOWN);

/** The targets a world's own parts add, and what the AI needs to know to use them. It is not told of a part this world does not have. */
export function partRules(snap: Snap): { targets: string[]; rules: string } {
  const met = !!snap.world.walkOns?.length;
  const lore = !!snap.world.lore?.length;
  const things = keepsThings(snap.world, snap.characters, snap.locations);
  const plan = !!snap.season.storyline;
  return {
    targets: [
      ...(met ? ['background:<exact name>', 'remove-background:<exact name>'] : []), 'new-background',
      ...(lore ? ['lore:<exact name>', 'new-lore', 'remove-lore:<exact name>'] : []),
      ...(things ? ['thing:<exact name>', 'new-thing', 'remove-thing:<exact name>'] : []),
      ...(plan ? ['plan:<number>', 'plan'] : [])
    ],
    rules: [
      '- "new-background" is somebody met in passing, with no sheet: a barman, a guard, a classmate. Give their "name", "role", "age", "inside" (the place they are usually at), and as text one line on how they look or act. ' +
        `Somebody the story is about is a "new-character".${met ? ' Fields of a background person: role, age, brief, voice, place, name.' : ''}`,
      lore ? '- A lorebook entry is what people here commonly know of one thing, in a few sentences that stand alone. Fields: text, now (how it stands since the story changed it), name. ' +
        '"new-lore" is for something with a name of its own that will come up again; how the world works as a whole stays in the bible.' : '',
      things ? '- Fields of a thing: note (what it is), where (who has it, or the place and the spot), name. For a "new-thing" the text is the note, and "inside" says where it is.' : '',
      plan ? '- The season\'s plan is numbered: "plan:<number>" rewrites that line, where a name or a fact in it changes. When the season itself should go another way, send one "plan" instead, its text a sentence for whoever plans it again.' : ''
    ].filter(Boolean).map((r) => `${r}\n`).join('')
  };
}

/** These parts of the world as the AI reads them. */
export function partListing(snap: Snap, terms: readonly string[]): string {
  const people = peopleShown(snap, terms);
  const lore = loreShown(snap, terms);
  const part = (title: string, rows: string[], others: string[] = []) =>
    (rows.length ? `${title}:\n${rows.join('\n')}${others.length ? `\n(Also there, not shown: ${others.join(', ')})` : ''}\n\n` : '');
  return part('Background people', people.full.map((w) => `- ${personLine(w, snap)}`), people.rest.map((w) => w.name.trim())) +
    part('Lorebook', lore.full.map((e) => `- ${loreLine(e)}`), lore.rest.map((e) => e.name.trim())) +
    part('Things that matter', thingsOf(snap).map((t) => `- ${t.called}${t.item.note?.trim() ? ` (${flat(t.item.note)})` : ''}: ${whereItIs(t)}`)) +
    part('The season\'s plan, still to come', planParts(snap.season.storyline ?? NO_PLAN).map((p, i) => `${i + 1}. ${p.title}: ${flat(p.text)}`));
}
const NO_PLAN: Storyline = { question: '', ending: '', lines: [] };
const NOTHING: InventoryItem = { id: '', name: '', qty: 1 };

/** Names in a request that these parts know. */
export function partTerms(request: string, snap: Snap): string[] {
  const said = request.toLowerCase();
  const word = (w: string) => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').test(request);
  return [
    ...(snap.world.walkOns ?? []).flatMap((w) => {
      const name = w.name.trim();
      const last = name.split(/\s+/).at(-1) ?? '';
      return name && said.includes(name.toLowerCase()) ? [name] : last.length > 2 && word(last) ? [last] : [];
    }),
    ...loreFor(snap.world.lore, [request], 6).map((e) => e.name.trim()),
    ...thingsOf(snap).map((t) => t.item.name.trim()).filter((name) => name.length > 2 && said.includes(name.toLowerCase()))
  ];
}

/** Every text in these parts, under the target that would change it. */
export function partTexts(snap: Snap): Array<{ where: string; text: string }> {
  return [
    ...(snap.world.walkOns ?? []).map((w) => ({ where: `background:${w.name.trim()}`, text: personLine(w, snap) })),
    ...(snap.world.lore ?? []).map((e) => ({ where: `lore:${e.name.trim()}`, text: loreLine(e) })),
    ...thingsOf(snap).map((t) => ({ where: `thing:${t.called}`, text: [t.item.name, t.item.note, t.item.spot].filter(Boolean).join(' ') })),
    ...planParts(snap.season.storyline ?? NO_PLAN).map((p, i) => ({ where: `plan:${i + 1}`, text: p.text }))
  ];
}

// ---------- reading what it sent ----------

type LoreField = 'text' | 'now' | 'name';
type ThingField = 'note' | 'where' | 'name';
type PersonField = 'role' | 'age' | 'brief' | 'voice' | 'place' | 'name';

/** The field a word stands for. The first is meant when none is given. */
function fieldOf<F extends string>(said: string, fields: Record<F, string>, main: NoInfer<F>): F | null {
  const t = said.trim().toLowerCase();
  if (!t) return main;
  return (Object.keys(fields) as F[]).find((f) => f === t || fields[f].split(' ').includes(t)) ?? null;
}
const LORE_FIELDS: Record<LoreField, string> = { text: 'summary description note entry', now: 'currentstate state', name: 'title' };
const THING_FIELDS: Record<ThingField, string> = { note: 'text summary description about', where: 'place holder owner location inside with spot', name: 'title' };
const PERSON_FIELDS: Record<PersonField, string> = {
  brief: 'text summary description who appearance traits', role: 'job', age: 'years', voice: 'speech speechstyle', place: 'where inside location', name: 'title'
};

const LORE_SAYS: Record<LoreField, string> = { text: '', now: ', as it stands now', name: ', its name' };
const THING_SAYS: Record<ThingField, string> = { note: 'what it is', where: 'where it is', name: 'its name' };

const wroteLore = (e: LoreEntry) => (e.by === 'ai' ? 'drafted' : e.by === 'story' ? 'play' : 'author') as Proposed['origin'];
const wrotePerson = (w: WalkOn) => (w.by === 'ai' ? 'drafted' : w.by === 'story' ? 'play' : 'author') as Proposed['origin'];

const personText = (w: WalkOn, f: PersonField, snap: Snap): string => (f === 'place' ? placeOf(snap, w.placeId) : flat(w[f]));
type NamedThing = ReturnType<typeof thingsByName>[number];
const thingText = (t: NamedThing, f: ThingField): string => (f === 'where' ? whereItIs(t) : flat(t.item[f]));

/** One row as the AI sent it, its target split in two. */
export interface PartRow { kind: string; ref: string; field: string; text: string; name: string; inside: string; role: string; age: string; why: string }

/** What the same proposal adds, by name: a thing may go to somebody who is not here yet. */
export interface PartNews { people: readonly string[]; places: readonly string[] }

/** A row about one of these parts as a change, or why it can't be used. Null when it is about something else. */
export function partChange(row: PartRow, snap: Snap, terms: readonly string[], news: PartNews): Proposed | string | null {
  const { world, characters, locations } = snap;
  const { kind, ref, text, why } = row;
  const target = `${kind}:${ref}`;
  const walkOns = world.walkOns ?? [];
  const lore = world.lore ?? [];
  const around = { people: characters, places: locations, here: new Set<string>(), walkOns };
  const newName = (said: string, names: readonly string[]) => names.find((n) => flat(said).toLowerCase().includes(n.trim().toLowerCase()));
  /** Where a thing goes, as it is shown and as it is looked up again when the change is made. */
  const whereTo = (said: string): string | null => {
    const to = whereNow(said, around);
    if (!to || to === 'gone') return newName(said, [...news.people, ...news.places]) ? flat(said) : null;
    const person = characters.find((c) => c.id === to.id);
    return whereItIs(person ? { item: NOTHING, with: person.name.trim() || 'you' } : { item: { ...NOTHING, spot: flat(to.spot) }, at: placeOf(snap, to.id) });
  };

  switch (kind) {
    case 'background': {
      const w = findPerson(walkOns, ref);
      const f = fieldOf(row.field, PERSON_FIELDS, 'brief');
      if (!w || !f || !text) return target;
      if (peopleShown(snap, terms).rest.includes(w)) return `${w.name.trim()} (not read this time: name them in your request)`;
      const into = f === 'place' ? placeMeant(text, locations, { people: characters })?.name.trim() ?? newName(text, news.places) : '';
      if (f === 'place' && !into) return `${w.name.trim()} at ${clip(text, 40)} (no such place)`;
      return {
        kind, targetId: w.id, name: w.name.trim(), field: f, label: `${w.name.trim()} · ${f === 'brief' ? 'what they are like' : f}`,
        before: personText(w, f, snap), after: f === 'place' ? into! : clip(text, WALK_ON_MAX[f]), why, origin: wrotePerson(w)
      };
    }
    case 'new-background': {
      const name = clip(row.name || ref, WALK_ON_MAX.name);
      if (!name || !(text || row.role)) return target;
      if (findPerson([...characters, ...walkOns], name)) return `${name} (already here)`;
      const at = placeMeant(row.inside, locations, { people: characters })?.name.trim() ?? newName(row.inside, news.places) ?? '';
      const said = { role: clip(row.role, WALK_ON_MAX.role), age: clip(row.age, WALK_ON_MAX.age), brief: clip(text, WALK_ON_MAX.brief), place: at };
      return {
        kind, name, label: `New background person · ${name}`, before: '', said, why, origin: 'empty',
        after: [[said.role, said.age].filter(Boolean).join(', '), at ? `Usually at ${at}` : '', said.brief].filter(Boolean).map((s) => `${s.replace(/[.]$/, '')}.`).join(' ')
      };
    }
    case 'remove-background': {
      const w = findPerson(walkOns, ref);
      return w ? { kind, targetId: w.id, name: w.name.trim(), label: `Remove ${w.name.trim()}`, before: w.name, after: '', why, origin: 'author' } : target;
    }
    case 'lore': {
      const e = loreNamed(lore, ref);
      const f = fieldOf(row.field, LORE_FIELDS, 'text');
      if (!e || !f || (!text && !(f === 'now' && e.now))) return target;
      if (f === 'text' && loreShown(snap, terms).rest.includes(e)) return `${e.name.trim()} (not read this time: name it in your request)`;
      return {
        kind, targetId: e.id, name: e.name.trim(), field: f, label: `Lorebook · ${e.name.trim()}${LORE_SAYS[f]}`,
        before: flat(e[f]), after: clip(text, { text: LORE_TEXT_MAX, now: LORE_NOW_MAX, name: LORE_NAME_MAX }[f]), why, origin: wroteLore(e)
      };
    }
    case 'new-lore': {
      const name = clip(row.name || ref, LORE_NAME_MAX);
      if (!name || !text) return target;
      if (loreNamed(lore, name)) return `${name} (already in the lorebook)`;
      return { kind, name, label: `New lorebook entry · ${name}`, before: '', after: clip(text, LORE_TEXT_MAX), why, origin: 'empty' };
    }
    case 'remove-lore': {
      const e = loreNamed(lore, ref);
      return e ? { kind, targetId: e.id, name: e.name.trim(), label: `Remove ${e.name.trim()} from the lorebook`, before: e.name, after: '', why, origin: 'author' } : target;
    }
    case 'thing': {
      const t = thingCalled(thingsOf(snap), ref);
      const f = fieldOf(row.field, THING_FIELDS, 'note');
      if (!t || !f || !text) return target;
      const after = f === 'where' ? whereTo(text) : clip(text, f === 'name' ? 60 : 160);
      if (!after) return `${t.called} to ${clip(text, 40)} (nobody and nowhere by that name)`;
      return {
        kind, targetId: t.item.id, name: t.called, field: f, label: `${t.called} · ${THING_SAYS[f]}`, before: thingText(t, f), after, why,
        origin: t.item.by === 'ai' ? 'drafted' : 'author'
      };
    }
    case 'new-thing': {
      const name = clip(row.name || ref, 60);
      if (!name) return target;
      if (thingCalled(thingsOf(snap), name)) return `${name} (already there)`;
      const where = whereTo(row.inside);
      if (!where) return `${name}${row.inside ? ` with ${clip(row.inside, 40)}` : ''} (nobody and nowhere by that name)`;
      return { kind, name, label: `New thing · ${name}`, before: '', after: text ? `${clip(text, 160).replace(/[.]$/, '')} (${where})` : where, said: { note: clip(text, 160), where }, why, origin: 'empty' };
    }
    case 'remove-thing': {
      const t = thingCalled(thingsOf(snap), ref);
      return t ? { kind, targetId: t.item.id, name: t.called, label: `Remove ${t.called}`, before: t.called, after: '', why, origin: 'author' } : target;
    }
    case 'plan':
      // A numbered line is read with the others, by planWords.
      if (ref || !snap.season.storyline || !text) return ref && snap.season.storyline ? null : target;
      return { kind: 'replan', targetId: snap.season.id, label: 'The season’s plan', before: '', after: clip(text, 400), why, origin: 'empty' };
    default:
      return null;
  }
}

/** Lines of the season's plan to reword, as one change: what is still to come is not laid out one by one for somebody who plays it. */
export function planWords(rows: ReadonlyArray<{ ref: string; text: string; why: string }>, season: Season): Proposed | null {
  const parts = planParts(season.storyline ?? NO_PLAN);
  const changed = new Map<string, { id: string; before: string; after: string }>();
  for (const row of rows) {
    const part = parts[Math.round(Number(row.ref.replace(/[^\d.]/g, ''))) - 1];
    const after = clip(row.text, 600);
    if (part && after && after !== flat(part.text)) changed.set(part.id, { id: part.id, before: part.text, after });
  }
  if (changed.size === 0) return null;
  const list = [...changed.values()];
  return {
    kind: 'plan', targetId: season.id, label: 'The season’s plan', parts: list, why: '', origin: 'drafted',
    before: list.map((p) => flat(p.before)).join('\n'), after: list.map((p) => p.after).join('\n')
  };
}

// ---------- making the change ----------

/** Whether what a change replaces still reads as it did when it was proposed. Undefined when it is not about these parts. */
export function partCurrent(c: WorldChange, snap: Snap): boolean | undefined {
  const { world, characters } = snap;
  const person = world.walkOns?.find((w) => w.id === c.targetId);
  const entry = world.lore?.find((e) => e.id === c.targetId);
  const thing = () => thingsOf(snap).find((t) => t.item.id === c.targetId);
  switch (c.kind) {
    case 'background': return !!person && personText(person, c.field as PersonField, snap) === c.before;
    case 'remove-background': return !!person;
    case 'new-background': return !findPerson([...characters, ...(world.walkOns ?? [])], c.name ?? '');
    case 'lore': return !!entry && flat(entry[c.field as LoreField]) === c.before;
    case 'remove-lore': return !!entry;
    case 'new-lore': return !loreNamed(world.lore, c.name ?? '') && (world.lore?.length ?? 0) < LORE_CAP;
    case 'thing': { const t = thing(); return !!t && thingText(t, c.field as ThingField) === c.before; }
    case 'remove-thing': return !!thing();
    case 'new-thing': return true;
    case 'plan': {
      const now = new Map(planParts(snap.season.storyline ?? NO_PLAN).map((p) => [p.id, p.text]));
      return !!c.parts?.length && c.parts.every((p) => now.get(p.id) === p.before);
    }
    case 'replan': return !!snap.season.storyline;
    default: return undefined;
  }
}

/** The lorebook once these changes are made. What the author asked for is theirs: no fresh take replaces it. */
export function loreAfter(lore: readonly LoreEntry[] | undefined, changes: readonly WorldChange[], makeId: () => string = uid): LoreEntry[] {
  let next = [...(lore ?? [])];
  for (const c of changes) {
    if (c.kind === 'new-lore') next.push({ id: makeId(), name: c.name!, text: c.after });
    else if (c.kind === 'remove-lore') next = next.filter((e) => e.id !== c.targetId);
    else if (c.kind === 'lore' && c.field === 'name') {
      // The story so far knows it by the old name.
      const also = next.find((e) => e.id === c.targetId)?.also ?? [];
      next = loreEdited(next, c.targetId!, { name: c.after, also: [...new Set([...also, c.before])] });
    } else if (c.kind === 'lore') next = loreEdited(next, c.targetId!, { [c.field as LoreField]: c.after });
  }
  return next;
}

/** Makes the ticked changes to these parts, inside the caller's transaction and after its own. */
export async function applyParts(changes: readonly WorldChange[], ctx: {
  worldId: string;
  seasonId: string;
  now: number;
  patched: (table: 'worlds' | 'characters' | 'locations' | 'episodes', row: { id: string }, fields: string[]) => void;
  planned: (seasonId: string, was: Storyline, made: Storyline) => void;
  skip: (c: WorldChange, why: string) => void;
}): Promise<void> {
  const mine = changes.filter((c) => /^(?:(?:new|remove)-)?(?:lore|background|thing)$|^plan$|^remove-character$/.test(c.kind));
  const world = mine.length ? await db.worlds.get(ctx.worldId) : undefined;
  if (!world) return;
  const people = await db.characters.where('worldId').equals(ctx.worldId).toArray();
  const places = await db.locations.where('worldId').equals(ctx.worldId).toArray();
  const idOf = (name: string | undefined): string | undefined => (name ? placeMeant(name, places, { people })?.id : undefined);

  // The lorebook and background people, on the world's own row.
  let walkOns = [...(world.walkOns ?? [])];
  const edits = new Map<string, Partial<WalkOn>>();
  const gone = new Set<string>();
  for (const c of mine) {
    if (c.kind === 'background') {
      const edit = c.field === 'place' ? { placeId: idOf(c.after) } : { [c.field as PersonField]: c.after };
      if (c.field === 'place' && !edit.placeId) { ctx.skip(c, `${c.after} was not added`); continue; }
      edits.set(c.targetId!, { ...edits.get(c.targetId!), ...edit });
    } else if (c.kind === 'remove-background') gone.add(c.targetId!);
    else if (c.kind === 'new-background') {
      walkOns.push(...walkOnsFrom([{ name: c.name, ...c.said }], { taken: [...people, ...walkOns], placeId: idOf, by: 'author', now: ctx.now }));
    }
  }
  walkOns = withinCap(walkOns.filter((w) => !gone.has(w.id)).map((w) => (edits.has(w.id) ? { ...w, ...edits.get(w.id), by: 'author' as const } : w)));
  const patch: Partial<World> = {
    ...(mine.some((c) => c.kind.endsWith('lore')) ? { lore: loreAfter(world.lore, mine) } : {}),
    ...(mine.some((c) => c.kind.endsWith('background')) ? { walkOns } : {})
  };
  // The writer does not bring them back from the pages they are still on.
  const left = mine.filter((c) => c.kind === 'remove-background' || c.kind === 'remove-character').map((c) => ({ id: c.targetId!, name: c.before.trim() }));
  if (left.length > 0) patch.writtenOut = alsoOut(world, left);
  if (Object.keys(patch).length > 0) {
    ctx.patched('worlds', world, Object.keys(patch));
    await db.worlds.update(world.id, { ...patch, updatedAt: ctx.now });
  }
  // Whoever is in the chapter being played changes there too.
  for (const e of edits.size || gone.size ? await db.episodes.where('worldId').equals(ctx.worldId).toArray() : []) {
    if (e.status !== 'active' || !e.guests?.some((g) => edits.has(g.id) || gone.has(g.id))) continue;
    let next: Partial<Episode> = { guests: e.guests.map((g) => { const { placeId: _usual, ...shown } = edits.get(g.id) ?? {}; return { ...g, ...shown }; }) };
    for (const id of gone) next = { ...next, ...withoutGuest({ activeGuestIds: e.activeGuestIds, ...next }, id) };
    ctx.patched('episodes', e, Object.keys(next));
    await db.episodes.update(e.id, { ...next, updatedAt: ctx.now });
  }

  // Things, with whoever has them or where they lie.
  const lists = thingLists(people, places);
  const before = new Map(lists);
  const set = (changed: Map<string, InventoryItem[]>) => changed.forEach((items, id) => lists.set(id, items));
  const to = (said: string) => {
    const at = whereNow(said.replace(/ (?:has|have) it$/, '').replace(/^at /, ''), { people, places, here: new Set(), walkOns });
    return at && at !== 'gone' ? { id: at.id, ...(flat(at.spot) ? { spot: flat(at.spot) } : {}) } : null;
  };
  for (const c of mine.filter((x) => x.kind.endsWith('thing'))) {
    const where = c.kind === 'new-thing' ? to(c.said?.where ?? '') : c.field === 'where' ? to(c.after) : undefined;
    if (where === null) { ctx.skip(c, 'nobody and nowhere by that name'); continue; }
    if (c.kind === 'remove-thing') set(thingChanged(lists, c.targetId!, null));
    else if (c.kind === 'new-thing' && where) {
      const note = c.said?.note;
      lists.set(where.id, roomForThings([...(lists.get(where.id) ?? []), { id: uid(), name: c.name!, qty: 1, ...(note ? { note } : {}), ...(where.spot ? { spot: where.spot } : {}) }]));
    } else if (where) set(thingChanged(lists, c.targetId!, { spot: where.spot }, where.id));
    else set(thingChanged(lists, c.targetId!, { [c.field as 'note' | 'name']: c.after }));
  }
  const person = new Map(people.map((p) => [p.id, p]));
  for (const [id, items] of lists) {
    if (items === before.get(id)) continue;
    const holder = person.get(id);
    if (holder) {
      ctx.patched('characters', holder, ['inventory']);
      await db.characters.update(id, { inventory: items, updatedAt: ctx.now });
    } else {
      ctx.patched('locations', places.find((p) => p.id === id) as Location, ['items']);
      await db.locations.update(id, { items, updatedAt: ctx.now });
    }
  }

  // The words of the season's plan.
  const words = mine.flatMap((c) => (c.kind === 'plan' ? c.parts ?? [] : []));
  const season = words.length ? await db.seasons.get(ctx.seasonId) : undefined;
  if (season?.storyline) {
    const storyline = words.reduce((plan, p) => withPart(plan, p.id, p.after), season.storyline);
    ctx.planned(season.id, season.storyline, storyline);
    await db.seasons.update(season.id, { storyline, updatedAt: ctx.now });
  }
}
