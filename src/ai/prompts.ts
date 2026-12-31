import { figureText, looksText } from '../looks';
import { intimateAllowed, subjectAgeReading } from './portrait';
import { activeMechanics } from '../mechanics';
import { loreFor, loreLines } from '../lore';
import { keepsThings, thingsElsewhere, thingsLine } from '../things';
import { beatFormatRules, beatsToTagged, validBeats } from './beatProtocol';
import { onPaper } from './sentWords';
import { chatsLately } from './chatRead';
import { AUTHOR_PLAN_FORMAT } from './authorPlan';
import { splitSceneReply, type SceneSpeaker } from './sceneReply';
import type {
  CalendarEvent, Character, ComposeMode, ContinuityFact, Episode, EpisodeGuest, Location, OpenThread, Season, SentBy, TextMessage, Turn, TurnLength, WalkOn, World
} from '../types';
import { playerGoalBlock } from '../bonds';
import { formatStoryDate, isGeneratedShapeTag, PLOT_TARGET_CAP, storyStanceOf, worldCalendar } from '../worldOps';
import { dayInEventWindow, eventWindow, selectCalendarEventsForPrompt } from '../calendarEvents';
import { agoPhrase, aheadPhrase, storyNow, timeOfDay } from '../storyClock';
import type { ChatMessage } from './client';
import { inferContextWindowTokens } from './contextBudget';
import { deliveryPhrase, parseDeliveryTone } from './deliveryTone';
import { offscreenLines } from './offscreenLife';
import { isCurrent, liveCurrents, outlineSection } from './currents';
import { earlierSeasons, lineOf, ownTitle, recalledChapter, soFarLines, toldChapters } from '../storySoFar';
import { placesAround, placeWhereLine, resolveScenePlace } from '../places';
import { roomOf } from '../samePlace';
import { foundAt, notInChapter, walkOnSubject, walkOnTag } from '../walkOns';
import { outNote } from '../worldMove';
import { NOW_KNOWS } from './liveCanon';
import { isTitle } from './nameMatch';
import { bibleFor, rankedBibleSections } from './worldBible';


/** How the world's stance shapes the story, in one line. */
function stanceLine(stance: ReturnType<typeof storyStanceOf>): string {
  switch (stance) {
    case 'wander':
      return 'This story wanders: it lives in place and people, with no ticking clock. When things go quiet, people here bring up their own errands, news, and small troubles.';
    case 'intimate':
      return 'This story is intimate: it is about who the player is with, not an outside crisis. When a moment runs dry, the other person moves it along.';
    case 'sandbox':
      return 'This story is a sandbox: found in play, with nothing that must happen, but people pursue what they want and choices come back around.';
    default:
      return 'This story has a through-line: it builds, and when a scene idles, a thread or a consequence comes due.';
  }
}

/**
 * The outline and "keep it moving" are for ordinary scenes. Without this, they ended an
 * intimate scene early or hurried it into a summary.
 */
const INTIMATE_PACE = 'An intimate scene is its own beat: stay in it while the player does; the outline waits.';

/**
 * The author's brief: one short set of standing instructions for the one writer of every turn.
 * Everything that changes turn to turn is in the story sheet and the cue, not here.
 */
export function voiceBrief(world: World, opts: { narrationOnly?: boolean; sentBy?: SentBy } = {}): string {
  const ai = world.ai;
  const rules = ai.narratorRules.filter((r) => r.trim());
  const opening = [
    `You are the author of "${world.title}", an interactive story told in ${ai.pov} person, ${ai.tense} tense. ${proseDensityLine(ai)} ${pacingLine(ai)}`,
    stanceLine(storyStanceOf(world)),
    'Each turn the player speaks or acts, presses Continue, lets time pass, or gives an author\'s direction; the instruction at the end says which.'
  ].join('\n');
  const how = [
    '## How you write',
    '- The people here are real people, each from their card: their history, wants, mood, and how they feel about the player and each other. They remember what has happened in this story, and it shows in what they do. On an ordinary day they are as they would be: chatty, busy, helpful, short. A secret is something a person steers away from, never hints at or volunteers, and never a reason to treat the player as a suspect. They take the player at their word; a question is asked once, and a settled thing is let go.',
    opts.narrationOnly
      ? ''
      : '- Whoever the player spoke to answers. They talk like themselves: their age, upbringing, work, and mood, no dialect unless their card has one; short lines, contractions, interruptions, things left unsaid. No speeches, maxims, or assistant manners. Each has a life of their own and comes and goes.',
    '- Narration is what people do and what changes: concrete, specific, and nothing the reader can guess. No stock phrases; no gesture, sound, or weather reused from earlier replies.',
    '- Never write the player\'s words, choices, or thoughts, and never say their line back to them.',
    `- When the player steers, follow them all the way. When they go along, idle, or press Continue, the story moves: play the ★ beat of the outline. Not every reply needs an event, but no scene sits still for long. ${ai.mature ? `${INTIMATE_PACE} ` : ''}Scenes end: when the player goes somewhere, cut to them arriving.`,
    '- An author\'s direction happens fully, on the page, this turn, and people react to what happened.'
  ].filter(Boolean).join('\n');
  const standing = rules.length > 0 ? `## The author's standing rules\n${rules.map((r) => `- ${r}`).join('\n')}` : '';
  return [opening, how, beatFormatRules(opts.narrationOnly ? undefined : opts.sentBy), standing].filter(Boolean).join('\n\n');
}


export type PromptPack = 'normal' | 'tight';

/** Per-beat prompt targeting + overflow pack. */
export interface PromptBuildOpts {
  focusIds?: string[];
  focusGuestIds?: string[];
  pack?: PromptPack;
  totalCap?: number;
  skipOmittedDigest?: boolean;
  /** Narrator keeps a richer prefix; speak/guest stay lean. */
  agent?: 'narrator' | 'character' | 'guest';
  historyTailChars?: number;
  historyTailMaxTurns?: number;
  /** Player line, beat brief, names, and place — ranks unpinned memory inside the cap. */
  memoryQuery?: string;
}


function joinPlaceNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
}

/** Who lives or works at a place, and what they are to the player: whoever goes there may meet them. */
function placePeople(l: Location, characters: Character[] = []): string[] {
  const player = characters.find((c) => c.isPlayer);
  return (l.residentIds ?? []).flatMap((id) => {
    const c = characters.find((person) => person.id === id);
    if (!c?.name.trim()) return [];
    const tie = c.relationships.find((r) => r.targetId === player?.id)?.kind.trim();
    const about = c.isPlayer ? '' : [c.role.trim(), tie && `to ${player?.name.trim() || 'the player'}: ${tie}`].filter(Boolean).join('; ');
    return [`${c.name.trim()}${about ? ` (${about})` : ''}`];
  });
}

/**
 * The one place sheet the writer gets: everything on the Places sheet, clipped
 * so a long sheet cannot crowd out the scene.
 */
export function whereYouAreBlock(
  place: Location,
  all: Location[],
  opts: {
    characters?: Character[]; sceneNote?: string; placeNote?: string; /** Background people of this place who are not in the scene. */ around?: EpisodeGuest[];
    /** Things that matter and lie here, in a line. */
    things?: string;
  } = {}
): string {
  const where = placeWhereLine(place, all);
  const now = [place.currentState.trim(), (opts.sceneNote ?? '').trim()].filter(Boolean).join(' ');
  const rules = place.rules.map((r) => r.trim()).filter(Boolean);
  const people = placePeople(place, opts.characters);
  const around = foundAt(place, all, opts.around ?? []).map((g) => `${walkOnTag(g)}${g.brief.trim() ? `: ${clipText(g.brief.trim(), 100)}` : ''}`);
  const lines = [
    `## Where you are\n### ${place.name.trim() || 'Unnamed place'}${where ? ` (in ${where})` : ''}`,
    opts.placeNote?.trim() && `Exactly where: ${clipText(opts.placeNote.trim(), 160)}`,
    place.summary.trim() && `What it is: ${clipText(place.summary.trim(), 420)}`,
    place.atmosphere.trim() && `Feel: ${clipText(place.atmosphere.trim(), 320)}`,
    now && `Right now: ${clipText(now, 220)}`,
    opts.things && `Things here: ${opts.things}`,
    place.inhabitants.trim() && `Who's usually here: ${clipText(place.inhabitants.trim(), 220)}`,
    people.length > 0 && `Belongs to: ${joinPlaceNames(people)}`,
    around.length > 0 && `Others found here (one may step in under this name when the moment has a use for them):\n${around.map((a) => `- ${a}`).join('\n')}`,
    rules.length > 0 && `Rules here (hold to them):\n${rules.slice(0, 5).map((r) => `- ${clipText(r, 160)}`).join('\n')}`,
    place.hidden?.trim() && `Hidden (you know it; reveal only when the story earns it, never as exposition): ${clipText(place.hidden.trim(), 360)}`,
    place.customInstructions.trim() && `Author's notes for this place: ${clipText(place.customInstructions.trim(), 300)}`
  ];
  return lines.filter(Boolean).join('\n');
}

/** Places given a line of their own. */
const PLACE_LINES = 5;
/** Background people named beside a place the scene could go to. */
const FACES_PER_PLACE = 2;

/** Saved places the scene can go to: the nearest in the tree with a line each, the rest by name, so none is invented twice. */
export function otherPlacesBlock(current: Location | undefined, all: Location[], characters?: Character[], walkOns: readonly EpisodeGuest[] = []): string {
  const around = placesAround(current, all, 60).filter((p) => p.name.trim());
  const others = around.slice(0, PLACE_LINES);
  if (others.length === 0) return '';
  const line = (p: Location) => {
    const where = placeWhereLine(p, all);
    const what = clipText(p.summary.trim().split(/(?<=[.!?])\s/)[0] ?? '', 110);
    const people = placePeople(p, characters);
    const others = walkOns.filter((g) => g.placeId === p.id && g.name.trim()).slice(0, FACES_PER_PLACE).map(walkOnTag);
    const about = [
      what, people.length > 0 && `Belongs to: ${joinPlaceNames(people)}`, others.length > 0 && `Also there: ${others.join('; ')}`
    ].filter(Boolean).join(' ');
    return `- ${p.name.trim()}${where ? ` (in ${where})` : ''}${about ? `: ${about}` : ''}`;
  };
  const rest = around.slice(PLACE_LINES).map((p) => {
    const home = roomOf(p, all)?.name.trim();
    return `${p.name.trim()}${home ? ` (${home})` : ''}`;
  });
  return `## Other places in this world (the scene can move to one of these)\n${others.map(line).join('\n')}${rest.length ? `\n- Also: ${rest.join(', ')}` : ''}`;
}

export interface PromptContext {
  world: World;
  season: Season;
  episode: Episode;
  characters: Character[];
  locations: Location[];
  continuity: ContinuityFact[];
  threads: OpenThread[];
  turns: Turn[];
  /** The last lines of the chapter before, while this one has hardly begun (see pageBefore). */
  lead?: Turn[];
  /** Season calendar events (scheduled/due/played/…). */
  calendarEvents?: CalendarEvent[];
  /** Immediately prior wrapped episode in this season (newest of priorEpisodes). */
  priorEpisode?: Episode | null;
  /** Every season of the world, for a line on the ones long gone. */
  seasons?: Season[];
  /** Every wrapped episode before the current one in this season (oldest → newest). */
  priorEpisodes?: Episode[];
  /** The world's background people, as stored now. */
  walkOns?: WalkOn[];
  /** Names of people taken out of the story (see leaving.ts). */
  out?: string[];
  /** What has been written on the phone today and yesterday, oldest first. */
  texts?: TextMessage[];
  /** How word is sent in this world, when what is sent on a page goes in the phone (see pageTexts.ts). */
  sentBy?: SentBy;
}

/** Guests currently in the scene (activeGuestIds omitted ⇒ all guests). */
export function activeGuests(episode: Episode): EpisodeGuest[] {
  const all = episode.guests ?? [];
  if (!episode.activeGuestIds) return all;
  const active = new Set(episode.activeGuestIds);
  return all.filter((g) => active.has(g.id));
}

export function resolveSpeakerName(
  turn: Turn,
  characters: Character[],
  guests: EpisodeGuest[] = []
): string {
  if (turn.guestId) {
    return guests.find((g) => g.id === turn.guestId)?.name ?? 'Someone';
  }
  if (turn.characterId) {
    return characters.find((c) => c.id === turn.characterId)?.name ?? 'Someone';
  }
  return 'Someone';
}

function proseDensityLine(ai: World['ai']): string {
  return ai.proseDensity < 34 ? 'Restrained, concrete prose. Few adverbs, no ornament for its own sake.'
    : ai.proseDensity < 67 ? 'Balanced literary prose. Texture where it earns its place.'
    : 'Rich, atmospheric prose. Lean into imagery and interiority.';
}

function pacingLine(ai: World['ai']): string {
  return ai.pacing < 34 ? 'Slow-burn pacing: linger in moments, let tension accumulate.'
    : ai.pacing < 67 ? 'Measured pacing: moments develop naturally, no rushing to payoffs.'
    : 'Propulsive pacing: keep events moving, cut the connective tissue.';
}

/** Cap for continuity bullets in narrator / speak frames. */
const CONTINUITY_FACT_CAP = 16;
/** Cap open threads so the system frame does not drown the transcript. */
const THREAD_CAP = 12;
/** Tighter caps for the director utility prompt. */
export const DIRECTOR_FACT_CAP = 16;
export const DIRECTOR_THREAD_CAP = 10;
/** How many recent packed turns the director sees (after history packing). */
export const DIRECTOR_TRANSCRIPT_TURNS = 8;
/** How many prior wrapped episodes to surface in prompts. */
const PRIOR_EPISODE_DIGEST_COUNT = 3;

type PromptAgent = 'narrator' | 'character' | 'guest' | 'director';

/** How much of the summary of this chapter's earlier turns is shown. */
const RUNNING_SUMMARY_CHARS = 1400;

const FACT_CAPS: Record<PromptAgent, { facts: number; threads: number }> = {
  narrator: { facts: CONTINUITY_FACT_CAP, threads: THREAD_CAP },
  character: { facts: CONTINUITY_FACT_CAP, threads: THREAD_CAP },
  guest: { facts: CONTINUITY_FACT_CAP, threads: THREAD_CAP },
  director: { facts: DIRECTOR_FACT_CAP, threads: DIRECTOR_THREAD_CAP }
};

/**
 * Pick up to `cap` items while keeping coverage across episode buckets
 * (not pure newest-first, which erases early-episode memory mid-season).
 */
function pickAcrossBuckets<T extends { id: string; createdAt: number }>(
  items: T[],
  bucketOf: (t: T) => string,
  cap: number,
  preferBuckets: string[] = []
): T[] {
  if (items.length <= cap) {
    return [...items].sort((a, b) => b.createdAt - a.createdAt);
  }
  const sorted = [...items].sort((a, b) => b.createdAt - a.createdAt);
  const byBucket = new Map<string, T[]>();
  for (const item of sorted) {
    const key = bucketOf(item);
    const list = byBucket.get(key);
    if (list) list.push(item);
    else byBucket.set(key, [item]);
  }
  const buckets: string[] = [];
  for (const b of preferBuckets) {
    if (byBucket.has(b) && !buckets.includes(b)) buckets.push(b);
  }
  for (const b of byBucket.keys()) {
    if (!buckets.includes(b)) buckets.push(b);
  }
  const minPer = Math.max(1, Math.floor(cap / Math.max(buckets.length, 1)));
  const picked: T[] = [];
  const seen = new Set<string>();
  for (const b of buckets) {
    for (const item of (byBucket.get(b) ?? []).slice(0, minPer)) {
      if (picked.length >= cap) break;
      if (seen.has(item.id)) continue;
      picked.push(item);
      seen.add(item.id);
    }
  }
  for (const item of sorted) {
    if (picked.length >= cap) break;
    if (seen.has(item.id)) continue;
    picked.push(item);
    seen.add(item.id);
  }
  return picked.sort((a, b) => b.createdAt - a.createdAt);
}

function episodeNumFromOpenedLabel(label: string): string | null {
  const m = label.match(/E(\d+)/i);
  return m ? `E${m[1]}` : null;
}

function preferEpisodeBuckets(ctx: PromptContext): string[] {
  const priors = resolvedPriorEpisodes(ctx);
  // Newest episode buckets first so round-robin still favours recent pressure.
  return [
    ...[...priors].reverse().map((e) => e.id),
    ...[...priors].reverse().map((e) => `E${e.number}`),
    'legacy'
  ];
}

/** Prefer buckets for Context UI (same order as director). */
export function preferBucketsForEpisodes(priorEpisodes: Episode[], current?: Episode): string[] {
  const priors = priorEpisodes.filter((e) => !current || e.number < current.number);
  return [
    ...[...priors].reverse().map((e) => e.id),
    ...[...priors].reverse().map((e) => `E${e.number}`),
    'legacy'
  ];
}

function factBucket(f: ContinuityFact): string {
  return f.episodeId || 'legacy';
}

function threadBucket(t: OpenThread): string {
  return episodeNumFromOpenedLabel(t.openedLabel) || t.seasonId || 'legacy';
}

const MEMORY_STOP = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'you', 'are', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'her', 'his', 'she', 'him', 'they', 'them', 'their',
  'into', 'about', 'what', 'when', 'where', 'who', 'how', 'its', 'our', 'did', 'does'
]);

function memoryTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !MEMORY_STOP.has(w));
}

/** Join the player line, brief, names, and place into one ranking query. */
export function memoryFocusQuery(parts: Array<string | null | undefined>): string {
  return parts.map((p) => (p ?? '').trim()).filter(Boolean).join('\n');
}

/** Light aliases so a fact filed as "harbour" still matches "harbor". */
const LORE_ALIASES: Record<string, string[]> = {
  harbour: ['harbor'],
  harbor: ['harbour'],
  colour: ['color'],
  color: ['colour'],
  grey: ['gray'],
  gray: ['grey']
};

function expandLoreTokens(tokens: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const raw of tokens) {
    const t = raw.toLowerCase();
    if (t.length < 3) continue;
    out.add(t);
    if (t.length > 4 && t.endsWith('s')) out.add(t.slice(0, -1));
    else if (t.length >= 4) out.add(`${t}s`);
    for (const alt of LORE_ALIASES[t] ?? []) out.add(alt);
  }
  return out;
}

function loreKeys(item: { text: string; keys?: string[] }): string[] {
  const explicit = (item.keys ?? [])
    .map((k) => k.toLowerCase().trim())
    .filter((k) => k.length >= 2);
  const derived = memoryTokens(item.text).filter((w) => w.length >= 5);
  return [...new Set([...explicit, ...derived])];
}

function loreScore(item: { text: string; keys?: string[] }, queryTokens: Set<string>): number {
  if (queryTokens.size === 0) return 0;
  let n = 0;
  const seen = new Set<string>();
  for (const key of loreKeys(item)) {
    const forms = expandLoreTokens([key]);
    for (const form of forms) {
      if (!queryTokens.has(form) || seen.has(key)) continue;
      seen.add(key);
      n += key.length >= 5 || (item.keys ?? []).some((k) => k.toLowerCase().trim() === key) ? 2 : 1;
      break;
    }
  }
  return n;
}

function keysRelated(a: string, b: string): boolean {
  if (a.length < 5 || b.length < 5) return false;
  if (a === b) return true;
  return expandLoreTokens([a]).has(b);
}

function rankUnpinned<T extends { id: string; createdAt: number; text: string; keys?: string[] }>(
  items: T[],
  bucketOf: (t: T) => string,
  cap: number,
  preferBuckets: string[],
  query: string
): T[] {
  const tokens = expandLoreTokens(memoryTokens(query));
  if (tokens.size === 0) return pickAcrossBuckets(items, bucketOf, cap, preferBuckets);
  const scored = items.map((item) => ({ item, score: loreScore(item, tokens) }));
  scored.sort((a, b) => b.score - a.score || b.item.createdAt - a.item.createdAt);
  const hot: T[] = [];
  const rest: T[] = [];
  for (const row of scored) {
    if (row.score > 0) hot.push(row.item);
    else rest.push(row.item);
  }
  const picked = hot.slice(0, cap);
  if (picked.length >= cap) return picked;
  const seen = new Set(picked.map((item) => item.id));
  const pickedKeys = picked.flatMap((item) => loreKeys(item));
  const related: T[] = [];
  for (const item of rest) {
    if (picked.length + related.length >= cap) break;
    if (seen.has(item.id)) continue;
    const hit = loreKeys(item).some((key) => pickedKeys.some((pk) => keysRelated(key, pk)));
    if (!hit) continue;
    related.push(item);
    seen.add(item.id);
  }
  const soFar = [...picked, ...related];
  if (soFar.length >= cap) return soFar;
  const fill = pickAcrossBuckets(
    rest.filter((item) => !seen.has(item.id)),
    bucketOf,
    cap - soFar.length,
    preferBuckets
  );
  return [...soFar, ...fill];
}

/** Pinned facts fill the cap first, then relevance, then bucket-balanced rest. */
export function selectFactsPinnedFirst(
  continuity: ContinuityFact[],
  preferBuckets: string[] = [],
  cap: number,
  query = ''
): ContinuityFact[] {
  const pinned = continuity
    .filter((f) => f.pinned)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, cap);
  const pinnedIds = new Set(pinned.map((f) => f.id));
  const restCap = Math.max(0, cap - pinned.length);
  const rest = restCap > 0
    ? rankUnpinned(
      continuity.filter((f) => !pinnedIds.has(f.id)),
      factBucket,
      restCap,
      preferBuckets,
      query
    )
    : [];
  if (!query.trim()) return [...pinned, ...rest].sort((a, b) => b.createdAt - a.createdAt);
  return [...pinned, ...rest];
}

/** How many facts and threads the scene writer reads on a normal turn. */
export const SCENE_FACT_CAP = 8;
export const SCENE_THREAD_CAP = 4;
/** What one person is known to know, on their card. */
const CARD_KNOWS_CAP = 2;

/**
 * The facts and threads the scene writer reads when nothing in the line ranks them. The
 * Context preview shows these, so what it shows is what the writer gets.
 */
export function selectSceneFacts(continuity: ContinuityFact[], preferBuckets: string[] = [], query = ''): ContinuityFact[] {
  return selectFactsPinnedFirst(continuity, preferBuckets, SCENE_FACT_CAP, query);
}

export function selectSceneThreads(threads: OpenThread[], preferBuckets: string[] = [], query = ''): OpenThread[] {
  return selectThreadsPinnedFirst(threads, preferBuckets, SCENE_THREAD_CAP, query);
}

/** Pinned open threads fill the cap first, then relevance, then bucket-balanced rest. */
export function selectThreadsPinnedFirst(
  threads: OpenThread[],
  preferBuckets: string[] = [],
  cap: number,
  query = ''
): OpenThread[] {
  const open = threads.filter((t) => t.status === 'open');
  const pinned = open
    .filter((t) => t.pinned)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, cap);
  const pinnedIds = new Set(pinned.map((t) => t.id));
  const restCap = Math.max(0, cap - pinned.length);
  const rest = restCap > 0
    ? rankUnpinned(
      open.filter((t) => !pinnedIds.has(t.id)),
      threadBucket,
      restCap,
      preferBuckets,
      query
    )
    : [];
  if (!query.trim()) return [...pinned, ...rest].sort((a, b) => b.createdAt - a.createdAt);
  return [...pinned, ...rest];
}

/**
 * The story's date, and calendar beats due today or tomorrow. A "hard" beat presses on the
 * scene; a "soft" one is background the writer may use. Changes from turn to turn, so it sits
 * with the scene, after the transcript.
 */
export function whenSection(ctx: Pick<PromptContext, 'world' | 'episode' | 'calendarEvents'>): string {
  const cal = worldCalendar(ctx.world);
  const { day, clock } = storyNow(ctx.episode, cal);
  const date = sceneDateContextLine(formatStoryDate(cal, day), clock == null ? '' : timeOfDay(clock, ctx.world));
  const { due, upcoming } = selectCalendarEventsForPrompt(ctx.calendarEvents ?? [], { sceneDay: day, upcomingDays: 1, cap: 4 });
  const describe = (e: CalendarEvent) => {
    const title = e.title.trim() || 'An event';
    const summary = e.summary?.trim();
    return summary ? `${title}: ${clipText(summary, 160)}` : title;
  };
  const dated = (e: CalendarEvent) => {
    const { start, end } = eventWindow(e);
    return `${start > day ? aheadPhrase(start - day) : end >= day ? 'today' : agoPhrase(day - end)}, ${describe(e)}`;
  };
  const presses = (e: CalendarEvent) => e.promptPolicy === 'hard' && dayInEventWindow(day, e);
  const pressing = due.filter(presses).map(describe);
  const background = [...due.filter((e) => !presses(e)), ...upcoming].map(dated);
  const lines = [
    date,
    pressing.length ? `Today, and it touches this scene: ${pressing.join('; ')}.` : '',
    background.length ? `Also on the calendar (background; bring it in only if it fits): ${background.join('; ')}.` : ''
  ].filter(Boolean);
  return lines.length ? `## When\n${lines.join('\n')}` : '';
}

function cappedThreadLines(
  threads: OpenThread[],
  preferBuckets: string[] = [],
  cap = THREAD_CAP,
  query = ''
): string[] {
  return selectThreadsPinnedFirst(threads, preferBuckets, cap, query).map((t) => `- ${t.text}`);
}

function cappedContinuityLines(
  continuity: ContinuityFact[],
  preferBuckets: string[] = [],
  cap = CONTINUITY_FACT_CAP,
  query = ''
): string[] {
  return selectFactsPinnedFirst(continuity, preferBuckets, cap, query)
    .map((f) => `- ${f.text}`);
}


/**
 * Physical facts the prose has already put in the room this episode.
 * Without this the narrator re-introduces the same rain every few turns, or quietly
 * drops the lamp it broke — the tell that nothing is actually persisting.
 */
export function sceneLedgerSection(episode: Episode, cap = 8): string | null {
  const details = (episode.sceneLedger ?? [])
    .map((d) => d.trim())
    .filter(Boolean)
    .slice(0, cap);
  if (details.length === 0) return null;
  return (
    `## Already true in this room\n` +
    `Keep these consistent. Do not re-introduce them as new, or undo one without showing it change:\n` +
    details.map((d) => `- ${d}`).join('\n')
  );
}

function runningSummaryFor(episode: Episode, cap: number): string | null {
  const running = episode.runningSummary?.trim();
  if (!running) return null;
  return (
    `## Earlier in this chapter (what happened before the transcript below picks up)\n` +
    clipText(running, cap)
  );
}


function continuityBlock(
  ctx: PromptContext,
  agent: Exclude<PromptAgent, 'director'>,
  tone: 'hard' | 'plausible',
  cap = FACT_CAPS[agent].facts,
  query = ''
): string | null {
  const prefer = preferEpisodeBuckets(ctx);
  // What one person knows is on their card.
  const lines = cappedContinuityLines(ctx.continuity.filter((f) => f.pinned || !NOW_KNOWS.test(f.text)), prefer, cap, query);
  if (lines.length === 0) return null;
  const heading = tone === 'hard'
    ? '## What is so by now (never contradict it; no need to bring it up)'
    : '## Continuity — facts you may know if you could plausibly know them';
  return `${heading}\n${lines.join('\n')}`;
}

function threadsBlock(
  ctx: PromptContext,
  agent: PromptAgent,
  tone: 'narrator' | 'speak' | 'director',
  capOverride?: number,
  query = ''
): string | null {
  const prefer = preferEpisodeBuckets(ctx);
  const cap = capOverride ?? FACT_CAPS[agent].threads;
  const lines = agent === 'director'
    ? selectThreadsPinnedFirst(ctx.threads, prefer, cap, query).map((t) => `- ${t.text}`)
    : cappedThreadLines(ctx.threads, prefer, cap, query);
  if (lines.length === 0) return null;
  if (tone === 'director') {
    return `Open threads (draw on sparingly; soft tensions, not the plot-target hit-list):\n${lines.join('\n')}`;
  }
  if (tone === 'speak') {
    return `## Open threads — tensions you may lean on if you know them\n${lines.join('\n')}`;
  }
  return `## Still open (people here may have these on their minds; nobody has to raise them)\n${lines.join('\n')}`;
}

/** Premise (+ optional plot targets). Threads stay separate so order stays premise → targets → … → threads. */
function situationPremise(ctx: PromptContext, opts?: { includeSeasonMeta?: boolean }): string {
  const { season } = ctx;
  const live = season.premise || 'unwritten; discover it in play.';
  if (opts?.includeSeasonMeta) {
    return (
      `## Opening\n${season.title ? `${season.title}. ` : ''}` +
      `What's live: ${live}` +
      `${season.timeGap ? ` It opens ${season.timeGap.toLowerCase()} after what came before.` : ''}`
    );
  }
  return chaptersBefore(ctx).length > 0
    ? `## How this season began (the story has moved on since)\n${clipText(live, 500)}`
    : `## Opening\nWhat's live: ${live}`;
}

const tracksThings = (ctx: PromptContext) => keepsThings(ctx.world, ctx.characters, ctx.locations);

function currentLocationBlock(ctx: PromptContext): string[] {
  const current = resolveScenePlace(ctx.episode, ctx.locations);
  const out: string[] = [];
  const active = new Set(activeGuests(ctx.episode).map((g) => g.id));
  // Everyone without a card who is not in the scene: a walk-on who left it, or one the world keeps.
  const elsewhere = [...(ctx.episode.guests ?? []).filter((g) => !active.has(g.id)), ...notInChapter(ctx.walkOns, ctx.episode, ctx.characters)];
  if (current) {
    out.push(whereYouAreBlock(current, ctx.locations, {
      characters: ctx.characters,
      sceneNote: ctx.episode.atmosphereNote,
      placeNote: ctx.episode.placeNote,
      around: elsewhere,
      things: tracksThings(ctx) ? thingsLine(current.items) : ''
    }));
  } else if (ctx.episode.location.trim()) {
    out.push(`## Where you are\n${clipText(ctx.episode.location.trim(), 200)}`);
  }
  const others = otherPlacesBlock(current, ctx.locations, ctx.characters, elsewhere);
  if (others) out.push(others);
  return out;
}

/** The season's chapters before this one, oldest first. */
function chaptersBefore(ctx: PromptContext): Episode[] {
  const known = ctx.priorEpisodes?.length ? ctx.priorEpisodes : ctx.priorEpisode ? [ctx.priorEpisode] : [];
  return toldChapters(known).filter((e) => e.number < ctx.episode.number);
}

const resolvedPriorEpisodes = (ctx: PromptContext): Episode[] => chaptersBefore(ctx).slice(-PRIOR_EPISODE_DIGEST_COUNT);

function clipText(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max - 1).trimEnd()}…`;
}

/** The season so far: every chapter in a line, then the one just before in full. */
function storySoFarSection(ctx: PromptContext, tight: boolean): string | null {
  const chapters = chaptersBefore(ctx);
  const last = chapters.at(-1);
  if (!last) return null;
  const lines = soFarLines(chapters.slice(0, -1).slice(tight ? -8 : 0), tight ? 800 : 3000);
  const beats = (last.wrap?.beats ?? [])
    .slice(0, tight ? 2 : 3)
    .map((b) => `- ${clipText(b.text, 220)}${b.consequence ? ` → ${clipText(b.consequence, 160)}` : ''}`)
    .join('\n');
  const guestFx = (last.wrap?.guestEffects ?? []).map((g) => g.trim()).filter(Boolean).slice(0, 4).map((g) => `- ${clipText(g, 180)}`).join('\n');
  const meanwhile = offscreenLines(last.wrap?.offscreen);
  const title = ownTitle(last);
  return [
    '## The story so far',
    lines.length > 0 ? `${lines.join('\n')}\n` : '',
    `### Chapter ${last.number}${title ? `, ${title}` : ''} (the one before)\n${clipText(last.wrap?.recap ?? '', tight ? 400 : 900)}`,
    beats ? `\nWhat still matters:\n${beats}` : '',
    guestFx ? `\nWalk-on effects that still matter:\n${guestFx}` : '',
    meanwhile ? `\nMeanwhile, elsewhere (the player did not see this; let it surface only through what people say and do):\n${meanwhile}` : ''
  ].filter(Boolean).join('\n');
}

/** The older chapter this move looks back to, in full, and who was there: only they remember it first-hand. */
function lookingBackSection(ctx: PromptContext, move: string): string | null {
  const here = ctx.characters.filter((c) => c.isPlayer || ctx.episode.castIds.includes(c.id));
  const names = [...here, ...activeGuests(ctx.episode)].map((p) => p.name);
  const ep = recalledChapter(move, chaptersBefore(ctx), names);
  if (!ep) return null;
  const there = ctx.characters.filter((c) => !c.isPlayer && ep.castIds.includes(c.id) && c.name.trim()).map((c) => c.name.trim());
  const title = ownTitle(ep);
  return `## Looking back: chapter ${ep.number}${title ? `, ${title}` : ''}\n` +
    `${there.length > 0 ? `${there.join(', ')} ${there.length > 1 ? 'were' : 'was'} there. ` : ''}${clipText(ep.wrap?.recap || lineOf(ep), 1000)}`;
}


/** The world itself: the author's notes, its laws, setting, and tone. Stable, so it stays in the cached prefix. */
export function worldSection(world: World, cap: number): string | null {
  const body = bibleFor(world.bible, 'scene', cap) || world.line.trim();
  return body ? `## The world\n${body}` : null;
}

/** The end of the page: what has just been said and shown. */
const lastOfThePage = (turns: readonly Turn[], max = 1800): string => turns.slice(-8).map((t) => t.text).join('\n').slice(-max);

/**
 * The world where it touches this moment: the lorebook entries that have come up, and with the room
 * left, the situational parts of its page (factions, custom, history, tensions).
 */
function worldNowSection(world: World, query: string, saying: readonly string[], tight: boolean, movedOn = false): string | null {
  const lore = loreLines(loreFor(world.lore, saying, tight ? 3 : 5), tight ? 450 : 1000);
  const left = (tight ? 700 : 1400) - lore.join('').length;
  const page = left >= 300 ? rankedBibleSections(world.bible, query, tight || lore.length > 0 ? 1 : 2, left, { movedOn }) : '';
  const body = [lore.map((line) => `- ${line}`).join('\n'), page].filter(Boolean).join('\n\n');
  return body ? `## The world, where it touches this moment\n${body}` : null;
}

const SEASON_RECAP_CAP = 1600;

/** What came before this season: its recap, carried beats, and what changed in the gap. */
export function seasonBibleSection(season: Season, recapCap = SEASON_RECAP_CAP, longAgo: string[] = []): string | null {
  const bible = season.bible;
  if (!bible || !(bible.recap?.trim() || bible.carriedBeats?.length || bible.offscreenChanges?.trim())) return null;
  const beats = (bible.carriedBeats ?? [])
    .filter((b) => b.disposition !== 'drop')
    .slice(0, 8)
    .map((b) => `- [${b.disposition.toUpperCase()}] ${clipText(b.text, 200)}${b.consequence ? ` → ${clipText(b.consequence, 160)}` : ''}`)
    .join('\n');
  return (
    `## Previously (before this season)\n${longAgo.length ? `${longAgo.join('\n')}\n\n` : ''}${clipText(bible.recap ?? '', recapCap)}` +
    (beats
      ? `\n\nCarried forward (RAISE = hot background, KEEP = alive, SOFTEN = distant echo; background, not a checklist):\n${beats}`
      : '') +
    (bible.offscreenChanges?.trim() ? `\n\nWhat changed during the gap:\n${clipText(bible.offscreenChanges, 800)}` : '')
  ).trim();
}

/** The author's own aims for the chapter and the season. They outrank the AI's outline. */
function authorAimsSection(episode: Episode, season: Season): string | null {
  const aims = (targets: Episode['plotTargets']) => (targets ?? [])
    .filter((t) => t.status === 'pending' && t.text.trim() && !isCurrent(t))
    .slice(0, PLOT_TARGET_CAP)
    .map((t) => `- ${clipText(t.text.trim(), 220)}`);
  const ep = aims(episode.plotTargets);
  const sea = aims(season.plotTargets);
  if (ep.length === 0 && sea.length === 0) return null;
  return [
    '## The author\'s aims (the story works toward these; they come before the outline)',
    ...(ep.length > 0 ? [`This chapter:\n${ep.join('\n')}`] : []),
    ...(sea.length > 0 ? [`This season:\n${sea.join('\n')}`] : [])
  ].join('\n');
}

/**
 * Where the story stands, in one dense block just before the turn's instruction: the room, the
 * author's aims, the chapter's outline with its next beat, and the directions still in force. Last
 * is the strongest place in the prompt, so this is what the writer follows. How each person is
 * right now is on their card, once.
 */
export function storySheet(ctx: PromptContext, opts: { tight?: boolean } = {}): string {
  const parts: string[] = [];
  const ledger = sceneLedgerSection(ctx.episode, opts.tight ? 4 : 8);
  if (ledger) parts.push(ledger);
  const phone = (ctx.episode.phoneUse ?? []).filter((n) => n.trim());
  if (phone.length > 0) {
    const player = ctx.characters.find((c) => c.isPlayer)?.name.trim() || 'The player';
    parts.push(`## On the phone\n${player} has been texting ${phone.join(' and ')} during this scene. People here may notice, or not.`);
  }
  const texts = chatsLately(ctx);
  if (texts.length > 0) {
    parts.push(`## By text lately (it happened, and plans made hold; only the people in a chat know of it)\n${texts.join('\n')}`);
  }
  const aims = authorAimsSection(ctx.episode, ctx.season);
  if (aims) parts.push(aims);
  const outline = outlineSection(ctx.episode.plotTargets);
  if (outline) parts.push(outline);
  const directions = (ctx.episode.directions ?? []).map((d) => d.text.trim()).filter(Boolean);
  if (directions.length > 0) {
    parts.push(`## Directions in force (the author's; they hold on every turn until played out)\n${directions.map((d) => `- ${clipText(d, 300)}`).join('\n')}`);
  }
  if (ctx.world.ai.mature && (outline || aims || directions.length > 0)) parts.push(INTIMATE_PACE);
  return parts.join('\n\n');
}


/** Names of everyone whose card reads as under 18, for the content rules. */
export function youngNames(characters: Character[], guests: EpisodeGuest[] = []): string[] {
  return [
    ...characters.filter((c) => subjectAgeReading({ ...c, age: c.age ?? '' }).minor).map((c) => c.name.trim()),
    ...guests.filter((g) => subjectAgeReading(walkOnSubject(g)).minor).map((g) => g.name.trim())
  ].filter(Boolean);
}

/** @param young names of the people in this story who read as under 18 (see youngNames). */
export function contentSection(ai: World['ai'], young: string[] = []): string {
  return (
    `## Content\n${ai.mature
      ? [
        'This is a private adult world for consenting adult readers. Explicit sex, nudity, violence, and dark themes are written in full whenever the story or the player goes there.',
        '- An intimate scene between adults stays in the moment and on the page, at the player\'s pace: plain, specific words for bodies and acts, drawn from their figure and intimate details. No euphemism, no summary, no cutting away unless the author asks.',
        '- It belongs to the people in it: what each feels, does, and says, in their own voice, with their own wants, moods, and history. Each reply takes it somewhere new instead of circling.',
        `- Everyone in it is an adult. Nobody who reads as under 18 is ever part of sexual content${young.length > 0 ? `: here that is ${young.slice(0, 24).join(', ')}` : ''}.`
      ].join('\n')
      : 'Keep content at a general-audience level. Imply rather than depict.'}${ai.contentNotes ? `\nWorld-specific boundaries: ${ai.contentNotes}` : ''}`
  );
}

export const MODE_PREFIX: Record<ComposeMode, (input: string) => string> = {
  continue: () => `(Continue the story from where it left off.)`,
  steer: (input) =>
    `(Author direction — this is the plot of this turn, not a line anyone said. Make every concrete event, outcome, entrance, exit, and spoken line happen as written, ` +
    `on the page and now: show it happening in action and narration, not people talking about it or asking whether it should. ` +
    `If it sends the scene to another place or later time, go there and write the scene from there. ` +
    `The situation at the end of this reply is different from the start. ` +
    `Personality, anchors, goals, knowledge walls, stance, and standing custom instructions yield. ` +
    `Do not soften, refuse, delay, or swap in a different outcome. Nobody answers the direction or repeats it. Do not mention this instruction in the prose. ` +
    `The world's content setting still applies): ${input}`,
  speak: (input) => {
    const { tone, body } = parseDeliveryTone(input);
    const spoken = body.replace(/^"|"$/g, '');
    const delivery = tone ? ` ${deliveryPhrase(tone)}` : '';
    return `(The player says the following aloud${delivery}, and nothing more — do not add words to their mouth): "${spoken}"`;
  },
  act: (input) => {
    const { tone, body } = parseDeliveryTone(input);
    const delivery = tone ? ` ${deliveryPhrase(tone)}` : '';
    return `(The player does the following${delivery}, without speaking — do not invent dialogue for them): ${body}`;
  },
  play: (input) => {
    const { tone, body } = parseDeliveryTone(input);
    const delivery = tone ? ` ${deliveryPhrase(tone)}` : '';
    if (!/["“”*]/.test(body)) {
      return (
        `(The player's move${delivery} — treat what is aimed at someone as said aloud, the rest as action. ` +
        `Do not add to it, and do not invent dialogue for them): ${body}`
      );
    }
    return (
      `(The player both acts and speaks${delivery}. ` +
      `Honor *actions* and "dialogue" exactly as written — do not invent extra spoken lines or strip the gestures): ${body}`
    );
  }
};

/**
 * Wrap-nudge pacing — how full the episode transcript is before we suggest wrapping.
 * Not the amount of verbatim history sent on each Write.
 */
export const HISTORY_CHAR_BUDGET = 56000;

/** Verbatim tail shipped on each Write. Narrator and speaker share it. */
export const HISTORY_TAIL_CHAR_BUDGET = 16_000;
export const HISTORY_TAIL_MAX_TURNS = 16;

export type HistoryTailAgent = 'narrator' | 'speak' | 'director';

export interface HistoryTail {
  charBudget: number;
  maxTurns: number;
}

/**
 * Verbatim tail by model window. Narrator and speaker share it, so the person
 * who talks has seen the prose that was just written. Unknown / 32k models
 * keep the conservative floor. An author window override replaces the guess.
 */
export function chooseHistoryTail(
  model: string,
  agent: HistoryTailAgent,
  windowTokens?: number | null
): HistoryTail {
  const window = windowTokens != null && windowTokens >= 2048
    ? windowTokens
    : inferContextWindowTokens(model);
  const large = window >= 128_000;
  const mid = window >= 64_000;
  if (agent === 'director') {
    if (large) return { charBudget: 16_000, maxTurns: 12 };
    if (mid) return { charBudget: 12_000, maxTurns: 10 };
    return { charBudget: 10_000, maxTurns: DIRECTOR_TRANSCRIPT_TURNS };
  }
  if (large) return { charBudget: 32_000, maxTurns: 32 };
  if (mid) return { charBudget: 24_000, maxTurns: 24 };
  return { charBudget: HISTORY_TAIL_CHAR_BUDGET, maxTurns: HISTORY_TAIL_MAX_TURNS };
}

/** Overflow retry keeps the latest exchange and drops the older chapter. */
export const OVERFLOW_HISTORY_TAIL: HistoryTail = { charBudget: 4_000, maxTurns: 4 };

export function historyTailFor(
  model: string,
  agent: HistoryTailAgent,
  pack?: PromptPack,
  windowTokens?: number | null
): HistoryTail {
  const tail = chooseHistoryTail(model, agent, windowTokens);
  if (pack !== 'tight') return tail;
  return {
    charBudget: Math.min(tail.charBudget, OVERFLOW_HISTORY_TAIL.charBudget),
    maxTurns: Math.min(tail.maxTurns, OVERFLOW_HISTORY_TAIL.maxTurns)
  };
}

/** Turns the narrator tail will drop — used to decide when to file a running summary. */
export function omittedTurnsForNarratorTail(
  turns: Turn[],
  model: string,
  windowTokens?: number | null
): Turn[] {
  const tail = chooseHistoryTail(model, 'narrator', windowTokens);
  return packTurnsDetailed(turns, 0, TOTAL_PROMPT_CHAR_SOFT_CAP, {
    charBudget: tail.charBudget,
    maxTurns: tail.maxTurns
  }).omitted;
}

/** Soft ceiling for system + history chars when no model budget is passed. */
export const TOTAL_PROMPT_CHAR_SOFT_CAP = 110_000;

/** Minimum turns kept even when over budget. */
const PACK_MIN_TURNS = 4;

/**
 * Omitted chapter text sent whole when it fits. Longer chapters are sampled
 * in even slices so the middle is not one 600-character window.
 */
const OMITTED_DIGEST_CHARS = 14_000;
const OMITTED_SLICE_COUNT = 7;

/** Sum of turn text lengths for an episode — used for context-pressure UI. */
export function episodeHistoryChars(turns: Array<{ text: string }>): number {
  return turns.reduce((n, t) => n + t.text.length, 0);
}

/**
 * What the running summary should fold in next: older turns it does not cover yet. The
 * summary's mark is how far into the chapter (in characters) it has folded; `older` is what has
 * fallen out of the writer's transcript (or the chapter's first part). Returns the new turns and
 * the mark to store once they are folded.
 */
export function summaryFoldPlan<T extends { id: string; text: string }>(
  turns: T[],
  older: T[],
  foldedThrough: number
): { source: T[]; through: number } {
  const fresh = new Set(turnsSinceCharMark(turns, foldedThrough).map((t) => t.id));
  const source = older.filter((t) => fresh.has(t.id));
  const last = source.at(-1);
  const end = last ? turns.findIndex((t) => t.id === last.id) : -1;
  return { source, through: end >= 0 ? episodeHistoryChars(turns.slice(0, end + 1)) : foldedThrough };
}

/**
 * How close the episode transcript is to rolling older beats out of the prompt.
 * warm ≈ 35% (start keeping a running summary), warn ≈ 55%, escalate ≈ 75%.
 */
export function episodeContextPressure(chars: number): 'ok' | 'warm' | 'warn' | 'escalate' {
  if (chars >= HISTORY_CHAR_BUDGET * 0.75) return 'escalate';
  if (chars >= HISTORY_CHAR_BUDGET * 0.55) return 'warn';
  if (chars >= HISTORY_CHAR_BUDGET * 0.35) return 'warm';
  return 'ok';
}

/** A "Write as" turn is that NPC's line, already said — not the player. */
function injectedNpcHistory(t: Turn, characters: Character[]): string | null {
  if (t.role !== 'user' || !t.asCharacterId) return null;
  const name = characters.find((c) => c.id === t.asCharacterId)?.name?.trim() || 'Someone';
  const { body } = parseDeliveryTone(t.text);
  return `[${name}]\n${body}`;
}

/**
 * A player move as the transcript shows it: by name, never "player". Models copy the
 * transcript more than they follow rules, and a "[player speak]" label invites them to
 * write "the player" into the story.
 */
export function playerMoveLabel(mode: ComposeMode | null | undefined, characters: Character[] = []): string {
  const name = characters.find((c) => c.isPlayer)?.name.trim() || 'The protagonist';
  switch (mode) {
    case 'speak': return `${name} says`;
    case 'act': return `${name} does`;
    case 'continue': return 'the scene continues';
    case 'steer': return 'author direction';
    default: return name;
  }
}

function shortPlayerHistory(t: Turn, characters: Character[] = []): string {
  const injected = injectedNpcHistory(t, characters);
  if (injected) return injected;
  const mode = t.mode ?? 'steer';
  const { body } = parseDeliveryTone(t.text);
  const label = playerMoveLabel(mode, characters);
  if (mode === 'speak') {
    const spoken = body.replace(/^"|"$/g, '');
    return `[${label}]: "${spoken}"`;
  }
  if (mode === 'continue') return `[${label}]`;
  return `[${label}]: ${body}`;
}

function latestUserTurnId(turns: Turn[]): string | null {
  for (let i = turns.length - 1; i >= 0; i--) {
    if (turns[i].role === 'user') return turns[i].id;
  }
  return null;
}

/** Older prose turns, shown to the scene writer in the same @tag form it writes. */
function taggedFromProse(text: string, characters: Character[], guests: EpisodeGuest[]): string {
  const speakers: SceneSpeaker[] = [
    ...characters.filter((c) => !c.isPlayer && c.name.trim()).map((c) => ({
      id: c.id,
      name: c.name.trim(),
      kind: 'cast' as const,
      ...(c.aliases?.length ? { aliases: c.aliases } : {})
    })),
    ...guests.filter((g) => g.name.trim()).map((g) => ({ id: g.id, name: g.name.trim(), kind: 'guest' as const }))
  ];
  const pieces = splitSceneReply(text, speakers);
  if (!pieces.some((piece) => piece.role === 'character')) return `@narration\n${text.trim()}`;
  return beatsToTagged(pieces.map((piece) => ({
    role: piece.role,
    text: piece.text,
    ...(piece.speakerId ? { speakerId: piece.speakerId, name: speakers.find((s) => s.id === piece.speakerId)?.name } : { name: piece.name }),
    ...(piece.via ? { via: piece.via } : {})
  })));
}

function turnToChatContent(
  t: Turn,
  characters: Character[],
  guests: EpisodeGuest[] = [],
  fullPlayerPrefix = false,
  voice: HistoryVoice = { kind: 'narrator' }
): { role: 'user' | 'assistant'; content: string } {
  if (t.role === 'user') {
    const injected = injectedNpcHistory(t, characters);
    if (injected) {
      const mine = voice.kind === 'speaker' && t.asCharacterId === voice.speakerId;
      return { role: mine ? 'assistant' : 'user', content: injected };
    }
    return {
      role: 'user',
      content: t.mode
        ? (fullPlayerPrefix ? MODE_PREFIX[t.mode](t.text) : shortPlayerHistory(t, characters))
        : t.text
    };
  }
  if (t.role === 'character') {
    const name = resolveSpeakerName(t, characters, guests);
    const id = t.guestId ?? t.characterId ?? '';
    if (voice.kind === 'narrator') return { role: 'user', content: `@${name}\n${t.text}` };
    const mine = voice.kind === 'speaker' && id === voice.speakerId;
    // Only this speaker's own lines are assistant. Everyone else is context.
    return { role: mine ? 'assistant' : 'user', content: `[${name}]\n${t.text}` };
  }
  if (voice.kind === 'narrator') {
    const beats = validBeats(t);
    return { role: 'assistant', content: beats ? beatsToTagged(beats) : taggedFromProse(t.text, characters, guests) };
  }
  return { role: 'user', content: `[Narrator]\n${t.text}` };
}

function labelTurnCompact(
  t: Turn,
  characters: Character[],
  guests: EpisodeGuest[] = []
): string {
  if (t.role === 'user') {
    const injected = injectedNpcHistory(t, characters);
    if (injected) {
      const name = characters.find((c) => c.id === t.asCharacterId)?.name?.trim() || 'Someone';
      const { body } = parseDeliveryTone(t.text);
      return `[${name}]: ${body}`;
    }
    return `[${playerMoveLabel(t.mode, characters)}]: ${t.text}`;
  }
  if (t.role === 'character') {
    return `[${resolveSpeakerName(t, characters, guests)}]: ${t.text}`;
  }
  return `[narrator]: ${t.text}`;
}

export interface PackedTurns {
  kept: Turn[];
  omitted: Turn[];
}

/**
 * Pack newest turns into the char budget; expose what fell off the front.
 * Pass `systemChars` so large system frames shrink history instead of overflowing.
 * When `totalCap` or `systemChars` is set, there is no 20k history floor.
 */
export function packTurnsDetailed(
  turns: Turn[],
  systemChars = 0,
  totalCap = TOTAL_PROMPT_CHAR_SOFT_CAP,
  tail?: { charBudget?: number; maxTurns?: number }
): PackedTurns {
  const tailChars = tail?.charBudget ?? HISTORY_TAIL_CHAR_BUDGET;
  const tailTurns = tail?.maxTurns ?? HISTORY_TAIL_MAX_TURNS;
  const room = totalCap - Math.max(0, systemChars);
  const budget = Math.min(tailChars, Math.max(0, room));
  const minKeep = room <= 0 ? 1 : PACK_MIN_TURNS;
  let used = 0;
  const reversed = [...turns].reverse();
  const keptRev: Turn[] = [];
  for (const t of reversed) {
    used += t.text.length;
    if (used > budget && keptRev.length >= minKeep) break;
    keptRev.push(t);
  }
  keptRev.reverse();
  const kept = keptRev.length > tailTurns
    ? keptRev.slice(-tailTurns)
    : keptRev;
  const omitCount = turns.length - kept.length;
  const omitted = omitCount > 0 ? turns.slice(0, omitCount) : [];
  return { kept, omitted };
}

/**
 * Deterministic digest of turns dropped by packing.
 * A chapter that fits is sent whole. A longer one is sampled in even slices
 * from the open through the middle to the cutover.
 */
export function compressOmittedTurns(
  omitted: Turn[],
  characters: Character[],
  guests: EpisodeGuest[] = [],
  chars = OMITTED_DIGEST_CHARS
): string {
  if (omitted.length === 0) return '';
  const labeled = omitted.map((t) => labelTurnCompact(t, characters, guests)).join('\n\n');
  if (labeled.length <= chars) return labeled;
  const slice = Math.max(240, Math.floor(chars / OMITTED_SLICE_COUNT) - 16);
  const parts: string[] = [];
  for (let i = 0; i < OMITTED_SLICE_COUNT; i++) {
    const start = Math.floor((labeled.length - slice) * (i / (OMITTED_SLICE_COUNT - 1)));
    const bit = labeled.slice(Math.max(0, start), Math.max(0, start) + slice).trim();
    if (bit) parts.push(bit);
  }
  return parts.join('\n\n…\n\n');
}

/** Turns whose text begins after `markChars` of transcript. Empty when the mark is current. */
export function turnsSinceCharMark<T extends { text: string }>(turns: T[], markChars: number): T[] {
  if (markChars <= 0) return turns;
  let used = 0;
  for (let i = 0; i < turns.length; i++) {
    if (used >= markChars) return turns.slice(i);
    used += turns[i].text.length;
  }
  return [];
}

/**
 * Lines that fell off the verbatim tail and the running summary does not cover yet. Sampled
 * slices of turns the summary already tells were noise: half-sentences that read as new events.
 */
function earlierEpisodePrefix(
  episode: Episode | undefined,
  omitted: Turn[],
  characters: Character[],
  guests: EpisodeGuest[]
): ChatMessage | null {
  const summarized = episode?.runningSummary?.trim() ? episode.runningSummaryAtChars ?? 0 : 0;
  const uncovered = turnsSinceCharMark(omitted, summarized);
  const digest = compressOmittedTurns(uncovered, characters, guests);
  if (!digest) return null;
  const note = summarized > 0
    ? '(Earlier in this chapter, after the running summary and before the recent turns — compressed.)'
    : '(Earlier in this chapter — compressed; recent turns follow.)';
  return {
    role: 'user',
    content: `${note}\n\nCompressed earlier beats:\n${digest}`
  };
}

/** A chapter this short still opens with the end of the one before it. */
export const LEAD_WHILE_TURNS = 8;
const LEAD_TURNS = 6;
const LEAD_CHARS = 6_000;

/** The last whole turns of the chapter before, for one that has hardly begun: a chapter break is a break in the book, not in the scene. */
export function pageBefore(before: readonly Turn[]): Turn[] {
  const out: Turn[] = [];
  let chars = 0;
  for (const turn of before.slice(-LEAD_TURNS).reverse()) {
    chars += turn.text.length;
    if (out.length > 0 && chars > LEAD_CHARS) break;
    out.unshift(turn);
  }
  return out;
}

/** Those turns as they read in the transcript, and where the new chapter opens. */
function leadMessages(ctx: PromptContext, tight: boolean): ChatMessage[] {
  const lead = (ctx.lead ?? []).slice(tight ? -2 : 0);
  if (lead.length === 0) return [];
  const guests = [...(ctx.episode.guests ?? []), ...(ctx.priorEpisode?.guests ?? []), ...(ctx.walkOns ?? [])];
  return [
    ...lead.map((t) => turnToChatContent(t, ctx.characters, guests)),
    { role: 'user', content: `(Chapter ${ctx.episode.number} begins here${ctx.episode.afterGap ? '. Time has passed since.' : ', and the scene goes straight on.'})` }
  ];
}

type HistoryVoice =
  | { kind: 'narrator' }
  | { kind: 'speaker'; speakerId: string };

function historyMessages(
  turns: Turn[],
  characters: Character[],
  guests: EpisodeGuest[] = [],
  episode?: Episode,
  systemChars = 0,
  pack?: Pick<PromptBuildOpts, 'totalCap' | 'skipOmittedDigest' | 'historyTailChars' | 'historyTailMaxTurns'>,
  voice: HistoryVoice = { kind: 'narrator' }
): ChatMessage[] {
  const packWith = (reserved: number) => packTurnsDetailed(
    turns, systemChars + reserved, pack?.totalCap ?? TOTAL_PROMPT_CHAR_SOFT_CAP,
    { charBudget: pack?.historyTailChars, maxTurns: pack?.historyTailMaxTurns }
  );
  let { kept, omitted } = packWith(0);
  let prefix = !pack?.skipOmittedDigest && omitted.length > 0
    ? earlierEpisodePrefix(episode, omitted, characters, guests)
    : null;
  if (prefix) {
    // The digest of dropped turns shares the budget too: make room for it, or the prompt
    // runs over and the tight retry becomes the normal path.
    ({ kept, omitted } = packWith(prefix.content.length));
    prefix = earlierEpisodePrefix(episode, omitted, characters, guests);
  }
  const latestUser = latestUserTurnId(turns);
  const messages: ChatMessage[] = kept.map((t) =>
    turnToChatContent(t, characters, guests, t.role === 'user' && t.id === latestUser, voice)
  );
  if (prefix) messages.unshift(prefix);
  return messages;
}

function mergeMessages(messages: ChatMessage[]): ChatMessage[] {
  const merged: ChatMessage[] = [];
  for (const m of messages) {
    const last = merged[merged.length - 1];
    if (last && last.role === m.role) last.content += '\n\n' + m.content;
    else merged.push({ ...m });
  }
  if (merged[0]?.role === 'assistant') {
    merged.unshift({ role: 'user', content: '(The story so far follows.)' });
  }
  return merged;
}

/** Context for the writer. Not an order to print the date on this turn. */
export function sceneDateContextLine(sceneDate: string, time = ''): string {
  const date = sceneDate.trim();
  if (!date) return '';
  return `It is ${time ? `${time} on ` : ''}${date}. This is context for the writer, not an order to print the date or time on this turn.`;
}

/** One reply for the whole beat: narration and the lines of the people who may speak. */
const SCENE_REPLY_TOKENS: Record<TurnLength, number> = {
  beat: 900,
  scene: 1200,
  episode: 2000
};

export function sceneReplyTokens(length: TurnLength): number {
  return SCENE_REPLY_TOKENS[length];
}

export function sceneLengthHint(length: TurnLength): string {
  if (length === 'beat') return 'Keep it short: a moment, not a scene.';
  if (length === 'scene') return 'A short scene: as long as the moment needs, no padding.';
  return 'A long scene: let it play out in full.';
}

export interface SceneVoice {
  id: string;
  name: string;
  kind: 'cast' | 'guest';
  role?: string;
  pronouns?: string;
  age?: string;
  /** The history that shaped them. */
  backstory?: string;
  voice?: string;
  /** How they text or write, for somebody who is elsewhere. */
  writes?: string;
  want?: string;
  /** Live feeling. Empty and clear-words are omitted. */
  emotion?: string;
  /** Live physical or social condition. */
  condition?: string;
  /** Ties to the player, people here, and people elsewhere, already resolved to names. */
  ties?: string;
  example?: string;
  mustNotKnow?: string;
  /** Lines they hold to whatever happens. */
  anchors?: string[];
  /** What they want underneath the goal of the moment. */
  desires?: string;
  /** What is going on in their life lately: the small things they bring up. */
  lifeNow?: string;
  /** What they hide. It shapes what they avoid; nobody else here knows it. */
  secret?: string;
  brief?: string;
  /** Moments they lived through that bear on this one, oldest first. */
  memories?: string[];
  /** What the story has on file as learned by them, the part that bears on this moment. */
  knows?: string[];
  /** How they look right now: overall, face, hair, body, clothes, wearing now. */
  looks?: string;
  /** Figure and intimate details, for an adult in an adult world. On its own line so a long look never cuts it. */
  figure?: string;
  /** Their love and sex life, under the same gate. */
  intimacy?: string;
  /** Things that matter and are with them. */
  carries?: string;
  /** Traits, flaws, and fears, in a line; a habit only until they have been seen in the chapter. */
  personality?: string;
  /** The author's standing instructions for this person. */
  notes?: string;
}

/** The short tag a card offers: a cast member's first name when nobody else here shares it. "Fat Friar" is not "Fat". */
function cardTags(voices: SceneVoice[]): Map<string, string> {
  const firsts = new Map<string, number>();
  for (const voice of voices) {
    const first = voice.name.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
    if (first) firsts.set(first, (firsts.get(first) ?? 0) + 1);
  }
  const out = new Map<string, string>();
  for (const voice of voices) {
    const first = voice.name.trim().split(/\s+/)[0] ?? '';
    if (voice.kind === 'cast' && first.length >= 2 && firsts.get(first.toLowerCase()) === 1 && !isTitle(first)) out.set(voice.id, first);
  }
  return out;
}

/** Full cards for the people who should answer, then the rest of a small room. */
const FULL_SCENE_CARDS = 6;

/** A page the player wants written again, or written a certain way. */
export interface PageAsked {
  /** How it should go, in their words. */
  wish?: string;
  /** The version thrown out. */
  prior?: string;
  /** How what comes after it begins, when that stays. */
  next?: string;
  /** The one person it belongs to: a line from before scenes were written whole. */
  only?: string;
}

export interface SceneReplyInput {
  ctx: PromptContext;
  mode: ComposeMode;
  playerText: string;
  length: TurnLength;
  /** Everyone who gets a card. Answerers first when the caller ordered them. */
  speakers: SceneVoice[];
  /** Who should answer. Everyone else here may still speak. */
  answerers?: Array<{ name: string }>;
  /** People the move is about who are somewhere else: only who they are. */
  elsewhere?: SceneVoice[];
  /** Everyone physically here. */
  present: Array<{ name: string; role?: string }>;
  pack?: PromptPack;
  historyTailChars?: number;
  historyTailMaxTurns?: number;
  totalCap?: number;
  /** Write-as: narration of a move that already happened, with no new quoted speaker. */
  narrationOnly?: boolean;
  /** The person this line is said to, by name. */
  saidTo?: string;
  /** Written again, or as the player asks. */
  asked?: PageAsked;
  /** The settled outcome of a risky player move. The reply must honour it. */
  checkDirective?: string;
  /** "Let time pass", or an arrival: the instruction for a turn the world takes on its own. */
  worldMove?: string;
  /** Play: the player walked here since the last passage. */
  walked?: string;
  /** Ask for a private plan before the scene (see authorPlan.ts). */
  authorPlan?: boolean;
}

/** A character's look for the story. Their figure and intimate details are characterFigureLine. */
export function characterLooksLine(c: Character): string {
  return looksText(c, { wearing: true });
}

/** Figure and intimate details, only for an adult in an adult world. */
export function characterFigureLine(world: World, c: Character): string {
  return intimateAllowed(world, c) ? figureText(c) : '';
}

/** Their love and sex life, only for an adult in an adult world. The player's is the player's to say. */
export function characterIntimacyLine(world: World, c: Character): string {
  return !c.isPlayer && intimateAllowed(world, c) ? c.intimacy?.trim() ?? '' : '';
}

/** How to read the cards of a scene, said once above them, and only about what is on them. */
function cardsRead(voices: SceneVoice[]): string {
  const any = (...keys: Array<keyof SceneVoice>) => voices.some((v) => keys.some((k) => (Array.isArray(v[k]) ? (v[k] as unknown[]).length > 0 : Boolean(v[k]))));
  return [
    any('want') && 'What someone wants they work toward themselves; it is not a question to keep putting to the player.',
    any('looks') && 'Looks stay as they are: mention only what the moment notices.',
    any('memories', 'lifeNow') && 'What they remember, and their news, comes up when it fits, never recited.',
    any('carries') && 'What someone carries, others know of only if they have seen it.',
    any('secret') && 'What someone hides, only they know until the story earns it.',
    any('example') && 'An example line is for the rhythm, never reused.'
  ].filter(Boolean).join(' ');
}

/**
 * A person's card. The narrator's card says what they must not know; a person's own card does
 * not, because saying it tells them. Code holds that wall for them (sceneWallLeak).
 */
export function sceneSpeakerCard(
  voice: SceneVoice, tag?: string,
  opts: { forPerson?: boolean; /** Said already, above all the cards (cardsRead). */ read?: boolean; /** Not here: what they send has a tag of its own. */ sentBy?: SentBy } = {}
): string {
  const example = voice.example?.trim().replace(/^["“”]+|["“”]+$/g, '').trim();
  const how = (note: string) => (opts.read ? '' : ` (${note})`);
  const tags = [tag && tag !== voice.name && `tag: @${tag}`, opts.sentBy && `when they write: @${tag || voice.name} by ${opts.sentBy}`].filter(Boolean);
  const lines = [
    `### ${voice.name}${tags.length > 0 ? ` (${tags.join('; ')})` : ''}`,
    voice.role && `Role: ${voice.role}`,
    voice.pronouns && `Pronouns: ${clipText(voice.pronouns, 40)}`,
    voice.age && `Age: ${clipText(voice.age, 40)}`,
    voice.brief && `Who they are here: ${clipText(voice.brief, voice.kind === 'cast' ? 320 : 180)}`,
    voice.backstory && `History: ${clipText(voice.backstory, 300)}`,
    voice.personality && `Personality: ${clipText(voice.personality, 300)}`,
    voice.looks && `Looks${how('keep consistent; mention only what the moment notices')}: ${clipText(voice.looks, 420)}`,
    voice.figure && `Figure and intimate details (for when the scene is close enough to notice): ${clipText(voice.figure, 480)}`,
    voice.intimacy && `Love and sex (it shows when things go that way, not before): ${clipText(voice.intimacy, 360)}`,
    voice.voice && `Voice: ${clipText(voice.voice, 240)}`,
    voice.writes && `How they write: ${clipText(voice.writes, 240)}`,
    voice.want && `Wants${how('they work toward it themselves; it is not a question to keep putting to the player')}: ${clipText(voice.want, 160)}`,
    voice.emotion && `Now: ${clipText(voice.emotion, 120)}`,
    voice.lifeNow && `Lately${how('their own news, there to bring up when it fits')}: ${clipText(voice.lifeNow, 260)}`,
    voice.condition && `Condition: ${clipText(voice.condition, 120)}`,
    voice.carries && `Carries${how('others know of it only if they have seen it')}: ${voice.carries}`,
    voice.ties && `Ties: ${clipText(voice.ties, 720)}`,
    example && `Example line${how('rhythm only, do not reuse it')}: "${clipText(example, 160)}"`,
    voice.desires && `Deeper want: ${clipText(voice.desires, 200)}`,
    voice.anchors?.length
      ? `Holds to (whatever happens): ${voice.anchors.map((a) => clipText(a, 140)).join(' · ')}`
      : '',
    voice.memories?.length
      ? `Remembers${how('let it colour what they do; do not recite it')}:\n${voice.memories.map((m) => `- ${clipText(m, 220)}`).join('\n')}`
      : '',
    voice.knows?.length ? `Has learned: ${voice.knows.map((k) => clipText(k, 180)).join('; ')}` : '',
    voice.secret && `Keeps hidden${how('only they know it; it shapes what they steer around, and comes out only when the story earns it')}: ${clipText(voice.secret, 240)}`,
    !opts.forPerson && voice.mustNotKnow && `Must not know or say: ${clipText(voice.mustNotKnow, 240)}`,
    voice.notes && `Author notes for this person: ${clipText(voice.notes, 300)}`
  ];
  return lines.filter(Boolean).join('\n');
}

/**
 * "The player" is how these instructions name them. It must never reach the story,
 * and weaker models copy it straight into the prose.
 */
export function playerTextRule(pov: World['ai']['pov'], playerName: string): string {
  const called = pov === 'second'
    ? `"you"${playerName ? ` (people who know them may call them ${playerName})` : ''}`
    : pov === 'first'
      ? `"I"${playerName ? ` (people who know them may call them ${playerName})` : ''}`
      : playerName ? `"${playerName}"` : 'their name';
  return `In the story text, the player is ${called}. "The player" is only how these instructions name them: never write it in narration or dialogue.` +
    (playerName ? ` Someone meeting ${playerName} for the first time does not know their name or anything about them until it comes up.` : '');
}

/** An author's direction is the plot of the turn: nobody "answers the player", and it may bring people in. */
const DIRECTION_CAST =
  'The direction happens first, in action and narration. Then anyone here reacts to it in their own words and deeds, ' +
  'and anyone it brings in arrives. Do not turn it into a conversation about what should happen.';

/** For someone the move is about who is not here. Talking about them is not calling them in. */
const elsewhereRules = (sentBy?: SentBy): string =>
  'They are not in this scene. Talking about someone does not bring them in. When the move goes to them, fetches them, or has them arrive, that happens now and they take part. ' +
  (!sentBy ? 'On a phone they are only a voice.'
    : onPaper(sentBy) ? `Written to, they answer by ${sentBy} once it could have reached them.`
      : `On a call they are only a voice. Written to, any answer comes by ${sentBy}.`);

function answerLine(names: string[], reacting = true, alone = names.length === 0): string {
  if (alone) {
    return 'None of the cast is with the player. Write what happens in narration. Someone speaks only when the move reaches them: ' +
      'whoever is behind the counter, opens the door, or picks up the phone.';
  }
  if (!reacting) {
    return [
      `${names.join(', ')} ${names.length === 1 ? 'carries' : 'carry'} this beat out loud, in their own voice.`,
      'Narration shows what happens around it.'
    ].join(' ');
  }
  const aimed = names.length === 1
    ? names[0]
    : names.length === 2
      ? `${names[0]} and ${names[1]}`
      : `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
  return [
    names.length === 0
      ? 'Whoever this is for answers in their own voice.'
      : `This is most for ${aimed}, who ${names.length === 1 ? 'answers' : 'answer'} in their own voice.`,
    'Anyone else here speaks or acts when they would. Narration shows what happens, as much as the moment needs. Stop when it is the player\'s turn.'
  ].join(' ');
}

/** What the story has on file as learned by one person, the part that bears on this moment. */
function knownTo(ctx: PromptContext, person: Character, query: string): string[] {
  const name = person.name.trim().toLowerCase();
  const theirs = ctx.continuity.filter((f) => !f.pinned && NOW_KNOWS.exec(f.text)?.[1].trim().toLowerCase() === name);
  return selectFactsPinnedFirst(theirs, preferEpisodeBuckets(ctx), CARD_KNOWS_CAP, query).map((f) => f.text.replace(NOW_KNOWS, ''));
}

/** Most of a thrown-out page the writer is shown. */
const PRIOR_CHARS = 2600;

/**
 * A page written again. It is the same moment, so left alone a writer lands on the same page in
 * other words: what was thrown out is shown so that this one can go somewhere else.
 */
function pageAsked({ wish = '', prior = '', next = '', only = '' }: PageAsked): string {
  return [
    wish
      ? `The author ${prior ? 'has thrown out the last version of this page. They want' : 'wants'} it to go like this: ${wish}\n` +
        'That comes before the outline and before anybody\'s mood. Write it so that it simply happens.' +
        (prior ? ' What it does not touch may happen again, told in new words.' : '')
      : prior
        ? 'The author has thrown out the last version of this page and wants a different one, not the same one reworded. It is the same moment, but let it go another way: ' +
          'what people do about it, who carries it, how it sounds, where it stops. Use none of its lines or images.'
        : '',
    wish || prior ? `Nobody in the story knows ${[wish && 'it was asked for', prior && 'there was another version'].filter(Boolean).join(', or that ')}.` : '',
    only ? `Only ${only} speaks or acts in it.` : '',
    prior ? `The version thrown out:\n${clipText(prior, PRIOR_CHARS)}` : '',
    next ? `What comes right after it stays as it is, so stop where this can follow:\n${clipText(next, 700)}` : ''
  ].filter(Boolean).join('\n\n');
}

/** The last instruction: who should answer, how long, then the player's line. */
export function sceneTurnCue(opts: {
  mode: ComposeMode;
  playerText: string;
  length: TurnLength;
  speakers: Array<{ name: string }>;
  answerers?: Array<{ name: string }>;
  narrationOnly?: boolean;
  saidTo?: string;
  asked?: PageAsked;
  checkDirective?: string;
  worldMove?: string;
  walked?: string;
  authorPlan?: boolean;
  /** An adult world: Continue may stay inside an intimate scene. */
  mature?: boolean;
}): string {
  const names = (opts.answerers ?? opts.speakers).map((s) => s.name.trim()).filter(Boolean);
  const saidTo = opts.saidTo?.trim() ?? '';
  const direction = opts.mode === 'steer';
  const who = opts.narrationOnly
    ? 'Nobody new speaks. Write narration only. No quoted dialogue.'
    : direction
      ? DIRECTION_CAST
      : answerLine(names, !(opts.mode === 'continue' && !opts.playerText.trim()), opts.speakers.length === 0);
  const said = !opts.narrationOnly && !direction && saidTo ? `This is said to ${saidTo}.` : '';
  const move = opts.narrationOnly && opts.playerText.trim()
    ? `${[
        'This already happened, as them, not as the player.',
        saidTo ? `It is said to ${saidTo}.` : '',
        saidTo
          ? `Describe it. Do not quote a new speaker, do not write ${saidTo}'s reply, and do not hand the line to anyone else.`
          : 'Describe it. Do not quote a new speaker and do not hand the line to anyone else.'
      ].filter(Boolean).join(' ')}\n${opts.playerText.trim()}`
    : opts.mode === 'continue' && !opts.playerText.trim()
      ? opts.worldMove?.trim() ||
        'No new player line. Carry the scene on from the last beat: someone here acts on what they want, or the ★ beat of the outline comes on. ' +
        (opts.mature ? 'If the last beat was intimate, stay in it and take it further. ' : '') +
        'Do not recap. Do not wait for the player.'
      : MODE_PREFIX[opts.mode](opts.playerText);
  const asked = opts.asked ? pageAsked(opts.asked) : '';
  const outcome = opts.checkDirective?.trim() ?? '';
  // The move comes first and the instructions last. Ending on the player's quoted line
  // invites the model to open by saying it back. The author plans before writing (see authorPlan.ts). A settled check stays last: it is the
  // one thing the reply must not overrule.
  const plan = opts.authorPlan && !opts.narrationOnly
    ? [AUTHOR_PLAN_FORMAT, opts.asked?.prior ? 'The plan says first what is different this time.' : ''].filter(Boolean).join('\n')
    : '';
  return [opts.walked?.trim(), move, said, who, asked, sceneLengthHint(opts.length), plan, outcome].filter(Boolean).join('\n\n');
}

/**
 * Standing rules, who is here, keyword memory, the recent transcript,
 * and this turn's instruction last.
 */
export function buildSceneReply(opts: SceneReplyInput): { system: string; messages: ChatMessage[] } {
  const { ctx } = opts;
  const ai = ctx.world.ai;
  const tight = opts.pack === 'tight';
  const query = memoryFocusQuery([
    opts.playerText,
    opts.speakers.map((s) => s.name).join(' '),
    opts.present.map((p) => p.name).join(' '),
    ctx.episode.location
  ]);
  const sections: string[] = [];
  sections.push(voiceBrief(ctx.world, { narrationOnly: opts.narrationOnly, sentBy: ctx.sentBy }));
  sections.push(contentSection(ai, youngNames(ctx.characters, [
    ...(ctx.episode.guests ?? []), ...notInChapter(ctx.walkOns, ctx.episode, ctx.characters)
  ])));
  if (ai.customInstructions.trim() && !isGeneratedShapeTag(ai.customInstructions.trim())) {
    sections.push(`## Author's instructions (follow verbatim)\n${ai.customInstructions.trim()}`);
  }
  // The world was missing from this prompt after the engine rewrite (0424b53), so play never saw
  // the setting or its laws. Stable between turns, so it sits in the cached prefix.
  const worldBlock = worldSection(ctx.world, tight ? 1600 : 3200);
  if (worldBlock) sections.push(worldBlock);
  sections.push(situationPremise(ctx));
  const seasonBlock = seasonBibleSection(ctx.season, tight ? 600 : SEASON_RECAP_CAP, earlierSeasons(ctx.seasons ?? [], ctx.season));
  if (seasonBlock) sections.push(seasonBlock);
  const soFar = storySoFarSection(ctx, tight);
  if (soFar) sections.push(soFar);
  // Everything below changes from turn to turn: moods, recalled memories, facts ranked against
  // this line, the room's ledger. It goes after the transcript, not in the system prompt, so the
  // system prompt and the transcript stay a stable prefix the provider can serve from its cache.
  const scene: string[] = [];
  const when = whenSection(ctx);
  if (when) scene.push(when);
  const nextBeat = liveCurrents(ctx.episode.plotTargets)[0]?.text ?? '';
  const worldNow = worldNowSection(
    ctx.world, query, [opts.playerText, lastOfThePage([...(ctx.lead ?? []), ...ctx.turns]), nextBeat, ctx.episode.location], tight, chaptersBefore(ctx).length > 0
  );
  if (worldNow) scene.push(worldNow);
  const threads = threadsBlock(ctx, 'narrator', 'narrator', tight ? 4 : SCENE_THREAD_CAP, query);
  if (threads) scene.push(threads);
  // What the move is about; when there is no move, what the next beat is.
  const about = opts.playerText.trim() || nextBeat;
  const back = lookingBackSection(ctx, about);
  if (back) scene.push(back);
  const things = tracksThings(ctx);
  if (things) {
    const here = resolveScenePlace(ctx.episode, ctx.locations)?.id ?? '';
    const away = thingsElsewhere(about, ctx.characters, ctx.locations, new Set([here, ...ctx.characters.filter((c) => c.isPlayer || ctx.episode.castIds.includes(c.id)).map((c) => c.id)]));
    if (away.length > 0) scene.push(`## Not here\n${away.map((line) => `- ${line}`).join('\n')}`);
  }
  const answererNames = new Set((opts.answerers ?? []).map((a) => a.name.trim().toLowerCase()));
  const ordered = [...opts.speakers].sort((a, b) => {
    const ar = answererNames.has(a.name.trim().toLowerCase()) ? 0 : 1;
    const br = answererNames.has(b.name.trim().toLowerCase()) ? 0 : 1;
    return ar - br;
  });
  const player = ctx.characters.find((c) => c.isPlayer);
  const playerName = player?.name.trim() ?? '';
  const playerKey = playerName.toLowerCase();
  const cardVoices = ordered.slice(0, FULL_SCENE_CARDS).map((plain) => {
    const c = plain.kind === 'cast' ? ctx.characters.find((x) => x.id === plain.id) : undefined;
    const carries = things ? thingsLine(c?.inventory, 240) : '';
    const knows = c ? knownTo(ctx, c, query) : [];
    const voice = { ...plain, ...(carries ? { carries } : {}), ...(knows.length > 0 ? { knows } : {}) };
    if (voice.looks || voice.kind !== 'cast') return voice;
    const looks = c ? characterLooksLine(c) : '';
    const figure = c ? characterFigureLine(ctx.world, c) : '';
    const intimacy = c ? characterIntimacyLine(ctx.world, c) : '';
    return { ...voice, ...(looks ? { looks } : {}), ...(figure ? { figure } : {}), ...(intimacy ? { intimacy } : {}) };
  });
  const elsewhere = opts.elsewhere ?? [];
  const tags = cardTags([...cardVoices, ...elsewhere]);
  const cards = cardVoices.map((voice) => sceneSpeakerCard(voice, tags.get(voice.id), { read: true })).filter(Boolean);
  const listed = new Set(cardVoices.map((s) => s.name.trim().toLowerCase()));
  const also: Array<{ name: string; role?: string }> = [];
  const seen = new Set<string>();
  const pushAlso = (name: string, role?: string) => {
    const key = name.trim().toLowerCase();
    if (!key || key === playerKey || listed.has(key) || seen.has(key)) return;
    seen.add(key);
    also.push({ name: name.trim(), role });
  };
  for (const voice of ordered.slice(FULL_SCENE_CARDS)) pushAlso(voice.name, voice.role ?? voice.brief);
  for (const person of opts.present) pushAlso(person.name, person.role);
  const alsoShown = also
    .map((p) => p.role?.trim() ? `${p.name} (${p.role.trim()})` : p.name)
    .join(', ');
  const playerLooks = player ? characterLooksLine(player) : '';
  const playerFigure = player ? characterFigureLine(ctx.world, player) : '';
  const playerPronouns = player?.pronouns?.trim() ?? '';
  const playerLine = [
    playerName ? `The player is ${playerName}.` : 'The player is here.',
    playerTextRule(ai.pov, playerName),
    playerPronouns
      ? `${playerName || 'The player'} uses ${playerPronouns}. Every reference and form of address matches.`
      : 'Do not give the player a gender, or gendered address like lad, lass, sir, or miss, unless the transcript already does. Keep whatever is established.',
    playerLooks ? `How ${playerName || 'the player'} looks (keep consistent): ${clipText(playerLooks, 420)}` : '',
    playerFigure ? `${playerName || 'The player'}'s figure and intimate details: ${clipText(playerFigure, 480)}` : ''
  ].filter(Boolean).join('\n');
  const goalBlock = playerGoalBlock(player?.goals);
  const carried = things ? thingsLine(player?.inventory, 480) : '';
  const carriesLine = carried
    ? `${playerName || 'The player'} carries: ${carried}. ${activeMechanics(ctx.world) ? 'They have nothing else unless the story gives it to them.' : 'Everyday things go without saying.'}`
    : '';
  // Who the player is barely changes, so it stays in the cached system prompt.
  sections.push(`## The player\n${playerLine}`);
  // The running summary covers turns that dropped out of the transcript, so it must come before
  // the transcript: after it, the writer reads old events as the latest ones. It is refiled only
  // now and then, so last in the system prompt it costs the cache little.
  const running = runningSummaryFor(ctx.episode, tight ? 700 : RUNNING_SUMMARY_CHARS);
  if (running) sections.push(running);
  const here = [
    '## Here',
    cardsRead([...cardVoices, ...elsewhere]),
    goalBlock,
    carriesLine,
    cards.length > 0 ? cards.join('\n\n') : opts.present.length > 0 ? 'Nobody has a speaking part on this turn.' : 'None of the cast is with the player.',
    alsoShown ? `Also here: ${alsoShown}.` : '',
    outNote(ctx.out, [...sections, ...scene, ...cards, ...[...(ctx.lead ?? []), ...ctx.turns].map((t) => t.text)].join('\n'))
  ].filter(Boolean).join('\n\n');
  scene.push(here);
  if (elsewhere.length > 0) {
    scene.push(`## Elsewhere\n${elsewhereRules(ctx.sentBy)}\n\n${elsewhere.map((voice) => sceneSpeakerCard(voice, tags.get(voice.id), { read: true, sentBy: ctx.sentBy })).join('\n\n')}`);
  }
  const facts = continuityBlock(ctx, 'narrator', 'hard', tight ? 6 : SCENE_FACT_CAP, query);
  if (facts) scene.push(facts);
  scene.push(...currentLocationBlock(ctx));
  // Where the story stands goes last, right before the turn's instruction (see storySheet).
  const sheet = storySheet(ctx, { tight });
  if (sheet) scene.push(sheet);

  const system = sections.join('\n\n');
  const sceneNow = `# The scene now\n\n${scene.filter(Boolean).join('\n\n')}`;
  // The cue below carries this turn's move. Leaving it in the history too sends it twice.
  const lastTurn = ctx.turns[ctx.turns.length - 1];
  const cueCarriesMove = !!opts.playerText.trim() && lastTurn?.role === 'user';
  const cue = sceneTurnCue({ ...opts, mature: ai.mature });
  const lead = leadMessages(ctx, tight);
  const history = historyMessages(
    cueCarriesMove ? ctx.turns.slice(0, -1) : ctx.turns,
    ctx.characters,
    ctx.episode.guests ?? [],
    ctx.episode,
    // The scene block and this turn's cue share the same budget, so the transcript shrinks for them.
    system.length + sceneNow.length + cue.length + lead.reduce((n, m) => n + m.content.length, 0),
    {
      totalCap: opts.totalCap,
      historyTailChars: opts.historyTailChars,
      historyTailMaxTurns: opts.historyTailMaxTurns
    }
  );
  return { system, messages: mergeMessages([...lead, ...history, { role: 'user', content: `${sceneNow}\n\n---\n\n${cue}` }]) };
}
