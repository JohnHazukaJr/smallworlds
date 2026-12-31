/**
 * Who knows what. Someone in the story knows what they were there for, what they were told, and what
 * everyone knows. Their texts are written from that alone: a model handed the whole story and asked
 * not to let on lets on anyway, so what they do not know is never handed over.
 *
 * Pure: no database and no model. messages.ts loads the rows, engine.ts records who was there.
 */
import { loreFor, loreLines } from '../lore';
import { memoryCardLine, recallMemories } from '../npcMemory';
import { agoPhrase, aheadPhrase, sincePhrase } from '../storyClock';
import type { CalendarEvent, Character, ContinuityFact, Episode, OpenThread, StoryTime, Turn, World } from '../types';
import { escapeRe } from './escapeRe';
import { speakLeaksMustNotKnow } from './knowledgeWall';
import { NOW_KNOWS } from './liveCanon';
import { findPerson, givenName } from './nameMatch';
import { selectFactsPinnedFirst } from './prompts';
import { bibleFor, hiddenTruth, keptSentences, notAboutPlayer } from './worldBible';

const clip = (text: string, max: number) => {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
};

// ---------- who was there ----------

type Line = Pick<Turn, 'role' | 'mode' | 'beats' | 'characterId' | 'asCharacterId' | 'toCharacterId' | 'seenBy'>;

/** In a chapter whose lines do not say who was there, a silence longer than this counts as having left. */
const SILENT_LINES = 8;
/** Someone there for this share of a chapter knows how it went. */
const NEARLY_ALL = 0.9;

/** An author's direction is not something anyone in the room saw or heard. */
export function happened(t: Pick<Turn, 'role' | 'mode'>): boolean {
  return !(t.role === 'user' && t.mode === 'steer');
}

const takesPart = (t: Line, id: string) =>
  t.characterId === id || t.asCharacterId === id || t.toCharacterId === id || !!t.beats?.some((b) => b.speakerId === id && !b.via);

/**
 * Which of these lines someone was there for. Newer lines say so themselves. For older ones it is
 * worked out from when they were heard: from their first line to their last, but not across a long
 * silence, and on to the end when the chapter closed with them in the room.
 */
export function wasThere(lines: readonly Line[], id: string, castIds: readonly string[]): boolean[] {
  const known = lines.findIndex((t) => t.seenBy);
  const oldEnd = known < 0 ? lines.length : known;
  const atOldEnd = known < 0 ? castIds : lines[known].seenBy!;
  const out = lines.map(() => false);
  let heard = -1;
  for (let i = 0; i < oldEnd; i++) {
    if (!takesPart(lines[i], id)) continue;
    out[i] = true;
    if (heard >= 0 && i - heard <= SILENT_LINES) out.fill(true, heard, i);
    heard = i;
  }
  if (heard >= 0 && atOldEnd.includes(id)) out.fill(true, heard, oldEnd);
  let there: readonly string[] = atOldEnd;
  for (let i = oldEnd; i < lines.length; i++) {
    there = lines[i].seenBy ?? there;
    out[i] = there.includes(id);
  }
  return out;
}

/** Everyone who was there for at least this share of the lines. */
function thereFor(lines: readonly Line[], castIds: readonly string[], share: number): string[] {
  const real = lines.filter(happened);
  if (!real.length) return [];
  const anyone = new Set(castIds);
  for (const t of real) {
    for (const id of [...(t.seenBy ?? []), t.characterId, t.asCharacterId, t.toCharacterId]) if (id) anyone.add(id);
    for (const b of t.beats ?? []) if (b.speakerId && b.kind !== 'guest' && !b.via) anyone.add(b.speakerId);
  }
  return [...anyone].filter((id) => wasThere(real, id, castIds).filter(Boolean).length >= real.length * share);
}

/** Who was there for a chapter from start to end, near enough: how it went is theirs to know. */
export function thereThroughout(lines: readonly Line[], castIds: readonly string[]): string[] {
  return thereFor(lines, castIds, NEARLY_ALL);
}

/**
 * Who was there for every one of these lines, and still is: what is filed from them, they know.
 * Someone who left on the way, or was left behind, missed how it ended.
 */
export function sawAll(lines: readonly Line[], castIds: readonly string[]): string[] {
  return thereFor(lines, castIds, 1).filter((id) => castIds.includes(id));
}

/** The last lines someone was there for, oldest first. Null marks where they were away in between. */
export interface SceneSeen {
  episodeId: string;
  lines: Array<{ turn: Turn; left?: boolean } | null>;
}

/** The end of what someone saw of a chapter, or null when they were in none of it. */
export function lastSeenIn(episode: Pick<Episode, 'id' | 'castIds'>, turns: readonly Turn[], id: string, max = 8): SceneSeen | null {
  const real = turns.filter(happened);
  const there = wasThere(real, id, episode.castIds);
  const seen = there.flatMap((yes, i) => (yes ? [i] : [])).slice(-max);
  if (!seen.length) return null;
  const lines: SceneSeen['lines'] = [];
  seen.forEach((at, n) => {
    if (n > 0 && at > seen[n - 1] + 1) lines.push(null);
    const stays = at + 1 < real.length ? there[at + 1] : episode.castIds.includes(id);
    lines.push({ turn: real[at], ...(stays ? {} : { left: true }) });
  });
  return { episodeId: episode.id, lines };
}

// ---------- what may be told ----------

/** What a page says about somebody not knowing. */
const UNAWARE = /\b(?:unaware|oblivious)\b|\b(?:does|do|did|has|have|had)(?: not|n[’']t) (?:know|notice|suspect|reali[sz]e)\w*/i;

/** What it says went untold or unseen. */
const UNTOLD = new RegExp([
  '\\b(?:unnoticed|unseen|undetected)\\b',
  "\\b(?:does|do|did|has|have|had)(?: not|n[’']t) (?:tell|told|say|said|mention\\w*|admit\\w*|reveal\\w*)\\b",
  '\\bwithout (?:\\w+ ){0,3}(?:telling|saying|mentioning|noticing|knowing|seeing|admitting|letting)\\b'
].join('|'), 'i');

/** What it says people kept from each other. */
const KEPT_BACK = new RegExp([
  '\\b(?:lie[sd]?|lying|hid(?:es|den)?|hiding|secret(?:ly|s)?|pretend(?:s|ed|ing)?|conceal\\w*|deceiv\\w*)\\b',
  '\\b(?:overhear[sd]?|eavesdrop\\w*|privately|inwardly|silently (?:decides?|decided|vows?|vowed))\\b',
  '\\bkeeps? (?:it|this|that|the truth) (?:to|from)\\b',
  "\\bbehind (?:\\w+[’']s|his|her|their|your) back\\b"
].join('|'), 'i');

/** What someone was thinking. */
const THOUGHT = /\b(?:think|thinks|thought|wonder(?:s|ed)?|reali[sz]e[sd]?|remember(?:s|ed)?|suspect(?:s|ed)?|imagine[sd]?|hope[sd]?|wish(?:es|ed)?|know|knows|knew|decide[sd]?|(?:plan|intend|want|mean)(?:s|ed|ned|t)? to|to (?:yourself|myself|himself|herself|themselves))\b/i;

/** What one person means to do or feels, which is theirs until they say it. */
const INTENT = /\b(?:plans|intends|means|hopes|wants) to\b|\b(?:in love with|feelings for|attracted to)\b/i;

/** What nobody named in it would want said to them. */
const SCHEMING = /\b(?:plot(?:s|ting|ted)?|schem(?:es|ing|ed)|intends? to|plans? to|betray\w*|cheat\w*|spy(?:ing)?|spies|affair|in love with|blackmail\w*|poison\w*|murder\w*|killed|killer|stole|stolen|steal\w*|forged?|forger\w*|impostor|imposter|fake[sd]?)\b/i;

/** Notes to the writer about how the story unfolds. Nobody in it reads those. */
const FOR_THE_WRITER = /\b(?:reveal(?:s|ed|ing)?|twist|spoil\w*|foreshadow\w*|plot|climax|until (?:season|chapter)|(?:season|chapter) \d+)\b/i;

/** Something nobody present was told. */
const keptQuiet = (s: string) => hiddenTruth(s) || KEPT_BACK.test(s) || UNAWARE.test(s) || UNTOLD.test(s);
/** Something these people cannot tell from having been there: kept quiet, or what somebody else means to do. */
const notForThem = (s: string, people: readonly Named[]) => keptQuiet(s) || (INTENT.test(s) && !people.some((p) => startsWith(p, s)));

type Named = Pick<Character, 'name' | 'aliases'>;
type Walled = Pick<Character, 'mustNotKnow'>;
/** It touches something one of them must not know. */
const walled = (text: string, people: readonly Walled[]) => people.some((p) => speakLeaksMustNotKnow(text, p.mustNotKnow?.trim() ?? ''));

/** The sentences of a recap that people who were there would know. */
export function recapFor(people: readonly (Walled & Named)[], recap: string): string {
  return keptSentences(recap, (s) => !notForThem(s, people) && !walled(s, people));
}

/** The author's instructions and rules, without what gives the story away. */
export function instructionFor(people: readonly Walled[], text: string): string {
  return keptSentences(text, (s) => !hiddenTruth(s) && !UNAWARE.test(s) && !FOR_THE_WRITER.test(s) && !walled(s, people));
}

/** Someone's card as it can be read to them: without what it, a note on it or a tie says they do not know. Their secrets are theirs. */
export function ownCard(person: Character): Character {
  const own = (text = '') => keptSentences(text, (s) => !UNAWARE.test(s) && !walled(s, [person]));
  return {
    ...person,
    summary: own(person.summary),
    backstory: own(person.backstory),
    customInstructions: keptSentences(own(person.customInstructions), (s) => !FOR_THE_WRITER.test(s)),
    relationships: (person.relationships ?? []).map((r) => ({ ...r, note: own(r.note) }))
  };
}

/** What someone in the room could see and hear of a line: all that was said, and nothing thought or hidden. */
export function inTheOpen(text: string): string {
  return (text.match(/["“][^"”]*["”]\s*|[^"“.!?…]+[.!?…]*\s*|[.!?…]+\s*/g) ?? [])
    .filter((piece) => /^["“]/.test(piece) || !(keptQuiet(piece) || THOUGHT.test(piece)))
    .join('')
    .trim();
}

/** What someone is called: their full or first name, or a nickname. */
const called = (c: Named) => [c.name.trim(), givenName(c.name), ...(c.aliases ?? [])]
  .map((n) => n.trim())
  .filter((n) => n.length > 1);
/** Whether a line names someone, written as a name: "will" is not Will. */
const names = (c: Named, text: string) =>
  called(c).some((n) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(n)}(?![\\p{L}\\p{N}])`, 'u').test(text));
/** Whether a line is about someone first of all. */
const startsWith = (c: Named, text: string) => called(c).some((n) => new RegExp(`^${escapeRe(n)}(?![\\p{L}\\p{N}])`, 'u').test(text.trim()));

/**
 * The part of a line someone was there for when it is the last they saw: up to the last thing they
 * said in it, or else to where it first names them (they leave, or are left behind).
 */
export function untilTheyLeft(t: Pick<Turn, 'text' | 'beats'>, person: Pick<Character, 'id' | 'name' | 'aliases'>): string {
  const parts = t.beats?.length
    ? t.beats.map((b) => ({ text: b.text, theirs: b.speakerId === person.id && !b.via }))
    : t.text.split(/\n{2,}/).map((text) => ({ text, theirs: false }));
  const said = parts.map((p) => p.theirs).lastIndexOf(true);
  const end = said >= 0 ? said : parts.findIndex((p) => names(person, p.text));
  return parts.slice(0, end + 1).map((p) => p.text).join('\n\n');
}

/** The world as people living in it know it: not the author's notes, not its hidden truths, nothing about the player. */
export function worldTheyKnow(world: Pick<World, 'bible' | 'line'>, characters: Character[], people: readonly Walled[], cap = 1800): string {
  const notPlayer = notAboutPlayer({ characters });
  const keep = (s: string) => notPlayer(s) && !walled(s, people);
  return bibleFor(world.bible, 'person', cap, { notes: false, secrets: false, keep })
    || keptSentences((world.line ?? '').trim(), (s) => !hiddenTruth(s) && keep(s));
}

/** What people there know of whatever these words name: their world's lorebook, without what these must not hear. */
export function loreTheyKnow(world: Pick<World, 'lore'>, characters: Character[], people: readonly Walled[], words: string): string[] {
  const notPlayer = notAboutPlayer({ characters });
  const keep = (s: string) => notPlayer(s) && !hiddenTruth(s) && !walled(s, people);
  return loreLines(loreFor(world.lore, [words], 3)
    .map((e) => ({ ...e, text: keptSentences(e.text, keep), now: keptSentences(e.now ?? '', keep) }))
    .filter((e) => e.text || e.now), 700, 300);
}

// ---------- facts, open questions and dates ----------

/** What one person was there for, and the chats they are in. */
export interface Lived {
  /** Chapters they were there for from start to end, by id. */
  chapters: ReadonlySet<string>;
  /** The last scene they were in. */
  lastScene: SceneSeen | null;
  /** Every message in a chat they are part of, by id. */
  chats: ReadonlySet<string>;
}

/** What the story has on file, as far as knowing it goes. messages.ts loads it. */
export interface StoryOnFile {
  characters: Character[];
  /** Every chapter of every season, oldest first. */
  chapters: Episode[];
  continuity: ContinuityFact[];
  threads: OpenThread[];
  calendarEvents: CalendarEvent[];
  /** The story's day now, and the time in minutes after midnight when it is known. */
  today: number;
  clock?: number;
  /** When each chapter's first line was written, by chapter. What was filed before it came with the world. */
  began: ReadonlyMap<string, number>;
  /** By person. Someone not in it was there for nothing. */
  lived: ReadonlyMap<string, Lived>;
}

/**
 * Whether someone knows a filed fact. One about what a person now knows is that person's, and one
 * from a chat is for the people in it. Others say who was there, or go by the chapter they were
 * filed in. What the author wrote by hand, or what came with the world, is known when it names
 * nobody, or names them and is not something held against them.
 */
export function knowsFact(fact: ContinuityFact, person: Character, file: Pick<StoryOnFile, 'characters' | 'began' | 'lived'>): boolean {
  if (walled(fact.text, [person])) return false;
  const told = fact.text.match(NOW_KNOWS);
  if (told) return findPerson(file.characters, told[1])?.id === person.id;
  const lived = file.lived.get(person.id);
  const chat = fact.fromChat ?? [];
  if (!chat.length && notForThem(fact.text, [person])) return false;
  if (fact.knownBy) return fact.knownBy.includes(person.id);
  if (chat.length) return chat.some((id) => lived?.chats.has(id));
  const withTheWorld = !!fact.episodeId && fact.createdAt < (file.began.get(fact.episodeId) ?? Infinity);
  if (fact.source === 'auto' && !withTheWorld) return !!fact.episodeId && !!lived?.chapters.has(fact.episodeId);
  const about = file.characters.filter((c) => c.name.trim() && names(c, fact.text));
  if (about.some((c) => c.id === person.id)) return !SCHEMING.test(fact.text);
  return !about.length && notAboutPlayer(file)(fact.text) && !/\b(?:the player|you|your)\b/i.test(fact.text);
}

/** Whether someone knows of an open question. Older ones do not say who does, so only a chat's own are told. */
export function knowsThread(thread: OpenThread, person: Character, file: Pick<StoryOnFile, 'lived'>): boolean {
  const chat = thread.fromChat ?? [];
  if (walled(thread.text, [person]) || (!chat.length && notForThem(thread.text, [person]))) return false;
  if (thread.knownBy) return thread.knownBy.includes(person.id);
  return chat.some((id) => file.lived.get(person.id)?.chats.has(id));
}

/**
 * Whether someone knows of a date. What is hidden is the author's, a disaster is nobody's until it
 * has struck, and a plan belongs to the people in it. Everything else is on everyone's calendar.
 */
export function knowsEvent(event: CalendarEvent, person: Character, today: number): boolean {
  if (event.status === 'cancelled' || event.visibility === 'hidden' || walled(`${event.title} ${event.summary}`, [person])) return false;
  if (event.kind === 'disaster') return event.status === 'played' && event.storyDay <= today;
  if (event.characterIds?.length) return event.characterIds.includes(person.id) && event.status !== 'missed';
  return event.kind !== 'personal';
}

const DAYS_BACK = 10;
const DAYS_AHEAD = 7;

/** The dates around now that all of these people know of, in order: "tomorrow: the harvest fair". */
export function datesTheyKnow(file: Pick<StoryOnFile, 'calendarEvents' | 'today'>, people: readonly Character[], max = 6): string[] {
  const { today } = file;
  return file.calendarEvents
    .filter((e) => e.title.trim() && people.every((p) => knowsEvent(e, p, today)))
    .map((e) => ({ e, start: Math.floor(e.storyDay), end: Math.floor(Math.max(e.storyDay, e.endDay ?? 0)) }))
    .filter(({ start, end }) => end >= today - DAYS_BACK && start <= today + DAYS_AHEAD)
    .sort((a, b) => a.start - b.start)
    .slice(-max)
    .map(({ e, start, end }) => {
      const when = start > today ? aheadPhrase(start - today) : end >= today ? 'today' : agoPhrase(today - end);
      // The title alone, when that is all the author lets show.
      const about = e.visibility === 'spoiler' && e.summary?.trim() ? ` (${clip(e.summary, 160)})` : '';
      return `${when}: ${clip(e.title, 80)}${about}`;
    });
}

/** Where they have been in the story, latest first. */
export function placesTheyKnow(file: Pick<StoryOnFile, 'chapters' | 'lived'>, person: Character, max = 6): string[] {
  const lived = file.lived.get(person.id);
  const been = file.chapters.filter((e) => lived?.chapters.has(e.id) || lived?.lastScene?.episodeId === e.id);
  return [...new Set(been.reverse().map((e) => clip(e.location ?? '', 60)).filter(Boolean))].slice(0, max);
}

// ---------- what it comes to ----------

const RECAP_ROOM = 6000;

/** How long ago something was: when it says so itself, or as its chapter ended. Empty when neither has a date. */
function whenWas(file: StoryOnFile, episodeId: string, at?: StoryTime): string {
  const e = file.chapters.find((c) => c.id === episodeId);
  const day = at?.day ?? (e?.storyDayEnd || e?.storyDay);
  return day ? sincePhrase({ day: file.today, clock: file.clock }, at ?? { day, clock: e?.clock }) : '';
}

/** How chapters went, for people who were there: the latest whole, older ones shorter, until the room is used up. */
function chapterLines(file: StoryOnFile, people: Character[], lived: (e: Episode) => boolean): Array<{ e: Episode; line: string }> {
  let room = RECAP_ROOM;
  return file.chapters
    .filter((e) => e.wrap?.recap?.trim() && lived(e))
    .reverse()
    .flatMap((e, i) => {
      const recap = clip(recapFor(people, e.wrap!.recap), i < 3 ? 900 : 320);
      room -= recap.length;
      if (!recap || room < 0) return [];
      const label = [whenWas(file, e.id), e.title?.trim() ? `(${e.title.trim()})` : ''].filter(Boolean).join(' ');
      return [{ e, line: `- ${label ? `${label}: ` : ''}${recap}` }];
    })
    .reverse();
}

function memoryLines(file: StoryOnFile, person: Character, query: string, max: number, people: Character[] = [person]): string[] {
  return recallMemories((person.memories ?? []).filter((m) => !walled(m.text, people)), query, max).map((m) => {
    const when = whenWas(file, m.episodeId, m.day == null ? undefined : { day: m.day });
    return `- ${when ? `${when}: ` : ''}${clip(memoryCardLine(m), 240)}`;
  });
}

const factLine = (f: ContinuityFact) => `- ${clip(f.text.replace(NOW_KNOWS, ''), 220)}`;
const threadLine = (t: OpenThread) => `- Not settled yet: ${clip(t.text, 200)}`;
const part = (title: string, lines: string[]) => (lines.length ? `${title}\n${lines.join('\n')}` : '');

/** Everything one person knows of the story, and that it is everything. The last scene they were in is `lastTogether`. */
export function whatTheyKnow(file: StoryOnFile, person: Character, them: string, query: string): string {
  const name = person.name.trim();
  const lived = file.lived.get(person.id);
  return [
    `## What ${name} knows\n${name} knows the people and places around them as anyone there would. Of what has happened, ` +
      `they know what is here and in the chat. If ${them} brings up anything else, ${name} is hearing it for the first time.`,
    part('Lived through, oldest first:', chapterLines(file, [person], (e) => !!lived?.chapters.has(e.id)).map((c) => c.line)),
    part('Remembers:', memoryLines(file, person, query, 10)),
    part('Knows:', [
      ...selectFactsPinnedFirst(file.continuity.filter((f) => knowsFact(f, person, file)), [], 16, query).map(factLine),
      ...file.threads.filter((t) => t.status === 'open' && knowsThread(t, person, file)).slice(-8).map(threadLine)
    ])
  ].filter(Boolean).join('\n\n');
}

/** How they and the player left things: the end of the last scene they were in. `sceneLine` says who a line of it is from. */
export function lastTogether(
  file: StoryOnFile, person: Character, them: string, sceneLine: (t: Turn, text: string, last: boolean) => string
): string {
  const name = person.name.trim();
  const last = file.lived.get(person.id)?.lastScene;
  if (!last) return '';
  const lines = last.lines.map((l, i) => {
    if (!l) return '…';
    const text = l.left ? untilTheyLeft(l.turn, person) : l.turn.text;
    const open = l.turn.mode === 'speak' ? text : inTheOpen(text);
    return open ? sceneLine(l.turn, open, i === last.lines.length - 1) : '';
  }).filter(Boolean);
  const when = whenWas(file, last.episodeId, last.lines.at(-1)?.turn.at);
  return part(
    `## The last time ${name} and ${them} were together${when ? ` (${when})` : ''}\n` +
      `As the story told it. ${name} knows what was said and done, not what ${them} was thinking.`,
    lines
  );
}

/**
 * What the people writing in a group know: what all of them do, then what only some or one of them
 * does. Nobody brings up what anyone reading along must not know.
 */
export function whatTheyAllKnow(file: StoryOnFile, writers: Character[], readers: Character[], them: string, query: string): string {
  const groups = new Map<string, { who: Character[]; lines: string[] }>();
  const add = (line: string, knows: (p: Character) => boolean) => {
    const who = writers.filter(knows);
    if (!who.length) return;
    const key = who.map((p) => p.id).join(' ');
    const group = groups.get(key) ?? { who, lines: [] };
    group.lines.push(line);
    groups.set(key, group);
  };
  const was = (p: Character, e: Episode) => !!file.lived.get(p.id)?.chapters.has(e.id);
  for (const { e, line } of chapterLines(file, readers, (e) => writers.some((p) => was(p, e)))) add(line, (p) => was(p, e));
  const facts = file.continuity.filter((f) => !walled(f.text, readers) && writers.some((p) => knowsFact(f, p, file)));
  for (const f of selectFactsPinnedFirst(facts, [], 20, query)) add(factLine(f), (p) => knowsFact(f, p, file));
  const open = file.threads.filter((t) => t.status === 'open' && !walled(t.text, readers) && writers.some((p) => knowsThread(t, p, file)));
  for (const t of open.slice(-8)) add(threadLine(t), (p) => knowsThread(t, p, file));
  for (const person of writers) for (const line of memoryLines(file, person, query, 5, readers)) add(line, (p) => p === person);
  return [
    `## What they know\nThey know the people and places around them as anyone there would. Of what has happened, each knows what is ` +
      `here under their name and in the chat. If ${them} brings up anything else, they are hearing it for the first time.`,
    ...[...groups.values()].sort((a, b) => b.who.length - a.who.length).map(({ who, lines }) => part(
      who.length === writers.length ? 'All of them:' : `Only ${who.map((p) => p.name.trim()).join(' and ')}, not the others:`, lines
    ))
  ].filter(Boolean).join('\n\n');
}
