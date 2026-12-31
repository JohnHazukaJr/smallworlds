/**
 * The world bible, in sections.
 *
 * It stays one text field, so the editor, sync, and import keep working. Sections are
 * "## Heading" blocks in a fixed order. Text before the first heading is the author's own
 * notes: kept word for word, never rewritten, and always sent first.
 *
 * Each caller asks for the sections it needs (bibleFor) instead of the first N characters,
 * and the scene writer ranks the situational ones against the moment (rankedBibleSections).
 */
import { loreBrief } from '../lore';
import type { World } from '../types';

export type BibleSectionKey = 'setting' | 'laws' | 'powers' | 'life' | 'history' | 'tensions' | 'tone';

export interface BibleSectionDef {
  key: BibleSectionKey;
  title: string;
  /** Every world has it. The others are written only when the idea calls for them. */
  core: boolean;
  /** What the drafter is asked to write. */
  ask: string;
  /** Other headings an author might use for the same thing. */
  aliases: string[];
}

export const BIBLE_SECTIONS: readonly BibleSectionDef[] = [
  {
    key: 'setting', title: 'Setting', core: true,
    ask: 'where and when, what it looks and feels like to be there, and the handful of real places people go',
    aliases: ['the world', 'world', 'place', 'geography', 'overview']
  },
  {
    key: 'laws', title: 'How the world works', core: false,
    ask: 'only when something works differently from real life there (magic, technology, a strange law): what it allows, what it costs, what it cannot do',
    aliases: ['rules', 'rules of the world', 'laws', 'magic', 'magic system', 'technology', 'how it works']
  },
  {
    key: 'powers', title: 'Who runs things', core: false,
    ask: 'only when groups or people in charge matter to this story: who they are, what they want, who they are at odds with',
    aliases: ['power and factions', 'factions', 'power', 'politics', 'groups', 'institutions']
  },
  {
    key: 'life', title: 'Daily life', core: true,
    ask: 'what people do all day and for fun, what things cost, how they talk to each other, what is normal here',
    aliases: ['daily life and custom', 'custom', 'customs', 'culture', 'society']
  },
  {
    key: 'history', title: 'History', core: false,
    ask: 'only when something that happened before still matters to people now: what it was and how it shows',
    aliases: ['history that still bites', 'past', 'backstory', 'lore']
  },
  {
    key: 'tensions', title: 'What\'s going on now', core: true,
    ask: 'what is happening in people\'s lives as the story opens, big or small. If the idea has something only a few people know, it goes on its own line starting "Hidden:"',
    aliases: ['tensions now', 'tensions', 'conflicts', 'current events', 'now', 'whats going on now']
  },
  {
    key: 'tone', title: 'Tone', core: true,
    ask: 'what reading this story feels like, and what kind of story it is and is not, in a few sentences',
    aliases: ['tone and texture', 'texture', 'style', 'mood']
  }
];

const BY_KEY = new Map(BIBLE_SECTIONS.map((s) => [s.key, s]));

export interface BibleSection {
  /** A known key, or null for a heading the author made up. */
  key: BibleSectionKey | null;
  title: string;
  body: string;
}

export interface ParsedBible {
  /** The author's own notes, before any heading. */
  preamble: string;
  sections: BibleSection[];
}

function headingKey(title: string): BibleSectionKey | null {
  const t = title.trim().toLowerCase().replace(/’/g, '\'').replace(/[:.]+$/, '');
  for (const def of BIBLE_SECTIONS) {
    if (def.title.toLowerCase() === t || def.aliases.includes(t)) return def.key;
  }
  return null;
}

export function parseBible(text: string): ParsedBible {
  const lines = (text ?? '').replace(/\r\n/g, '\n').split('\n');
  const preamble: string[] = [];
  const sections: BibleSection[] = [];
  let current: { title: string; lines: string[] } | null = null;
  const close = () => {
    if (!current) return;
    sections.push({ key: headingKey(current.title), title: current.title.trim(), body: current.lines.join('\n').trim() });
  };
  for (const line of lines) {
    const m = line.match(/^##\s+(.+?)\s*$/);
    if (m) {
      close();
      current = { title: m[1], lines: [] };
    } else if (current) {
      current.lines.push(line);
    } else {
      preamble.push(line);
    }
  }
  close();
  return { preamble: preamble.join('\n').trim(), sections };
}

/** Known sections in their fixed order, then any the author added, in theirs. */
export function composeBible(parsed: ParsedBible): string {
  const known = BIBLE_SECTIONS
    .map((def) => parsed.sections.find((s) => s.key === def.key && s.body.trim()))
    .filter((s): s is BibleSection => !!s);
  const custom = parsed.sections.filter((s) => s.key === null && s.body.trim());
  const blocks = [
    parsed.preamble.trim(),
    ...[...known, ...custom].map((s) => `## ${s.title}\n${s.body.trim()}`)
  ].filter(Boolean);
  return blocks.join('\n\n');
}

export function sectionBody(text: string, key: BibleSectionKey): string {
  return parseBible(text).sections.find((s) => s.key === key)?.body.trim() ?? '';
}

/** The heading this world uses for a section: its own when it has one. */
export function sectionTitle(text: string, key: BibleSectionKey): string {
  return parseBible(text).sections.find((s) => s.key === key)?.title || BY_KEY.get(key)!.title;
}

/** Replace (or, with an empty body, remove) one known section. Everything else is untouched. */
export function withSection(text: string, key: BibleSectionKey, body: string): string {
  const parsed = parseBible(text);
  const rest = parsed.sections.filter((s) => s.key !== key);
  const next = body.trim() ? [...rest, { key, title: sectionTitle(text, key), body: body.trim() }] : rest;
  return composeBible({ preamble: parsed.preamble, sections: next });
}

/** The author's notes at the top of the bible. */
export function bibleNotes(text: string): string {
  const parsed = parseBible(text);
  return parsed.sections.some((s) => s.key) ? parsed.preamble : (text ?? '').trim();
}

/** Replace the author's notes, keeping every section. */
export function withNotes(text: string, notes: string): string {
  const parsed = parseBible(text);
  if (!parsed.sections.some((s) => s.key)) {
    // No known sections: the whole bible is notes, custom headings included.
    return notes.trim();
  }
  return composeBible({ preamble: notes.trim(), sections: parsed.sections });
}

/** Sections with no text. */
function unwritten(text: string): BibleSectionDef[] {
  const parsed = parseBible(text);
  return BIBLE_SECTIONS.filter((d) => !parsed.sections.some((s) => s.key === d.key && s.body.trim()));
}

/** Sections every world has that still have no text. */
export function missingSections(text: string): BibleSectionKey[] {
  return unwritten(text).filter((d) => d.core).map((d) => d.key);
}

/** Sections only some worlds need that this one does not have. */
export function optionalSections(text: string): BibleSectionKey[] {
  return unwritten(text).filter((d) => !d.core).map((d) => d.key);
}

/** True once the bible is written: the sections every world has, or most of an older world's seven. */
export function isSectionedBible(text: string): boolean {
  return missingSections(text).length === 0 || BIBLE_SECTIONS.length - unwritten(text).length >= 5;
}

/** Section text by key, for provenance marks ("bible:laws"). */
export function bibleMarkTexts(text: string): Record<string, string> {
  const parsed = parseBible(text);
  const out: Record<string, string> = {};
  for (const def of BIBLE_SECTIONS) {
    out[`bible:${def.key}`] = parsed.sections.find((s) => s.key === def.key)?.body ?? '';
  }
  return out;
}

export type BiblePurpose =
  | 'scene' | 'person' | 'character' | 'place' | 'premise' | 'rules' | 'plan' | 'memory' | 'review' | 'edit' | 'opening';

/** What each kind of call needs, most important first. */
const PURPOSE_SECTIONS: Record<BiblePurpose, BibleSectionKey[]> = {
  // The scene writer always has these; the rest are ranked against the moment.
  scene: ['laws', 'setting', 'tone'],
  // A person on their own turn: the world they live in. Tone is how the story is written, not
  // something anyone in it knows.
  person: ['laws', 'setting'],
  character: ['setting', 'powers', 'life', 'tensions', 'laws', 'history'],
  place: ['setting', 'laws', 'life', 'history', 'powers'],
  premise: ['tensions', 'powers', 'setting', 'laws', 'history', 'tone'],
  rules: ['tone', 'laws', 'setting'],
  plan: ['setting', 'powers', 'tensions', 'laws', 'life', 'history', 'tone'],
  memory: ['tensions', 'powers', 'history', 'setting', 'laws'],
  review: ['setting', 'laws', 'powers', 'life', 'history', 'tensions', 'tone'],
  edit: ['setting', 'laws', 'powers', 'life', 'history', 'tensions', 'tone'],
  opening: ['setting', 'tone', 'tensions', 'laws']
};

function clip(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  if (max <= 1) return '';
  return `${t.slice(0, max - 1).trimEnd()}…`;
}

/** Share `cap` across blocks: short ones keep their whole text, the rest split what remains. */
function fitBlocks(blocks: Array<{ head: string; body: string }>, cap: number): string {
  const live = blocks.filter((b) => b.body.trim());
  if (live.length === 0) return '';
  // Each block is its head and a line break, and blocks are joined by a blank line.
  const overhead = live.reduce((n, b) => n + b.head.length + (b.head ? 1 : 0), 0) + 2 * (live.length - 1);
  let budget = Math.max(0, cap - overhead);
  const sizes = new Array<number>(live.length).fill(0);
  let open = live.map((_, i) => i);
  while (open.length > 0 && budget > 0) {
    const share = Math.floor(budget / open.length);
    if (share <= 0) break;
    const still: number[] = [];
    for (const i of open) {
      const want = live[i].body.trim().length - sizes[i];
      const take = Math.min(want, share);
      sizes[i] += take;
      budget -= take;
      if (sizes[i] < live[i].body.trim().length) still.push(i);
    }
    // When nobody finished, everyone took a full share and what is left is under one share each.
    open = still;
  }
  return live
    .map((b, i) => (sizes[i] > 0 ? `${b.head}${b.head ? '\n' : ''}${clip(b.body, sizes[i])}` : ''))
    .filter(Boolean)
    .join('\n\n');
}

/** Which parts of the bible a reader gets. */
export interface BibleReader {
  /** The author's notes at the top (who they play, what the story is about). Default true. */
  notes?: boolean;
  /** Keep only the sentences this accepts. */
  keep?: (sentence: string) => boolean;
  /**
   * Truths the world keeps hidden ("Hidden: …", "nobody knows…"). Default true. People in the
   * story read none: someone who was told a secret, even as background, hints at it.
   */
  secrets?: boolean;
  /** Chapters have been told since: what was going on as it opened is called that. */
  movedOn?: boolean;
}

/** A sentence about something the world keeps hidden: what nobody knows, what was covered up. */
export function hiddenTruth(sentence: string): boolean {
  return /^\s*(?:[-*]\s*)?hidden\s*:/i.test(sentence) ||
    /\b(?:nobody|no one|no-one)\b[^.!?]{0,40}\b(?:knows?|knew|suspects?|suspected|realis|realiz)/i.test(sentence) ||
    /\bonly\b[^.!?]{0,30}\b(?:knows?|knew)\b/i.test(sentence) ||
    /\b(?:secret|secretly|secrets)\b|\bunknown to\b|\bin truth\b|\bthe truth is\b|\bcover(?:ed)?[ -]up\b|\bbehind closed doors\b/i.test(sentence);
}

/** The sentence test a reader asks for: its own, and no hidden truths unless it may have them. */
function readerKeep(reader: BibleReader): ((sentence: string) => boolean) | undefined {
  if (reader.secrets !== false) return reader.keep;
  const own = reader.keep;
  return (s) => !hiddenTruth(s) && (!own || own(s));
}

/**
 * A test for world sentences a person may read: not ones that name the player, and not the
 * author speaking as the player ("I play…", "my powers").
 */
export function notAboutPlayer(ctx: { characters: Array<{ name: string; isPlayer?: boolean; aliases?: string[] }> }): (sentence: string) => boolean {
  const player = ctx.characters.find((c) => c.isPlayer);
  const names = player
    ? [player.name, player.name.trim().split(/\s+/)[0] ?? '', ...(player.aliases ?? [])].map((n) => n.trim()).filter((n) => n.length >= 2)
    : [];
  const named = names.length > 0
    ? new RegExp(`\\b(?:${[...new Set(names)].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'i')
    : null;
  return (sentence) => !(named?.test(sentence)) && !/\b(?:I|I'm|I've|I'd|my|me)\b/.test(sentence);
}

/** A body with only the sentences `keep` accepts. Line breaks stay. */
export function keptSentences(body: string, keep?: (sentence: string) => boolean): string {
  if (!keep) return body;
  return body
    .split('\n')
    .map((line) => (line.match(/[^.!?]+[.!?]*["”’)]?\s*/g) ?? []).filter((s) => keep(s.trim())).join('').trim())
    .filter(Boolean)
    .join('\n');
}

/** The author's notes ride outside a creation call's cap, up to this many characters: they are canon. */
export const NOTES_CAP = 3000;

/** How the notes are headed, so every call can tell the author's words from what was drafted. */
export const NOTES_HEAD = "The author's notes (canon):";

const ANSWERS_MARK = 'From my answers:';

/**
 * The author's notes within `max` characters. Their answers to the start questions are kept
 * whole and the notes above them clipped first: the answers are often the only place the
 * author said who they are in the story.
 */
export function notesWithin(preamble: string, max: number): string {
  const text = preamble.trim();
  if (text.length <= max) return text;
  const at = text.indexOf(ANSWERS_MARK);
  if (at < 0) return clip(text, max);
  const answers = text.slice(at).trim();
  const notes = text.slice(0, at).trim();
  const room = max - answers.length - 2;
  return room >= 200 ? `${clip(notes, room)}\n\n${answers}` : clip(`${answers}\n\n${notes}`, max);
}

/**
 * The parts of the bible a call needs. The author's notes come first and are never split with
 * the sections: a call that drafts the world gets them whole (up to NOTES_CAP) on top of
 * `cap`, and the scene writer, whose prompt has a budget, gives them up to half of `cap`.
 * An older bible with no known sections is all notes and is clipped whole.
 */
export function bibleFor(text: string, purpose: BiblePurpose, cap = 2400, reader: BibleReader = {}): string {
  const bible = (text ?? '').trim();
  if (!bible) return '';
  const parsed = parseBible(bible);
  const known = parsed.sections.filter((s) => s.key);
  const keep = readerKeep(reader);
  const inScene = purpose === 'scene' || purpose === 'person';
  if (known.length === 0) {
    const whole = keptSentences(bible, keep);
    return reader.notes === false ? clip(whole, cap) : notesWithin(whole, inScene ? cap : Math.max(cap, NOTES_CAP));
  }
  const keys = PURPOSE_SECTIONS[purpose];
  const blocks: Array<{ head: string; body: string }> = [];
  const rawNotes = parsed.preamble && reader.notes !== false ? keptSentences(parsed.preamble, keep) : '';
  const notes = rawNotes ? notesWithin(rawNotes, inScene ? Math.floor(cap / 2) : NOTES_CAP) : '';
  const sectionCap = inScene && notes ? Math.max(0, cap - notes.length - NOTES_HEAD.length - 3) : cap;
  for (const key of keys) {
    const s = parsed.sections.find((x) => x.key === key);
    if (s?.body.trim()) blocks.push({ head: `${s.title}:`, body: s.body });
  }
  // Headings the author made up are theirs; they ride along when there is room.
  for (const s of parsed.sections.filter((x) => x.key === null)) blocks.push({ head: `${s.title}:`, body: s.body });
  const sections = fitBlocks(blocks.map((b) => ({ ...b, body: keptSentences(b.body, keep) })), sectionCap);
  return [notes ? `${NOTES_HEAD}\n${notes}` : '', sections].filter(Boolean).join('\n\n');
}

/** The page for a call that plans, or writes someone or somewhere new, with what the lorebook says about the matter at hand. */
export function worldWithLore(world: Pick<World, 'bible' | 'lore'>, purpose: BiblePurpose, cap: number, about: string, loreCap = 900): string {
  const known = loreBrief(world.lore, about, loreCap);
  return [bibleFor(world.bible, purpose, cap), known && `What people there know:\n${known}`].filter(Boolean).join('\n\n');
}

const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'what', 'when', 'where', 'have', 'they', 'them', 'their', 'there', 'your', 'you', 'are', 'was', 'were', 'not', 'but', 'his', 'her', 'she', 'him', 'who', 'all', 'any', 'can', 'will', 'its', 'our', 'out', 'has', 'had']);

function tokens(text: string): Set<string> {
  return new Set(
    text.toLowerCase().match(/[\p{L}\p{N}']{3,}/gu)?.map((t) => t.replace(/'s$/, '')).filter((t) => !STOP.has(t)) ?? []
  );
}

/**
 * The situational sections (factions, custom, history, tensions) that bear on this moment,
 * best first. A section scores by the words it shares with the moment; none that share
 * nothing are returned.
 */
export function rankedBibleSections(text: string, query: string, limit = 2, cap = 1400, reader: BibleReader = {}): string {
  const parsed = parseBible(text ?? '');
  const fixed = new Set(PURPOSE_SECTIONS.scene);
  const pool = parsed.sections.filter((s) => s.key && !fixed.has(s.key) && s.body.trim());
  const q = tokens(query);
  if (pool.length === 0 || q.size === 0) return '';
  const scored = pool
    .map((s) => {
      const words = tokens(s.body);
      let hits = 0;
      for (const w of q) if (words.has(w)) hits++;
      return { s, hits };
    })
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, limit);
  if (scored.length === 0) return '';
  const keep = readerKeep(reader);
  return fitBlocks(scored.map(({ s }) => ({
    head: `${reader.movedOn && s.key === 'tensions' ? 'How things stood when the story began' : s.title}:`, body: keptSentences(s.body, keep)
  })), cap);
}

/** Filler a generated world must not contain. Lower case. */
export const WORLD_FILLER = [
  'what is true as it opens is already in the room',
  'the first scene will name what this world holds',
  'a mysterious figure',
  'ancient evil',
  'shrouded in mystery',
  'a land of contrasts',
  'tapestry of',
  'nestled in',
  'little did they know',
  'a world where anything is possible',
  'only time will tell'
];

export function fillerIn(text: string): string[] {
  const t = (text ?? '').toLowerCase();
  return WORLD_FILLER.filter((phrase) => t.includes(phrase));
}

/** A logline from the world's text: the first sentence of prose (headings skipped), at most 140 characters. */
export function loglineFrom(text: string): string {
  const prose = (text ?? '')
    .split(/\r?\n/)
    .filter((line) => line.trim() && !/^\s*#/.test(line))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const first = prose.match(/^.*?[.!?…](?=\s|$)/)?.[0] ?? prose;
  return first.length <= 140 ? first : `${first.slice(0, 139).trimEnd()}…`;
}

/**
 * A logline nobody chose: empty, or the one the app cut from the text (older worlds took the
 * first 140 characters). Such a line may be rewritten; a drafted or typed one is kept.
 */
export function isAutoLogline(line: string, bible: string): boolean {
  const l = (line ?? '').trim();
  if (!l) return true;
  return l === loglineFrom(bible) || l === (bible ?? '').trim().slice(0, 140).trim();
}
