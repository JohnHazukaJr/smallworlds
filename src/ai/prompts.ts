import { looksText } from '../looks';
import { intimateAllowed } from './portrait';
import { activeMechanics, inventoryLine } from '../mechanics';
import { BEAT_FORMAT_RULES, beatsToTagged, validBeats } from './beatProtocol';
import { splitSceneReply, type SceneSpeaker } from './sceneReply';
import type {
  CalendarEvent, Character, ComposeMode, ContinuityFact, Episode, EpisodeGuest, Location, OpenThread, Season, Turn, TurnLength, World
} from '../types';
import { playerGoalBlock } from '../bonds';
import { formatStoryDate, isGeneratedShapeTag, PLOT_TARGET_CAP, storyStanceOf, worldCalendar } from '../worldOps';
import { selectCalendarEventsForPrompt } from '../calendarEvents';
import type { ChatMessage } from './client';
import { inferContextWindowTokens } from './contextBudget';
import { deliveryPhrase, parseDeliveryTone } from './deliveryTone';
import { stancePlaybook } from './storyStance';
import { offscreenLines } from './offscreenLife';
import { currentsWriterSection, isCurrent } from './currents';
import { placesAround, placeWhereLine, resolveScenePlace } from '../places';
import { bibleFor, rankedBibleSections } from './worldBible';


/** Shared anti-generic-prose rules for narrator and speak agents. */
export const ANTI_SLOP_PROSE =
  `## Prose\n` +
  `- Concrete and specific. Show what happens instead of naming feelings, and skip stock phrases ("a shiver ran down", "let out a breath they didn't know they were holding").\n` +
  `- Narration is mostly what people do and what changes. Describe the setting when a scene opens or something in it changes; do not reuse a gesture, a sound, or a bit of weather from earlier replies.`;

/** What makes people in the scene sound like people instead of a helpful assistant. */
export const HUMAN_DIALOGUE =
  `## The people here\n` +
  `- Each person is who their card says (their traits, voice, wants, history, how they feel about the player) and behaves as that person would on an ordinary day: polite, chatty, busy, helpful, distracted, or short with people, as fits them. Friends are easy with each other. What the player says and does is true and taken at face value unless the story has shown otherwise. A secret is something they steer around, not a reason to treat everyone as a suspect.\n` +
  `- When the player speaks or acts, the person it was aimed at answers it, the way they would. The player knows what they said, so it is answered, not said back. A question gets asked once: an answer, a dodge, a refusal, a change of subject, or a lie settles it, and then it is let go, not hinted at or circled back to.\n` +
  `- They talk like themselves: their age, work, and mood, contractions, mostly short lines. No speeches, maxims, or quotable one-liners.\n` +
  `- They have their own lives. They bring up their news, make plans, suggest things, get up and do things, and come and go.\n` +
  `- On Continue or Let time pass there is no new line, so the scene carries on from the last beat. After an author's direction, it happens, and people react to what happened.\n` +
  `- What they leave unsaid, and what their hands do meanwhile, carries the feeling.`;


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

/** Cast who belong to a place, unless the who's-here line already names them all. */
function placeResidentsLine(l: Location, characters?: Character[]): string {
  const names = (l.residentIds ?? [])
    .map((id) => characters?.find((person) => person.id === id)?.name.trim())
    .filter((name): name is string => !!name);
  if (names.length === 0) return '';
  if (names.every((name) => l.inhabitants.toLowerCase().includes(name.toLowerCase()))) return '';
  return `Belongs to: ${joinPlaceNames(names)}`;
}

/**
 * The one place sheet the writer gets: everything on the Places sheet, clipped
 * so a long sheet cannot crowd out the scene.
 */
export function whereYouAreBlock(
  place: Location,
  all: Location[],
  opts: { characters?: Character[]; sceneNote?: string; placeNote?: string } = {}
): string {
  const where = placeWhereLine(place, all);
  const now = [place.currentState.trim(), (opts.sceneNote ?? '').trim()].filter(Boolean).join(' ');
  const rules = place.rules.map((r) => r.trim()).filter(Boolean);
  const lines = [
    `## Where you are\n### ${place.name.trim() || 'Unnamed place'}${where ? ` (in ${where})` : ''}`,
    opts.placeNote?.trim() && `Exactly where: ${clipText(opts.placeNote.trim(), 160)}`,
    place.summary.trim() && `What it is: ${clipText(place.summary.trim(), 420)}`,
    place.atmosphere.trim() && `Feel: ${clipText(place.atmosphere.trim(), 320)}`,
    now && `Right now: ${clipText(now, 220)}`,
    place.inhabitants.trim() && `Who's usually here: ${clipText(place.inhabitants.trim(), 220)}`,
    placeResidentsLine(place, opts.characters),
    rules.length > 0 && `Rules here (hold to them):\n${rules.slice(0, 5).map((r) => `- ${clipText(r, 160)}`).join('\n')}`,
    place.hidden?.trim() && `Hidden (you know it; reveal only when the story earns it, never as exposition): ${clipText(place.hidden.trim(), 360)}`,
    place.customInstructions.trim() && `Author's notes for this place: ${clipText(place.customInstructions.trim(), 300)}`
  ];
  return lines.filter(Boolean).join('\n');
}

/** Saved places the scene can go to, one line each, nearest in the tree first. */
export function otherPlacesBlock(current: Location | undefined, all: Location[], limit = 8): string {
  const others = placesAround(current, all, limit);
  if (others.length === 0) return '';
  const line = (p: Location) => {
    const where = placeWhereLine(p, all);
    const what = clipText(p.summary.trim().split(/(?<=[.!?])\s/)[0] ?? '', 110);
    return `- ${p.name.trim()}${where ? ` (in ${where})` : ''}${what ? `: ${what}` : ''}`;
  };
  return `## Other places in this world (the scene can move to one of these)\n${others.map(line).join('\n')}`;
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
  /** Season calendar events (scheduled/due/played/…). */
  calendarEvents?: CalendarEvent[];
  /** Immediately prior wrapped episode in this season (newest of priorEpisodes). */
  priorEpisode?: Episode | null;
  /** Up to 3 most recent wrapped episodes before the current one (oldest → newest). */
  priorEpisodes?: Episode[];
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

type PriorCapPreset = {
  beatCapImmediate: number;
  beatCapDigest: number;
  recapDigestChars: number;
  recapImmediateChars: number;
  runningCap: number;
};

/** Agent-specific prior-wrap + running-summary budgets (largest → leanest). */
const PRIOR_CAPS: Record<PromptAgent, PriorCapPreset> = {
  narrator: {
    beatCapImmediate: 6, beatCapDigest: 2,
    recapDigestChars: 280, recapImmediateChars: 1800, runningCap: 1400
  },
  character: {
    beatCapImmediate: 6, beatCapDigest: 2,
    recapDigestChars: 280, recapImmediateChars: 1800, runningCap: 1400
  },
  guest: {
    beatCapImmediate: 6, beatCapDigest: 2,
    recapDigestChars: 280, recapImmediateChars: 1800, runningCap: 1400
  },
  director: {
    beatCapImmediate: 6, beatCapDigest: 2,
    recapDigestChars: 220, recapImmediateChars: 720, runningCap: 700
  }
};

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

/** Same fact selection the director prompt uses. Pinned facts fill the cap first. */
/** How many facts and threads the scene writer reads on a normal turn. */
export const SCENE_FACT_CAP = 12;
export const SCENE_THREAD_CAP = 8;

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
  const day = episodeSceneDay(ctx.episode, cal);
  const date = sceneDateContextLine(formatStoryDate(cal, day));
  const { due, upcoming } = selectCalendarEventsForPrompt(ctx.calendarEvents ?? [], { sceneDay: day, upcomingDays: 1, cap: 4 });
  const describe = (e: CalendarEvent) => {
    const title = e.title.trim() || 'An event';
    const summary = e.summary?.trim();
    return summary ? `${title}: ${clipText(summary, 160)}` : title;
  };
  const pressing = due.filter((e) => e.promptPolicy === 'hard').map(describe);
  const background = [...due.filter((e) => e.promptPolicy !== 'hard'), ...upcoming].map(describe);
  const lines = [
    date,
    pressing.length ? `Happening now, and it touches this scene: ${pressing.join('; ')}.` : '',
    background.length ? `Also on the calendar (background; bring it in only if it fits): ${background.join('; ')}.` : ''
  ].filter(Boolean);
  return lines.length ? `## When\n${lines.join('\n')}` : '';
}

/** Absolute day that counts as "now" in the active episode scene. */
export function episodeSceneDay(episode: Episode, cal: ReturnType<typeof worldCalendar>): number {
  if (episode.storyDayEnd && episode.storyDayEnd > 0) return episode.storyDayEnd;
  if (episode.storyDay && episode.storyDay > 0) return episode.storyDay;
  return cal.currentDay;
}


function cappedThreadLines(
  threads: OpenThread[],
  preferBuckets: string[] = [],
  cap = THREAD_CAP,
  query = ''
): string[] {
  return selectThreadsPinnedFirst(threads, preferBuckets, cap, query)
    .map((t) => `- ${t.text} (${t.openedLabel})`);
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
    `## Already true in this room (established earlier in this chapter)\n` +
    `Stay consistent with these. Do not re-introduce them as if new, and do not quietly ` +
    `undo one without showing it change:\n` +
    details.map((d) => `- ${d}`).join('\n')
  );
}

function runningSummaryFor(episode: Episode, cap: number): string | null {
  const running = episode.runningSummary?.trim();
  if (!running) return null;
  return (
    `## Earlier in this chapter (running summary)\n` +
    `Glue only — what just happened after early turns dropped. Continuity facts and the room ledger outrank this if they conflict.\n` +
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
  const lines = cappedContinuityLines(ctx.continuity, prefer, cap, query);
  if (lines.length === 0) return null;
  const heading = tone === 'hard'
    ? '## Continuity — established facts, never contradict these'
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
  return (
    `## Open threads — unresolved tensions to draw on sparingly (do not resolve them all at once; soft backlog, not the plot-target hit-list)\n` +
    lines.join('\n')
  );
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
  return `## Opening\nWhat's live: ${live}`;
}

function currentLocationBlock(ctx: PromptContext): string[] {
  const current = resolveScenePlace(ctx.episode, ctx.locations);
  const out: string[] = [];
  if (current) {
    out.push(whereYouAreBlock(current, ctx.locations, {
      characters: ctx.characters,
      sceneNote: ctx.episode.atmosphereNote,
      placeNote: ctx.episode.placeNote
    }));
  } else if (ctx.episode.location.trim()) {
    out.push(`## Where you are\n${clipText(ctx.episode.location.trim(), 200)}`);
  }
  const others = otherPlacesBlock(current, ctx.locations);
  if (others) out.push(others);
  return out;
}

function resolvedPriorEpisodes(ctx: PromptContext): Episode[] {
  const fromList = (ctx.priorEpisodes ?? []).filter(
    (e) => e.number < ctx.episode.number && e.status === 'ended' && !!e.wrap?.recap?.trim()
  );
  if (fromList.length > 0) return fromList.slice(-PRIOR_EPISODE_DIGEST_COUNT);
  if (
    ctx.priorEpisode &&
    ctx.priorEpisode.number < ctx.episode.number &&
    ctx.priorEpisode.status === 'ended' &&
    ctx.priorEpisode.wrap?.recap?.trim()
  ) {
    return [ctx.priorEpisode];
  }
  return [];
}

function clipText(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max - 1).trimEnd()}…`;
}

/** Immediate prior: capped wrap. Older priors: shorter digests. */
function formatPriorEpisodesSection(
  ctx: PromptContext,
  opts: {
    beatCapImmediate: number;
    beatCapDigest: number;
    recapDigestChars: number;
    recapImmediateChars?: number;
  }
): string | null {
  const priors = resolvedPriorEpisodes(ctx);
  if (priors.length === 0) return null;
  const immediateCap = opts.recapImmediateChars ?? PRIOR_CAPS.narrator.recapImmediateChars;
  const blocks = [...priors].reverse().map((ep, idx) => {
    const immediate = idx === 0;
    const recap = (ep.wrap?.recap ?? '').trim();
    const beats = (ep.wrap?.beats ?? [])
      .slice(0, immediate ? opts.beatCapImmediate : opts.beatCapDigest)
      .map((b) => `- ${clipText(b.text, 220)}${b.consequence ? ` → ${clipText(b.consequence, 160)}` : ''}`)
      .join('\n');
    const guestFx = immediate
      ? (ep.wrap?.guestEffects ?? [])
        .map((g) => g.trim())
        .filter(Boolean)
        .slice(0, 4)
        .map((g) => `- ${clipText(g, 180)}`)
        .join('\n')
      : '';
    const meanwhile = immediate ? offscreenLines(ep.wrap?.offscreen) : '';
    const title = ep.title ? ` — ${ep.title}` : '';
    const body = clipText(recap, immediate ? immediateCap : opts.recapDigestChars);
    const heading = immediate
      ? `### Chapter ${ep.number}${title} (the one before)`
      : `### Chapter ${ep.number}${title}`;
    return (
      `${heading}\n${body}` +
      (beats ? `\n\nWhat still matters:\n${beats}` : '') +
      (guestFx ? `\n\nWalk-on effects that still matter:\n${guestFx}` : '') +
      (meanwhile
        ? `\n\nMeanwhile, elsewhere (the player did not see this; let it surface only through what people say and do):\n${meanwhile}`
        : '')
    );
  });
  return `## Earlier chapters\n${blocks.join('\n\n')}`;
}


/** The world itself: the author's notes, its laws, setting, and tone. Stable, so it stays in the cached prefix. */
export function worldSection(world: World, cap: number): string | null {
  const body = bibleFor(world.bible, 'scene', cap) || world.line.trim();
  return body ? `## The world\n${body}` : null;
}

/** The world's situational sections that bear on this moment: factions, custom, history, tensions. */
function worldNowSection(world: World, query: string, tight: boolean): string | null {
  const body = rankedBibleSections(world.bible, query, tight ? 1 : 2, tight ? 700 : 1400);
  return body ? `## The world, where it touches this moment\n${body}` : null;
}

/** The place, short: what it is and its rules. Hidden notes stay with the narrator. */
function placeBrief(ctx: PromptContext): string {
  const place = resolveScenePlace(ctx.episode, ctx.locations);
  if (!place) return ctx.episode.location.trim() ? `Where: ${clipText(ctx.episode.location.trim(), 160)}` : '';
  const rules = place.rules.map((r) => r.trim()).filter(Boolean).slice(0, 4);
  return [
    `Where: ${place.name.trim() || 'here'}${place.summary.trim() ? `. ${clipText(place.summary.trim(), 220)}` : ''}`,
    rules.length > 0 ? `Rules here: ${rules.map((r) => clipText(r, 140)).join(' ')}` : ''
  ].filter(Boolean).join('\n');
}

/**
 * A test for world sentences a person may read: not ones that name the player, and not the
 * author speaking as the player ("I play…", "my powers").
 */
export function notAboutPlayer(ctx: Pick<PromptContext, 'characters'>): (sentence: string) => boolean {
  const player = ctx.characters.find((c) => c.isPlayer);
  const names = player
    ? [player.name, player.name.trim().split(/\s+/)[0] ?? '', ...(player.aliases ?? [])].map((n) => n.trim()).filter((n) => n.length >= 2)
    : [];
  const named = names.length > 0
    ? new RegExp(`\\b(?:${[...new Set(names)].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'i')
    : null;
  return (sentence) => !(named?.test(sentence)) && !/\b(?:I|I'm|I've|I'd|my|me)\b/.test(sentence);
}

export type StoryBriefFor =
  | { who: 'planner' }
  | {
    who: 'person';
    /** The person's name as on their sheet. */
    name: string;
    /** Whether they have been here since the chapter began, so the chapter summary is theirs to know. */
    sawWholeChapter: boolean;
  };

/**
 * The story as it has been written so far, for the calls that decide a turn: the planner, and
 * each person on their own turn. Facts only, no instructions. A person's brief holds only what
 * they could know: the world, the place, what is visible in the room, what they were told or
 * learned, and the chapter so far only if they were here for it.
 */
export function storyBrief(ctx: PromptContext, query: string, opts: StoryBriefFor): string {
  const person = opts.who === 'person';
  const sections: string[] = [];
  // A person lives in the world; they have not read the author's notes. Those notes, the logline,
  // and lines about the player say who the player is and what they hide, and a person told that
  // spends every turn probing for it.
  const reader = person ? { notes: false, keep: notAboutPlayer(ctx) } : {};
  const world = bibleFor(ctx.world.bible, 'scene', person ? 700 : 1000, reader) || (person ? '' : ctx.world.line.trim());
  if (world) sections.push(`The world:\n${world}`);
  const touching = rankedBibleSections(ctx.world.bible, query, 1, person ? 500 : 800, reader);
  if (touching) sections.push(touching);
  if (!person) sections.push(situationPremise(ctx).replace(/^## Opening\n/, ''));
  const place = placeBrief(ctx);
  if (place) sections.push(place);
  const summary = ctx.episode.runningSummary?.trim();
  if (summary && (!person || opts.sawWholeChapter)) {
    sections.push(`Earlier in this chapter:\n${clipText(summary, person ? 700 : 1200)}`);
  }
  const ledger = (ctx.episode.sceneLedger ?? []).map((d) => d.trim()).filter(Boolean).slice(0, 6);
  if (ledger.length > 0) sections.push(`In the room now:\n${ledger.map((d) => `- ${d}`).join('\n')}`);
  if (person) {
    const first = opts.name.trim().split(/\s+/)[0] ?? '';
    const full = opts.name.trim().toLowerCase();
    const mine = (f: ContinuityFact) => f.text.toLowerCase().startsWith(`${full} now knows:`);
    const others = (f: ContinuityFact) => / now knows:/i.test(f.text) && !mine(f);
    const named = first.length >= 2 ? new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i') : null;
    const known = ctx.continuity.filter(mine).slice(-6).map((f) => `- ${f.text.replace(/^.*?now knows:\s*/i, '')}`);
    if (known.length > 0) sections.push(`What you know (you were told it or saw it):\n${known.join('\n')}`);
    const aboutThem = ctx.continuity
      .filter((f) => !mine(f) && !others(f) && !!named?.test(f.text))
      .slice(-4)
      .map((f) => `- ${f.text}`);
    if (aboutThem.length > 0) sections.push(`Already true, involving you:\n${aboutThem.join('\n')}`);
  } else {
    const facts = cappedContinuityLines(ctx.continuity, preferEpisodeBuckets(ctx), 8, query);
    if (facts.length > 0) sections.push(`Established:\n${facts.join('\n')}`);
    const threads = cappedThreadLines(ctx.threads, preferEpisodeBuckets(ctx), 5, query);
    if (threads.length > 0) sections.push(`Open threads:\n${threads.join('\n')}`);
    const targets = plotTargetsSection(ctx.episode, ctx.season);
    if (targets) sections.push(targets.replace(/^## /, ''));
  }
  return sections.filter(Boolean).join('\n\n');
}

const SEASON_RECAP_CAP = 1600;

/** What came before this season: its recap, carried beats, and what changed in the gap. */
export function seasonBibleSection(season: Season, recapCap = SEASON_RECAP_CAP): string | null {
  const bible = season.bible;
  if (!bible || !(bible.recap?.trim() || bible.carriedBeats?.length || bible.offscreenChanges?.trim())) return null;
  const beats = (bible.carriedBeats ?? [])
    .filter((b) => b.disposition !== 'drop')
    .slice(0, 8)
    .map((b) => `- [${b.disposition.toUpperCase()}] ${clipText(b.text, 200)}${b.consequence ? ` → ${clipText(b.consequence, 160)}` : ''}`)
    .join('\n');
  return (
    `## Previously (before this season)\n${clipText(bible.recap ?? '', recapCap)}` +
    (beats
      ? `\n\nCarried forward (RAISE = hot background, KEEP = alive, SOFTEN = distant echo; background, not a checklist):\n${beats}`
      : '') +
    (bible.offscreenChanges?.trim() ? `\n\nWhat changed during the gap:\n${clipText(bible.offscreenChanges, 800)}` : '')
  ).trim();
}

function plotTargetsSection(episode: Episode, season: Season): string | null {
  // The author's targets. Currents are drafted by the AI and listed apart, below.
  const ep = (episode.plotTargets ?? [])
    .filter((t) => t.status === 'pending' && t.text.trim() && !isCurrent(t))
    .slice(0, PLOT_TARGET_CAP)
    .map((t) => `- ${clipText(t.text.trim(), 220)}`);
  const sea = (season.plotTargets ?? [])
    .filter((t) => t.status === 'pending' && t.text.trim() && !isCurrent(t))
    .slice(0, PLOT_TARGET_CAP)
    .map((t) => `- ${clipText(t.text.trim(), 220)}`);
  const currents = currentsWriterSection(episode.plotTargets);
  if (ep.length === 0 && sea.length === 0) return currents;
  const parts: string[] = [
    '## Plot targets — work toward these when natural; do not force every target in one turn; prefer story-driven progress over checklist completion' +
      (currents ? '. These are the author\'s and outrank anything merely in motion' : '')
  ];
  if (ep.length > 0) parts.push(`Episode:\n${ep.join('\n')}`);
  if (sea.length > 0) parts.push(`Season arc:\n${sea.join('\n')}`);
  if (currents) parts.push(currents);
  return parts.join('\n');
}


function contentSection(ai: World['ai']): string {
  return (
    `## Content\n${ai.mature
      ? 'This is a private adult world. Mature themes, violence, and explicit content are permitted where the story calls for them; write them with craft, not gratuitously.'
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
/** Same recent prose as the narrator, so a spoken line cannot miss the beat just written. */
export const SPEAK_HISTORY_TAIL_CHAR_BUDGET = HISTORY_TAIL_CHAR_BUDGET;
export const SPEAK_HISTORY_TAIL_MAX_TURNS = HISTORY_TAIL_MAX_TURNS;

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
    ...(piece.speakerId ? { speakerId: piece.speakerId, name: speakers.find((s) => s.id === piece.speakerId)?.name } : {})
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
  guests: EpisodeGuest[] = []
): string {
  if (omitted.length === 0) return '';
  const labeled = omitted.map((t) => labelTurnCompact(t, characters, guests)).join('\n\n');
  if (labeled.length <= OMITTED_DIGEST_CHARS) return labeled;
  const slice = Math.max(240, Math.floor(OMITTED_DIGEST_CHARS / OMITTED_SLICE_COUNT) - 16);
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
 * Concrete lines that fell off the verbatim tail.
 * A running summary does not replace them — the summary can flatten a beat the next line still needs.
 */
function earlierEpisodePrefix(
  episode: Episode | undefined,
  omitted: Turn[],
  characters: Character[],
  guests: EpisodeGuest[]
): ChatMessage | null {
  const digest = compressOmittedTurns(omitted, characters, guests);
  if (!digest) return null;
  const note = episode?.runningSummary?.trim()
    ? '(Concrete lines from earlier in this chapter. The running summary may have flattened these. Recent turns follow.)'
    : '(Earlier in this chapter — compressed; recent turns follow.)';
  return {
    role: 'user',
    content: `${note}\n\nCompressed earlier beats:\n${digest}`
  };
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
export function sceneDateContextLine(sceneDate: string): string {
  const date = sceneDate.trim();
  if (!date) return '';
  return `The scene is on ${date}. This is context for the writer, not an order to print the date on this turn.`;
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
  /** What they hide. It shapes what they avoid; nobody else here knows it. */
  secret?: string;
  brief?: string;
  /** Moments they lived through that bear on this one, oldest first. */
  memories?: string[];
  /** How they look right now: overall, face, hair, body, clothes, wearing now. */
  looks?: string;
  /** Traits, flaws, fears, and habits, in a line. */
  personality?: string;
  /** The author's standing instructions for this person. */
  notes?: string;
}

/** The short tag a card offers: the first name when nobody else here shares it. */
function cardTags(voices: SceneVoice[]): Map<string, string> {
  const firsts = new Map<string, number>();
  for (const voice of voices) {
    const first = voice.name.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
    if (first) firsts.set(first, (firsts.get(first) ?? 0) + 1);
  }
  const out = new Map<string, string>();
  for (const voice of voices) {
    const first = voice.name.trim().split(/\s+/)[0] ?? '';
    if (first.length >= 2 && firsts.get(first.toLowerCase()) === 1 && !/^the$/i.test(first)) out.set(voice.id, first);
  }
  return out;
}

/** Full cards for the people who should answer, then the rest of a small room. */
const FULL_SCENE_CARDS = 6;

export interface SceneReplyInput {
  ctx: PromptContext;
  mode: ComposeMode;
  playerText: string;
  length: TurnLength;
  /** Everyone who gets a card. Answerers first when the caller ordered them. */
  speakers: SceneVoice[];
  /** Who should answer. Everyone else here may still speak. */
  answerers?: Array<{ name: string }>;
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
  /** Re-roll of one existing line, or of a whole scene when the name is the narrator. */
  rewrite?: { speakerName: string; prior: string };
  /** The settled outcome of a risky player move. The reply must honour it. */
  checkDirective?: string;
  /** "Let time pass": the instruction for a turn the world takes on its own. */
  worldMove?: string;
  /** Whether this turn should hold, follow, or move the story on (see momentum.ts). */
  momentum?: string;
  /** What the turn planner decided happens this turn (see turnPlan.ts). */
  plan?: string;
  /** Lines the people already chose on their own turns (see personTurn.ts). */
  personLines?: string;
}

/** A character's look for the story, intimate details only for an adult in an adult world. */
export function characterLooksLine(world: World, c: Character): string {
  return looksText(c, { adult: intimateAllowed(world, c), wearing: true });
}

export function sceneSpeakerCard(voice: SceneVoice, tag?: string): string {
  const example = voice.example?.trim().replace(/^["“”]+|["“”]+$/g, '').trim();
  const lines = [
    tag && tag !== voice.name ? `### ${voice.name} (tag: @${tag})` : `### ${voice.name}`,
    voice.role && `Role: ${voice.role}`,
    voice.pronouns && `Pronouns: ${clipText(voice.pronouns, 40)}`,
    voice.age && `Age: ${clipText(voice.age, 40)}`,
    voice.brief && `Who they are here: ${clipText(voice.brief, voice.kind === 'cast' ? 320 : 180)}`,
    voice.backstory && `History: ${clipText(voice.backstory, 300)}`,
    voice.personality && `Personality: ${clipText(voice.personality, 300)}`,
    voice.looks && `Looks (keep consistent; mention only what the moment notices): ${clipText(voice.looks, 420)}`,
    voice.voice && `Voice: ${clipText(voice.voice, 240)}`,
    voice.want && `Wants (they work toward it themselves; it is not a question to keep putting to the player): ${clipText(voice.want, 160)}`,
    voice.emotion && `Now: ${clipText(voice.emotion, 120)}`,
    voice.condition && `Condition: ${clipText(voice.condition, 120)}`,
    voice.ties && `Ties: ${clipText(voice.ties, 720)}`,
    example && `Example line (rhythm only, do not reuse it): "${clipText(example, 160)}"`,
    voice.desires && `Deeper want: ${clipText(voice.desires, 200)}`,
    voice.anchors?.length
      ? `Holds to (whatever happens): ${voice.anchors.map((a) => clipText(a, 140)).join(' · ')}`
      : '',
    voice.memories?.length
      ? `Remembers (let it colour what they do; do not recite it):\n${voice.memories.map((m) => `- ${clipText(m, 220)}`).join('\n')}`
      : '',
    voice.secret && `Keeps hidden (only they know it; it shapes what they steer around, and comes out only when the story earns it): ${clipText(voice.secret, 240)}`,
    voice.mustNotKnow && `Must not know or say: ${clipText(voice.mustNotKnow, 240)}`,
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

function answerLine(names: string[], reacting = true): string {
  if (names.length === 0) {
    return 'Nobody is here to speak. Write the consequence in narration. No quoted dialogue.';
  }
  if (!reacting) {
    return [
      `${names.join(', ')} ${names.length === 1 ? 'carries' : 'carry'} this beat out loud, in their own voice.`,
      'Narration shows what happens around it.'
    ].join(' ');
  }
  const lead = names.length === 1
    ? `${names[0]} answers the player out loud, in their own voice.`
    : names.length === 2
      ? `${names[0]} and ${names[1]} answer the player out loud, in their own voices.`
      : `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]} answer the player out loud, in their own voices.`;
  const first = names[0];
  return [
    lead,
    `Narration shows what happens and what ${first} does, as much as the moment needs. Stop when it is the player's turn.`
  ].join(' ');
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
  rewrite?: { speakerName: string; prior: string };
  checkDirective?: string;
  worldMove?: string;
  /** Whether this turn should hold, follow, or move the story on (see momentum.ts). */
  momentum?: string;
  plan?: string;
  personLines?: string;
}): string {
  const names = (opts.answerers ?? opts.speakers).map((s) => s.name.trim()).filter(Boolean);
  const saidTo = opts.saidTo?.trim() ?? '';
  const direction = opts.mode === 'steer' && !opts.rewrite;
  const who = opts.rewrite
    ? opts.narrationOnly
      ? 'Nobody new speaks. Write narration only. No quoted dialogue.'
      : opts.rewrite.speakerName === 'the narrator'
        ? 'Rewrite this as one continuous scene. Anyone already here may speak or act when the moment needs them. Do not write the player\'s next line, and do not bring in anyone who is not here.'
        : `Stay with ${opts.rewrite.speakerName}. Do not hand the line to anyone else.`
    : opts.narrationOnly
      ? 'Nobody new speaks. Write narration only. No quoted dialogue.'
      : direction
        ? [DIRECTION_CAST, opts.personLines?.trim() ?? ''].filter(Boolean).join('\n')
        : opts.personLines?.trim() || answerLine(names, !(opts.mode === 'continue' && !opts.playerText.trim()));
  const said = !opts.narrationOnly && !direction && saidTo ? `This is said to ${saidTo}.` : '';
  const move = opts.rewrite
    ? ''
    : opts.narrationOnly && opts.playerText.trim()
    ? `${[
        'This already happened, as them, not as the player.',
        saidTo ? `It is said to ${saidTo}.` : '',
        saidTo
          ? `Describe it. Do not quote a new speaker, do not write ${saidTo}'s reply, and do not hand the line to anyone else.`
          : 'Describe it. Do not quote a new speaker and do not hand the line to anyone else.'
      ].filter(Boolean).join(' ')}\n${opts.playerText.trim()}`
    : opts.mode === 'continue' && !opts.playerText.trim()
      ? opts.worldMove?.trim() || opts.momentum?.trim() ||
        'No new player line. Continue the scene from the last beat. Do not recap. Do not wait for the player.'
      : MODE_PREFIX[opts.mode](opts.playerText);
  const rewrite = !opts.rewrite
    ? ''
    : opts.rewrite.speakerName === 'the narrator'
      ? `Rewrite the previous scene in fresh wording. Keep the same events and who spoke. Do not copy it.\nPrevious scene:\n${opts.rewrite.prior.trim()}`
      : `Rewrite only ${opts.rewrite.speakerName}'s previous line with fresh wording and the same job. Do not copy it.\nPrevious line:\n${opts.rewrite.prior.trim()}`;
  const outcome = opts.checkDirective?.trim() ?? '';
  // The move comes first and the instructions last. Ending on the player's quoted line
  // invites the model to open by saying it back.
  const reacting = !opts.rewrite && !opts.narrationOnly && !direction && names.length > 0 && !!opts.playerText.trim();
  const pace = reacting ? opts.momentum?.trim() ?? '' : '';
  // A settled check stays last: it is the one thing the reply must not overrule.
  const plan = opts.rewrite ? '' : opts.plan?.trim() ?? '';
  return [rewrite, move, said, who, plan, pace, sceneLengthHint(opts.length), outcome].filter(Boolean).join('\n\n');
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
  const rules = ai.narratorRules.filter((r) => r.trim());
  sections.push(
    [
      `You run the scene in "${ctx.world.title}", in ${ai.pov} person, ${ai.tense} tense. Each turn the player speaks or acts, presses Continue, lets time pass, or gives an author's direction; the turn instruction at the end says which.`,
      'Narration tells what happens and what the player notices, as much as the moment needs. People speak when they would.',
      BEAT_FORMAT_RULES,
      'Never write the player\'s dialogue, decisions, or inner thoughts. Do not repeat their line.',
      'Do not recap the transcript. People come and go as they naturally would.',
      'Pace the story with judgment. When the player is driving, follow them and do not hijack the moment with a twist. ' +
        'When the talk is circling, idling on small talk, or the player is just going along, move it on with something that grows out of what is already here. ' +
        'Not every reply needs an event, and no scene should sit still for long. The turn instruction says which this turn is. ' +
        'Scenes end. When the player goes somewhere, they arrive: skip the journey unless it matters and write them there. ' +
        'When a scene has played out, close it and cut to where things pick up next.',
      proseDensityLine(ai),
      pacingLine(ai),
      rules.length > 0 ? rules.map((r) => `- ${r}`).join('\n') : ''
    ].filter(Boolean).join('\n')
  );
  sections.push(stancePlaybook(storyStanceOf(ctx.world)));
  sections.push(ANTI_SLOP_PROSE);
  if (!opts.narrationOnly) sections.push(HUMAN_DIALOGUE);
  sections.push(contentSection(ai));
  if (ai.customInstructions.trim() && !isGeneratedShapeTag(ai.customInstructions.trim())) {
    sections.push(`## Author's instructions (follow verbatim)\n${ai.customInstructions.trim()}`);
  }
  // The world was missing from this prompt after the engine rewrite (0424b53), so play never saw
  // the setting or its laws. Stable between turns, so it sits in the cached prefix.
  const worldBlock = worldSection(ctx.world, tight ? 1600 : 3200);
  if (worldBlock) sections.push(worldBlock);
  sections.push(situationPremise(ctx));
  const seasonBlock = seasonBibleSection(ctx.season, tight ? 600 : SEASON_RECAP_CAP);
  if (seasonBlock) sections.push(seasonBlock);
  const prior = formatPriorEpisodesSection(ctx, {
    beatCapImmediate: tight ? 2 : 3,
    beatCapDigest: 1,
    recapDigestChars: 160,
    recapImmediateChars: tight ? 400 : 700
  });
  if (prior) sections.push(prior);
  // Everything below changes from turn to turn: moods, recalled memories, facts ranked against
  // this line, the room's ledger. It goes after the transcript, not in the system prompt, so the
  // system prompt and the transcript stay a stable prefix the provider can serve from its cache.
  const scene: string[] = [];
  const when = whenSection(ctx);
  if (when) scene.push(when);
  const worldNow = worldNowSection(ctx.world, query, tight);
  if (worldNow) scene.push(worldNow);
  const threads = threadsBlock(ctx, 'narrator', 'narrator', tight ? 4 : SCENE_THREAD_CAP, query);
  if (threads) scene.push(threads);
  const ledger = sceneLedgerSection(ctx.episode, tight ? 4 : 8);
  if (ledger) scene.push(ledger);
  const answererNames = new Set((opts.answerers ?? []).map((a) => a.name.trim().toLowerCase()));
  const ordered = [...opts.speakers].sort((a, b) => {
    const ar = answererNames.has(a.name.trim().toLowerCase()) ? 0 : 1;
    const br = answererNames.has(b.name.trim().toLowerCase()) ? 0 : 1;
    return ar - br;
  });
  const player = ctx.characters.find((c) => c.isPlayer);
  const playerName = player?.name.trim() ?? '';
  const playerKey = playerName.toLowerCase();
  const cardVoices = ordered.slice(0, FULL_SCENE_CARDS).map((voice) => {
    if (voice.looks || voice.kind !== 'cast') return voice;
    const c = ctx.characters.find((x) => x.id === voice.id);
    const looks = c ? characterLooksLine(ctx.world, c) : '';
    return looks ? { ...voice, looks } : voice;
  });
  const tags = cardTags(cardVoices);
  const cards = cardVoices.map((voice) => sceneSpeakerCard(voice, tags.get(voice.id))).filter(Boolean);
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
  const playerLooks = player ? characterLooksLine(ctx.world, player) : '';
  const playerPronouns = player?.pronouns?.trim() ?? '';
  const playerLine = [
    playerName ? `The player is ${playerName}.` : 'The player is here.',
    playerTextRule(ai.pov, playerName),
    playerPronouns
      ? `${playerName || 'The player'} uses ${playerPronouns}. Every reference and form of address matches.`
      : 'Do not give the player a gender, or gendered address like lad, lass, sir, or miss, unless the transcript already does. Keep whatever is established.',
    playerLooks ? `How ${playerName || 'the player'} looks (keep consistent): ${clipText(playerLooks, 420)}` : ''
  ].filter(Boolean).join('\n');
  const goalBlock = playerGoalBlock(player?.goals);
  const carried = activeMechanics(ctx.world) ? inventoryLine(player?.inventory) : '';
  const carriesLine = carried
    ? `${playerName || 'The player'} carries: ${carried}. They have nothing else unless the story gives it to them.`
    : '';
  // Who the player is barely changes, so it stays in the cached system prompt.
  sections.push(`## The player\n${playerLine}`);
  // Plot targets and currents change only when a chapter's currents are drafted or one resolves.
  // Last in the system prompt, so a change costs only what follows. Not beside the cue: right
  // before the reply they pulled the plot into small talk ("currents-ignored" in the NPC eval).
  const targets = plotTargetsSection(ctx.episode, ctx.season);
  if (targets) sections.push(targets);
  // The running summary covers turns that dropped out of the transcript, so it must come before
  // the transcript: after it, the writer reads old events as the latest ones. It is refiled only
  // now and then, so last in the system prompt it costs the cache little.
  const running = runningSummaryFor(ctx.episode, tight ? 700 : PRIOR_CAPS.narrator.runningCap);
  if (running) sections.push(running);
  const here = [
    '## Here',
    goalBlock,
    carriesLine,
    cards.length > 0 ? cards.join('\n\n') : 'Nobody has a speaking part on this turn.',
    alsoShown ? `Also here: ${alsoShown}.` : ''
  ].filter(Boolean).join('\n\n');
  scene.push(here);
  const facts = continuityBlock(ctx, 'narrator', 'hard', tight ? 6 : SCENE_FACT_CAP, query);
  if (facts) scene.push(facts);
  scene.push(...currentLocationBlock(ctx));

  const system = sections.join('\n\n');
  const sceneNow = `# The scene now\n\n${scene.filter(Boolean).join('\n\n')}`;
  // The cue below carries this turn's move. Leaving it in the history too sends it twice.
  const lastTurn = ctx.turns[ctx.turns.length - 1];
  const cueCarriesMove = !opts.rewrite && !!opts.playerText.trim() && lastTurn?.role === 'user';
  const cue = sceneTurnCue(opts);
  const history = historyMessages(
    cueCarriesMove ? ctx.turns.slice(0, -1) : ctx.turns,
    ctx.characters,
    ctx.episode.guests ?? [],
    ctx.episode,
    // The scene block and this turn's cue share the same budget, so the transcript shrinks for them.
    system.length + sceneNow.length + cue.length,
    {
      totalCap: opts.totalCap,
      historyTailChars: opts.historyTailChars,
      historyTailMaxTurns: opts.historyTailMaxTurns
    }
  );
  return { system, messages: mergeMessages([...history, { role: 'user', content: `${sceneNow}\n\n---\n\n${cue}` }]) };
}
