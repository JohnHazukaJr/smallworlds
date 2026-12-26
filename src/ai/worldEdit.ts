/**
 * "Suggest a change": the person describes a change in plain words, the AI proposes a list
 * of concrete edits across the world, the person ticks what they want, and the set is
 * applied at once and can be undone at once.
 *
 * The AI sees every sheet, which text is the author's own, where the names in the request
 * already appear (so a change carries through), and, once play has started, what the story
 * has established. A change that contradicts an established fact is never applied silently:
 * the person chooses between rewriting history and a change from now on.
 */

import { clearTombstones, db, recordTombstones, uid } from '../db';
import type {
  Character, ContinuityFact, Episode, Location, Relationship, Season, World, WorldEdit, WorldEditUndo
} from '../types';
import {
  CHARACTER_TEXT_FIELDS, LIST_FIELDS, PLACE_TEXT_FIELDS, characterTexts, originOf, placeTexts, stampAuthorWrite,
  stampDrafted, worldTexts, type CharacterTextField, type Origin, type PlaceTextField
} from '../provenance';
import { emptyCharacter, emptyLocation, removeCharacterRows } from '../worldOps';
import { creationBrief } from './creationBrief';
import { intimateAllowed } from './portrait';
import { plainName } from '../placeNames';
import { copyPlaceArt, mergePlaceRows, patchPlace, walkOnsMoved, wouldCreateLoop } from '../places';
import { placeMeant, planNewPlace, samePlace } from '../samePlace';
import { normalizeRelationships } from '../relationships';
import { BIBLE_SECTIONS, bibleFor, bibleNotes, composeBible, parseBible, sectionBody, sectionTitle, withNotes, withSection, type BibleSectionKey } from './worldBible';
import { worldNames } from './worldCheck';
import { rowList } from './modelShape';
import { utilityCall } from './utilityCall';
import { findPerson } from './nameMatch';
import { draftCharacter, draftLocation, fleshOutRelationships, seedBlankResidentLocations } from './engine';

export type WorldChangeKind =
  | 'world' | 'notes' | 'bible' | 'premise' | 'rules' | 'character' | 'place'
  | 'new-character' | 'new-place' | 'remove-character' | 'remove-place' | 'merge-place' | 'move-place' | 'link' | 'fact';

export interface WorldChange {
  id: string;
  kind: WorldChangeKind;
  /** "Bible · How the world works", "Ada Vey · secrets". */
  label: string;
  before: string;
  after: string;
  why: string;
  /** Who wrote the text being replaced. 'play' is an established fact. */
  origin: Origin | 'play';
  /** Ticked when the list opens. Removals start unticked: the person opts in. */
  ticked: boolean;
  field?: string;
  section?: BibleSectionKey;
  targetId?: string;
  name?: string;
  /** new-place, move-place: the place it sits inside. */
  inside?: string;
  /** merge-place: the card that stays. move-place: the place it goes in, unless that is new in this proposal and only has a name. */
  intoId?: string;
  /** Link ends. An id is missing when that person is new in this proposal; the name finds them. */
  fromId?: string;
  toId?: string;
  fromName?: string;
  toName?: string;
  /** fact: the fact kept, with a new one saying what changed since. */
  forward?: string;
}

export interface WorldEditProposal {
  request: string;
  reply: string;
  changes: WorldChange[];
  /** What the AI suggested that could not be matched to anything in the world. */
  dropped: string[];
}

export type WorldEditScope =
  | { kind: 'world' }
  | { kind: 'character'; id: string }
  | { kind: 'place'; id: string };

export interface WorldSnapshot {
  world: World;
  season: Season;
  characters: Character[];
  locations: Location[];
  facts: ContinuityFact[];
  episodes: Episode[];
  /** True once any chapter has turns: established facts then bind. */
  played: boolean;
}

export async function loadWorldSnapshot(worldId: string): Promise<WorldSnapshot> {
  const world = await db.worlds.get(worldId);
  if (!world) throw new Error('World not found.');
  const seasons = await db.seasons.where('worldId').equals(worldId).toArray();
  const season = seasons.find((s) => s.id === world.activeSeasonId) ?? seasons.sort((a, b) => b.number - a.number)[0];
  if (!season) throw new Error('This world has no season yet.');
  const [characters, locations, facts, episodes, turnCount] = await Promise.all([
    db.characters.where('worldId').equals(worldId).toArray(),
    db.locations.where('worldId').equals(worldId).toArray(),
    db.continuity.where('worldId').equals(worldId).toArray(),
    db.episodes.where('worldId').equals(worldId).toArray(),
    db.turns.where('worldId').equals(worldId).count()
  ]);
  return { world, season, characters, locations, facts, episodes, played: turnCount > 0 };
}

// ---------- the request ----------

const CHAR_FIELD_ALIASES: Record<string, CharacterTextField> = {
  wants: 'desires', want: 'desires', desire: 'desires', goals: 'desires', personality: 'traits', trait: 'traits',
  voice: 'speechStyle', speech: 'speechStyle', 'speech style': 'speechStyle', speechstyle: 'speechStyle',
  description: 'summary', who: 'summary', history: 'backstory', past: 'backstory', look: 'appearance', looks: 'appearance',
  secret: 'secrets', habits: 'mannerisms', habit: 'mannerisms', 'example lines': 'exampleLines', examplelines: 'exampleLines',
  lines: 'exampleLines', rules: 'anchors', anchor: 'anchors', fear: 'fears', flaw: 'flaws', 'must not know': 'mustNotKnow',
  mustnotknow: 'mustNotKnow'
};
const PLACE_FIELD_ALIASES: Record<string, PlaceTextField> = {
  description: 'summary', feel: 'atmosphere', mood: 'atmosphere', who: 'inhabitants', people: 'inhabitants',
  secret: 'hidden', secrets: 'hidden', history: 'hidden', now: 'currentState', state: 'currentState',
  'current state': 'currentState', currentstate: 'currentState', laws: 'rules', law: 'rules'
};

function charField(raw: string): CharacterTextField | null {
  const t = raw.trim();
  if ((CHARACTER_TEXT_FIELDS as readonly string[]).includes(t)) return t as CharacterTextField;
  return CHAR_FIELD_ALIASES[t.toLowerCase()] ?? null;
}

function placeField(raw: string): PlaceTextField | null {
  const t = raw.trim();
  if ((PLACE_TEXT_FIELDS as readonly string[]).includes(t)) return t as PlaceTextField;
  return PLACE_FIELD_ALIASES[t.toLowerCase()] ?? null;
}

function bibleKey(raw: string): BibleSectionKey | null {
  const t = raw.trim().toLowerCase();
  return BIBLE_SECTIONS.find((d) => d.key === t || d.title.toLowerCase() === t || d.aliases.includes(t))?.key ?? null;
}

/** By full name, or by a first name only one person here has. */
export function findByName<T extends { name: string }>(rows: T[], name: string): T | undefined {
  return findPerson(rows, name);
}

const clip = (text: string, max: number) => (text.trim().length <= max ? text.trim() : `${text.trim().slice(0, max - 1).trimEnd()}…`);

/**
 * Where the names in a request already appear, so a change carries through: renaming a
 * faction reaches every sheet that names it.
 */
export function findMentions(request: string, snap: Pick<WorldSnapshot, 'world' | 'season' | 'characters' | 'locations'>): string[] {
  const lower = request.toLowerCase();
  const terms = new Set<string>();
  for (const c of snap.characters) {
    const name = c.name.trim();
    const first = name.split(/\s+/)[0] ?? '';
    if (name && lower.includes(name.toLowerCase())) terms.add(name);
    else if (first.length >= 3 && new RegExp(`\\b${first.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(lower)) terms.add(first);
  }
  for (const l of snap.locations) if (l.name.trim() && lower.includes(l.name.trim().toLowerCase())) terms.add(l.name.trim());
  for (const n of worldNames(snap.world.bible)) if (lower.includes(n.toLowerCase())) terms.add(n);
  for (const m of request.matchAll(/["“]([^"”]{3,60})["”]/g)) terms.add(m[1].trim());

  const sources: Array<{ where: string; text: string; own?: string }> = [];
  sources.push({ where: 'notes', text: bibleNotes(snap.world.bible) });
  for (const def of BIBLE_SECTIONS) sources.push({ where: `bible:${def.key}`, text: sectionBody(snap.world.bible, def.key) });
  sources.push({ where: 'premise', text: snap.season.premise });
  for (const c of snap.characters) {
    for (const [field, text] of Object.entries(characterTexts(c))) {
      if (field !== 'name') sources.push({ where: `character:${c.name} (${field})`, text, own: c.name });
    }
  }
  for (const l of snap.locations) {
    for (const [field, text] of Object.entries(placeTexts(l))) {
      if (field !== 'name') sources.push({ where: `place:${l.name} (${field})`, text, own: l.name });
    }
  }
  const out: string[] = [];
  for (const term of [...terms].slice(0, 12)) {
    const t = term.toLowerCase();
    const hits = sources.filter((s) => s.text.toLowerCase().includes(t)).map((s) => s.where).slice(0, 10);
    if (hits.length) out.push(`"${term}" appears in: ${hits.join(', ')}`);
  }
  return out;
}

function sheetFor(c: Character, snap: WorldSnapshot): Record<string, unknown> {
  const texts = characterTexts(c);
  const author = Object.keys(texts).filter((k) => k !== 'name' && originOf(c.aiDraft, k, texts[k]) === 'author');
  return {
    name: c.name,
    ...(c.isPlayer ? { isPlayer: true } : {}),
    role: c.role, age: c.age, pronouns: c.pronouns ?? '',
    summary: clip(c.summary, 500), backstory: clip(c.backstory, 400), traits: clip(c.traits, 200),
    desires: clip(c.desires, 200), fears: clip(c.fears, 160), flaws: clip(c.flaws, 160), secrets: clip(c.secrets, 240),
    lifeNow: clip(c.lifeNow ?? '', 200), speechStyle: clip(c.speechStyle, 200), exampleLines: c.exampleLines.filter(Boolean).slice(0, 4), mannerisms: clip(c.mannerisms, 160), anchors: c.anchors.filter(Boolean).slice(0, 5),
    ...(c.intimacy?.trim() && intimateAllowed(snap.world, c) ? { intimacy: clip(c.intimacy, 300) } : {}),
    ties: c.relationships.map((r) => `${snap.characters.find((x) => x.id === r.targetId)?.name ?? '?'}: ${r.kind}${r.note ? `, ${clip(r.note, 100)}` : ''}`),
    authorWrote: author
  };
}

function placeSheet(l: Location, snap: WorldSnapshot): Record<string, unknown> {
  const texts = placeTexts(l);
  return {
    name: l.name,
    inside: snap.locations.find((p) => p.id === l.parentId)?.name ?? '',
    summary: clip(l.summary, 400), atmosphere: clip(l.atmosphere, 240), inhabitants: clip(l.inhabitants, 160),
    rules: l.rules.filter(Boolean), hidden: clip(l.hidden ?? '', 240), currentState: clip(l.currentState, 160),
    authorWrote: Object.keys(texts).filter((k) => k !== 'name' && originOf(l.aiDraft, k, texts[k]) === 'author')
  };
}

const EDIT_SHAPE =
  '{"reply":"<one or two plain sentences: what you will change>",' +
  '"changes":[{"target":"title|line|premise|rules|notes|bible:<section key>|character:<exact name>|place:<exact name>|new-character|new-place|remove-character:<exact name>|remove-place:<exact name>|merge-place:<exact name> -> <exact name of the one to keep>|link:<from name> -> <to name>",' +
  '"field":"<for character or place: the field to change>","text":"<the complete new text. rules: one per line. new-character/new-place: a 2-3 sentence brief. link: kind: one-line note>",' +
  '"name":"<new-character or new-place: the name>","inside":"<new-place: the place it sits inside, or empty>","why":"<a few words>"}],' +
  '"conflicts":[{"fact":"<exact text of an established fact this contradicts>","retcon":"<that fact rewritten as if it had always been so>","forward":"<a new fact that keeps the old one and says what changed since>","why":"<a few words>"}]}';

/** Ask for a change. With `previous`, the person is refining a proposal they already saw. */
export async function proposeWorldEdit(opts: {
  worldId: string;
  request: string;
  scope?: WorldEditScope;
  previous?: WorldEditProposal;
  signal?: AbortSignal;
}): Promise<WorldEditProposal> {
  const snap = await loadWorldSnapshot(opts.worldId);
  const { world, season } = snap;
  const scope = opts.scope ?? { kind: 'world' };
  const scopeLine = scope.kind === 'character'
    ? `Scope: the request is about ${snap.characters.find((c) => c.id === scope.id)?.name ?? 'one person'}. Change their sheet; touch others only where the request forces it.`
    : scope.kind === 'place'
      ? `Scope: the request is about ${snap.locations.find((l) => l.id === scope.id)?.name ?? 'one place'}. Change its sheet; touch others only where the request forces it.`
      : 'Scope: the whole world.';
  const wt = worldTexts(world);
  const authorBible = BIBLE_SECTIONS.filter((d) => originOf(world.aiDraft, `bible:${d.key}`, wt[`bible:${d.key}`] ?? '') === 'author').map((d) => d.key);
  const facts = snap.facts.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 50);
  const mentions = findMentions(`${opts.request} ${opts.previous?.request ?? ''}`, snap);
  const previous = opts.previous
    ? `\n\nYour previous proposal for "${opts.previous.request}":\n` +
      opts.previous.changes.map((c) => `- ${c.label}: ${clip(c.after || '(remove)', 200)}`).join('\n') +
      `\n\nThe author now says: ${opts.request}\nReturn the full revised proposal, not only what changed.`
    : '';
  const raw = await utilityCall<unknown>({
    world,
    system:
      'You edit a story world at its author\'s request. Call return_json with this shape:\n' + EDIT_SHAPE + '\n' +
      'Rules:\n' +
      '- Make what is asked, and every change it forces elsewhere: a renamed group is renamed wherever it appears; a new law shows in the people and places it touches. Use "Where names appear" to find them.\n' +
      '- Before you answer, go through every person and place once and ask: does this change alter what they want, fear, hide, or do? ' +
      'A secret or fear that only makes sense under the old way (a crime, a law, a debt, a death) must be rewritten to fit the new one. ' +
      'Say in "why" which link you followed.\n' +
      '- Touch nothing the request does not need. Each text is the complete new field, keeping everything the request does not change.\n' +
      '- Fields listed in authorWrote are the author\'s own words: change them only as far as the request needs.\n' +
      '- Remove a person or place only when the request asks for it. Two places that are really one are merged with "merge-place", never removed. ' +
      'To put a place inside another: target "place:<exact name>", field "inside", text the exact name of the one it goes in.\n' +
      '- A new person is one change with target "new-character", their "name", and a brief. Tie them in with "link:<name> -> <name>" changes, ' +
      'in either direction; a link may name a new person. Never write ties as a field on a sheet.\n' +
      '- "notes" is the author\'s own notes at the top of the bible; change them only when the request is about something they say.\n' +
      '- Bible section keys: ' + BIBLE_SECTIONS.map((d) => `${d.key} (${d.title})`).join(', ') + '.\n' +
      '- Character fields: ' + CHARACTER_TEXT_FIELDS.filter((f) => f !== 'name' && (f !== 'intimacy' || world.ai.mature)).join(', ') + (world.ai.mature ? ' (intimacy is the love and sex life of someone aged 18 or over, and of nobody else)' : '') + '. Place fields: ' + PLACE_TEXT_FIELDS.filter((f) => f !== 'name').join(', ') + '.\n' +
      (snap.played
        ? '- The story has been played. Established facts are what happened. If the request contradicts one, list it under conflicts with both versions: ' +
          '"retcon" rewrites the fact as if it had always been so; "forward" keeps it true and adds what changed since. The author chooses. ' +
          'Changes to sheets must not settle that choice: write them so they hold under the forward version (what is true now), and let the conflict carry the history.\n'
        : '- The story has not been played yet: conflicts stays empty.\n') +
      '- Names stay consistent with the world.\n\n' + creationBrief(world),
    user:
      `${scopeLine}\n\nWorld: ${world.title}\nLogline: ${world.line}\n` +
      `Narrator rules:\n${world.ai.narratorRules.filter(Boolean).map((r) => `- ${r}`).join('\n') || '(none)'}\n\n` +
      `Author's notes (target "notes"):\n${bibleNotes(world.bible) || '(none)'}\n\n` +
      `Bible sections (the author wrote: ${authorBible.join(', ') || 'none'}):\n${bibleFor(composeBible({ preamble: '', sections: parseBible(world.bible).sections }), 'edit', 9000) || '(none yet)'}\n\n` +
      `Premise: ${season.premise || '(none)'}\n\n` +
      `People:\n${JSON.stringify(snap.characters.filter((c) => c.name.trim()).map((c) => sheetFor(c, snap)), null, 1)}\n\n` +
      `Places:\n${JSON.stringify(snap.locations.filter((l) => l.name.trim()).map((l) => placeSheet(l, snap)), null, 1)}\n\n` +
      (snap.played ? `Established facts (newest first):\n${facts.map((f) => `- ${f.text}`).join('\n') || '(none)'}\n\n` : '') +
      `Where names appear:\n${mentions.join('\n') || '(nothing matched)'}\n\n` +
      `The author's request: ${opts.previous ? opts.previous.request : opts.request}${previous}`,
    maxTokens: 4000,
    signal: opts.signal,
    timeoutMs: 150_000,
    job: 'utility',
    create: 'write'
  });
  const request = opts.previous ? `${opts.previous.request} — ${opts.request}` : opts.request;
  return normalizeWorldEdit(raw, snap, request);
}

type Proposed = Omit<WorldChange, 'id' | 'ticked'>;

/** Two cards of one place become one. Null when one lies deep inside the other, or they are the same card. */
export function mergeChange(from: Location, into: Location, all: Location[], why = ''): Proposed | null {
  if (from.id === into.id || (into.parentId !== from.id && wouldCreateLoop(from.id, into.id, all))) return null;
  const [gone, kept] = [from.name.trim(), into.name.trim()];
  const twins = gone.toLowerCase() === kept.toLowerCase();
  return {
    kind: 'merge-place', targetId: from.id, intoId: into.id, name: gone,
    label: twins ? `${kept} is there twice` : `${gone} is the same place as ${kept}`,
    before: '', why, origin: 'empty',
    after: `Keeps ${twins ? 'one card' : kept}. Its rooms, people, chapters and photos come together there${twins ? '.' : ', and the story finds it by both names.'}`
  };
}

/** A place goes inside another: a saved one, or one this proposal adds. Null when it is there already or can't be. */
export function moveChange(place: Location, into: Location | string, all: Location[], why = ''): Proposed | null {
  const home = typeof into === 'string' ? undefined : into;
  if (home ? place.parentId === home.id || wouldCreateLoop(place.id, home.id, all) : !into) return null;
  const now = all.find((p) => p.id === place.parentId)?.name.trim();
  const name = home?.name.trim() ?? String(into).trim();
  return {
    kind: 'move-place', targetId: place.id, intoId: home?.id, inside: name, name: place.name.trim(),
    label: `${place.name.trim()} goes inside ${name}`, before: '', after: now ? `It is in ${now} now.` : 'It stands on its own now.', why, origin: 'empty'
  };
}

/** Model output → changes that name real rows and real fields, each with its current text. Pure. */
export function normalizeWorldEdit(raw: unknown, snap: WorldSnapshot, request: string): WorldEditProposal {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const changes: WorldChange[] = [];
  const dropped: string[] = [];
  const { world, season } = snap;
  const wt = worldTexts(world);
  const push = (c: Proposed) => {
    if (c.kind !== 'new-character' && c.kind !== 'new-place' && !c.kind.startsWith('remove') && c.before.trim() === c.after.trim()) return;
    // One change per field: a later one for the same field replaces the earlier.
    const keyOf = (x: Proposed) =>
      `${x.kind}|${x.targetId ?? ''}|${x.field ?? x.section ?? ''}|${(x.fromName ?? '').toLowerCase()}|${(x.toName ?? '').toLowerCase()}`;
    const key = keyOf(c);
    const at = changes.findIndex((x) => keyOf(x) === key);
    const row: WorldChange = { ...c, id: `c${changes.length + 1}-${Math.random().toString(36).slice(2, 7)}`, ticked: !c.kind.startsWith('remove') };
    if (at >= 0 && c.kind !== 'new-character' && c.kind !== 'new-place') changes[at] = { ...row, id: changes[at].id };
    else changes.push(row);
  };
  const rows = rowList<Record<string, unknown>>(r.changes, 'text').slice(0, 24);
  /** A new person is written as "new-character", or as "character:new-character". */
  const isNewRef = (ref: string) => /^new(?:[- ]?(?:character|person))?$/i.test(ref.trim());
  const newNames = rows
    .filter((row) => {
      const t = str(row.target).toLowerCase();
      return t === 'new-character' || (t.startsWith('character:') && isNewRef(t.slice(10)));
    })
    .map((row) => str(row.name))
    .filter(Boolean);
  /** A person to tie to: someone here, or someone this proposal adds. */
  const person = (name: string): { id?: string; name: string } | undefined => {
    const hit = findByName(snap.characters, name);
    if (hit) return { id: hit.id, name: hit.name };
    const added = newNames.find((n) => n.toLowerCase() === name.trim().toLowerCase() || n.split(/\s+/)[0]?.toLowerCase() === name.trim().toLowerCase());
    return added ? { name: added } : undefined;
  };
  const pushLink = (from: { id?: string; name: string }, to: { id?: string; name: string }, text: string, why: string) => {
    const fromRow = from.id ? snap.characters.find((x) => x.id === from.id) : undefined;
    const existing = fromRow && to.id ? fromRow.relationships.find((x) => x.targetId === to.id) : undefined;
    push({
      kind: 'link', fromId: from.id, toId: to.id, fromName: from.name, toName: to.name, targetId: from.id,
      label: `${from.name} → ${to.name}`,
      before: existing ? `${existing.kind}${existing.note ? `: ${existing.note}` : ''}` : '', after: text, why, origin: existing ? 'author' : 'empty'
    });
  };
  for (const row of rows) {
    let target = str(row.target);
    const text = typeof row.text === 'string' ? row.text.trim() : '';
    const why = str(row.why);
    const field = str(row.field);
    if (/^character:/i.test(target) && isNewRef(target.slice(10))) target = 'new-character';
    const [head, ...restParts] = target.split(':');
    const kind = head.trim().toLowerCase();
    const ref = restParts.join(':').trim();
    // A tie written as a field on someone's sheet: "relationships" = "Name: kind: note".
    if (kind === 'character' && /^(relationships?|ties?|links?)$/i.test(field)) {
      const from = person(ref);
      const m = text.match(/^\s*([^:—–-]+?)\s*[:—–-]\s*(.+)$/s);
      const to = m ? person(m[1]) : undefined;
      if (!from || !to || from.name === to.name) { dropped.push(target); continue; }
      pushLink(from, to, m![2].trim(), why);
      continue;
    }
    if (kind === 'title' || kind === 'line') {
      if (text) push({ kind: 'world', field: kind, label: kind === 'title' ? 'Title' : 'Logline', before: world[kind], after: text, why, origin: originOf(world.aiDraft, kind, world[kind]) });
    } else if (kind === 'premise') {
      if (text) push({ kind: 'premise', label: 'Premise', before: season.premise, after: text, why, origin: originOf(season.aiDraft, 'premise', season.premise) });
    } else if (kind === 'rules') {
      const before = world.ai.narratorRules.filter((x) => x.trim()).join('\n');
      if (text) push({ kind: 'rules', label: 'Narrator rules', before, after: text, why, origin: originOf(world.aiDraft, 'rules', wt.rules) });
    } else if (kind === 'notes' || (kind === 'bible' && /^(notes|author'?s? notes|preamble)$/i.test(ref))) {
      const before = bibleNotes(world.bible);
      if (text) push({ kind: 'notes', label: 'Bible · Your notes', before, after: text, why, origin: 'author' });
    } else if (kind === 'bible') {
      const key = bibleKey(ref || field);
      if (!key) { dropped.push(target); continue; }
      const before = sectionBody(world.bible, key);
      push({ kind: 'bible', section: key, label: `Bible · ${sectionTitle(world.bible, key)}`, before, after: text, why, origin: originOf(world.aiDraft, `bible:${key}`, before) });
    } else if (kind === 'character') {
      const c = findByName(snap.characters, ref);
      const f = charField(field);
      if (!c || !f || !text) { dropped.push(target); continue; }
      if (f === 'intimacy' && !intimateAllowed(world, c)) { dropped.push(target); continue; }
      const before = characterTexts(c)[f];
      push({ kind: 'character', targetId: c.id, name: c.name, field: f, label: `${c.name} · ${f}`, before, after: text, why, origin: originOf(c.aiDraft, f, before) });
    } else if (kind === 'merge-place') {
      const [from, into] = ref.split(/\s*(?:->|→)\s*/).map((name) => placeMeant(name, snap.locations, { people: snap.characters }));
      const merge = from && into && mergeChange(from, into, snap.locations, why);
      if (!merge) { dropped.push(target); continue; }
      push(merge);
    } else if (kind === 'place' && /^inside$/i.test(field)) {
      const l = findByName(snap.locations, ref);
      const into = placeMeant(text, snap.locations, { people: snap.characters });
      const move = l && moveChange(l, into ?? text, snap.locations, why);
      if (!move) { dropped.push(target); continue; }
      push(move);
    } else if (kind === 'place') {
      const l = findByName(snap.locations, ref);
      const f = placeField(field);
      if (!l || !f || !text) { dropped.push(target); continue; }
      const before = placeTexts(l)[f];
      push({ kind: 'place', targetId: l.id, name: l.name, field: f, label: `${l.name} · ${f}`, before, after: text, why, origin: originOf(l.aiDraft, f, before) });
    } else if (kind === 'new-character' || kind === 'new-place') {
      const name = str(row.name) || ref;
      if (!text && !name) continue;
      if (kind === 'new-place') {
        const there = samePlace(name, snap.locations, { people: snap.characters, inside: str(row.inside) });
        if (there) { dropped.push(`${name} (already there${plainName(there.name) === plainName(name) ? '' : ` as ${there.name.trim()}`})`); continue; }
      } else if (name && findByName(snap.characters, name)?.name.trim().toLowerCase() === name.toLowerCase()) {
        dropped.push(`${target} (${name} already exists)`);
        continue;
      }
      push({
        kind, name, label: `${kind === 'new-character' ? 'New person' : 'New place'}${name ? ` · ${name}` : ''}`,
        before: '', after: text || name, why, origin: 'empty', ...(kind === 'new-place' ? { inside: str(row.inside) } : {})
      });
    } else if (kind === 'remove-character' || kind === 'remove-place') {
      const hit = kind === 'remove-character' ? findByName(snap.characters.filter((c) => !c.isPlayer), ref) : findByName(snap.locations, ref);
      if (!hit) { dropped.push(target); continue; }
      push({ kind, targetId: hit.id, name: hit.name, label: `Remove ${hit.name}`, before: hit.name, after: '', why, origin: 'author' });
    } else if (kind === 'link') {
      const [fromName, toName] = ref.split(/\s*(?:->|→)\s*/);
      const from = person(fromName ?? '');
      const to = person(toName ?? '');
      if (!from || !to || from.name === to.name || !text) { dropped.push(target); continue; }
      pushLink(from, to, text, why);
    } else {
      dropped.push(target || '(no target)');
    }
  }
  for (const row of rowList<Record<string, unknown>>(r.conflicts, 'fact').slice(0, 8)) {
    const fact = matchFact(str(row.fact), snap.facts);
    const retcon = str(row.retcon);
    const forward = str(row.forward);
    if (!fact || (!retcon && !forward)) { if (str(row.fact)) dropped.push(`fact: ${str(row.fact)}`); continue; }
    push({ kind: 'fact', targetId: fact.id, label: 'Established fact', before: fact.text, after: retcon || fact.text, forward: forward || undefined, why: str(row.why), origin: 'play' });
  }
  return { request, reply: str(r.reply), changes, dropped };
}

function words(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
}

/** The established fact a conflict names: exact text, or the one sharing most of its words. */
export function matchFact(text: string, facts: ContinuityFact[]): ContinuityFact | undefined {
  const t = text.trim().toLowerCase();
  if (!t) return undefined;
  const exact = facts.find((f) => f.text.trim().toLowerCase() === t);
  if (exact) return exact;
  const want = words(t);
  let best: { f: ContinuityFact; score: number } | undefined;
  for (const f of facts) {
    const have = words(f.text);
    let shared = 0;
    for (const w of want) if (have.has(w)) shared++;
    const score = shared / Math.max(want.size, have.size, 1);
    if (!best || score > best.score) best = { f, score };
  }
  return best && best.score >= 0.6 ? best.f : undefined;
}

// ---------- applying and undoing ----------

export interface ApplyChoice {
  /** For 'fact' changes: rewrite history, or keep it and add what changed since. */
  facts?: Record<string, 'retcon' | 'forward'>;
}

export interface WorldEditResult {
  edit: WorldEdit;
  /** Changes skipped because the text changed since the proposal, or a draft failed. */
  skipped: string[];
}

class UndoLog {
  entries: WorldEditUndo[] = [];
  patched(table: WorldEditUndo['table'], id: string, row: Record<string, unknown>, fields: string[]) {
    let entry = this.entries.find((e) => e.table === table && e.id === id && e.kind === 'patched');
    if (!entry) {
      entry = { table, id, kind: 'patched', fields: {} };
      this.entries.push(entry);
    }
    for (const f of fields) {
      if (!(f in entry.fields!)) entry.fields![f] = structuredClone(row[f] ?? null);
    }
  }
  created(table: WorldEditUndo['table'], id: string) {
    this.entries.push({ table, id, kind: 'created' });
  }
  deleted(table: WorldEditUndo['table'], id: string, row: Record<string, unknown>) {
    this.entries.push({ table, id, kind: 'deleted', row: structuredClone(row) });
  }
}

function asList(text: string): string[] {
  return text.split('\n').map((x) => x.replace(/^\s*[-•*]\s*/, '').trim()).filter(Boolean);
}

function parseLink(text: string): { kind: string; note: string } {
  const m = text.match(/^\s*([^:]{1,40}):\s*(.*)$/s);
  return m ? { kind: m[1].trim() || 'linked', note: m[2].trim() } : { kind: 'linked', note: text.trim() };
}

/** Apply the ticked changes as one set, and keep it so it can be undone. */
export async function applyWorldEdit(opts: {
  worldId: string;
  proposal: WorldEditProposal;
  selected: Set<string>;
  choice?: ApplyChoice;
  onProgress?: (label: string) => void;
  signal?: AbortSignal;
}): Promise<WorldEditResult> {
  const snap = await loadWorldSnapshot(opts.worldId);
  const picked = opts.proposal.changes.filter((c) => opts.selected.has(c.id));
  const skipped: string[] = [];
  const summary: string[] = [];
  const log = new UndoLog();
  const now = Date.now();

  // A field edited since the proposal keeps the person's newer text.
  const stillCurrent = (c: WorldChange): boolean => {
    switch (c.kind) {
      case 'world': return (snap.world[c.field as 'title' | 'line'] ?? '').trim() === c.before.trim();
      case 'premise': return snap.season.premise.trim() === c.before.trim();
      case 'rules': return snap.world.ai.narratorRules.filter((x) => x.trim()).join('\n').trim() === c.before.trim();
      case 'bible': return sectionBody(snap.world.bible, c.section!).trim() === c.before.trim();
      case 'notes': return bibleNotes(snap.world.bible).trim() === c.before.trim();
      case 'character': {
        const row = snap.characters.find((x) => x.id === c.targetId);
        return !!row && characterTexts(row)[c.field!].trim() === c.before.trim();
      }
      case 'place': {
        const row = snap.locations.find((x) => x.id === c.targetId);
        return !!row && placeTexts(row)[c.field!].trim() === c.before.trim();
      }
      case 'fact': return snap.facts.some((f) => f.id === c.targetId && f.text.trim() === c.before.trim());
      case 'remove-character': return snap.characters.some((x) => x.id === c.targetId);
      case 'remove-place': return snap.locations.some((x) => x.id === c.targetId);
      case 'merge-place':
      case 'move-place': return [c.targetId, ...(c.intoId ? [c.intoId] : [])].every((id) => snap.locations.some((x) => x.id === id));
      // An end with no id is a person this same proposal adds.
      case 'link': return (!c.fromId || snap.characters.some((x) => x.id === c.fromId)) && (!c.toId || snap.characters.some((x) => x.id === c.toId));
      default: return true;
    }
  };
  const live = picked.filter((c) => {
    if (stillCurrent(c)) return true;
    skipped.push(`${c.label} (changed since the suggestion)`);
    return false;
  });

  // New people and places are drafted in full before anything is written.
  const worldAfterText = live.reduce((w, c) => {
    if (c.kind === 'bible') return { ...w, bible: withSection(w.bible, c.section!, c.after) };
    if (c.kind === 'notes') return { ...w, bible: withNotes(w.bible, c.after) };
    if (c.kind === 'world') return { ...w, [c.field!]: c.after };
    return w;
  }, snap.world);
  const context = [
    `The author asked: ${opts.proposal.request}`,
    `People: ${snap.characters.map((c) => `${c.name}${c.role ? ` (${c.role})` : ''}`).join(', ')}`,
    `Places: ${snap.locations.map((l) => l.name).join(', ')}`,
    ...live.filter((c) => c.kind === 'new-character' || c.kind === 'new-place').map((c) => `Also new: ${c.name}: ${clip(c.after, 200)}`)
  ].join('\n');
  const newChars: Character[] = [];
  const newPlaces: Location[] = [];
  for (const c of live.filter((x) => x.kind === 'new-character' || x.kind === 'new-place')) {
    if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    opts.onProgress?.(`Writing ${c.name || 'a new sheet'}…`);
    try {
      if (c.kind === 'new-character') {
        const brief = c.name ? `${c.name}: ${c.after} (Their name is ${c.name}; keep it exactly.)` : c.after;
        const draft = await draftCharacter(worldAfterText, brief, { signal: opts.signal, context });
        const row = emptyCharacter(snap.world.id, { ...draft, isPlayer: false, createdAt: now, updatedAt: now });
        if (c.name) row.name = c.name;
        row.aiDraft = stampDrafted(undefined, characterTexts(row));
        newChars.push(row);
      } else {
        const draft = await draftLocation(worldAfterText, c.name ? `${c.name}: ${c.after}` : c.after, {
          cast: [...snap.characters, ...newChars],
          places: snap.locations.map((l) => ({ id: l.id, name: l.name }))
        }, { signal: opts.signal, context });
        const row = emptyLocation(snap.world.id, { ...draft, createdAt: now, updatedAt: now });
        if (c.name) row.name = c.name;
        if (c.inside || !row.parentId) {
          const put = planNewPlace(row.name, [...snap.locations, ...newPlaces], { people: snap.characters, inside: c.inside });
          row.parentId = put.parentId ?? put.home?.parentId ?? null;
        }
        row.aiDraft = stampDrafted(undefined, placeTexts(row));
        newPlaces.push(row);
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      skipped.push(`${c.label} (could not be written: ${(e as Error).message || 'model error'})`);
    }
  }
  // Ties. An end that is a new person resolves by name now that their row exists.
  const newIdByName = new Map(newChars.map((c) => [c.name.trim().toLowerCase(), c.id]));
  const endId = (id: string | undefined, name: string | undefined): string | undefined => {
    if (id) return id;
    const key = (name ?? '').trim().toLowerCase();
    if (!key) return undefined;
    return newIdByName.get(key) ?? [...newIdByName].find(([n]) => n.split(/\s+/)[0] === key)?.[1];
  };
  const links = live
    .filter((c) => c.kind === 'link')
    .map((c) => ({ c, fromId: endId(c.fromId, c.fromName), toId: endId(c.toId, c.toName) }))
    .filter((l): l is { c: WorldChange; fromId: string; toId: string } => {
      if (l.fromId && l.toId && l.fromId !== l.toId) return true;
      skipped.push(`${l.c.label} (that person was not added)`);
      return false;
    });
  const withLink = (base: Relationship[], toId: string, text: string): Relationship[] => {
    const link = parseLink(text);
    return base.some((r) => r.targetId === toId)
      ? base.map((r) => (r.targetId === toId ? { ...r, kind: link.kind, note: link.note } : r))
      : [...base, { targetId: toId, kind: link.kind, note: link.note }];
  };
  // A new person the proposal left untied gets ties to the people already here.
  for (const row of newChars) {
    if (links.some((l) => l.fromId === row.id || l.toId === row.id)) continue;
    opts.onProgress?.(`Tying ${row.name} into the world…`);
    try {
      row.relationships = await fleshOutRelationships(worldAfterText, row, [...snap.characters, ...newChars], { signal: opts.signal, context });
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
    }
  }
  // Ties from a new person go on their row before it is saved.
  for (const l of links) {
    const row = newChars.find((x) => x.id === l.fromId);
    if (row) row.relationships = withLink(row.relationships, l.toId, l.c.after);
  }
  opts.onProgress?.('Applying the changes…');

  const tombstones: Array<{ table: 'characters' | 'locations'; id: string; worldId: string }> = [];
  const notDone = new Set<string>();
  /** Merged cards, and the one each went into. */
  const merged = new Map<string, string>();
  const mergedInto = (id: string): string => (merged.has(id) ? mergedInto(merged.get(id)!) : id);
  await db.transaction('rw', [db.worlds, db.seasons, db.characters, db.locations, db.continuity, db.episodes, db.worldEdits], async () => {
    // World and season.
    const world = (await db.worlds.get(snap.world.id))!;
    const worldPatch: Partial<World> = {};
    const authorKeys: string[] = [];
    let bible = world.bible;
    for (const c of live) {
      if (c.kind === 'world') { worldPatch[c.field as 'title' | 'line'] = c.after; authorKeys.push(c.field!); }
      if (c.kind === 'bible') { bible = withSection(bible, c.section!, c.after); authorKeys.push(`bible:${c.section}`); }
      if (c.kind === 'notes') bible = withNotes(bible, c.after);
      if (c.kind === 'rules') { worldPatch.ai = { ...world.ai, narratorRules: asList(c.after) }; authorKeys.push('rules'); }
    }
    if (bible !== world.bible) worldPatch.bible = bible;
    if (Object.keys(worldPatch).length > 0) {
      worldPatch.aiDraft = stampAuthorWrite(world.aiDraft, authorKeys);
      log.patched('worlds', world.id, world as unknown as Record<string, unknown>, Object.keys(worldPatch));
      await db.worlds.update(world.id, { ...worldPatch, updatedAt: now });
    }
    const premise = live.find((c) => c.kind === 'premise');
    if (premise) {
      const season = (await db.seasons.get(snap.season.id))!;
      const patch: Partial<Season> = { premise: premise.after, aiDraft: stampAuthorWrite(season.aiDraft, ['premise']) };
      log.patched('seasons', season.id, season as unknown as Record<string, unknown>, Object.keys(patch));
      await db.seasons.update(season.id, { ...patch, updatedAt: now });
    }

    // Field edits on people and places.
    const charPatches = new Map<string, Partial<Character>>();
    for (const c of live.filter((x) => x.kind === 'character')) {
      const p = charPatches.get(c.targetId!) ?? {};
      (p as Record<string, unknown>)[c.field!] = LIST_FIELDS.has(c.field!) ? asList(c.after) : c.after;
      charPatches.set(c.targetId!, p);
    }
    for (const l of links) {
      const from = snap.characters.find((x) => x.id === l.fromId);
      if (!from) continue; // A new person's ties are already on their row.
      const p = charPatches.get(from.id) ?? {};
      p.relationships = withLink(p.relationships ?? from.relationships, l.toId, l.c.after);
      charPatches.set(from.id, p);
    }
    for (const [id, patch] of charPatches) {
      const row = await db.characters.get(id);
      if (!row) continue;
      const fields = Object.keys(patch).filter((k) => k !== 'relationships');
      const full: Partial<Character> = { ...patch, ...(fields.length ? { aiDraft: stampAuthorWrite(row.aiDraft, fields) } : {}) };
      log.patched('characters', id, row as unknown as Record<string, unknown>, Object.keys(full));
      await db.characters.update(id, { ...full, updatedAt: now });
    }
    const placePatches = new Map<string, Partial<Location>>();
    for (const c of live.filter((x) => x.kind === 'place')) {
      const p = placePatches.get(c.targetId!) ?? {};
      (p as Record<string, unknown>)[c.field!] = LIST_FIELDS.has(c.field!) ? asList(c.after) : c.after;
      placePatches.set(c.targetId!, p);
    }
    for (const [id, patch] of placePatches) {
      const row = await db.locations.get(id);
      if (!row) continue;
      const full: Partial<Location> = { ...patch, aiDraft: stampAuthorWrite(row.aiDraft, Object.keys(patch)) };
      log.patched('locations', id, row as unknown as Record<string, unknown>, Object.keys(full));
      await patchPlace(id, full);
    }

    // New rows.
    for (const row of newChars) {
      await db.characters.add(row);
      log.created('characters', row.id);
    }
    for (const row of newPlaces) {
      await db.locations.add(row);
      log.created('locations', row.id);
    }

    // Removals, with everything that pointed at them.
    for (const c of live.filter((x) => x.kind === 'remove-character')) {
      const row = await removeCharacterRows(snap.world.id, c.targetId!, (table, changed, keys) => {
        log.patched(table, changed.id, changed as unknown as Record<string, unknown>, keys);
      });
      if (!row) continue;
      log.deleted('characters', row.id, row as unknown as Record<string, unknown>);
      tombstones.push({ table: 'characters', id: row.id, worldId: row.worldId });
    }
    for (const c of live.filter((x) => x.kind === 'remove-place')) {
      const row = await db.locations.get(c.targetId!);
      if (!row) continue;
      for (const other of await db.locations.where('worldId').equals(snap.world.id).toArray()) {
        if (other.id === row.id) continue;
        const patch: Partial<Location> = {};
        if (other.parentId === row.id) patch.parentId = row.parentId ?? null;
        if (other.nearIds?.includes(row.id)) patch.nearIds = other.nearIds.filter((x) => x !== row.id);
        if (Object.keys(patch).length === 0) continue;
        log.patched('locations', other.id, other as unknown as Record<string, unknown>, Object.keys(patch));
        await db.locations.update(other.id, { ...patch, updatedAt: now });
      }
      const holder = await db.worlds.get(snap.world.id);
      const walkOns = walkOnsMoved(holder, row.id, row.parentId ?? null);
      if (holder && walkOns) {
        log.patched('worlds', holder.id, holder as unknown as Record<string, unknown>, ['walkOns']);
        await db.worlds.update(holder.id, { walkOns, updatedAt: now });
      }
      for (const ep of await db.episodes.where('worldId').equals(snap.world.id).toArray()) {
        if (ep.locationId !== row.id) continue;
        log.patched('episodes', ep.id, ep as unknown as Record<string, unknown>, ['locationId', 'location']);
        await db.episodes.update(ep.id, { locationId: null, location: '', updatedAt: now });
      }
      log.deleted('locations', row.id, row as unknown as Record<string, unknown>);
      await db.locations.delete(row.id);
      tombstones.push({ table: 'locations', id: row.id, worldId: row.worldId });
    }

    // Places that are one, and rooms that go into their home.
    for (const c of live.filter((x) => x.kind === 'merge-place')) {
      const from = await db.locations.get(c.targetId!);
      const into = await db.locations.get(mergedInto(c.intoId!));
      if (!from || !into || from.id === into.id) continue;
      await mergePlaceRows(from, into, (table, changed, keys) => log.patched(table, changed.id, changed as unknown as Record<string, unknown>, keys));
      log.deleted('locations', from.id, from as unknown as Record<string, unknown>);
      tombstones.push({ table: 'locations', id: from.id, worldId: from.worldId });
      merged.set(from.id, into.id);
    }
    for (const c of live.filter((x) => x.kind === 'move-place')) {
      const all = await db.locations.where('worldId').equals(snap.world.id).toArray();
      const place = all.find((p) => p.id === mergedInto(c.targetId!));
      const into = all.find((p) => (c.intoId ? p.id === mergedInto(c.intoId) : p.name.trim().toLowerCase() === c.inside?.toLowerCase()));
      if (!place || !into || wouldCreateLoop(place.id, into.id, all)) {
        skipped.push(`${c.label} (${into ? 'that would put it inside itself' : `${c.inside} was not added`})`);
        notDone.add(c.id);
        continue;
      }
      log.patched('locations', place.id, place as unknown as Record<string, unknown>, ['parentId']);
      await db.locations.update(place.id, { parentId: into.id, updatedAt: now });
    }

    // Established facts: rewrite history, or keep it and say what changed.
    for (const c of live.filter((x) => x.kind === 'fact')) {
      const fact = await db.continuity.get(c.targetId!);
      if (!fact) continue;
      const how = opts.choice?.facts?.[c.id] ?? (c.forward ? 'forward' : 'retcon');
      if (how === 'retcon') {
        log.patched('continuity', fact.id, fact as unknown as Record<string, unknown>, ['text']);
        await db.continuity.update(fact.id, { text: c.after, updatedAt: now });
      } else if (c.forward) {
        const id = uid();
        await db.continuity.add({
          id, worldId: snap.world.id, seasonId: snap.season.id, text: c.forward, source: 'manual', pinned: false, createdAt: now, updatedAt: now
        });
        log.created('continuity', id);
      }
    }

    // Normalize ties now that people may have come or gone.
    const castIds = (await db.characters.where('worldId').equals(snap.world.id).toArray()).map((x) => x.id);
    for (const id of charPatches.keys()) {
      const row = await db.characters.get(id);
      if (!row) continue;
      const relationships = normalizeRelationships(row.relationships, castIds, row.id);
      if (JSON.stringify(relationships) !== JSON.stringify(row.relationships)) await db.characters.update(id, { relationships });
    }
  });
  if (tombstones.length > 0) await recordTombstones(tombstones.map((t) => ({ ...t, payload: { id: t.id } })));
  for (const row of newPlaces) await seedBlankResidentLocations(row.residentIds, row.name);
  for (const [from] of merged) await copyPlaceArt(from, mergedInto(from));

  for (const c of live) {
    if (notDone.has(c.id)) continue;
    if ((c.kind === 'new-character' && !newChars.some((x) => x.name === c.name)) || (c.kind === 'new-place' && !newPlaces.some((x) => x.name === c.name))) continue;
    summary.push(c.kind === 'fact'
      ? `${(opts.choice?.facts?.[c.id] ?? (c.forward ? 'forward' : 'retcon')) === 'retcon' ? 'Rewrote' : 'Kept, and added what changed:'} ${clip(c.before, 80)}`
      : c.label);
  }
  const edit: WorldEdit = {
    id: uid(), worldId: snap.world.id, request: opts.proposal.request, summary, undo: log.entries, createdAt: now, updatedAt: now
  };
  await db.worldEdits.add(edit);
  return { edit, skipped };
}

/** The most recent change set still in force. Only it can be undone, so undo never skips over a later change. */
export async function latestWorldEdit(worldId: string): Promise<WorldEdit | undefined> {
  const rows = await db.worldEdits.where('worldId').equals(worldId).toArray();
  return rows.filter((r) => !r.undoneAt).sort((a, b) => b.createdAt - a.createdAt)[0];
}

/** Put back exactly what one change set touched. */
export async function undoWorldEdit(editId: string): Promise<void> {
  const edit = await db.worldEdits.get(editId);
  if (!edit || edit.undoneAt) return;
  const latest = await latestWorldEdit(edit.worldId);
  if (latest?.id !== edit.id) throw new Error('Undo the newer change first.');
  const now = Date.now();
  const created: Array<{ table: 'characters' | 'locations' | 'continuity'; id: string }> = [];
  const restored: string[] = [];
  await db.transaction('rw', [db.worlds, db.seasons, db.characters, db.locations, db.continuity, db.episodes, db.worldEdits], async () => {
    const table = (name: WorldEditUndo['table']) => db.table(name);
    for (const entry of [...edit.undo].reverse()) {
      if (entry.kind === 'created') {
        await table(entry.table).delete(entry.id);
        if (entry.table === 'characters' || entry.table === 'locations' || entry.table === 'continuity') created.push({ table: entry.table, id: entry.id });
      } else if (entry.kind === 'deleted' && entry.row) {
        await table(entry.table).put({ ...entry.row, updatedAt: now });
        restored.push(`${entry.table}:${entry.id}`);
      } else if (entry.kind === 'patched' && entry.fields) {
        const exists = await table(entry.table).get(entry.id);
        if (!exists) continue;
        const fields: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(entry.fields)) fields[k] = v === null ? undefined : v;
        // A place's old name goes back everywhere the new one spread to.
        if (entry.table === 'locations') await patchPlace(entry.id, fields as Partial<Location>);
        else await table(entry.table).update(entry.id, { ...fields, updatedAt: now });
      }
    }
    await db.worldEdits.update(edit.id, { undoneAt: now, updatedAt: now });
  });
  if (created.length > 0) {
    await recordTombstones(created.map((c) => ({ table: c.table, id: c.id, worldId: edit.worldId, payload: { id: c.id } })));
  }
  if (restored.length > 0) await clearTombstones(restored);
}
