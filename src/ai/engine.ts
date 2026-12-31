import { deleteMessages } from '../chatMemory';
import { filingSettled, hasTheirNumber } from '../messaging';
import { keepPageTexts, sentByHere, textedIn, withoutSent } from '../pageTexts';
import { useSettings } from '../store/settings';
import { db, guardStorage, recordTombstones, tombstoneAndDeleteTurns, uid } from '../db';
import {
  asItWas, closingOf, filedSince, keepClosing, pickFields, rewindStory, saveCheckpoint, SCENE_FIELDS, storyBefore, type TurnCheckpoint
} from '../checkpoints';
import { planLeft, stanceFromFeel, withNewPeople, withPerson, YOU, type WorldCreation } from '../castDraft';
import { LISTED_THREAD_CAP, threadPassChanges } from '../threadPass';
import { beginAppWrite, endAppWrite } from '../security/writeGate';
import { evaluateCalendarEvents } from '../calendarEvents';
import { logAppError } from '../errors';
import { GAP_DAYS, GAP_LABELS } from '../ui/theme';
import type {
  Character, CharacterState, ComposeMode,   Episode, EpisodeGuest, EpisodeWrap, Location,
  CarriedBeat, OpenThread, PlayerGoal, Relationship, ScoreMark, Season,
  OffscreenBeat, StoryStance, TextMessage, Turn, TurnBeat, TurnLength, TurnRole, WalkOn, World
} from '../types';
import { isPlayerAgencyMode, worldCalendarEventPrefs } from '../types';
import { normalizeRelationships, suggestInverseKind } from '../relationships';
import {
  applyTrackedShifts, authoredMarks, bondCue, bondScore, FALLBACK_BOND_MARKS, FALLBACK_GOAL_MARKS,
  goalsToKeep, marksToKeep, meaningWords, PLAYER_GOAL_CAP,
  shouldDraftBondMeanings, shouldDraftGoalMeanings, worldBondPace, BOND_RUBRIC
} from '../bonds';
import {
  buildNextSeasonPlotTargets, calendarPatch, emptyCharacter, emptyLocation,
  formatStoryDate, formatStoryDateLong, monthNamed, partsForDay, pendingPlotTargets,
  povPersonLabel, startDatePatch, startIsPicked, storyMoment, storyStanceOf, worldCalendar, BIBLE_MIN_CHARS, nextEpisode
} from '../worldOps';
import {
  applyCurrentMoves, cleanCurrents, currentsLiveList, currentsLiveRules, currentsOn, currentsPrompt,
  currentsSystem, isCurrent, liveCurrents, stanceGuide, timeOfYearLine, withCurrents
} from './currents';
import { AIError, streamChat, isPromptPackRetryError, type ChatMessage } from './client';
import { contextWindowFor, imageModelFor, proseModelFor, utilityModelFor } from './models';
import { ARCHIVIST_TOOL, KEEPER_TOOL, utilityCall, withNewFaces, withRequired, type ToolSpec } from './utilityCall';
import { BIBLE_SECTIONS, bibleFor, bibleNotes, composeBible, isSectionedBible, missingSections, optionalSections, parseBible, worldWithLore, type BibleSectionKey } from './worldBible';
import { characterTexts, placeTexts, seasonTexts, stampAiWrite, stampDrafted, withCharacterMarks, withPlaceMarks, worldTexts } from '../provenance';
import { auditWorld, repairPatches, reviewWorld } from './worldCheck';
import { clip } from '../words';
import { suggestWorldLook } from './worldLook';
import { promptCharBudget } from './contextBudget';
import { proseCompletionTokens } from './modelProfile';
import { applyDeliveryTone, deliveryPhrase, parseDeliveryTone } from './deliveryTone';
import { characterSheetShape, SHEET_RULE } from './characterSheet';
import { creationBrief } from './creationBrief';
import { authorWords, stockNamed } from './names';
import { stancePlaybook } from './storyStance';
import { narrationNeedsContinue, normalizePlayText, normalizeSpeakText } from './dialogueFormat';
import { clearMustNotKnowClause, redactWallLeak, speakLeaksMustNotKnow } from './knowledgeWall';
import { findPerson, givenName, isOneOf, isTitle, namesIn } from './nameMatch';
import {
  activeGuests,
  buildSceneReply,
  sceneReplyTokens,
  type PageAsked,
  type PromptContext,
  type SceneVoice,
  resolveSpeakerName,
  sceneDateContextLine,
  historyTailFor,
  LEAD_WHILE_TURNS, pageBefore,
  compressOmittedTurns,
  turnsSinceCharMark,
  episodeContextPressure,
  episodeHistoryChars, summaryFoldPlan,
  omittedTurnsForNarratorTail,
  HISTORY_CHAR_BUDGET,
  characterLooksLine,
  type PromptBuildOpts
} from './prompts';
import { normalizeLiveMemory } from './liveShape';
import { rowList, textList } from './modelShape';
import {
  calledByName,
  selectAnswerers,
  speakerCandidates,
} from './roomDynamics';
import { scrubBeats, scrubMeta } from './metaLeak';
import { asksIn } from './echo';
import { endedAsking, pressesPlayer, settledAsks, trimAsking } from './askedAlready';
import { AUTHOR_PLAN_TOKENS, splitAuthorReply, type TurnSize } from './authorPlan';
import { withDirection } from './directions';
import { addAltPatch, switchAltPatch } from '../turnAlts';
import { cleanSuggestions, dueEventsLine, leftCue, skipCue, timePassCue, walkCue } from '../worldMove';
import { clockField, episodeSceneDay, storyMovesOn, storyNow } from '../storyClock';
import { rowChange, undoDiff, whatChanged, withoutChats, type StoryDiff } from '../storyDiff';
import { comeBack, leaveScene, outOfStory, withoutThem, writeOut } from '../leaving';
import { forgetUntold } from '../storyNotes';
import { backToLastLine, daysWentBy, settleInvites, storyPasses } from '../storyTime';
import { isDeparted, parseCharacterImportance } from './characterWeight';
import { escapeRe } from './escapeRe';
import { sawAll, thereThroughout } from './whoKnows';
import { arrivedSpeakers, characterFitsPlace, driftedOff, maybeOnlyAVoice, namedElsewhere, namedNewcomer, openingFittingIds, stageSceneCast, whoMoved } from './sceneFit';
import {
  applyPlaceDraft,
  placeAuthorText,
  placeFillGuidance,
  residentLocationSeeds,
  resolveResidents,
  type PlaceCastPerson,
  type PlaceDraftModel,
  type PlaceDraftSheet
} from './placeDraft';
import type { SceneSpeaker } from './sceneReply';
import { withFamilyNames } from './family';
import { sameTelling } from './stillTold';
import { beatsToProse, beatsToTagged, joinContinuation, newcomerName, parseBeats, scenePiecesOf, validBeats } from './beatProtocol';
import {
  activeMechanics, checkDirective, needsReferee
} from '../mechanics';
import { checkFromRuling, ruleMove } from './checks';
import { adultLooksShape, hasLooks, mergeLooks } from '../looks';
import {
  announceSceneMove, ensurePlacesMigrated, resolveScenePlace, setScenePlace, wouldCreateLoop
} from '../places';
import { looseName } from '../placeNames';
import { otherNames } from '../placeNames';
import { placeMeant, placeOutline, planSceneMove, samePlace } from '../samePlace';
import { freshNote, freshWalk, undoWalkAfter } from '../travel';
import { planForOutline } from '../storyline';
import { ownTitle, soFarLines, toldChapters } from '../storySoFar';
import { changeLore, loreAfterChapter, loreBrief, type LoreFiling } from '../lore';
import { keepsThings, saveThings, thingsBrief, thingsElsewhere, thingsLine } from '../things';
import { draftBackground } from './background';
import { draftLore } from './lore';
import { draftPlaces } from './morePlaces';
import { reviewPlan, withPlan } from './storyline';
import { draftThings } from './things';
import { asGuest, changeWalkOns, describedGuests, notInChapter, walkOnsAfterChapter, walkOnTag, youngWalkOn, type WalkOnFiling } from '../walkOns';
import { intimateAllowed } from './portrait';
import { sceneNamesMinor } from './ageRead';
import {
  NPC_MEMORY_PER_PASS, addMemories, fadeForNewSeason, forgetFiledSince, recallMemories, memoryCardLine, type MemoryDraft
} from '../npcMemory';
import {
  OFFSCREEN_SYSTEM, cleanOffscreen, gapPhrase, namesPhrase, offscreenLifeOn, offscreenLines, offscreenPrompt, pickOffscreenCast
} from './offscreenLife';
import {
  knowledgeFactLine,
  LIVE_CANON_FACT_CAP,
  LIVE_CANON_THREAD_CAP,
  liveCanonHasWork,
  novelLines,
  normalizeLiveCanonExtract,
  type LiveCanonExtract,
  selectStaleFactTexts
} from './liveCanon';
import {
  matchLocationForPatch,
  mergeLocationPatch,
  normalizePlacePatch,
  type PlacePatch
} from './worldMemory';

export { imageModelFor, proseModelFor, utilityModelFor };

// ---------- Prose generation ----------


function isAbortError(e: unknown): boolean {
  return e instanceof WriteAbortedError || (e as Error)?.name === 'AbortError';
}


function proseCharBudget(model: string, maxTokens: number): number {
  return promptCharBudget(model, maxTokens, { windowTokens: contextWindowFor() });
}

const OVERFLOW_NOTICE = 'Prompt was too large for this model — sent a tighter pack and a shorter recent transcript.';

/** Retry once with a tight lore pack and a short transcript tail. */
async function withOverflowRetry<T>(
  run: (pack: PromptBuildOpts) => Promise<T>,
  onNotice?: (message: string) => void
): Promise<T> {
  try {
    return await run({ pack: 'normal' });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    if (!isPromptPackRetryError(e)) throw e;
    onNotice?.(OVERFLOW_NOTICE);
    return run({ pack: 'tight' });
  }
}

/** `until`: only the lines before this one. */
async function loadContext(world: World, season: Season, episode: Episode, until?: Turn) {
  await ensurePlacesMigrated(world.id).catch(() => undefined);
  const yesterday = storyNow(episode, worldCalendar(world)).day - 1;
  const [characters, locations, continuity, threads, lines, seasonEpisodes, calendarEvents, seasons, stored, texts] = await Promise.all([
    db.characters.where('worldId').equals(world.id).toArray().then(withFamilyNames),
    db.locations.where('worldId').equals(world.id).toArray(),
    db.continuity.where('seasonId').equals(season.id).toArray(),
    db.threads.where('seasonId').equals(season.id).filter((t) => t.status === 'open').toArray(),
    db.turns.where('episodeId').equals(episode.id).sortBy('createdAt'),
    db.episodes.where('seasonId').equals(season.id).sortBy('number'),
    db.calendarEvents.where('seasonId').equals(season.id).toArray(),
    db.seasons.where('worldId').equals(world.id).toArray(),
    db.worlds.get(world.id),
    useSettings.getState().messagesBeta
      ? db.messages.where('worldId').equals(world.id).filter((m) => (m.storyDay ?? 0) >= yesterday && !(until && m.createdAt > until.createdAt)).sortBy('createdAt')
      : []
  ]);
  const turns = until ? lines.filter((t) => t.createdAt < until.createdAt) : lines;
  const priorEpisodes = toldChapters(seasonEpisodes).filter((e) => e.number < episode.number);
  const priorEpisode = priorEpisodes.at(-1) ?? null;
  const lead = priorEpisode && turns.length < LEAD_WHILE_TURNS
    ? pageBefore(await db.turns.where('episodeId').equals(priorEpisode.id).sortBy('createdAt'))
    : [];
  const sentBy = sentByHere(stored ?? world);
  return {
    world, season, episode, characters, locations, continuity, threads, turns, lead,
    ...(sentBy ? { sentBy } : {}),
    calendarEvents, priorEpisode, priorEpisodes, seasons,
    /** Read fresh: a chapter that just closed may have added to them. */
    walkOns: (stored ?? world).walkOns ?? [],
    out: outOfStory(stored ?? world, episode.id, characters),
    texts
  };
}

/** The story as it stood when a page was about to be written, to write that page again. Nothing stored is changed. */
async function contextBefore(world: World, season: Season, episode: Episode, page: Turn) {
  const now = await loadContext(world, season, episode, page);
  const then = await storyBefore(episode.id, page);
  const ctx = then ? withoutThem(asItWas(now, then), now.out, now.characters) : {
    // Older than any checkpoint: what has been filed since is left out, and who was there is on the line.
    ...now,
    episode: { ...now.episode, ...NO_DIGESTS, castIds: page.seenBy ?? now.episode.castIds },
    characters: now.characters.map((c) => ({ ...c, memories: c.memories?.filter((m) => m.createdAt < page.createdAt) })),
    continuity: now.continuity.filter((f) => !filedSince(f, page.createdAt)),
    threads: now.threads.filter((t) => !filedSince(t, page.createdAt))
  };
  const at = ctx.turns.at(-1)?.at;
  return then?.time || !at ? ctx : { ...ctx, episode: { ...ctx.episode, storyDayEnd: at.day, clock: at.clock } };
}

export interface StreamMeta {
  role: TurnRole;
  characterId?: string;
  guestId?: string;
  /** Exact beats of the streaming scene reply, when the model used beat tags. */
  beats?: TurnBeat[];
}

export interface WriteOptions {
  world: World;
  season: Season;
  episode: Episode;
  mode: ComposeMode;
  input: string;
  length: TurnLength;
  signal?: AbortSignal;
  /** The action is taken as this cast member. Omitted means the player. */
  asCharacterId?: string;
  /** This line is said to this cast member. The player id means an NPC is speaking to them. */
  toCharacterId?: string;
  /** This line is said to this walk-on. */
  toGuestId?: string;
  /** The speaker is an NPC and the line is said to the player, even with no player card. */
  toPlayer?: boolean;
  /** "Let time pass": someone here acts on their own goal. Mode should be continue with no input. */
  worldMove?: boolean;
  /** Partial text of the beat currently streaming. */
  onDelta: (partial: string, meta: StreamMeta) => void;
  /** High-level stage labels for the UI spinner (planning / narrating / Name speaking). */
  onProgress?: (label: string) => void;
  /** Soft recoverable notices (e.g. director fallback) — not hard errors. */
  onNotice?: (message: string) => void;
  /** The author's private plan for this turn, and how much it says the turn changes. Never shown in the story. */
  onPlan?: (plan: { text: string; size?: TurnSize }) => void;
  /** Set when the screen already holds the story-write lock. */
  writeToken?: symbol;
  /**
   * The user line is already in the chapter (Rewrite from here).
   * Do not file a second copy. The input is still the move.
   */
  keepExistingUserTurn?: boolean;
  /** How the player wants this page to go, in their words. */
  wish?: string;
  /** Write a page that is already there again (see rewritePage). */
  again?: PageAgain;
}

/** A page to write again. It stays until the new version is there, and is kept beside it after. */
export interface PageAgain {
  turn: Turn;
  /** Everything after it in its chapter goes too, once the new version is there. */
  dropLater?: boolean;
  /** The line it answers says something else now, so the old version is nothing to go by. */
  newLine?: boolean;
}

/** You and Write-as lines can redo the reply that follows them. Narrator and NPC lines use Rewrite this passage. */
export function canRewriteFromHere(turn: { role: string }): boolean {
  return turn.role === 'user';
}

/** Whether this write should append a new user turn. Continue and a rewrite from an existing line do not. */
export function shouldFileUserTurn(opts: {
  mode: ComposeMode;
  input: string;
  keepExistingUserTurn?: boolean;
}): boolean {
  return !opts.keepExistingUserTurn && opts.mode !== 'continue' && opts.input.trim().length > 0;
}

const UTILITY_TIMEOUT_MS = 60_000;
/** World building: one call drafts a whole sheet. Slow models need the room. */
const CREATE_TIMEOUT_MS = 120_000;

/** How one world-building call runs: cancel signal, time limit, and the lean bulk shape. */
export interface CreateCall {
  signal?: AbortSignal;
  timeoutMs?: number;
  /** The rest of the world being built: the draft must fit it and may name what it names. */
  context?: string;
  /** Redraft: what the author asks of the new draft ("darker", "make her older"). */
  note?: string;
  /**
   * The opening as typed, for a caller whose season row may lag behind the screen. Left out,
   * a character draft reads it from the world's season.
   */
  opening?: string;
}

/** The author's note for a redraft, as the closing line of a drafting prompt. */
export function draftNoteLine(note?: string): string {
  const n = (note ?? '').trim().slice(0, 400);
  return n
    ? `\n\nThe author asks for this new draft: "${n}". Follow it wherever it does not contradict text already written.`
    : '';
}

/** A shared pool: at most `n` jobs in flight across every caller; the rest queue in order. */
export function createLimiter(n: number): <R>(job: () => Promise<R>) => Promise<R> {
  let active = 0;
  const queue: Array<() => void> = [];
  const release = () => {
    active -= 1;
    queue.shift()?.();
  };
  return <R>(job: () => Promise<R>) => new Promise<R>((resolve, reject) => {
    const start = () => {
      active += 1;
      job().then(resolve, reject).finally(release);
    };
    if (active < Math.max(1, n)) start();
    else queue.push(start);
  });
}

/** Run tasks with at most `n` in flight. Results keep input order; the first failure stops new starts. */
export async function runLimited<T, R>(items: T[], n: number, task: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  let failed: unknown = null;
  const worker = async () => {
    while (failed === null && next < items.length) {
      const i = next++;
      try {
        out[i] = await task(items[i], i);
      } catch (e) {
        if (failed === null) failed = e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, worker));
  if (failed !== null) throw failed;
  return out;
}

/** Race a utility call against a timeout; merges with an optional outer AbortSignal. */
function withTimeoutSignal(outer: AbortSignal | undefined, ms: number): { signal: AbortSignal; cancel: () => void } {
  const ctrl = new AbortController();
  const onOuter = () => ctrl.abort();
  outer?.addEventListener('abort', onOuter);
  const timer = setTimeout(() => ctrl.abort(), ms);
  return {
    signal: ctrl.signal,
    cancel: () => {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onOuter);
    }
  };
}

/** The rewrite still said the secret. The partial stream must not be saved. */
export class KnowledgeWallError extends AIError {
  constructor() {
    super('That line still says something they must not know. Try the beat again.');
    this.name = 'KnowledgeWallError';
  }
}

/**
 * A dropped connection or an abort may keep a prefix that does not leak.
 * A knowledge-wall failure never does, even when an earlier prefix was clean.
 */
export function partialReplyAfterError(opts: {
  error: unknown;
  safeText: string;
  stillLeaks: (text: string) => boolean;
}): string | null {
  if (opts.error instanceof KnowledgeWallError) return null;
  const keep = opts.safeText.trim();
  if (!keep || opts.stillLeaks(keep)) return null;
  return keep;
}

/** Thrown when the user aborts mid-write; completed beats are already persisted. */
export class WriteAbortedError extends Error {
  readonly name = 'AbortError';
  constructor(public beatsCompleted: number) {
    super('Aborted');
  }
}

function throwIfAborted(signal: AbortSignal | undefined, beatsCompleted: number): void {
  if (signal?.aborted) throw new WriteAbortedError(beatsCompleted);
}

/**
 * Post-turn summary and live memory. The reply has already returned.
 * The next line does not wait on this. Closing the chapter does.
 */
let postTurnTail: Promise<void> = Promise.resolve();

/**
 * Memory work after a reply, one task at a time in the order queued: two quick replies must
 * not run their passes together (both would file the same memories and shifts, and the
 * slower one would move the chapter's marks backwards). A failure resolves; it never fails
 * the next reply.
 */
export function enqueuePostTurn(task: () => Promise<void>): void {
  beginAppWrite();
  const run = () => task()
    .catch((e: unknown) => {
      if ((e as Error).name === 'AbortError' || e instanceof WriteAbortedError) return;
      logAppError(e, 'post turn');
    })
    .finally(endAppWrite);
  postTurnTail = postTurnTail.then(run, run);
}

export function waitForPostTurn(): Promise<void> {
  return postTurnTail;
}

/** Longest a reply waits for the last reply's memory passes before it reads the chapter. */
export const POST_TURN_WAIT_MS = 10_000;

/**
 * The last reply's passes, given at most `ms` to finish. A reply written before they land reads
 * last turn's moods, room, and place. A pass that hangs must not hold the story up for long.
 */
export async function settlePostTurn(ms = POST_TURN_WAIT_MS): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    postTurnTail,
    new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); })
  ]);
  if (timer) clearTimeout(timer);
}

/** One reply or rewrite at a time. Taken synchronously, before any await. */
let storyWrite: symbol | null = null;

export function tryBeginStoryWrite(): symbol | null {
  if (storyWrite) return null;
  storyWrite = Symbol('story-write');
  return storyWrite;
}

export function endStoryWrite(token: symbol | null): void {
  if (token && storyWrite === token) storyWrite = null;
}

export function writeTurn(opts: WriteOptions): Promise<string> {
  if (storyWrite && storyWrite !== opts.writeToken) {
    return Promise.reject(new AIError('A reply is already being written.'));
  }
  const takenHere = !storyWrite;
  const token = storyWrite ?? Symbol('story-write');
  if (takenHere) storyWrite = token;
  beginAppWrite();
  return writeTurnInner(opts).finally(() => {
    if (takenHere && storyWrite === token) storyWrite = null;
    endAppWrite();
  });
}

/** Most cards of people who are elsewhere, before they crowd out who is here. */
const ELSEWHERE_CARDS = 3;

type Room = { characters: Character[]; episode: Episode; walkOns?: WalkOn[] };
/** Who a line can mean: the cast still in the story, this chapter's walk-ons, and the world's other background people. */
const everyoneMeant = (ctx: Room): Array<Character | EpisodeGuest> => [
  ...ctx.characters.filter((c) => !c.isPlayer && !isDeparted(c)),
  ...(ctx.episode.guests ?? []),
  ...notInChapter(ctx.walkOns, ctx.episode, ctx.characters)
];
const hereIds = (ctx: Room) => [...ctx.episode.castIds, ...activeGuests(ctx.episode).map((g) => g.id)];
const notHere = (ctx: Room) => everyoneMeant(ctx).filter((p) => !hereIds(ctx).includes(p.id));
/** Whether a page has words from somebody: said there, over the phone, or sent. */
const heardIn = (turn: Turn | undefined, id: string) => !!turn?.beats?.some((b) => b.speakerId === id);

const hereNow = (names: string[]) => `${names.join(' and ')} ${names.length > 1 ? 'are' : 'is'} here now.`;

function liveCardNote(value: string | undefined): string | undefined {
  const text = (value ?? '').trim();
  if (!text) return undefined;
  if (STATE_CLEAR_WORDS.has(text.toLowerCase().replace(/[.!]$/, ''))) return undefined;
  return text;
}

/**
 * Everyone this person is tied to, named for the prompt. A link either of them filed counts:
 * Lana → Chad "lover" is something Chad knows too. The player and people here come first;
 * people elsewhere are marked so, since you know your partner even when they are out.
 */
export function tiesFor(c: Character, room: Character[], cast: Character[] = room): string | undefined {
  const here = new Set(room.map((p) => p.id));
  const people = new Map<string, Character>();
  for (const p of [...cast, ...room]) if (p.id !== c.id && p.name.trim()) people.set(p.id, p);
  const ties: { to: Character; kind: string; note: string; cue?: string }[] = [];
  for (const rel of c.relationships ?? []) {
    const to = people.get(rel.targetId);
    if (!to) continue;
    ties.push({ to, kind: rel.kind?.trim() ?? '', note: rel.note?.trim() ?? '', cue: to.isPlayer ? bondCue(rel) : undefined });
  }
  const linked = new Set(ties.map((t) => t.to.id));
  for (const from of people.values()) {
    if (linked.has(from.id)) continue;
    const rel = from.relationships?.find((r) => r.targetId === c.id);
    if (!rel) continue;
    const kind = rel.kind?.trim() ? suggestInverseKind(rel.kind) : '';
    ties.push({ to: from, kind, note: rel.note?.trim() ?? '' });
  }
  const rank = (to: Character) => (to.isPlayer ? 0 : here.has(to.id) ? 1 : 2);
  const bits: string[] = [];
  for (const { to, kind, note, cue } of ties.sort((a, b) => rank(a.to) - rank(b.to))) {
    if (!kind && !note && !cue) continue;
    const name = to.name.trim();
    const label = here.has(to.id) ? name : `${name} (not here)`;
    const shownNote = note ? (cue ? note.slice(0, 80) : note) : '';
    const base = shownNote
      ? `${label}, ${kind || 'linked'}: ${shownNote}`
      : kind
        ? `${label}, ${kind}`
        : '';
    bits.push(cue ? `${base ? `${base}. ` : ''}Toward ${name}: ${cue}` : base);
    if (bits.length >= 6) break;
  }
  return bits.length > 0 ? bits.join('; ') : undefined;
}

/** The player is in the room for bond lines even though they are not a speaker. */
function withPlayer(speakers: Character[], everyone: Character[]): Character[] {
  const ids = new Set(speakers.map((person) => person.id));
  const room = everyone.filter((person) => ids.has(person.id));
  const player = everyone.find((person) => person.isPlayer);
  if (player && !ids.has(player.id)) room.push(player);
  return room;
}

/** The line a card offers for rhythm. A question there teaches the person to ask, so a statement comes first. */
export function exampleLineFor(lines: string[] | undefined): string | undefined {
  const said = (lines ?? []).map((line) => line.trim()).filter(Boolean);
  return said.find((line) => asksIn(`"${line.replace(/^["“”]+|["“”]+$/g, '')}"`).length === 0) ?? said[0];
}

/**
 * People this chapter's pages have not shown yet. A habit on the card at every reply gets written
 * into every reply, so it is there for their first appearance and then left alone.
 */
export function notYetSeen(people: Character[], turns: Turn[], episodeId: string, lead: Turn[] = []): Set<string> {
  const shown = [...lead, ...turns.filter((t) => t.episodeId === episodeId)];
  const pages = ` ${shown.filter((t) => t.role !== 'user').map((t) => t.text).join(' ').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  const spoke = new Set(shown.map((t) => t.characterId));
  return new Set(people.filter((c) => {
    const first = givenName(c.name).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    return !spoke.has(c.id) && !(first && pages.includes(` ${first} `));
  }).map((c) => c.id));
}

/** A condition that is none: "well" on every card says nothing. */
const NOTHING_WRONG = /^\s*(?:well|fine|ok|okay|healthy|normal|good|unhurt|uninjured)\W*$/i;

export function sceneVoiceFromCharacter(
  c: Character, room: Character[], recallQuery = '', cast: Character[] = room, opts: { habit?: boolean } = {}
): SceneVoice {
  const emotion = liveCardNote(c.state?.emotion);
  const condition = NOTHING_WRONG.test(c.state?.condition ?? '') ? undefined : liveCardNote(c.state?.condition);
  const ties = tiesFor(c, room, cast);
  const age = c.age?.trim();
  const backstory = c.backstory?.trim();
  const memories = recallMemories(c.memories, recallQuery).map(memoryCardLine);
  const personality = [
    c.traits?.trim(),
    c.flaws?.trim() && `Flaws: ${c.flaws.trim()}`,
    c.fears?.trim() && `Fears: ${c.fears.trim()}`,
    opts.habit && c.mannerisms?.trim() && `Habit: ${c.mannerisms.trim()}`
  ].filter(Boolean).join('. ');
  const brief = c.summary?.trim();
  const notes = c.customInstructions?.trim();
  const anchors = (c.anchors ?? []).map((line) => line.trim()).filter(Boolean).slice(0, 4);
  return {
    id: c.id,
    name: c.name,
    kind: 'cast',
    role: c.role,
    ...(c.pronouns?.trim() ? { pronouns: c.pronouns.trim() } : {}),
    ...(age ? { age } : {}),
    ...(brief ? { brief } : {}),
    ...(backstory ? { backstory } : {}),
    ...(personality ? { personality } : {}),
    ...(notes ? { notes } : {}),
    voice: c.speechStyle,
    want: liveCardNote(c.state?.goal),
    ...(emotion ? { emotion } : {}),
    ...(condition ? { condition } : {}),
    ...(ties ? { ties } : {}),
    example: exampleLineFor(c.exampleLines),
    mustNotKnow: c.mustNotKnow,
    ...(anchors.length > 0 ? { anchors } : {}),
    ...(c.desires?.trim() ? { desires: c.desires.trim() } : {}),
    ...(c.lifeNow?.trim() ? { lifeNow: c.lifeNow.trim() } : {}),
    ...(c.secrets?.trim() ? { secret: c.secrets.trim() } : {}),
    ...(memories.length > 0 ? { memories } : {})
  };
}

/** A walk-on's card: who they are, how they talk, and what has happened between them and the player. */
function walkOnVoice(g: EpisodeGuest): SceneVoice {
  return {
    id: g.id, name: g.name.trim(), kind: 'guest', brief: g.brief, voice: g.voice,
    ...(g.role?.trim() ? { role: g.role.trim() } : {}),
    ...(g.age?.trim() ? { age: g.age.trim() } : {}),
    ...(g.past?.length ? { memories: g.past } : {})
  };
}

/** Someone who is elsewhere: what anybody who knows them could tell. Moods, news and secrets stay theirs. `sent`: they may write. */
function voiceFromElsewhere(p: Character | EpisodeGuest, room: Character[], cast: Character[], sent = false): SceneVoice {
  if ('brief' in p) return walkOnVoice(p);
  const writes = sent ? p.textVoice?.trim() : '';
  const { id, name, kind, role, pronouns, age, brief, personality, voice, ties, example, mustNotKnow } = sceneVoiceFromCharacter(p, room, '', cast);
  return { id, name, kind, role, pronouns, age, brief, personality, looks: characterLooksLine(p), voice, ...(writes ? { writes } : {}), ties, example, mustNotKnow };
}

/** Everyone physically here, so a named line can be credited even if they were not the planned voice. */
function roomSceneSpeakers(characters: Character[], guests: EpisodeGuest[]): SceneSpeaker[] {
  return [
    ...characters.flatMap((c) => {
      const name = c.name.trim();
      if (!name || c.isPlayer) return [];
      const aliases = (c.aliases ?? []).map((alias) => alias.trim()).filter(Boolean);
      return [{
        id: c.id,
        name,
        kind: 'cast' as const,
        ...(aliases.length > 0 ? { aliases } : {}),
        ...(c.role?.trim() ? { role: c.role } : {})
      }];
    }),
    ...guests.flatMap((g) => {
      const name = g.name.trim();
      if (!name) return [];
      return [{ id: g.id, name, kind: 'guest' as const, ...(g.role?.trim() ? { role: g.role } : {}) }];
    })
  ];
}

/** People already here, answerers first, so their cards lead the prompt. */
function orderedRoomVoices(
  characters: Character[],
  guests: EpisodeGuest[],
  firstIds: string[],
  tieWith: Character[] = characters,
  recallQuery = '',
  cast: Character[] = tieWith,
  unseen: Set<string> = new Set()
): SceneVoice[] {
  const voices: SceneVoice[] = [
    ...characters.flatMap((c) => (c.name.trim() && !c.isPlayer ? [sceneVoiceFromCharacter(c, tieWith, recallQuery, cast, { habit: unseen.has(c.id) })] : [])),
    ...guests.filter((g) => g.name.trim()).map(walkOnVoice)
  ];
  const rank = new Map(firstIds.map((id, index) => [id, index]));
  return voices.sort((a, b) => (rank.get(a.id) ?? firstIds.length) - (rank.get(b.id) ?? firstIds.length));
}

function sceneWallLeak(
  text: string,
  speakers: SceneSpeaker[],
  characters: Character[],
  beats?: TurnBeat[]
): { name: string; wall: string } | null {
  for (const piece of scenePiecesOf({ text, beats }, speakers)) {
    if (piece.role !== 'character' || piece.kind !== 'cast' || !piece.speakerId) continue;
    const character = characters.find((c) => c.id === piece.speakerId);
    const wall = character?.mustNotKnow?.trim() ?? '';
    if (character && wall && speakLeaksMustNotKnow(piece.text, wall)) {
      return { name: character.name, wall };
    }
  }
  return null;
}

/**
 * The scene with each speaker's leaking sentences taken out, the one wall policy for a
 * write and a re-roll: the turn survives, the secret does not. Narration is left alone (the
 * reader may know what a character does not). Empty text when nothing safe is left.
 */
function redactSceneWallLeaks(
  text: string,
  speakers: SceneSpeaker[],
  characters: Character[],
  beats?: TurnBeat[]
): { text: string; beats?: TurnBeat[] } {
  const wallOf = (id?: string) => characters.find((c) => c.id === id)?.mustNotKnow?.trim() ?? '';
  const exact = beats && validBeats({ text, beats });
  if (exact) {
    const next = exact
      .map((beat) => {
        const wall = beat.role === 'character' && beat.kind === 'cast' ? wallOf(beat.speakerId) : '';
        return wall ? { ...beat, text: redactWallLeak(beat.text, wall) } : beat;
      })
      .filter((beat) => beat.text.trim());
    const prose = beatsToProse(next);
    return sceneWallLeak(prose, speakers, characters, next) ? { text: '' } : { text: prose, beats: next };
  }
  let out = text;
  for (const piece of scenePiecesOf({ text }, speakers)) {
    if (piece.role !== 'character' || piece.kind !== 'cast') continue;
    const wall = wallOf(piece.speakerId);
    if (!wall) continue;
    const kept = redactWallLeak(piece.text, wall);
    const at = out.indexOf(piece.text);
    if (kept === piece.text || at < 0) continue;
    out = out.slice(0, at) + kept + out.slice(at + piece.text.length);
  }
  out = out.replace(/\n{3,}/g, '\n\n').trim();
  return sceneWallLeak(out, speakers, characters) ? { text: '' } : { text: out };
}

/**
 * Who this line is aimed at. An NPC speaking to the player stays narration.
 * A player speaking to someone here pins that person as the answerer.
 */
function resolveLineAddress(
  opts: WriteOptions,
  characters: Character[],
  inScene: Character[],
  guests: EpisodeGuest[]
): { toCharacterId?: string; toGuestId?: string; saidTo: string; preferId?: string } {
  const player = characters.find((c) => c.isPlayer);
  if (opts.asCharacterId) {
    const aimedAtPlayer = opts.toPlayer === true || (!!player && opts.toCharacterId === player.id);
    if (!aimedAtPlayer) return { saidTo: '' };
    return {
      saidTo: player?.name.trim() || 'the player',
      ...(player ? { toCharacterId: player.id } : {})
    };
  }
  const castId = opts.toCharacterId;
  const cast = castId ? inScene.find((c) => c.id === castId) : undefined;
  if (cast?.name.trim()) {
    return { toCharacterId: cast.id, saidTo: cast.name.trim(), preferId: cast.id };
  }
  const guestId = opts.toGuestId;
  const guest = guestId ? guests.find((g) => g.id === guestId) : undefined;
  if (guest?.name.trim()) {
    return { toGuestId: guest.id, saidTo: guest.name.trim(), preferId: guest.id };
  }
  return { saidTo: '' };
}

/**
 * One reply: stage the room, then one prose call writes the scene.
 * That text is stored as one turn. Faces are read from the prose later.
 */
async function writeTurnInner(opts: WriteOptions): Promise<string> {
  // Every turn this write files is created after this moment (see checkpoints.ts).
  const writeStartedAt = Date.now();
  throwIfAborted(opts.signal, 0);
  const { provider, model } = proseModelFor(opts.world);
  const { again } = opts;
  await settlePostTurn();
  // A plan made by text just before the phone closed belongs in this reply.
  await filingSettled(opts.world.id);
  // A chapter turning over is waited for in full: the reply belongs to the chapter that opens.
  if (turnoverInFlight) {
    opts.onProgress?.('Turning the page…');
    await turnoverInFlight;
  }
  throwIfAborted(opts.signal, 0);
  const stored = await db.episodes.get(opts.episode.id);
  if (stored?.status === 'ended' && !again) {
    const open = (await db.episodes.where('seasonId').equals(opts.season.id).toArray()).find((e) => e.status === 'active');
    if (open) opts = { ...opts, episode: open };
  }
  // The last reply's passes may have moved people or the place: read the chapter as it stands.
  const episodeNow = (await db.episodes.get(opts.episode.id)) ?? opts.episode;
  // The story goes on from a time set by hand: a plan it moved past is settled before anyone speaks.
  if (episodeNow.timeMoved && !again) await settleInvites(opts.world.id);
  const ctx = again ? await contextBefore(opts.world, opts.season, episodeNow, again.turn) : await loadContext(opts.world, opts.season, episodeNow);
  /** When this turn begins. The pass after it says how far it went. */
  const at = storyNow(ctx.episode, worldCalendar(opts.world));
  const inScene = ctx.characters.filter((c) => ctx.episode.castIds.includes(c.id) && !c.isPlayer);
  let beatsCompleted = 0;
  let userTurnId: string | null = null;
  const filedText = new Map<string, string>();
  /** Who was there before this reply, for the checkpoint. */
  const sceneSnapshot = {
    castIds: [...ctx.episode.castIds],
    guests: [...(ctx.episode.guests ?? [])] as EpisodeGuest[],
    /** undefined means field was omitted (all guests active) */
    activeGuestIds: ctx.episode.activeGuestIds
      ? [...ctx.episode.activeGuestIds]
      : undefined as string[] | undefined
  };

  /** No reply beat landed, so the player line must not stay in the chapter. */
  const dropUnansweredPlayer = async () => {
    if (!userTurnId || beatsCompleted > 0) return;
    const id = userTurnId;
    const doomed = ctx.turns.find((t) => t.id === id);
    userTurnId = null;
    filedText.delete(id);
    ctx.turns = ctx.turns.filter((t) => t.id !== id);
    if (!doomed) {
      await db.turns.delete(id).catch(() => undefined);
      return;
    }
    await tombstoneAndDeleteTurns([doomed]).catch(() => undefined);
  };

  if (shouldFileUserTurn(opts)) {
    const { tone, body } = parseDeliveryTone(opts.input.trim());
    // Say is speech; Do or say may be either, so it keeps the player's own marks.
    const normalized = opts.mode === 'speak'
      ? normalizeSpeakText(body)
      : opts.mode === 'play' ? normalizePlayText(body) : body;
    const userText = isPlayerAgencyMode(opts.mode)
      ? applyDeliveryTone(normalized, tone)
      : opts.input.trim();
    const aimed = resolveLineAddress(opts, ctx.characters, inScene, activeGuests(ctx.episode));
    const userTurn: Turn = {
      id: uid(), episodeId: opts.episode.id, worldId: opts.world.id,
      role: 'user', mode: opts.mode, text: userText, createdAt: Date.now(),
      ...(opts.asCharacterId ? { asCharacterId: opts.asCharacterId } : {}),
      ...(aimed.toCharacterId && (opts.toCharacterId === aimed.toCharacterId || opts.toPlayer)
        ? { toCharacterId: aimed.toCharacterId }
        : {}),
      ...(opts.toGuestId && aimed.toGuestId ? { toGuestId: aimed.toGuestId } : {}),
      seenBy: [...ctx.episode.castIds],
      at
    };
    const texted = textedIn(userTurn, ctx.sentBy, ctx.characters, ctx.texts);
    if (texted) userTurn.texted = texted;
    await guardStorage(() => db.turns.add(userTurn));
    userTurnId = userTurn.id;
    filedText.set(userTurn.id, userTurn.text);
    ctx.turns.push(userTurn);
  }

  const progress = opts.onProgress ?? (() => {});

  const hands = opts.asCharacterId
    ? ctx.characters.find((c) => c.id === opts.asCharacterId)
    : undefined;
  const moveText = opts.input.trim();
  // "[warm] Corin, come here": the tag is how it is said, not part of what is said.
  const plainMove = parseDeliveryTone(moveText).body.trim();
  const injectionReply = !!opts.asCharacterId;
  // Taken out of the story, somebody is back once the player says their name. A page written again answers a line from before.
  const called = namesIn([again && !again.newLine ? '' : plainMove, opts.wish ?? ''].join('\n'), ctx.out);
  ctx.out = ctx.out.filter((name) => !called.includes(name));

  // Light rules: a risky player move is settled before a word of prose.
  let checkOrder = '';
  const rules = activeMechanics(opts.world);
  if (rules && !injectionReply && plainMove && needsReferee(opts.mode, plainMove)) {
    const moveTurn = userTurnId
      ? ctx.turns.find((t) => t.id === userTurnId)
      : opts.keepExistingUserTurn
        ? [...ctx.turns].reverse().find((t) => t.role === 'user')
        : undefined;
    // A page written again keeps the roll its move already made, or that it needed none.
    let check = moveTurn?.check ?? null;
    if (!check && (!again || again.newLine)) {
      progress('weighing the odds…');
      const player = ctx.characters.find((c) => c.isPlayer);
      const sceneTail = ctx.turns
        .filter((t) => t.role !== 'user')
        .slice(-2)
        .map((t) => t.text)
        .join('\n\n');
      try {
        const ruling = await ruleMove({ world: opts.world, mechanics: rules, player, moveText: plainMove, sceneTail, signal: opts.signal });
        check = checkFromRuling({ ruling, mechanics: rules, player, moveText: plainMove });
      } catch (e) {
        await dropUnansweredPlayer();
        if (isAbortError(e)) throw new WriteAbortedError(0);
        throw e;
      }
      if (check && moveTurn) {
        const settled = check;
        await guardStorage(() => db.turns.update(moveTurn.id, { check: settled, updatedAt: Date.now() }));
        moveTurn.check = settled;
      }
    }
    if (check) checkOrder = checkDirective(check);
  }

  const placeLoc = resolveScenePlace(ctx.episode, ctx.locations);
  const placeName = (placeLoc?.name || ctx.episode.location || '').trim();

  // "A man named Otto": a walk-on, once the page gives them a line.
  const background = notInChapter(ctx.walkOns, ctx.episode, ctx.characters);
  const strangerName = injectionReply ? null : namedNewcomer(plainMove, [
    ...ctx.characters.flatMap((c) => [c.name, ...(c.aliases ?? [])]),
    ...[...(ctx.episode.guests ?? []), ...background].map((g) => g.name)
  ]);
  const stranger: EpisodeGuest | null = strangerName ? { id: uid(), name: strangerName, brief: '' } : null;
  const walkOnsAway = [...(ctx.episode.guests ?? []).filter((g) => !activeGuests(ctx.episode).includes(g)), ...(stranger ? [stranger] : []), ...background];
  // Somebody the writer brings in who is on no list: a walk-on from their first line, under one id
  // while it streams, and the one they had in the version thrown out.
  const madeUp = new Map((again?.turn.beats ?? []).flatMap((b) => (b.kind === 'guest' && b.speakerId && b.name
    ? [[b.name.toLowerCase(), { id: b.speakerId, name: b.name, brief: '' } as EpisodeGuest] as const] : [])));
  const playerNames = ctx.characters.filter((c) => c.isPlayer).flatMap((c) => [c.name, ...(c.aliases ?? [])]);
  const newcomer = (written: string): SceneSpeaker | null => {
    const name = injectionReply ? null : newcomerName(written, playerNames);
    if (!name) return null;
    const guest = madeUp.get(name.toLowerCase()) ?? { id: uid(), name, brief: '' };
    madeUp.set(name.toLowerCase(), guest);
    return { id: guest.id, name: guest.name, kind: 'guest' };
  };
  // Who the move is about that is not here, and who was only a voice in the last reply. The writer
  // learns who they are; saying a name brings nobody in.
  const lastReply = [...(ctx.episode.afterGap ? [] : ctx.lead), ...ctx.turns].filter((t) => t.role !== 'user').at(-1);
  const onTheLine = notHere(ctx).filter((p) => heardIn(lastReply, p.id) || heardIn(again?.turn, p.id));
  const writtenTo = ctx.turns.at(-1)?.texted?.to;
  const meant = injectionReply ? [] : [...new Set([
    ...onTheLine, ...namedElsewhere(plainMove, everyoneMeant(ctx), hereIds(ctx)), ...notHere(ctx).filter((p) => p.id === writtenTo)
  ])];

  // A chapter opens with its outline, so the first reply already knows where the story heads.
  if (!injectionReply && currentsOn(opts.world) && !ctx.episode.currentsAt) {
    progress('Outlining the chapter…');
    await outlineBeforeWriting(opts.world, ctx.season, ctx.episode.id, opts.signal);
    throwIfAborted(opts.signal, 0);
    const outlined = await db.episodes.get(ctx.episode.id);
    if (outlined) ctx.episode = { ...ctx.episode, plotTargets: outlined.plotTargets, currentsAt: outlined.currentsAt };
  }
  // It runs after every earlier reply's passes and before this one's. The outline is in it: a page taken back keeps it.
  if (!again) enqueuePostTurn(() => saveCheckpoint(opts.world.id, opts.episode.id, writeStartedAt, sceneSnapshot));
  // Whoever drives the outline's next beat may be about to walk in, so the writer knows them too.
  const nextBeat = !injectionReply && currentsOn(opts.world) ? liveCurrents(ctx.episode.plotTargets)[0]?.who ?? [] : [];
  const elsewhere = [...new Set([...meant, ...notHere(ctx).filter((p) => nextBeat.includes(p.name.trim()))])].slice(0, ELSEWHERE_CARDS);

  // Pacing is the author's judgment, from the voice rules and the outline: no counters here.
  const sceneGuests = () => activeGuests(ctx.episode);
  const address = resolveLineAddress(opts, ctx.characters, inScene, sceneGuests());
  const stage = opts.asCharacterId
    ? inScene.filter((c) => c.id !== opts.asCharacterId)
    : inScene;
  const candidates = speakerCandidates(stage, sceneGuests());
  let worldCue = '';
  if (opts.worldMove && !injectionReply) {
    worldCue = timePassCue(dueEventsLine(ctx.calendarEvents ?? [], at.day));
    progress('time passes…');
  }
  // Play: they walked here after the last line, which only the chapter's note knows. Continue
  // then writes them arriving; anything else happens once they are there.
  let walked = '';
  const answering = !!userTurnId || !!opts.keepExistingUserTurn;
  const arriving = opts.mode === 'continue' && !plainMove && !worldCue;
  const walk = injectionReply ? undefined : freshWalk(ctx.episode, ctx.turns, answering);
  // The same goes for a time they set by hand since.
  const skipped = injectionReply ? undefined : freshNote(ctx.episode.timeMoved, ctx.turns, answering);
  const since: string[] = [];
  if (skipped) {
    since.push(skipCue({ from: storyMoment(opts.world, skipped.from), to: storyMoment(opts.world, at), arriving: arriving && !walk }));
  }
  if (walk) {
    const here = [...inScene, ...sceneGuests()].filter((p) => p.name.trim());
    since.push(walkCue({
      from: walk.from, to: placeName, back: !!placeLoc && walk.before.locationId === placeLoc.id,
      company: here.filter((p) => walk.with.includes(p.id)).map((p) => p.name.trim()),
      met: here.some((p) => !walk.with.includes(p.id)), arriving
    }));
  }
  if (since.length) {
    if (arriving) worldCue = since.join(' ');
    else walked = since.join(' ');
  }
  // And for whoever they saw off, unless this line calls them back.
  const sentOff = (injectionReply ? [] : freshNote(ctx.episode.sentOff, ctx.turns, answering)?.people ?? [])
    .filter((p) => !hereIds(ctx).includes(p.id) && namesIn(plainMove, [p.name]).length === 0);
  if (sentOff.length > 0) walked = [walked, leftCue(sentOff.map((p) => p.name))].filter(Boolean).join(' ');
  // Who the move is most for. A hint to the author, not a script: anyone here may speak.
  const picked = injectionReply
    ? []
    : selectAnswerers({
      length: opts.length,
      playerText: plainMove,
      candidates,
      turns: [...ctx.lead, ...ctx.turns],
      preferId: address.preferId
    });

  // When it is about someone who is not here, and calls nobody here by name, the author sees who it is for.
  const aimed = meant.length > 0 || stranger
    ? picked.filter((p) => p.id === address.preferId || calledByName(plainMove, p, candidates))
    : picked;

  const voices: SceneVoice[] = injectionReply
    ? []
    : orderedRoomVoices(
      inScene,
      sceneGuests(),
      picked.map((speaker) => speaker.id),
      withPlayer(inScene, ctx.characters),
      // Memories are recalled by what is happening now: this move and the last beat.
      [plainMove, [...ctx.lead, ...ctx.turns].filter((t) => t.role === 'narrator').at(-1)?.text.slice(-600) ?? '', placeName].join(' '),
      ctx.characters,
      notYetSeen(inScene, ctx.turns, ctx.episode.id, ctx.episode.afterGap ? [] : ctx.lead)
    );
  const roomSpeakers = injectionReply
    ? (hands && !hands.isPlayer ? roomSceneSpeakers([hands], []) : [])
    : roomSceneSpeakers(inScene, sceneGuests());
  // People elsewhere: a tag naming one still credits them, never the narrator.
  const offstageSpeakers = injectionReply
    ? []
    : roomSceneSpeakers(ctx.characters.filter((c) => !inScene.includes(c)), walkOnsAway);
  // The person asked to answer. A quote nobody else claims is theirs.
  const answerer = picked[0] ? roomSpeakers.find((speaker) => speaker.id === picked[0].id) : undefined;
  const present = [
    ...inScene.map((c) => ({ name: c.name, role: c.role })),
    ...sceneGuests().map((g) => ({ name: g.name, role: g.role?.trim() || g.brief }))
  ];
  const replyLength: TurnLength = opts.length;
  const spokenMove = injectionReply ? parseDeliveryTone(moveText) : null;
  const cueText = injectionReply
    ? [
      spokenMove?.tone ? `Said ${deliveryPhrase(spokenMove.tone)}.` : '',
      `${hands?.name?.trim() || 'They'}: ${spokenMove?.body ?? moveText}`
    ].filter(Boolean).join('\n')
    : moveText;

  // One author writes the whole turn, and first plans it in private (see authorPlan.ts).
  const authorPlan = !injectionReply;
  let planned: { text: string; size?: TurnSize } | null = null;

  let lastId = '';
  let acc = '';
  let accBeats: TurnBeat[] | undefined;
  /** Last snapshot that does not break a knowledge wall. A dead stream keeps this. */
  let safeText = '';
  let safeBeats: TurnBeat[] | undefined;
  const rememberSafe = (raw: string, beats?: TurnBeat[]) => {
    const next = raw.trim();
    if (next && !sceneWallLeak(next, roomSpeakers, ctx.characters, beats)) {
      safeText = next;
      safeBeats = beats;
    }
  };
  const meta: StreamMeta = { role: 'narrator' };
  progress('Writing…');
  opts.onDelta('', meta);

  const asked = await askedOfPage(opts, ctx);

  /** Tagged beats are kept only when they render to exactly the text being filed. */
  const matchingBeats = (text: string, ...candidates: Array<TurnBeat[] | undefined>) =>
    candidates.find((beats) => beats && beats.length > 0 && beatsToProse(beats) === text.trim());

  /** Someone from elsewhere was given a line: they heard this. */
  const joined = (beats?: TurnBeat[]) => (injectionReply ? [] : arrivedSpeakers(beats, ctx.episode.castIds, ctx.characters));

  const persistScene = async (raw: string, beats?: TurnBeat[]): Promise<number> => {
    const text = raw.trim();
    if (!text) return 0;
    const exact = matchingBeats(text, beats);
    const seenBy = [...ctx.episode.castIds, ...joined(beats).map((c) => c.id)];
    if (again) {
      await newVersion(again, { text, beats: exact || undefined, seenBy }, ctx, opts.onNotice);
      lastId = again.turn.id;
      beatsCompleted += 1;
      return 1;
    }
    const turn: Turn = {
      id: uid(),
      episodeId: opts.episode.id,
      worldId: opts.world.id,
      role: 'narrator',
      mode: null,
      text,
      ...(exact ? { beats: exact } : {}),
      seenBy,
      at,
      ...(opts.worldMove ? { timePass: true as const } : {}),
      createdAt: Date.now()
    };
    await guardStorage(() => db.turns.add(turn));
    await keepPageTexts(turn.worldId, turn.episodeId).catch((e) => logAppError(e, 'texts of a page'));
    filedText.set(turn.id, turn.text);
    ctx.turns.push(turn);
    lastId = turn.id;
    beatsCompleted += 1;
    return 1;
  };

  const streamScene = async (
    pack: PromptBuildOpts,
    extra: ChatMessage[] = [],
    prefix: { text: string; beats?: TurnBeat[] } = { text: '' }
  ): Promise<{ text: string; raw: string; beats?: TurnBeat[]; truncated: boolean; stalled: boolean }> => {
    const maxTokens = proseCompletionTokens(model, sceneReplyTokens(replyLength) + (authorPlan ? AUTHOR_PLAN_TOKENS : 0));
    const budget = proseCharBudget(model, maxTokens);
    const tail = historyTailFor(model, 'narrator', pack.pack, contextWindowFor());
    const built = buildSceneReply({
      ctx,
      mode: opts.mode,
      playerText: cueText,
      length: replyLength,
      speakers: voices,
      elsewhere: elsewhere.map((p) => voiceFromElsewhere(p, withPlayer(inScene, ctx.characters), ctx.characters, !!ctx.sentBy)),
      answerers: injectionReply ? undefined : aimed.map((speaker) => ({ name: speaker.name })),
      saidTo: address.saidTo || undefined,
      present,
      pack: pack.pack,
      historyTailChars: tail.charBudget,
      historyTailMaxTurns: tail.maxTurns,
      totalCap: budget,
      narrationOnly: injectionReply,
      ...(checkOrder ? { checkDirective: checkOrder } : {}),
      ...(worldCue ? { worldMove: worldCue } : {}),
      ...(walked ? { walked } : {}),
      ...(asked ? { asked } : {}),
      authorPlan
    });
    let local = '';
    const shownPrefix = prefix.text;
    const carry = prefix.beats?.[prefix.beats.length - 1];
    /**
     * The private plan is cut off first; it never shows or files. Tagged output becomes stored
     * prose plus exact beats; untagged output stays as written.
     */
    const render = (raw: string, partial: boolean): { prose: string; beats?: TurnBeat[] } => {
      const { scene } = splitAuthorReply(raw, partial);
      const parsed = parseBeats(scene, roomSpeakers, { partial, carry, answerer, offstage: offstageSpeakers, newcomer, out: (name) => isOneOf(ctx.out, name) });
      return parsed ?? { prose: scene.trim() };
    };
    const show = (part: { prose: string; beats?: TurnBeat[] }) => {
      const next = part.prose.trim();
      const text = shownPrefix && next ? `${shownPrefix}\n\n${next}` : (next || shownPrefix);
      const beats = !shownPrefix
        ? part.beats
        : prefix.beats && part.beats ? [...prefix.beats, ...part.beats] : undefined;
      return { text, beats };
    };
    const result = await streamChat({
      provider,
      model,
      system: built.system,
      messages: [...built.messages, ...extra],
      maxTokens,
      signal: opts.signal,
      job: 'prose',
      onDelta: (delta) => {
        local += delta;
        const shown = show(render(local, true));
        rememberSafe(shown.text, shown.beats);
        acc = shown.text;
        accBeats = shown.beats;
        opts.onDelta(shown.text, { ...meta, ...(shown.beats ? { beats: shown.beats } : {}) });
      }
    });
    const raw = (result.text || local).trim();
    const part = render(raw, false);
    const shown = show(part);
    rememberSafe(shown.text, shown.beats);
    acc = shown.text;
    accBeats = shown.beats;
    return {
      text: part.prose.trim(),
      raw,
      ...(part.beats ? { beats: part.beats } : {}),
      truncated: !!result.truncated,
      stalled: !!result.stalled
    };
  };

  const stillLeaks = (raw: string) =>
    !!sceneWallLeak(raw, roomSpeakers, ctx.characters, matchingBeats(raw, safeBeats, accBeats));

  let text = '';
  let beats: TurnBeat[] | undefined;
  /** What the model wrote, in its own tagged form, for follow-up requests. */
  const asWritten = () => (beats ? beatsToTagged(beats) : text);
  try {
    throwIfAborted(opts.signal, 0);
    let first = await withOverflowRetry((pack) => streamScene(pack), opts.onNotice);
    if (authorPlan) {
      const split = splitAuthorReply(first.raw);
      planned = { text: split.plan, ...(split.size ? { size: split.size } : {}) };
      // Some models plan and then stop, as if the scene were a separate turn. Ask for it once.
      if (!first.text.trim() && first.raw.trim()) {
        progress('writing the scene…');
        first = await withOverflowRetry(
          (pack) => streamScene(pack, [
            { role: 'assistant', content: first.raw },
            { role: 'user', content: 'Now write the <scene> itself, in the tag format, following that plan. Do not plan again.' }
          ]),
          opts.onNotice
        );
      }
    }
    text = first.text;
    beats = first.beats;
    if (narrationNeedsContinue(text, first)) {
      progress('finishing the line…');
      const sofar = { text, beats };
      const rest = await withOverflowRetry(
        (pack) => streamScene(pack, [
          { role: 'assistant', content: first.raw },
          {
            role: 'user',
            content:
              'Continue from the exact point you stopped. Do not repeat what you already wrote. Finish the open line, then stop.'
          }
        ], sofar),
        opts.onNotice
      );
      if (rest.text.trim()) ({ text, beats } = joinContinuation({ text, beats }, rest));
      acc = text;
      accBeats = beats;
      opts.onDelta(text, { ...meta, ...(beats ? { beats } : {}) });
    }
    // A question asked once is settled, and nobody ends every line asking: each person's lines
    // lose their looping questions in code, since models ask regardless of what they are told.
    const trimmed = beats && !injectionReply ? trimAskingBeats(beats, ctx, plainMove) : null;
    if (trimmed) {
      beats = trimmed;
      text = beatsToProse(trimmed);
      acc = text;
      accBeats = beats;
      opts.onDelta(text, { ...meta, beats });
    }
    // Planning text the model wrote into the story ("**Turn size:** …") never reaches it.
    const scrubbedBeats = beats ? scrubBeats(beats) : null;
    const scrubbed = scrubbedBeats ? beatsToProse(scrubbedBeats) : beats ? text : scrubMeta(text);
    if (scrubbed !== text) {
      if (scrubbedBeats) beats = scrubbedBeats;
      text = scrubbed;
      acc = text;
      accBeats = beats;
      opts.onDelta(text, { ...meta, ...(beats ? { beats } : {}) });
    }
    // Direct is the author speaking: if they write a reveal, it is meant. Walls guard the rest.
    if (opts.mode !== 'steer') {
      const leak = sceneWallLeak(text, roomSpeakers, ctx.characters, beats);
      if (leak) {
        progress('honouring what they must not know…');
        const rewritten = await withOverflowRetry(
          (pack) => streamScene(pack, [
            { role: 'assistant', content: asWritten() },
            {
              role: 'user',
              content:
                `${leak.name} must not know or say this: ${leak.wall}. ` +
                'Rewrite the scene so that secret is absent. Keep the same events otherwise.'
            }
          ]),
          opts.onNotice
        );
        // A rewrite that still says the secret loses those sentences; losing the player's
        // whole turn would be worse. Only when nothing safe is left does the turn fail.
        const kept = rewritten.text.trim() && stillLeaks(rewritten.text.trim())
          ? redactSceneWallLeaks(rewritten.text.trim(), roomSpeakers, ctx.characters, rewritten.beats)
          : { text: rewritten.text.trim(), beats: rewritten.beats };
        if (!kept.text) {
          opts.onDelta('', meta);
          throw new KnowledgeWallError();
        }
        text = kept.text;
        beats = kept.beats;
        acc = text;
        accBeats = beats;
        opts.onDelta(text, { ...meta, ...(beats ? { beats } : {}) });
      }
    }
  } catch (e) {
    // Half of a new version is no reason to lose the old one.
    const keep = again ? null : partialReplyAfterError({
      error: e,
      safeText: safeText || acc,
      stillLeaks
    });
    if (e instanceof KnowledgeWallError || !keep) {
      opts.onDelta('', meta);
      await dropUnansweredPlayer();
      if (isAbortError(e)) throw new WriteAbortedError(0);
      throw e;
    }
    if (isAbortError(e)) {
      await persistScene(keep, matchingBeats(keep, safeBeats, accBeats, beats));
      opts.onDelta('', meta);
      throw new WriteAbortedError(beatsCompleted);
    }
    beats = matchingBeats(keep, safeBeats, accBeats, beats);
    text = keep;
  }

  if (!text.trim()) {
    await dropUnansweredPlayer();
    throw new AIError('The model did not answer. Try again.');
  }

  await comeBack(opts.world.id, called.filter((name) => beats?.some((b) => b.name && isOneOf([name], b.name))));
  if (beatsCompleted === 0) {
    const saved = await persistScene(text, beats);
    if (saved === 0) {
      await dropUnansweredPlayer();
      throw new AIError('The model did not answer. Try again.');
    }
  }
  opts.onDelta('', meta);
  await db.worlds.update(opts.world.id, { updatedAt: Date.now() });

  if (planned) opts.onPlan?.(planned);
  // What a new version of a page causes is worked out where it is filed.
  if (again) return lastId;

  // Keep whoever walked in in the room.
  const came = cameIn(ctx.episode, beats, ctx.characters, [...walkOnsAway, ...madeUp.values()],
    (id) => [...onTheLine, ...sentOff].some((p) => p.id === id) || maybeOnlyAVoice(plainMove, beats ?? [], id));
  if (came) {
    await guardStorage(() => db.episodes.update(ctx.episode.id, { ...came.scene, updatedAt: Date.now() }));
    ctx.episode = { ...ctx.episode, ...came.scene };
    // Background people come and go on the page; only someone the player brought up is worth a word.
    const passing = new Set([...background, ...madeUp.values()].map((g) => g.id));
    const newHere = came.here.filter((p) => !passing.has(p.id)).map((p) => p.name.trim());
    if (newHere.length > 0) opts.onNotice?.(hereNow(newHere));
  }

  if (!opts.signal?.aborted) {
    enqueuePostTurn(() => afterReply({
      world: opts.world, season: ctx.season, episodeId: ctx.episode.id, turnId: lastId, mode: opts.mode, move: plainMove,
      filed: filedText, saved: beatsCompleted, signal: opts.signal, onNotice: opts.onNotice
    }));
  }
  return lastId;
}

/** Who a reply brought into the room, and the chapter's row with them there. Null when nobody came. */
function cameIn(
  episode: Episode, beats: TurnBeat[] | undefined, characters: Character[], away: EpisodeGuest[],
  /** They were heard, but may be on the phone. The pass after the reply says. */
  onlyAVoice: (id: string) => boolean
): { scene: Partial<Episode>; here: Array<Character | EpisodeGuest> } | null {
  const arrived = arrivedSpeakers(beats, episode.castIds, characters).filter((c) => !onlyAVoice(c.id));
  const walkOns = away.filter((g) => beats?.some((b) => b.speakerId === g.id && !b.via));
  if (arrived.length === 0 && walkOns.length === 0) return null;
  const walkOnsHere = walkOns.filter((g) => !onlyAVoice(g.id));
  const scene: Partial<Episode> = { castIds: [...episode.castIds, ...arrived.map((c) => c.id)] };
  if (walkOns.length > 0) {
    scene.guests = [...new Set([...(episode.guests ?? []), ...walkOns])];
    scene.activeGuestIds = [...activeGuests(episode), ...walkOnsHere].map((g) => g.id);
  }
  return { scene, here: [...arrived, ...walkOnsHere] };
}

interface FiledReply {
  world: World;
  season: Season;
  episodeId: string;
  turnId: string;
  /** What it answers, and how that was meant. */
  mode: ComposeMode;
  move: string;
  /** The lines of this write as they were filed: the passes stop once one says something else. */
  filed: ReadonlyMap<string, string>;
  saved: number;
  signal?: AbortSignal;
  onNotice?: (message: string) => void;
}

/** What a reply changes beyond the page: the running summary, people and the place, the outline, the chapter's end. Runs in the queue. */
async function afterReply(reply: FiledReply): Promise<void> {
  const { world, mode, move, signal, onNotice } = reply;
  const quiet = () => {};
  const textStillFiled = async () => {
    const ids = [...reply.filed.keys()];
    const rows = await db.turns.bulkGet(ids);
    return ids.every((id, index) => rows[index]?.text === reply.filed.get(id));
  };
  if (!(await textStillFiled())) return;
  // Read the chapter as it stands now: earlier passes in the queue may have moved its
  // marks, the room, and people since this reply began. An ended chapter is left alone.
  let episode = await db.episodes.get(reply.episodeId);
  if (!episode || episode.status === 'ended') return;
  let chapterDone = false;
  // An author's direction lasts: filed before the keeper reads the scene, held until played out.
  if (mode === 'steer' && move) {
    const directions = withDirection(episode.directions, move, uid, Date.now());
    await guardStorage(() => db.episodes.update(episode!.id, { directions, updatedAt: Date.now() }));
    episode = { ...episode, directions };
  }
  const fresh = await loadContext(world, reply.season, episode);
  await Promise.all([
    maybeRefreshRunningSummary(world, fresh, signal, quiet, onNotice, {
      proseModel: proseModelFor(world).model,
      textStillFiled
    }),
    maybeRefreshLiveMemory(
      world, fresh, reply.saved, signal, quiet, onNotice,
      textStillFiled, { direction: mode === 'steer', onChapterDone: () => { chapterDone = true; } }
    )
  ]);
  // The chapter closed on a scene's end: turn the page now, before the next reply.
  // Only if this reply is still the chapter's last word: a newer move belongs to it.
  const lastTurn = (await chapterLines(fresh.episode.id)).at(-1);
  if (chapterDone && lastTurn?.id === reply.turnId && await textStillFiled()) {
    await turnChapterOver(world, fresh.season, fresh.episode.id, { automatic: true, onNotice });
    return;
  }
  // After the live pass, so the draft reads the room as it now stands.
  if (await textStillFiled()) await draftChapterCurrents(world, fresh.season, fresh.episode.id, { signal });
}

// ---------- Writing a page again ----------

/**
 * Write a page of the story again: the way the player asks, or some other way when they do not
 * say. It is written from the story as it was before the old version, and only then is what the
 * old one caused taken back. Stopped or failed, everything is as it was.
 */
export async function rewritePage(
  opts: Pick<WriteOptions, 'world' | 'length' | 'signal' | 'wish' | 'onDelta' | 'onProgress' | 'onNotice' | 'onPlan' | 'writeToken'> & { again: PageAgain }
): Promise<string> {
  const { turn } = opts.again;
  if (turn.role === 'user') throw new AIError('Only the story’s own passages can be written again.');
  const episode = await db.episodes.get(turn.episodeId);
  const season = episode && await db.seasons.get(episode.seasonId);
  if (!episode || !season) throw new AIError('That passage is not in the story any more.');
  const lines = await chapterLines(episode.id);
  const line = answeredMove(lines, lines.findIndex((t) => t.id === turn.id));
  return writeTurn({ ...opts, season, episode, ...asAnswerTo(line), ...(turn.timePass ? { worldMove: true } : {}) });
}

/** What a line asks of the page after it. Without one the story went on by itself. */
export function asAnswerTo(line: Turn | undefined): Pick<WriteOptions, 'mode' | 'input' | 'asCharacterId' | 'toCharacterId' | 'toGuestId' | 'keepExistingUserTurn'> {
  if (!line) return { mode: 'continue', input: '' };
  return {
    mode: line.mode && line.mode !== 'continue' ? line.mode : 'play',
    input: line.text,
    keepExistingUserTurn: true,
    ...(line.asCharacterId ? { asCharacterId: line.asCharacterId } : {}),
    ...(line.toCharacterId ? { toCharacterId: line.toCharacterId } : {}),
    ...(line.toGuestId ? { toGuestId: line.toGuestId } : {})
  };
}

/** What the writer is told of a page that is written again, or that should go a certain way. */
async function askedOfPage({ again, wish }: WriteOptions, ctx: Pick<PromptContext, 'characters' | 'episode'>): Promise<PageAsked | null> {
  const asked = wish?.trim() ? { wish: wish.trim() } : {};
  if (!again) return wish?.trim() ? asked : null;
  const { turn } = again;
  const beats = validBeats(turn);
  const player = ctx.characters.find((c) => c.isPlayer)?.name.trim() || 'The player';
  const after = again.dropLater ? [] : (await chapterLines(turn.episodeId)).filter((t) => t.createdAt > turn.createdAt).slice(0, 2);
  return {
    ...asked,
    ...(again.newLine ? {} : { prior: beats ? beatsToTagged(beats) : turn.text }),
    ...(after.length > 0 ? { next: after.map((t) => (t.role === 'user' ? `${player}: ${t.text}` : t.text)).join('\n\n') } : {}),
    // Before scenes were written whole, a line was one person's.
    ...(turn.role === 'character' ? { only: resolveSpeakerName(turn, ctx.characters, ctx.episode.guests) } : {})
  };
}

/** The new version is there: it takes the page's place, the old one is kept beside it, and what the old one caused goes. */
async function newVersion(
  { turn, dropLater }: PageAgain, page: Required<Pick<Turn, 'text' | 'seenBy'>> & Pick<Turn, 'beats'>,
  ctx: Pick<PromptContext, 'characters' | 'episode'>, onNotice?: (message: string) => void
): Promise<void> {
  await waitForPostTurn();
  if (dropLater) {
    const later = (await chapterLines(turn.episodeId)).find((t) => t.createdAt > turn.createdAt);
    if (later) await deletePassage(later, true);
  }
  const old = await db.turns.get(turn.id);
  if (!old) throw new AIError('That passage is not in the story any more.');
  // A line that was one person's is a page with that one line, so its old version still says whose it was.
  const speakerId = old.characterId ?? old.guestId;
  const asPage: Turn = old.role === 'character' && speakerId
    ? { ...old, beats: [{ role: 'character', text: old.text, speakerId, kind: old.guestId ? 'guest' : 'cast', name: resolveSpeakerName(old, ctx.characters, ctx.episode.guests) }] }
    : old;
  await changePassage(old.id, {
    ...addAltPatch(asPage, page.text, page.beats, Date.now()),
    seenBy: page.seenBy, role: 'narrator', characterId: undefined, guestId: undefined
  }, onNotice);
}

/**
 * When the transcript approaches the history budget, refresh a compressed
 * running summary so early beats survive packing.
 */
async function maybeRefreshRunningSummary(
  world: World,
  ctx: Awaited<ReturnType<typeof loadContext>>,
  signal: AbortSignal | undefined,
  progress: (label: string) => void,
  onNotice?: (message: string) => void,
  opts?: { proseModel?: string; textStillFiled?: () => Promise<boolean> }
): Promise<void> {
  const chars = episodeHistoryChars(ctx.turns);
  if (episodeContextPressure(chars) === 'ok') return;
  const omitted = omittedTurnsForNarratorTail(ctx.turns, opts?.proseModel ?? '', contextWindowFor());
  const older = omitted.length > 0
    ? omitted
    : ctx.turns.slice(0, Math.max(4, Math.floor(ctx.turns.length * 0.45)));
  // Fold in only what the summary does not cover yet; re-sending covered turns paid twice
  // and let old events crowd out new ones.
  const { source: sourceTurns, through } = summaryFoldPlan(
    ctx.turns,
    older,
    ctx.episode.runningSummary ? ctx.episode.runningSummaryAtChars ?? 0 : 0
  );
  if (sourceTurns.length < 3) return;
  const growthNeeded = Math.round(HISTORY_CHAR_BUDGET * 0.04);
  if (ctx.episode.runningSummary && episodeHistoryChars(sourceTurns) < growthNeeded) return;

  const guests = ctx.episode.guests ?? [];
  const digest = compressOmittedTurns(sourceTurns, ctx.characters, guests);
  if (!digest.trim()) return;

  if (opts?.textStillFiled && !(await opts.textStillFiled())) return;

  const { signal: timed, cancel } = withTimeoutSignal(signal, UTILITY_TIMEOUT_MS);
  try {
    progress('remembering earlier beats…');
    const { provider, model } = utilityModelFor(world);
    const { text } = await streamChat({
      provider,
      model,
      system:
        'You compress interactive-fiction episode transcripts into a running summary. ' +
        'Write 140–260 words in past tense: what happened, who was present, emotional shifts, open tensions, and any dated/calendar beats that mattered. ' +
        'No dialogue quotes. No preamble — return only the summary.',
      messages: [{
        role: 'user',
        content:
          `World: ${world.title}. Episode ${ctx.episode.number}.\n` +
          (ctx.episode.runningSummary
            ? `Prior running summary:\n${ctx.episode.runningSummary}\n\n`
            : '') +
          `New material to fold in:\n${digest.slice(0, 14000)}`
      }],
      maxTokens: 600,
      signal: timed,
      job: 'utility'
    });
    const summary = text.trim();
    if (!summary) return;
    if (opts?.textStillFiled && !(await opts.textStillFiled())) return;
    await db.episodes.update(ctx.episode.id, {
      runningSummary: summary,
      runningSummaryAtChars: through,
      updatedAt: Date.now()
    });
    ctx.episode = {
      ...ctx.episode,
      runningSummary: summary,
      runningSummaryAtChars: through
    };
  } catch (e) {
    // The deadline aborts an inner signal. That is not the player hitting Stop.
    if ((e as Error).name === 'AbortError' && signal?.aborted) throw e;
    // Non-fatal — prompts still have omitted digests and prior wrap.
    logAppError(e, 'running summary');
    onNotice?.('Couldn’t refresh mid-episode memory — older beats may thin out until the next successful turn.');
  } finally {
    cancel();
  }
}

/**
 * A pass that is not due to file canon still updates the room. It does not file durable canon.
 * Atmosphere can stay; facts, threads, knowledge, and a lasting place change do not.
 */
export function rememberedExtract(extract: LiveCanonExtract, fileCanon: boolean): LiveCanonExtract {
  if (fileCanon) return extract;
  const atmosphere = extract.place?.atmosphere?.trim();
  return {
    ...extract,
    facts: [],
    threads: [],
    knowledge: [],
    place: atmosphere ? { name: extract.place?.name ?? '', atmosphere } : null
  };
}

/** What is filed today is read on other days: a trial "tomorrow" was still tomorrow a day later. */
const DAY_BY_NAME = 'Give a day by its name or date ("on Saturday at ten"), never as "tomorrow", "tonight" or "this morning".';

/**
 * One post-write pass after every reply: live cast state, the room ledger,
 * ties, tracked scores, and what each person present will remember.
 * Durable canon (facts, threads, place, knowledge) is filed only once enough
 * new transcript has grown, so the pass stays small on most turns.
 */
async function maybeRefreshLiveMemory(
  world: World,
  ctx: Awaited<ReturnType<typeof loadContext>>,
  turnsSaved: number,
  signal: AbortSignal | undefined,
  progress: (label: string) => void,
  onNotice?: (message: string) => void,
  textStillFiled?: () => Promise<boolean>,
  turn: { direction?: boolean; onChapterDone?: () => void } = {}
): Promise<void> {
  if (turnsSaved <= 0) return;
  const inScene = ctx.characters.filter(
    (c) => ctx.episode.castIds.includes(c.id) && !c.isPlayer
  );
  const scenePeople = ctx.characters.filter(
    (c) => c.isPlayer || ctx.episode.castIds.includes(c.id)
  );

  const chars = episodeHistoryChars(ctx.turns);
  const lastState = ctx.episode.liveStateAtChars ?? 0;
  const lastCanon = ctx.episode.liveCanonAtChars ?? 0;
  const growthNeeded = Math.round(HISTORY_CHAR_BUDGET * 0.04);
  if (lastState === 0 && ctx.turns.length < 2) return;
  if (lastState > 0 && chars <= lastState) return;
  // "few": the older cadence, one pass per few turns' worth of new story.
  if (world.ai.liveUpdates === 'few' && lastState > 0 && chars < lastState + growthNeeded) return;
  const canonDue = lastCanon === 0 || chars >= lastCanon + growthNeeded;
  const fileCanonNow = canonDue;

  const since = turnsSinceCharMark(ctx.turns, fileCanonNow ? lastCanon : lastState);
  // A per-turn pass still reads a little of what came before, for who and where.
  const source = since.length >= 2 ? since : ctx.turns.slice(-4);
  const guests = ctx.episode.guests ?? [];
  const digest = compressOmittedTurns(source, ctx.characters, guests);
  if (!digest.trim()) return;
  const newest = compressOmittedTurns(turnsToGrade(ctx.turns, lastState), ctx.characters, guests);
  const walkOnsHere = activeGuests(ctx.episode);
  // The archivist files everything since it last filed, so nothing between its passes is lost.
  const newestCanon = fileCanonNow ? compressOmittedTurns(turnsToGrade(ctx.turns, lastCanon), ctx.characters, guests) : '';

  const castLines = scenePeople
    .map((c) => {
      const s = c.state;
      const usual = c.looks?.clothing?.trim();
      const outfit = `wearing="${s.wearing || ''}"${usual ? ` (usually: ${usual.slice(0, 80)})` : ''}`;
      return c.isPlayer
        ? `- ${c.name} (player, outfit only): ${outfit}`
        : `- ${c.name}: goal="${s.goal || ''}"; emotion="${s.emotion || ''}"; ` +
          `location="${s.location || ''}"; condition="${s.condition || ''}"; ${outfit}`;
    })
    .join('\n');

  const priorLedger = (ctx.episode.sceneLedger ?? []).map((d) => `- ${d}`).join('\n');
  const tieLines = scenePeople
    .flatMap((c) =>
      c.relationships
        .filter((r) => scenePeople.some((o) => o.id === r.targetId))
        .slice(0, 3)
        .map((r) => {
          const to = scenePeople.find((o) => o.id === r.targetId);
          return to ? `- ${c.name} → ${to.name}: ${r.kind || 'linked'}${r.note.trim() ? ` — ${r.note.trim().slice(0, 60)}` : ''}` : null;
        })
    )
    .filter(Boolean)
    .slice(0, 8)
    .join('\n');

  const playerHere = scenePeople.find((c) => c.isPlayer);
  const trackedBonds = playerHere
    ? scenePeople.flatMap((c) => (
      c.isPlayer
        ? []
        : c.relationships
          .filter((r) => r.track && r.targetId === playerHere.id)
          .map((r) => ({ name: c.name.trim(), rel: r }))
    )).filter((row) => row.name).slice(0, 4)
    : [];
  const trackedGoals = (playerHere?.goals ?? []).filter((g) => g.text.trim()).slice(0, 4);
  const askShifts = (trackedBonds.length > 0 || trackedGoals.length > 0);
  const bondList = trackedBonds.map((row, index) => {
    const words = meaningWords(bondScore(row.rel), row.rel.marks, FALLBACK_BOND_MARKS);
    return `${index + 1}. ${row.name}. Now: ${words.current}.${words.next ? ` Next: ${words.next}.` : ''}`;
  }).join('\n');
  const goalList = trackedGoals.map((goal, index) => {
    const words = meaningWords(goal.score, goal.marks, FALLBACK_GOAL_MARKS);
    return `${index + 1}. ${goal.text.trim()}. Now: ${words.current}.${words.next ? ` Next: ${words.next}.` : ''}`;
  }).join('\n');
  const shiftRules = askShifts
    ? 'bonds: one row per listed tracked bond. shift is an integer from -2 to 2, and 0 if this beat did not move it. ' +
      'reason is one short clause, or omit. Do not pick a new score or a new kind.\n' +
      'goals: one row per listed player goal. index is that goal\'s number. The same shift scale. 0 if this beat did not move it.\n' +
      'Do not put a tracked bond in ties.\n' +
      `${BOND_RUBRIC}\n`
    : '';
  const memoryRules = inScene.length > 0
    ? `memories: for in-scene cast only (exact names), 0–${NPC_MEMORY_PER_PASS} per person, ` +
      'only for something they would still think about later: what happened, from their side, third person, under 160 characters. ' +
      'feeling: a word or two for how it left them. A dodge or a lie the player told may leave a feeling once; it is never filed as something still to find out. ' +
      'salience: 1 passing, 2 notable, 3 they will never forget. ' +
      'Skip small talk, what the player told them about themselves (that is knowledge), and anything they did not witness. Omit if nothing is memorable.\n'
    : '';
  const thingRules = keepsThings(world, ctx.characters, ctx.locations)
    ? 'things: only what changed hands, was put down, picked up, used up or broken in the Newest beats, and anything new there that will matter later (a key, a letter, a weapon, money). ' +
      'name: as it is under Things when it is listed there, otherwise a short noun phrase. ' +
      'where: who has it now, by name; or the place it was left, by name, and the spot ("Long Room, under the bar"); or "gone". ' +
      'note: under 14 words, only for something new (what it is or does) or changed for good ("snapped in two"). ' +
      'qty: only for things that are counted, how many whoever has them has now. ' +
      'Not clothes being worn, furniture, or a meal on the table. Omit if nothing changed.\n'
    : '';
  const latestTurn = ctx.turns[ctx.turns.length - 1];
  const suggestRules = playerHere && latestTurn && latestTurn.role !== 'user'
    ? `suggestions: 3 short, distinct things ${playerHere.name.trim() || 'the player'} could do or say next, ` +
      'each under 14 words, in their voice. A spoken line goes in "double quotes"; an action is a bare phrase starting with a verb. ' +
      'Mix one bold, one careful, one curious. Never decide for them.\n'
    : '';
  const liveCurrentList = currentsOn(world) ? liveCurrents(ctx.episode.plotTargets) : [];
  const currentRules = currentsLiveRules(liveCurrentList, !!turn.direction);
  // Every open thread the pass may close or call a repeat, numbered: the newest, oldest first.
  const listedThreads = [...ctx.threads].sort((a, b) => a.createdAt - b.createdAt).slice(-LISTED_THREAD_CAP);
  const canonRules = fileCanonNow
    ? `facts: 0–${LIVE_CANON_FACT_CAP}, and most passes have none. What is different from now on: a promise or a debt, something decided, broken or lost for good, an injury, a secret come out, where somebody belongs now. ` +
      `Not what people explained, showed, offered or chatted about, not what the world or a person was like already, not weather or mood, not a recap.${thingRules ? ' Who has what is kept elsewhere.' : ''} Do not repeat Known facts.\n` +
      `threads: 0–${LIVE_CANON_THREAD_CAP}, and most passes have none. Something newly left open that somebody here cares about: a promise still to keep, a danger, a question the story itself has raised. One already listed, in any wording, is not new. ` +
      'Not the next lesson, meal or errand. Never whether the player is honest, what they are hiding or denied, what someone suspects of them, or a question they did not answer.\n' +
      (listedThreads.length > 0
        ? 'threadsDone: numbers of listed Open threads the story has settled on the page (the question answered, the debt paid, the danger past). One that has only gone quiet stays open.\n' +
          'threadsRepeated: numbers of listed Open threads that restate an earlier listed one.\n'
        : '') +
      'place: lasting room condition and optional weather/light; omit if unchanged.\n' +
      'knowledge: only when one of the in-scene named cast has just learned something that changes what they would say or do from now on. What the player told them is taken at their word ("Rowan came from Hollin for the Registry job").\n' +
      'later, on each of these: "yes" only when a chapter weeks from now would go wrong if nobody remembered it. For most of what happens on an ordinary day it is "no".\n'
    : 'Omit facts, threads, place, and knowledge on this pass.\n';

  const inSceneNames = new Set(inScene.map((c) => c.name.trim().toLowerCase()).filter(Boolean));
  const existingFactTexts = ctx.continuity.map((f) => f.text);
  const existingThreadTexts = ctx.threads.map((t) => t.text);
  const episodeFactCount = ctx.continuity.filter((f) => f.episodeId === ctx.episode.id).length;
  const knownBlock = existingFactTexts.slice(-24).map((t) => `- ${t}`).join('\n');
  const threadBlock = listedThreads.map((t, i) => `${i + 1}. ${t.text}`).join('\n');
  const loc = resolveScenePlace(ctx.episode, ctx.locations);
  const placeLine = loc?.name.trim() || ctx.episode.location || '(unnamed)';
  // Asked for only when the scene had moved, a small model left it out four times in five, and the
  // story went on somewhere the page was not. Where it is now, every time, it gets right.
  const placeRule = placeLine === '(unnamed)'
    ? 'movedTo: only when the Newest beats take the scene somewhere (the player walked, rode, or was taken there). '
    : 'movedTo: where the scene is at the end of the Newest beats. Always give it. When they are still in the same place, only talk about going, or step briefly aside, it is Place itself. ';
  const was = storyNow(ctx.episode, worldCalendar(world));
  // Who has what here, and whatever the new beats name that is somewhere else.
  const thingList = thingRules && [
    ...scenePeople.map((c) => [c.name.trim() || 'the player', thingsLine(c.inventory)]),
    [placeLine, thingsLine(loc?.items)]
  ].filter(([, list]) => list).map(([who, list]) => `- ${who}: ${list}`)
    .concat(thingsElsewhere(newest, ctx.characters, ctx.locations, new Set([...scenePeople.map((c) => c.id), loc?.id ?? ''])).map((line) => `- elsewhere: ${line}`))
    .join('\n');
  // Named in what is new and not in the scene so far: they may have come, or only been talked about.
  const mayHaveCome = namedElsewhere(newest, everyoneMeant(ctx), hereIds(ctx));
  const anyoneListed = inScene.length + walkOnsHere.length + mayHaveCome.length > 0;
  // Walk-ons the story has only just shown: nobody has written down who they are yet.
  const newFaces = guests.filter((g) => g.name.trim() && !g.brief.trim() && !g.role?.trim());
  const nowLine = `${storyMoment(world, { day: was.day })}${was.clock == null ? '' : `, ${clockField(was.clock)}`}`;
  const placeList = placeOutline(ctx.locations, ctx.characters, loc);

  const directionList = (ctx.episode.directions ?? []).filter((d) => d.text.trim());
  const directionRules = directionList.length > 0
    ? 'directionsDone: numbers of listed Directions in force that have fully played out on the page and ask nothing more of later turns. ' +
      'A lasting one ("from now on…", a standing mood, rule, or arrangement) stays in force until the story itself ends it. Omit if none.\n'
    : '';
  const faceValue = 'What the player says and does is true and taken at face value, unless the story has shown otherwise. ';
  // Chapters turn over on their own, at a scene's close: when the outline has played out, or
  // sooner when the chapter has grown long. Never mid-scene, and never a very short chapter.
  const replies = ctx.turns.filter((t) => t.episodeId === ctx.episode.id && t.role !== 'user').length;
  const pressure = episodeContextPressure(chars);
  const longChapter = pressure === 'warn' || pressure === 'escalate';
  const outlineLeft = liveCurrents(ctx.episode.plotTargets).length;
  const chapterRules = turn.onChapterDone && (longChapter || (replies >= CHAPTER_MIN_REPLIES && outlineLeft <= 1))
    ? 'chapterDone: true only when the Newest beats close a scene: people part, the day or night ends, or the player sets off somewhere new. ' +
      (longChapter
        ? 'This chapter has run long, so any such close ends it. '
        : 'The chapter\'s outline has (nearly) played out, so a close here ends the chapter. ') +
      'Never in the middle of a conversation or a scene still going. Otherwise omit.\n'
    : '';

  if (textStillFiled && !(await textStillFiled())) return;
  // Only asked while texting is on, and only about people not yet in the phone.
  const numbersAsked = useSettings.getState().messagesBeta === true
    && inScene.some((c) => !c.isPlayer && !hasTheirNumber(c, playerHere ?? ctx.characters.find((p) => p.isPlayer)));

  try {
    progress('updating the room…');
    // Two focused passes instead of one overloaded one. The keeper runs after every reply and
    // keeps the scene as it stands; the archivist files what lasts, when enough has happened.
    const keeperCall = utilityJson<unknown>(
      world,
      'You keep the live state of a scene in an interactive story, after each reply. Call keep_scene. Do not write story prose. ' +
        faceValue +
        'updates: only characters whose state clearly shifted. Omit unchanged fields. ' +
        'emotion: a few words for how they feel ("tired, fond"), never what they are doing or looking at. ' +
        'A feeling toward the player changes only for something the player did; once its moment has passed, "none". ' +
        'goal: what this person is working toward themselves ("keep the ledger out of the Council\'s hands"), ' +
        'never an answer to extract from the player, something to find out about them, or getting them to admit or explain something ("get the player to name the source"), and only what the story set up. ' +
        `Once the player has answered, dodged, refused, or lied, or the talk has moved on, drop that aim ("none") or replace it. ${DAY_BY_NAME} ` +
        'wearing: set only when someone clearly changes, removes, or ruins clothes (a gown for the ball, a soaked coat); "none" when back in their usual clothes. ' +
        'For the player, only wearing may be set. ' +
        'Use "none" for a field that no longer applies. Keep each field under 120 characters.\n' +
        'scene: 3–6 short physical facts now true in this room. Rewrite the whole list: ' +
        'carry forward what still holds, drop what stopped being true. Concrete nouns, no feelings.\n' +
        thingRules +
        suggestRules +
        currentRules +
        directionRules +
        chapterRules +
        placeRule +
        'A room in the list is a place too: from a home into its listed kitchen is a move. ' +
        'Either place: its exact name, when it is one of Saved places, whatever the story calls it ("home", "her flat", "the bar"). Whose it is and what it is must fit. ' +
        'Or newPlace: a short name for a place that is not in the list yet, such as somebody else\'s home. ' +
        'inside: the home or building a room is in, or the saved place around a new one.\n' +
        'time: what the story\'s clock says at the end of the Newest beats, as 24-hour "HH:MM". Always give it. It runs on from Now: talk takes minutes, a meal an hour, a night\'s sleep until morning. ' +
        'A memory, a dream, a plan, or a time someone only mentions does not move it.' +
        (was.clock == null ? ' Now has no hour yet: take it from the light, the meals, and what people are doing.' : '') + '\n' +
        'daysLater: how many days after the date in Now that is. Omit on the same date.\n' +
        (anyoneListed
          ? 'people: where everyone is at the end of the Newest beats, one row for every name in In-scene cast (not the player), Also in the scene, and Elsewhere before the Newest beats. ' +
            'now: "here" when they are with the player in person, "phone" when they are only a voice or a message, "away" when they are anywhere else or only talked about. ' +
            'Whoever was here and does nothing is still here, but someone under Also in the scene who has served, answered, or let them by, and gone back to their own business, is away. ' +
            'Whoever leaves, or is left behind when the player goes somewhere, is away. Whoever the player finds there is here.\n'
          : '') +
        (newFaces.length > 0
          ? 'For each name under New, their row in people also has who: what they are and the one thing you notice about them, under 16 words, only as the story shows them ("ferryman on the night boat, two fingers short"); ' +
            'and age: how old they are, or about how old ("13", "fifties").\n'
          : '') +
        (numbersAsked ? 'numbers: exact names from In-scene cast who give the player their number, or take the player\'s, in the Newest beats. Omit if none.\n' : '') +
        `${thingRules ? 'things and the outline come' : 'The outline comes'} only from Newest beats. Recent beats are context.\n` +
        'Omit any key that has nothing new.',
      `World: ${world.title}. Episode ${ctx.episode.number}.\n` +
        `Now: ${nowLine}\n` +
        `Place: ${placeLine}${loc?.currentState ? ` (now: ${loc.currentState})` : ''}\n` +
        `Saved places (indented: inside the one above; in brackets: who lives or works there):\n${placeList || '(none)'}\n` +
        `In-scene cast (current state):\n${castLines || '(nobody on stage)'}\n` +
        (walkOnsHere.length > 0 ? `Also in the scene: ${walkOnsHere.map((g) => g.name.trim()).join(', ')}\n` : '') +
        (mayHaveCome.length > 0 ? `Elsewhere before the Newest beats: ${mayHaveCome.map((p) => p.name.trim()).join(', ')}\n` : '') +
        (newFaces.length > 0 ? `New: ${newFaces.map((g) => g.name.trim()).join(', ')}\n` : '') +
        `\nAlready established in this scene:\n${priorLedger || '(nothing yet)'}\n\n` +
        (thingRules ? `Things:\n${thingList || '(none yet)'}\n\n` : '') +
        (currentRules ? `Outline (★ is the next beat):\n${currentsLiveList(liveCurrentList)}\n\n` : '') +
        (directionRules ? `Directions in force:\n${directionList.map((d, i) => `${i + 1}. ${d.text.trim()}`).join('\n')}\n\n` : '') +
        `Recent beats:\n${digest.slice(-6000)}\n\n` +
        `Newest beats:\n${newest.slice(-4000)}\n\n` +
        `Call keep_scene.`,
      1000 + (suggestRules ? 200 : 0) + (thingRules ? 150 : 0) + Math.min(4, newFaces.length) * 40,
      signal,
      25_000,
      'utility',
      withRequired(newFaces.length > 0 ? withNewFaces(KEEPER_TOOL) : KEEPER_TOOL, ['time', 'scene', ...(placeLine === '(unnamed)' ? [] : ['movedTo']), ...(anyoneListed ? ['people'] : []), ...(suggestRules ? ['suggestions'] : [])])
    );
    const archivistCall = fileCanonNow
      ? utilityJson<unknown>(
        world,
        'You file what happened in an interactive story into its lasting records. Call file_canon. Do not write story prose. ' +
          faceValue +
          'ties: at most 3, only when a relationship clearly shifted. Exact roster names. Omit if none.\n' +
          canonRules +
          memoryRules +
          shiftRules +
          'bonds, goals, and memories come only from Newest beats. Recent beats are context: never grade or file them again.\n' +
          `Omit any key that has nothing new. Each canon line under 220 characters. ${DAY_BY_NAME}`,
        `World: ${world.title}. Episode ${ctx.episode.number}.\n` +
          `Now: ${nowLine}\n` +
          `Place: ${placeLine}${loc?.currentState ? ` (now: ${loc.currentState})` : ''}\n` +
          `In-scene cast (current state):\n${castLines || '(nobody on stage)'}\n\n` +
          `Already established in this scene (do not refile as facts):\n${priorLedger || '(nothing yet)'}\n\n` +
          `Ties in the room:\n${tieLines || '(none filed)'}\n\n` +
          (askShifts ? `Tracked bonds:\n${bondList || '(none)'}\n\nPlayer goals:\n${goalList || '(none)'}\n\n` : '') +
          `Known facts (do not repeat):\n${knownBlock || '(none)'}\n\n` +
          `Open threads:\n${threadBlock || '(none)'}\n\n` +
          `Recent beats:\n${digest.slice(0, 10000)}\n\n` +
          `Newest beats:\n${newestCanon.slice(-8000)}\n\n` +
          `Call file_canon.`,
        (askShifts ? 1400 : 1100) + (memoryRules ? 300 : 0),
        signal,
        30_000,
        'utility',
        ARCHIVIST_TOOL
      )
      : Promise.resolve(null);
    const [kept, filed] = await Promise.allSettled([keeperCall, archivistCall]);
    for (const r of [kept, filed]) {
      if (r.status === 'rejected' && (r.reason as Error)?.name === 'AbortError') throw r.reason;
    }
    if (kept.status === 'rejected') throw kept.reason;
    // A missed archive pass is caught up next time: its mark does not move.
    if (filed.status === 'rejected') logAppError(filed.reason, 'live canon');
    const canonFiled = fileCanonNow && filed.status === 'fulfilled' && filed.value != null;
    const asRow = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
    const result = normalizeLiveMemory({
      ...(canonFiled && filed.status === 'fulfilled' ? asRow(filed.value) : {}),
      ...asRow(kept.value)
    });

    if (textStillFiled && !(await textStillFiled())) return;
    const applied = scenePeople.length > 0
      ? await applyLiveCharacterStateUpdates(scenePeople, result.updates ?? [])
      : 0;
    const tiesApplied = await applyLiveRelationshipUpdates(scenePeople, result.ties ?? [], ctx.characters.map((c) => c.id));
    // Fresh: a place made while the pass was running is not made twice.
    ctx.locations = await db.locations.where('worldId').equals(world.id).toArray();
    const moving = planSceneMove(result.movedTo, resolveScenePlace(ctx.episode, ctx.locations), ctx.locations, ctx.characters, ctx.episode.location);
    let shiftsApplied = 0;
    if (askShifts && canonFiled) {
      const changes = applyTrackedShifts({
        people: scenePeople,
        bonds: result.bonds ?? [],
        goals: result.goals ?? [],
        worldPace: worldBondPace(world.ai),
        stance: storyStanceOf(world),
        moment: false
      });
      const shiftedAt = Date.now();
      for (const change of changes) {
        const patch: Partial<Character> = { updatedAt: shiftedAt };
        if (change.relationships) patch.relationships = change.relationships;
        if (change.goals) patch.goals = change.goals;
        await db.characters.update(change.id, patch);
        const person = scenePeople.find((c) => c.id === change.id);
        if (person && change.relationships) person.relationships = change.relationships;
        if (person && change.goals) person.goals = change.goals;
        shiftsApplied += 1;
      }
    }
    const sceneLedger = capSceneLedger(result.scene);

    // Knowledge names come back short ("Brannoc"); the filter wants the name on the sheet.
    const knowledgeNamed = (result.knowledge ?? []).map((k) => ({
      ...k,
      name: findPerson(inScene, k.name)?.name ?? k.name
    }));
    const extract = rememberedExtract(normalizeLiveCanonExtract({ ...result, knowledge: knowledgeNamed }, {
      existingFacts: existingFactTexts,
      existingThreads: existingThreadTexts,
      inSceneNames,
      episodeFactCount
    }), canonFiled);
    // Taken out of the story, perhaps while this pass ran: nothing more is kept of them.
    const out = outOfStory((await db.worlds.get(world.id)) ?? world, ctx.episode.id, ctx.characters);
    extract.facts = extract.facts.filter((text) => namesIn(text, out).length === 0);
    extract.threads = extract.threads.filter((text) => namesIn(text, out).length === 0);

    const now = Date.now();
    let remembered = 0;
    if (memoryRules) {
      const byPerson = groupMemoryDrafts(result.memories, inScene);
      for (const [id, drafts] of byPerson) {
        const person = inScene.find((c) => c.id === id);
        if (!person) continue;
        // This context may predate the last turn's pass. Post-turn work is queued,
        // so the stored row holds every memory filed so far.
        const stored = (await db.characters.get(id))?.memories ?? person.memories;
        const next = addMemories(stored, drafts, { episodeId: ctx.episode.id, now, day: was.day, makeId: uid });
        if (next.length === (stored?.length ?? 0) && next.every((m, i) => m === stored?.[i])) continue;
        // update() merges, so the score shifts written above are kept.
        await db.characters.update(id, { memories: next, updatedAt: now });
        person.memories = next;
        remembered += 1;
      }
    }
    const newFacts = extract.facts.map((text) => ({
      id: uid(),
      worldId: world.id,
      seasonId: ctx.season.id,
      episodeId: ctx.episode.id,
      text,
      source: 'auto' as const,
      createdAt: now
    }));
    const knowledgeFacts = extract.knowledge.map((k) => {
      const c = findPerson(inScene, k.name);
      const name = c?.name ?? k.name;
      return {
        id: uid(),
        worldId: world.id,
        seasonId: ctx.season.id,
        episodeId: ctx.episode.id,
        text: knowledgeFactLine(name, k.nowKnows),
        source: 'auto' as const,
        createdAt: now
      };
    });
    const newThreads = extract.threads.map((text) => ({
      id: uid(),
      worldId: world.id,
      seasonId: ctx.season.id,
      text,
      openedLabel: `opened S${ctx.season.number} · E${ctx.episode.number}`,
      status: 'open' as const,
      source: 'auto' as const,
      createdAt: now
    }));

    if (liveCanonHasWork(extract)) {
      if (newFacts.length > 0) await db.continuity.bulkAdd(newFacts);
      if (knowledgeFacts.length > 0) await db.continuity.bulkAdd(knowledgeFacts);
      if (newThreads.length > 0) await db.threads.bulkAdd(newThreads);
      // On a move it is unclear which room the condition describes; leave both as they were.
      if (extract.place?.currentState && !moving) {
        await applyPlacePatches(ctx.locations, [extract.place], ctx.episode.locationId);
      }
      for (const k of extract.knowledge) {
        const learned = k.nowKnows?.trim();
        if (!learned) continue;
        const c = findPerson(inScene, k.name) ?? findPerson(ctx.characters.filter((x) => !x.isPlayer), k.name);
        if (!c) continue;
        const nextWall = clearMustNotKnowClause(c.mustNotKnow, learned);
        if (nextWall === c.mustNotKnow) continue;
        await db.characters.update(c.id, { mustNotKnow: nextWall, updatedAt: now });
        c.mustNotKnow = nextWall;
      }
    }
    // Threads the story settled close; one that restates an earlier thread goes.
    if (canonFiled && listedThreads.length > 0) {
      await applyThreadPass(listedThreads, result.threadsDone, result.threadsRepeated);
    }

    const epPatch: Partial<Episode> = {
      liveStateAtChars: chars,
      // Only a pass that filed canon moves the canon mark. Moving it on every per-turn pass
      // meant canon came due only when one turn alone grew past the threshold: almost never.
      ...(canonFiled ? { liveCanonAtChars: chars } : {}),
      updatedAt: now
    };
    if (moving) {
      // What the old room held, and its air, stay behind.
      epPatch.sceneLedger = [];
      epPatch.atmosphereNote = undefined;
    } else if (sceneLedger) {
      epPatch.sceneLedger = sceneLedger;
    }
    // Whoever walked out is no longer in the scene, and whoever came is. On a move the new place sorts out who is there.
    const { gone, came, onPhone, there: company } = whoMoved(result.people, [...inScene, ...walkOnsHere], mayHaveCome);
    const stored = (await db.episodes.get(ctx.episode.id)) ?? ctx.episode;
    // One of the world's background people who came in without a line joins the chapter as a walk-on.
    const joining = came.filter((p): p is EpisodeGuest => 'brief' in p && !stored.guests?.some((g) => g.id === p.id));
    const chapterGuests = [...(stored.guests ?? []), ...joining];
    // Someone young never goes by a guess: what may be told and shown depends on who is there.
    const mayDrift = walkOnsHere.filter((g) => !gone.includes(g) && !youngWalkOn(g));
    const left = [...gone, ...driftedOff(mayDrift, [...ctx.lead, ...ctx.turns])];
    const described = newFaces.length > 0 ? describedGuests(chapterGuests, result.people) : null;
    if (joining.length > 0 || described) epPatch.guests = described ?? chapterGuests;
    if (joining.length > 0) epPatch.activeGuestIds = activeGuests(stored).map((g) => g.id);
    if (!moving && (left.length > 0 || came.length > 0)) {
      const walkOnIds = new Set(chapterGuests.map((g) => g.id));
      const there = [...new Set([...hereIds({ ...ctx, episode: stored }), ...came.map((p) => p.id)])].filter((id) => !left.some((p) => p.id === id));
      epPatch.castIds = there.filter((id) => !walkOnIds.has(id));
      if (chapterGuests.length > 0) epPatch.activeGuestIds = there.filter((id) => walkOnIds.has(id));
    }
    // A voice on the phone heard what the player said, too.
    const line = ctx.turns.filter((t) => t.role === 'user').at(-1);
    const heard = onPhone.filter((p) => !('brief' in p) && latestTurn?.beats?.some((b) => b.speakerId === p.id && !b.via));
    if (line?.seenBy && heard.length > 0) {
      await db.turns.update(line.id, { seenBy: [...new Set([...line.seenBy, ...heard.map((p) => p.id)])] });
    }
    // Texting in company was told to this reply; it is not news to the next one.
    if (ctx.episode.phoneUse?.length) epPatch.phoneUse = undefined;
    // Numbers swapped in the scene: they are in the player's phone now.
    for (const name of numbersAsked ? result.numbers ?? [] : []) {
      const c = findPerson(inScene, name);
      if (c && !c.isPlayer && c.inPhone !== true) {
        await db.characters.update(c.id, { inPhone: true, updatedAt: now });
        c.inPhone = true;
      }
    }
    const ideas = suggestRules ? cleanSuggestions(result.suggestions) : [];
    if (ideas.length > 0 && latestTurn) epPatch.suggestions = { afterTurnId: latestTurn.id, items: ideas };
    if (!moving && extract.place?.atmosphere?.trim()) {
      epPatch.atmosphereNote = extract.place.atmosphere.trim();
    }
    if (liveCurrentList.length > 0 && result.currents?.length) {
      // Apply to the stored list: the author may have edited targets meanwhile.
      const stored = (await db.episodes.get(ctx.episode.id))?.plotTargets;
      const moved = applyCurrentMoves(stored, liveCurrentList, result.currents, turn.direction ? Infinity : 1, latestTurn?.id);
      if (moved) epPatch.plotTargets = moved;
    }
    // A direction that has played out leaves "Directions in force". Applied to the stored list.
    const doneIds = new Set((result.directionsDone ?? [])
      .map((n) => directionList[n - 1]?.id)
      .filter((id): id is string => !!id));
    if (doneIds.size > 0) {
      const stored = (await db.episodes.get(ctx.episode.id))?.directions ?? [];
      epPatch.directions = stored.filter((d) => !doneIds.has(d.id));
    }
    await db.episodes.update(ctx.episode.id, epPatch);
    ctx.episode = { ...ctx.episode, ...epPatch };
    // The clock follows the page, and the reply says when it left off.
    const at = await storyPasses(world.id, ctx.episode.id, (t) => storyMovesOn(t, result, newest));
    if (at && latestTurn && latestTurn.role !== 'user') await db.turns.update(latestTurn.id, { at });
    const arrivals = came.filter((p) => !joining.some((g) => g.id === p.id));
    if (!moving && arrivals.length > 0) onNotice?.(hereNow(arrivals.map((p) => p.name.trim())));
    if (!moving && gone.length > 0) onNotice?.(`${gone.map((p) => p.name.trim()).join(' and ')} ${gone.length > 1 ? 'aren’t' : 'isn’t'} here any more.`);
    if (chapterRules && result.chapterDone) turn.onChapterDone?.();
    if (moving) await applySceneMove(world, ctx, moving, result.people?.length ? company.map((p) => p.id) : undefined);
    if (newFacts.length > 0 || newThreads.length > 0) {
      // Now that it is settled who left, came along or stayed behind.
      const knownBy = sawAll(source, ctx.episode.castIds);
      await Promise.all([
        ...newFacts.map((f) => db.continuity.update(f.id, { knownBy })),
        ...newThreads.map((t) => db.threads.update(t.id, { knownBy }))
      ]);
    }
    // After a move, so something left at the new place finds it.
    const handled = !!thingRules && await saveThings(world.id, result.things, {
      here: new Set([...scenePeople, ...came].map((p) => p.id)),
      ...(loc ? { placeId: loc.id } : {}),
      walkOns: [...(ctx.episode.guests ?? []), ...(ctx.walkOns ?? [])]
    });
    if (handled) ctx.locations = await db.locations.where('worldId').equals(world.id).toArray();
    if (applied > 0 || tiesApplied > 0 || shiftsApplied > 0 || remembered > 0 || handled) {
      const refreshed = await db.characters.where('worldId').equals(world.id).toArray();
      ctx.characters = refreshed;
    }
    if (newFacts.length > 0 || knowledgeFacts.length > 0) {
      ctx.continuity = [...ctx.continuity, ...newFacts, ...knowledgeFacts];
    }
    if (newThreads.length > 0) {
      ctx.threads = [...ctx.threads, ...newThreads];
    }
    liveMemoryFailStreak.delete(world.id);
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    logAppError(e, 'live memory');
    const streak = (liveMemoryFailStreak.get(world.id) ?? 0) + 1;
    liveMemoryFailStreak.set(world.id, streak);
    const warning = liveMemoryFailWarning(streak);
    if (warning) onNotice?.(warning);
    // A single miss stays quiet; the next turn or the wrap catches up.
    else if (fileCanonNow) onNotice?.('Couldn’t update the room — sheets and live memory will catch up at wrap.');
  }
}

/** Live-memory passes that failed in a row, per world. Cleared by one that lands. */
const liveMemoryFailStreak = new Map<string, number>();

/**
 * One miss is noise. Several in a row mean the utility model cannot do this job, and the
 * story is losing track of itself without anyone knowing. Said at 3, then every 5 after.
 */
export function liveMemoryFailWarning(streak: number): string | null {
  if (streak < 3 || (streak - 3) % 5 !== 0) return null;
  return `Story memory has not updated for ${streak} turns: the utility model is not returning usable data. ` +
    'Characters will lose track of what happened. Pick a stronger utility model in Settings.';
}


/**
 * Each person's lines without the questions they already asked and had answered, or the one
 * they asked last time. Null when nothing changed. A beat left with nothing keeps its line.
 */
export function trimAskingBeats(
  beats: TurnBeat[], ctx: { turns: Turn[]; lead?: Turn[]; episode: { id: string } }, playerSaid: string
): TurnBeat[] | null {
  const chapter = [...(ctx.lead ?? []), ...ctx.turns.filter((t) => t.episodeId === ctx.episode.id)];
  const asked = new Set<string>();
  let changed = false;
  const out = beats.map((b) => {
    if (b.role !== 'character' || !b.speakerId || b.via) return b;
    // Only the first line from each person this turn counts as their answer to the move.
    const firstFromThem = !asked.has(b.speakerId);
    asked.add(b.speakerId);
    const line = trimAsking(b.text, {
      settled: settledAsks(chapter, b.speakerId),
      askedLastTime: firstFromThem && endedAsking(chapter, b.speakerId),
      playerSaid
    });
    if (line === b.text || !line.trim()) return b;
    changed = true;
    return { ...b, text: line };
  });
  return changed ? out : null;
}

/** Follow the scene to where the live-state pass says it went. A new place is made, linked, and filled in later. */
async function applySceneMove(
  world: World,
  ctx: Awaited<ReturnType<typeof loadContext>>,
  plan: NonNullable<ReturnType<typeof planSceneMove>>,
  /** Who the page shows there with the player, when the pass said. */
  company?: string[]
): Promise<void> {
  let target: Location;
  const made: Location[] = [];
  if (plan.kind === 'saved') {
    target = plan.place;
  } else {
    const home = plan.home && emptyLocation(world.id, plan.home);
    target = emptyLocation(world.id, { name: plan.name, parentId: home?.id ?? plan.parentId });
    made.push(target, ...(home ? [home] : []));
    await db.locations.bulkAdd(made);
    ctx.locations = [...ctx.locations, ...made];
    // Fill the new sheets in the background; the scene does not wait for them.
    for (const place of made) {
      void fleshOutLocation(world, place, { cast: ctx.characters, places: ctx.locations })
        .then(async (sheet) => {
          const fresh = await db.locations.get(place.id);
          if (!fresh) return;
          const { name: _name, parentId: _parent, ...rest } = sheet;
          await db.locations.update(place.id, { ...withPlaceMarks(fresh, rest), updatedAt: Date.now() });
        })
        .catch(() => undefined);
    }
  }
  const fromId = ctx.episode.locationId ?? null;
  const before = {
    location: ctx.episode.location, locationId: ctx.episode.locationId, title: ctx.episode.title,
    castIds: [...ctx.episode.castIds],
    activeGuestIds: ctx.episode.activeGuestIds ? [...ctx.episode.activeGuestIds] : undefined
  };
  const next = await setScenePlace(ctx.episode.id, target.id);
  if (next) ctx.episode = { ...ctx.episode, ...next };
  const recent = ctx.turns.slice(-2).map((t) => t.text).join('\n');
  const castIds = stageSceneCast({ castIds: ctx.episode.castIds, characters: ctx.characters, place: target, company });
  const guests = ctx.episode.guests ?? [];
  const carried = guests.filter((g) => company
    ? company.includes(g.id)
    : g.name.trim() && new RegExp(`\\b${escapeRe(g.name.trim())}\\b`, 'iu').test(recent));
  const restaged: Partial<Episode> = { castIds, updatedAt: Date.now() };
  if (guests.length > 0) restaged.activeGuestIds = carried.map((g) => g.id);
  await db.episodes.update(ctx.episode.id, restaged);
  ctx.episode = { ...ctx.episode, ...restaged };
  announceSceneMove({
    episodeId: ctx.episode.id,
    fromId,
    toId: target.id,
    toName: target.name.trim(),
    made: made.map((p) => p.id),
    before
  });
}

/**
 * The player move a reply answers: only the line right before it. A Continue or
 * a world turn answers nobody, so an older roll must not decide its rewrite.
 */
export function answeredMove(turns: Turn[], replyAt: number): Turn | undefined {
  const before = replyAt > 0 ? turns[replyAt - 1] : undefined;
  return before?.role === 'user' ? before : undefined;
}

/**
 * Turns whose deltas (scores, memories, the pack) are still ungraded. Normally
 * that is what landed since the last pass. After an edit or rewind the mark is
 * 0 and the canon window may span the whole chapter, so only the newest
 * exchange counts: the last player move onward.
 */
export function turnsToGrade<T extends { role: string; text: string }>(turns: T[], lastStateChars: number): T[] {
  const sinceLastPass = lastStateChars > 0 ? turnsSinceCharMark(turns, lastStateChars) : [];
  if (sinceLastPass.length > 0) return sinceLastPass;
  const lastMoveAt = turns.map((t) => t.role).lastIndexOf('user');
  return lastMoveAt >= 0 ? turns.slice(lastMoveAt) : turns.slice(-2);
}

/** Memory drafts by in-scene person. Names that match nobody here are dropped. */
export function groupMemoryDrafts(
  drafts: MemoryDraft[] | undefined,
  inScene: Array<Pick<Character, 'id' | 'name' | 'aliases'>>
): Map<string, MemoryDraft[]> {
  const out = new Map<string, MemoryDraft[]>();
  for (const draft of drafts ?? []) {
    if (!draft.text?.trim()) continue;
    const person = findPerson(inScene, draft.name);
    if (!person) continue;
    out.set(person.id, [...(out.get(person.id) ?? []), draft]);
  }
  return out;
}

/** Longest scene ledger we will carry into a prompt. */
export const SCENE_LEDGER_CAP = 8;

/**
 * Clean a scene ledger from the tracker.
 * Returns null when the model gave nothing usable, so the prior ledger survives
 * rather than being wiped by a bad parse.
 */
export function capSceneLedger(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const text = item.trim().replace(/\s+/g, ' ').slice(0, 120);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= SCENE_LEDGER_CAP) break;
  }
  return out.length > 0 ? out : null;
}

/** Values the state tracker may return to mean "this no longer applies". */
const STATE_CLEAR_WORDS = new Set(['none', 'clear', 'n/a', 'na', '-', '—', 'nothing', 'resolved']);

/**
 * Resolve one patched state field.
 * Omitted keeps the prior value; an explicit clear word empties it, so a mood or
 * injury does not follow a character for the rest of the episode.
 */
export function mergeStateField(patch: string | undefined, prior: string): string {
  if (patch === undefined) return prior;
  const next = patch.trim();
  if (!next) return prior;
  if (STATE_CLEAR_WORDS.has(next.toLowerCase().replace(/[.!]$/, ''))) return '';
  return next;
}

/** Merge live state patches onto cast cards (exported for tests). */
export async function applyLiveCharacterStateUpdates(
  cast: Character[],
  updates: Array<{
    name?: string;
    goal?: string;
    emotion?: string;
    location?: string;
    condition?: string;
    /** What they have on now, when they change or lose clothes. */
    wearing?: string;
  }>
): Promise<number> {
  let applied = 0;
  const now = Date.now();
  const player = cast.find((c) => c.isPlayer);
  const playerNames = player ? [player.name, player.name.trim().split(/\s+/)[0] ?? '', ...(player.aliases ?? [])] : [];
  // An answer to get out of the player is not a person's own aim, so it is never kept as one.
  const ownAim = (goal: string | undefined) => (goal && pressesPlayer(goal, playerNames) ? undefined : goal);
  for (const u of updates) {
    const c = findPerson(cast, u.name);
    if (!c) continue;
    // The player's goals and feelings are theirs to set; only what they wear is tracked.
    const wearing = mergeStateField(u.wearing, c.state.wearing ?? '');
    const state: CharacterState = c.isPlayer
      ? { ...c.state }
      : {
        goal: mergeStateField(ownAim(u.goal), ownAim(c.state.goal) ?? ''),
        emotion: mergeStateField(u.emotion, c.state.emotion),
        location: mergeStateField(u.location, c.state.location),
        condition: mergeStateField(u.condition, c.state.condition)
      };
    if (wearing) state.wearing = wearing;
    else delete state.wearing;
    if (
      state.goal === c.state.goal &&
      state.emotion === c.state.emotion &&
      state.location === c.state.location &&
      state.condition === c.state.condition &&
      (state.wearing ?? '') === (c.state.wearing ?? '')
    ) {
      continue;
    }
    await db.characters.update(c.id, { state, updatedAt: now });
    c.state = state;
    applied++;
  }
  return applied;
}

/** Patch one outbound tie when live play makes it obvious. Null if nothing changed. */
export function mergeLiveRelationshipPatch(
  from: Character,
  to: Character,
  patch: { kind?: string; note?: string },
  castIds: string[]
): Relationship[] | null {
  if (from.id === to.id) return null;
  const existing = from.relationships.find((r) => r.targetId === to.id);
  // A tracked bond moves by score. The model's kind cannot jump it.
  if (existing?.track) return null;
  const kind = (patch.kind ?? '').trim();
  const note = (patch.note ?? '').trim();
  if (!kind && !note) return null;
  const nextKind = kind || existing?.kind || 'linked';
  const nextNote = note || existing?.note || '';
  if (existing && existing.kind === nextKind && existing.note === nextNote) return null;
  return normalizeRelationships(
    [
      ...from.relationships.filter((edge) => edge.targetId !== to.id),
      { targetId: to.id, kind: nextKind, note: nextNote }
    ],
    castIds,
    from.id
  );
}

export async function applyLiveRelationshipUpdates(
  people: Character[],
  ties: Array<{ from?: string; to?: string; kind?: string; note?: string }>,
  castIds: string[] = people.map((c) => c.id)
): Promise<number> {
  let applied = 0;
  const now = Date.now();
  const ids = castIds;
  const byName = (raw?: string) => findPerson(people, raw);
  for (const t of ties.slice(0, 3)) {
    const from = byName(t.from);
    const to = byName(t.to);
    if (!from || !to) continue;
    const next = mergeLiveRelationshipPatch(from, to, t, ids);
    if (!next) continue;
    await db.characters.update(from.id, { relationships: next, updatedAt: now });
    from.relationships = next;
    applied++;
  }
  return applied;
}

/** Write wrap place patches onto location cards. Scene location matches by id first. */
export async function applyPlacePatches(
  locations: Location[],
  patches: PlacePatch[],
  sceneLocationId?: string | null
): Promise<number> {
  let applied = 0;
  const now = Date.now();
  const used = new Set<string>();
  for (let i = 0; i < patches.length; i++) {
    const patch = patches[i];
    if (!patch.currentState?.trim()) continue;
    const loc = matchLocationForPatch(
      locations,
      patch,
      i === 0 ? sceneLocationId : undefined
    );
    if (!loc || used.has(loc.id)) continue;
    const next = mergeLocationPatch(loc, patch);
    if (next.currentState === loc.currentState) continue;
    await db.locations.update(loc.id, { currentState: next.currentState, updatedAt: now });
    loc.currentState = next.currentState;
    used.add(loc.id);
    applied++;
  }
  return applied;
}

/**
 * File a previously-on wrap when the user skips full review.
 * Recap always lands; a thin facts/threads/state pass runs after and fails open.
 */
export const SOFT_WRAP_FACT_CAP = 3;
export const SOFT_WRAP_THREAD_CAP = 2;
const SOFT_WRAP_STALE_CAP = 6;

export interface SoftWrapExtract {
  facts: string[];
  threads: string[];
  characterUpdates: EpisodeWrapCharacterUpdate[];
  place: PlacePatch | null;
  /** Near-copies of facts this chapter made false. */
  staleFacts: string[];
}

/** Cap extract rows and drop updates for people not in the scene. */
export function capSoftWrapExtract(
  raw: {
    facts?: string[];
    threads?: string[];
    characterUpdates?: Array<{
      name?: string;
      goal?: string;
      emotion?: string;
      location?: string;
      condition?: string;
    }>;
    place?: { name?: string; currentState?: string; atmosphere?: string };
    staleFacts?: string[];
  },
  inSceneNames: Set<string>
): SoftWrapExtract {
  // Straight from the model: shape it before trusting it, or one odd field loses the chapter close.
  const facts = textList(raw.facts).map((f) => f.trim()).filter(Boolean).slice(0, SOFT_WRAP_FACT_CAP);
  const threads = textList(raw.threads).map((t) => t.trim()).filter(Boolean).slice(0, SOFT_WRAP_THREAD_CAP);
  const characterUpdates: EpisodeWrapCharacterUpdate[] = [];
  for (const u of rowList<NonNullable<typeof raw.characterUpdates>[number]>(raw.characterUpdates)) {
    const name = (u.name ?? '').trim();
    if (!name || !inSceneNames.has(name.toLowerCase())) continue;
    characterUpdates.push({
      name,
      goal: u.goal?.trim() || undefined,
      emotion: u.emotion?.trim() || undefined,
      location: u.location?.trim() || undefined,
      condition: u.condition?.trim() || undefined
    });
  }
  const staleFacts = textList(raw.staleFacts)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, SOFT_WRAP_STALE_CAP);
  return { facts, threads, characterUpdates, place: normalizePlacePatch(raw.place), staleFacts };
}

/** Drop facts/threads already on file so Skip wrap does not duplicate live canon. */
export function dedupeSoftWrapExtract(
  extract: SoftWrapExtract,
  existingFacts: string[],
  existingThreads: string[]
): SoftWrapExtract {
  return {
    ...extract,
    facts: novelLines(extract.facts, existingFacts, SOFT_WRAP_FACT_CAP),
    threads: novelLines(extract.threads, existingThreads, SOFT_WRAP_THREAD_CAP)
  };
}

export async function fileSoftWrapContinuity(
  world: World,
  season: Season,
  episode: Episode,
  extract: SoftWrapExtract
): Promise<void> {
  const existingRows = await db.continuity.where('seasonId').equals(season.id).toArray();
  const stale = selectStaleFactTexts(
    extract.staleFacts,
    existingRows.map((f) => f.text),
    SOFT_WRAP_STALE_CAP
  );
  const removed = new Set<string>();
  if (stale.length > 0) {
    const doomed = existingRows.filter((row) =>
      !row.pinned && stale.some((line) => line.trim().toLowerCase() === row.text.trim().toLowerCase())
    );
    for (const row of doomed) removed.add(row.id);
    if (doomed.length > 0) {
      await recordTombstones(doomed.map((row) => ({
        table: 'continuity' as const,
        id: row.id,
        worldId: row.worldId,
        seasonId: row.seasonId,
        episodeId: row.episodeId,
        payload: row
      })));
      await db.continuity.bulkDelete(doomed.map((row) => row.id));
    }
  }
  const knownBy = thereThroughout(await db.turns.where('episodeId').equals(episode.id).sortBy('createdAt'), episode.castIds);
  const existingFacts = existingRows.filter((row) => !removed.has(row.id)).map((f) => f.text);
  const openThreads = await db.threads
    .where('seasonId')
    .equals(season.id)
    .filter((t) => t.status === 'open')
    .toArray();
  extract = dedupeSoftWrapExtract(extract, existingFacts, openThreads.map((t) => t.text));
  const now = Date.now();
  if (extract.facts.length > 0) {
    await db.continuity.bulkAdd(
      extract.facts.map((text) => ({
        id: uid(), worldId: world.id, seasonId: season.id, episodeId: episode.id,
        text, source: 'auto' as const, knownBy, createdAt: now
      }))
    );
  }
  if (extract.threads.length > 0) {
    await db.threads.bulkAdd(
      extract.threads.map((text) => ({
        id: uid(), worldId: world.id, seasonId: season.id, text,
        openedLabel: `opened S${season.number} · E${episode.number}`,
        status: 'open' as const, source: 'auto' as const, knownBy, createdAt: now
      }))
    );
  }
  if (extract.characterUpdates.length > 0) {
    const cast = await db.characters.where('worldId').equals(world.id).toArray();
    await applyLiveCharacterStateUpdates(cast, extract.characterUpdates);
  }
  if (extract.place?.currentState) {
    const locations = await db.locations.where('worldId').equals(world.id).toArray();
    await applyPlacePatches(locations, [extract.place], episode.locationId);
  }
}

/** How much of a chapter its close is read from. */
const CLOSE_DIGEST_CHARS = 14_000;

/**
 * The chapter the model should read at End chapter: how it ended, and as much of what came
 * before as still fits. The next chapter starts from the ending, so it is never the part cut.
 */
export function chapterCloseDigest(
  turns: Turn[],
  characters: Character[],
  guests: EpisodeGuest[] = [],
  chars = CLOSE_DIGEST_CHARS
): string {
  if (turns.length === 0) return '';
  const mark = '--- End of the chapter ---';
  const tailCount = Math.min(4, turns.length);
  const earlier = turns.slice(0, turns.length - tailCount);
  const close = compressOmittedTurns(turns.slice(-tailCount), characters, guests, Math.floor(chars * 0.6));
  if (earlier.length === 0) return close;
  const head = compressOmittedTurns(earlier, characters, guests, chars - close.length - mark.length - 40);
  return [head, mark, close].filter(Boolean).join('\n\n');
}

export interface SoftWrapCommit {
  wrap: EpisodeWrap;
  /** Fresh weather for the next chapter. Omitted when the close did not name any. */
  atmosphereNote?: string;
  /** The season's main line came to its end in this chapter. */
  seasonTold?: boolean;
}

const RECAP_RULES =
  'Summarize a chapter of an interactive story for a previously-on card. ' +
  `Write 80–160 words in past tense, and include how the chapter ended. ${DAY_BY_NAME} No dialogue quotes.`;
const chapterLabel = (episode: Pick<Episode, 'number' | 'title'>) => `Chapter ${episode.number}${episode.title ? ` (${episode.title})` : ''}`;

/**
 * Recap plus a thin continuity pass for End chapter.
 * Does not open the next episode — Story does, with the atmosphere note and pending targets.
 * A saved recap is kept. The fact pass still runs, and novel lines are not inserted twice.
 */
export async function commitSoftEpisodeWrap(
  world: World,
  season: Season,
  episode: Episode,
  /** Days until the next chapter: 0 when the same evening goes on. */
  gapDays = worldCalendar(world).episodeAdvanceDays
): Promise<SoftWrapCommit> {
  const turns = await db.turns.where('episodeId').equals(episode.id).sortBy('createdAt');
  const characters = await db.characters.where('worldId').equals(world.id).toArray();
  const guests = episode.guests ?? [];
  const close = chapterCloseDigest(turns, characters, guests);
  const summary = episode.runningSummary?.trim() ?? '';
  const endsOn = storyMoment(world, { day: episodeSceneDay(episode, worldCalendar(world)) });
  let recap = episode.wrap?.recap?.trim() ?? '';
  if (!recap) {
    if (close.trim()) {
      try {
        const { provider, model } = utilityModelFor(world);
        const context = summary
          ? `Mid-chapter summary (context only — the close is how the chapter ended):\n${summary}\n\n`
          : '';
        const { text } = await streamChat({
          provider,
          model,
          system: `${RECAP_RULES} No preamble.`,
          messages: [{ role: 'user', content: `World: ${world.title}. ${chapterLabel(episode)}. It ends on ${endsOn}.\n\n${context}${close}` }],
          maxTokens: 400
        });
        recap = text.trim();
      } catch (e) {
        logAppError(e, 'soft wrap recap');
      }
    }
    if (!recap) {
      const last = turns.slice(-3).map((t) => t.text.trim()).filter(Boolean);
      recap = last.length > 0
        ? `Chapter ${episode.number} ended. Last of it: ${last.map((t) => t.slice(0, 120)).join(' / ')}`
        : `Chapter ${episode.number} ended without a filed summary.`;
    }
    recap = recap.slice(0, 1200);
    const wrap: EpisodeWrap = { recap, beats: [], guestEffects: [] };
    await db.episodes.update(episode.id, { wrap, updatedAt: Date.now() });
    episode = { ...episode, wrap };
  }

  let wrap = episode.wrap!;
  let atmosphereNote: string | undefined;
  const locations = await db.locations.where('worldId').equals(world.id).toArray();
  const walkOns = guests.filter((g) => g.name.trim());
  const playerName = characters.find((c) => c.isPlayer)?.name.trim() || 'the player';
  const inScene = characters.filter((c) => episode.castIds.includes(c.id) && !c.isPlayer);
  const inSceneNames = new Set(inScene.map((c) => c.name.trim().toLowerCase()).filter(Boolean));
  // People elsewhere take their turn alongside the continuity pass. The two write
  // disjoint cards (present vs absent), so they can run at once.
  const offscreen = fileOffscreenLife(world, episode, characters, recap, gapDays);
  const source = close.trim() || recap;
  // A world with a lorebook has it grow with the story.
  const lore = (await db.worlds.get(world.id))?.lore ?? [];
  const toldSeason = currentsOn(world) ? reviewPlan(world, season, episode, { recap, source }) : Promise.resolve(false);
  // What the chapter's notes left open: the close is when small things stop being open.
  const [known, open] = await Promise.all([
    db.continuity.where('seasonId').equals(season.id).sortBy('createdAt'),
    db.threads.where('seasonId').equals(season.id).filter((t) => t.status === 'open' && !t.pinned && t.source !== 'manual').sortBy('createdAt')
  ]);
  const openThreads = open.slice(-LISTED_THREAD_CAP);
  try {
    const result = await utilityJson<{
      facts?: string[];
      threads?: string[];
      staleFacts?: string[];
      characterUpdates?: Array<{
        name?: string;
        goal?: string;
        emotion?: string;
        location?: string;
        condition?: string;
      }>;
      place?: { name?: string; currentState?: string; atmosphere?: string };
      walkOns?: unknown;
      lore?: unknown;
      open?: unknown;
      title?: unknown;
      line?: unknown;
    }>(
      world,
      'You are a continuity editor filing the end of a chapter. Call return_json with this shape: ' +
      '{"title":"...","line":"...","facts":["..."],"threads":["..."],"staleFacts":["..."],' +
      '"characterUpdates":[{"name":"<exact name of someone present>","goal":"","emotion":"","location":"","condition":""}],' +
      '"place":{"name":"<place>","currentState":"<how the room is left>","atmosphere":"<weather now, or empty>"}' +
      (walkOns.length > 0
        ? ',"walkOns":[{"name":"<exact name from Walk-ons>","role":"<what they are, a few words>","brief":"<looks, and the one thing you notice about them>",' +
          '"age":"<how old, or about how old>","voice":"<how they talk, a few words>","place":"<the saved place they belong to, or empty>",' +
          `"happened":"<what passed between them and ${playerName}, one line, or empty>","again":"<yes or no>"}]`
        : '') +
      (lore.length > 0 ? ',"lore":[{"name":"","text":"","now":""}]' : '') +
      (openThreads.length > 0 ? ',"open":[{"n":1,"still":"<yes or no>"}]' : '') +
      '}. ' +
      'title: what a novel would call this chapter, 2-6 words, from what happened in it. ' +
      'line: the chapter in one sentence of at most 25 words, naming who did what and what it changed. ' +
      `facts: at most ${SOFT_WRAP_FACT_CAP}, only what a chapter weeks from now would get wrong without it (a secret come out, an injury, a promise, a debt, something decided) and is not under Known facts. Most chapters have one or none. ${DAY_BY_NAME} ` +
      `threads: at most ${SOFT_WRAP_THREAD_CAP}, only what this chapter leaves open that somebody will still care about then, and that is not listed. ` +
      'staleFacts: Known facts this chapter made false, in their existing wording. Omit if none. ' +
      (openThreads.length > 0
        ? 'open: one row for every number under Open threads. still: "yes" when somebody in the story would still care about it weeks from now; "no" when it has been settled or overtaken, or was only ever something small. '
        : '') +
      'characterUpdates: only named people who are present; omit empties. ' +
      'place.currentState: lasting physical condition of the place as left; omit if nothing changed. ' +
      'place.atmosphere: the weather or time of day the next chapter should open on; omit if unchanged. ' +
      (walkOns.length > 0
        ? `walkOns: one row for every name under Walk-ons, only from what the chapter shows. again: "yes" when they have a reason to turn up again: something is unfinished between them and ${playerName}, or they have a post or a place the story goes back to. ` +
          '"no" for whoever was passing, or did their job once. Most are "no". '
        : '') +
      (lore.length > 0
        ? 'lore: what the chapter showed of the world itself that later chapters must keep to: how something works there, a group, a family, a custom, something in its past. Never what happened in the chapter, and never one person or place. ' +
          'Most chapters add none, and none adds more than two. text: under 60 words, starting with what it is, as anyone there could tell it. ' +
          'For something already in the Lorebook that this chapter changed: its exact name there, and now: how it stands since, in one line. '
        : '') +
      'Do not invent people, relationships, or calendar hits.',
      `World: ${world.title}. Chapter ${episode.number}. It ends on ${endsOn}.\n` +
      `Place: ${episode.location || '(unnamed)'}\n` +
      `Time before the next chapter: ${gapPhrase(gapDays)}.\n` +
      `Present: ${inScene.map((c) => c.name).join(', ') || '(none)'}\n` +
      (walkOns.length > 0
        ? `Walk-ons: ${walkOns.map(walkOnTag).join('; ')}\nSaved places: ${locations.map((l) => l.name.trim()).filter(Boolean).slice(0, 40).join(', ') || '(none)'}\n`
        : '') +
      (lore.length > 0 ? `Lorebook:\n${loreBrief(lore, `${recap}\n${source}`, 1400)}\n` : '') +
      (known.length > 0 ? `Known facts:\n${known.slice(-30).map((f) => `- ${f.text}`).join('\n')}\n` : '') +
      (openThreads.length > 0 ? `Open threads:\n${openThreads.map((t, i) => `${i + 1}. ${t.text}`).join('\n')}\n` : '') + '\n' +
      (summary ? `Mid-chapter summary (context only):\n${summary}\n\n` : '') +
      `Recap:\n${recap}\n\nChapter material, ending included:\n${source}`,
      1400 + Math.min(6, walkOns.length) * 130 + (lore.length > 0 ? 300 : 0) + openThreads.length * 14,
      undefined,
      45_000,
      'wrap'
    );
    const capped = capSoftWrapExtract(result, inSceneNames);
    atmosphereNote = capped.place?.atmosphere?.trim() || undefined;
    wrap = await nameChapter(episode, locations, wrap, result);
    await keepWalkOns(world, episode, characters, locations, rowList<WalkOnFiling>(result.walkOns));
    const learned = lore.length > 0 ? rowList<LoreFiling>(result.lore) : [];
    if (learned.length > 0) {
      const taken = [...characters, ...guests, ...locations].map((x) => x.name);
      await changeLore(world.id, (list) => loreAfterChapter(list, learned, taken, uid, episode.id));
    }
    const settled = rowList<{ n?: unknown; still?: unknown }>(result.open)
      .filter((row) => /^\s*(?:no|false)\b/i.test(String(row.still ?? ''))).map((row) => Math.round(Number(row.n)));
    await applyThreadPass(openThreads, settled);
    await fileSoftWrapContinuity(world, season, episode, capped);
  } catch (e) {
    logAppError(e, 'soft wrap continuity');
    // Whoever the story has already described is not lost with the filing.
    await keepWalkOns(world, episode, characters, locations, walkOns.map((g) => ({ name: g.name, again: 'yes' }))).catch(() => undefined);
  }

  const beats = await offscreen;
  if (beats.length > 0) {
    wrap = { ...wrap, offscreen: beats };
    await db.episodes.update(episode.id, { wrap, updatedAt: Date.now() });
  }

  return { wrap, ...(atmosphereNote ? { atmosphereNote } : {}), ...(await toldSeason ? { seasonTold: true } : {}) };
}

/** A closed chapter gets its line in the story so far, and a title when it only had the name of a place. */
async function nameChapter(episode: Episode, locations: Location[], wrap: EpisodeWrap, filed: { title?: unknown; line?: unknown }): Promise<EpisodeWrap> {
  const said = (v: unknown, max: number) => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().replace(/^["“](.*)["”]$/, '$1').slice(0, max);
  const line = said(filed.line, 240);
  const title = said(filed.title, 80);
  const was = episode.title?.trim().toLowerCase() ?? '';
  const unnamed = !was || [episode.location, ...locations.map((l) => l.name)].some((name) => name?.trim().toLowerCase() === was);
  if (!line && !(title && unnamed)) return wrap;
  const next = line ? { ...wrap, line } : wrap;
  await db.episodes.update(episode.id, { wrap: next, ...(title && unnamed ? { title } : {}), updatedAt: Date.now() });
  return next;
}

/** The world remembers a closing chapter's walk-ons: what passed with those it knew, and whoever may turn up again. */
async function keepWalkOns(world: World, episode: Episode, characters: Character[], locations: Location[], rows: WalkOnFiling[]): Promise<void> {
  if (!episode.guests?.length) return;
  await changeWalkOns(world.id, (list) => walkOnsAfterChapter(list, episode.guests ?? [], rows, {
    episodeId: episode.id,
    cast: characters,
    placeId: (name) => (name ? samePlace(name, locations, { people: characters })?.id : undefined),
    now: Date.now()
  }));
}

/**
 * Off-screen turns for people who were not in this chapter: where they went,
 * what they want now, and what they remember of it. Filed once per chapter; a
 * retried End chapter does not move anyone twice. Never throws.
 */
async function fileOffscreenLife(
  world: World,
  episode: Episode,
  characters: Character[],
  recap: string,
  gapDays: number
): Promise<OffscreenBeat[]> {
  if (!offscreenLifeOn(world) || episode.wrap?.offscreen) return [];
  try {
    const movers = pickOffscreenCast(characters, episode.castIds, recap);
    if (movers.length === 0) return [];
    const locations = await db.locations.where('worldId').equals(world.id).toArray();
    const present = characters.filter((c) => episode.castIds.includes(c.id));
    const raw = await utilityJson<unknown>(
      world,
      OFFSCREEN_SYSTEM,
      offscreenPrompt({
        world,
        movers,
        everyone: characters,
        presentNames: present.map((c) => c.name).filter(Boolean),
        placeNames: locations.map((l) => l.name).filter(Boolean),
        recap,
        gapDays
      }),
      1600,
      undefined,
      45_000,
      'wrap'
    );
    const results = cleanOffscreen(raw, movers);
    const now = Date.now();
    for (const r of results) {
      // Read fresh: the card may have changed since the chapter loaded.
      const card = await db.characters.get(r.character.id);
      if (!card) continue;
      const state = {
        ...card.state,
        goal: mergeStateField(r.state.goal, card.state.goal),
        emotion: mergeStateField(r.state.emotion, card.state.emotion),
        location: mergeStateField(r.state.location, card.state.location)
      };
      const memories = addMemories(card.memories, r.memories, { episodeId: episode.id, now, day: episodeSceneDay(episode, worldCalendar(world)), makeId: uid });
      await guardStorage(() => db.characters.update(card.id, { state, memories, updatedAt: now }));
    }
    return results.map((r) => r.beat);
  } catch (e) {
    logAppError(e, 'off-screen life');
    return [];
  }
}

/** Outlines being drafted: whoever asks meanwhile waits for the same one. */
const draftingCurrents = new Map<string, Promise<number>>();

/** Replies in a chapter before it may close on its own (a long chapter may close sooner). */
const CHAPTER_MIN_REPLIES = 14;

let turnoverInFlight: Promise<unknown> | null = null;

/** Said once, when the season's main line has been told. The story may go on as long as the player likes. */
export const SEASON_TOLD_NOTE = 'That was the end of this season’s main story. Play on as long as you like; “Start a sequel” in the menu opens the next season.';

/**
 * Close a chapter and open the next: the recap and off-screen life, then a new chapter carrying
 * the unfinished outline, the author's targets, and the directions in force. End chapter does
 * this by hand; the keeper does it on its own at a scene's close (automatic), at the same hour.
 */
export async function turnChapterOver(
  world: World,
  season: Season,
  episodeId: string,
  opts: { automatic?: boolean; onNotice?: (message: string) => void; /** A plan to open on. */ nextDay?: number; nextClock?: number } = {}
): Promise<{ next: Episode; movedOn: string[]; seasonTold: boolean } | null> {
  const close = async () => {
    const current = await db.episodes.get(episodeId);
    if (!current || current.status === 'ended') return null;
    const hasTurns = (await db.turns.where('episodeId').equals(episodeId).count()) > 0;
    let atmosphereNote: string | undefined;
    let movedOn: string[] = [];
    let seasonTold = false;
    const day = episodeSceneDay(current, worldCalendar(world));
    // An automatic chapter is a page turn, not a time skip.
    const nextDay = opts.automatic ? day : opts.nextDay == null ? null : Math.max(day, opts.nextDay);
    if (hasTurns) {
      const filed = await commitSoftEpisodeWrap(world, season, current, nextDay == null ? undefined : nextDay - day);
      atmosphereNote = filed.atmosphereNote;
      movedOn = (filed.wrap.offscreen ?? []).map((o) => o.name);
      seasonTold = !!filed.seasonTold;
    }
    const after = (await db.episodes.get(episodeId)) ?? current;
    const carried = pendingPlotTargets(after.plotTargets);
    // A page turn leaves whoever is there where they are, the walk-ons too, as the world now knows them.
    const known = opts.automatic && after.guests?.length ? (await db.worlds.get(world.id))?.walkOns ?? [] : [];
    const stillHere = opts.automatic
      ? activeGuests(after).map((g) => {
        const kept = known.find((w) => w.id === g.id);
        return kept ? { ...asGuest(kept), placeId: g.placeId ?? kept.placeId } : g;
      })
      : [];
    const next = await nextEpisode(after, {
      ...(stillHere.length > 0 ? { guests: stillHere } : {}),
      ...(atmosphereNote ? { atmosphereNote } : {}),
      ...(carried.length > 0 ? { plotTargets: carried } : {}),
      ...(after.directions?.length ? { directions: after.directions } : {}),
      ...(nextDay == null ? {} : { storyDayEnd: day, nextStoryDay: nextDay }),
      ...(opts.nextClock == null ? {} : { nextClock: opts.nextClock })
    });
    await daysWentBy(world.id, day, episodeSceneDay(next, worldCalendar(world)));
    if (opts.automatic) {
      const title = ownTitle(after);
      const closes = `Chapter ${current.number}${title ? `, “${title}”,` : ''} closes here`;
      opts.onNotice?.((movedOn.length > 0
        ? `${closes}. While you were away, ${namesPhrase(movedOn)} went on with their lives.`
        : `${closes}; the story goes on in chapter ${next.number}.`) + (seasonTold ? ` ${SEASON_TOLD_NOTE}` : ''));
    }
    return { next, movedOn, seasonTold };
  };
  // A page that turned by itself can be turned back while the new one is empty (see openAgain).
  const run = opts.automatic
    ? whatChanged(world.id, [], close).then(async ({ result, diff }) => {
      if (result) await keepClosing(world.id, episodeId, { diff: withoutChats(diff), nextId: result.next.id });
      return result;
    })
    : close();
  turnoverInFlight = run;
  try {
    return await run;
  } finally {
    if (turnoverInFlight === run) turnoverInFlight = null;
  }
}

/** Outline the chapter before its first reply, waiting at most a little: a slow model must not hold up play. */
async function outlineBeforeWriting(world: World, season: Season, episodeId: string, signal?: AbortSignal): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    draftChapterCurrents(world, season, episodeId, { signal }),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, OUTLINE_WAIT_MS);
      // An outline already under way is not this reply's to stop, but Stop does not wait for it.
      signal?.addEventListener('abort', () => resolve(), { once: true });
    })
  ]);
  if (timer) clearTimeout(timer);
}

const OUTLINE_WAIT_MS = 30_000;

interface OutlineCall { force?: boolean; signal?: AbortSignal }

/**
 * Draft this chapter's currents from the season's plan and the story so far: people's goals, the
 * date and what is coming up, the last chapter and what happened off-screen, and what has happened
 * here. Runs once per chapter; `force` redrafts now (the Journal's Redraft). Returns how many were
 * drafted. Never throws unless forced.
 */
export function draftChapterCurrents(world: World, season: Season, episodeId: string, opts: OutlineCall = {}): Promise<number> {
  const running = draftingCurrents.get(episodeId);
  if (running) return running;
  const run = outlineChapter(world, season, episodeId, opts).finally(() => draftingCurrents.delete(episodeId));
  draftingCurrents.set(episodeId, run);
  return run;
}

async function outlineChapter(world: World, opened: Season, episodeId: string, opts: OutlineCall): Promise<number> {
  if (!currentsOn(world)) return 0;
  const episode = await db.episodes.get(episodeId);
  if (!episode || episode.status !== 'active') return 0;
  if (!opts.force && episode.currentsAt) return 0;
  try {
    const season = await withPlan(world, opened, opts.signal);
    const [ctx, chapters] = await Promise.all([
      loadContext(world, season, episode), db.episodes.where('seasonId').equals(season.id).toArray()
    ]);
    const cal = worldCalendar(world);
    const day = episodeSceneDay(episode, cal);
    const parts = partsForDay(cal, day);
    const stance = storyStanceOf(world);
    const player = ctx.characters.find((c) => c.isPlayer);
    const dueEvents = worldCalendarEventPrefs(world).enabled
      ? ctx.calendarEvents
        .filter((e) => (e.status === 'scheduled' || e.status === 'due') && e.storyDay >= day && e.storyDay <= day + (season.storyline ? 60 : 14))
        .sort((a, b) => a.storyDay - b.storyDay)
      : [];
    const authorTargets = [
      ...(episode.plotTargets ?? []).filter((t) => !isCurrent(t)),
      ...(season.plotTargets ?? [])
    ].filter((t) => t.status === 'pending' && t.text.trim()).map((t) => t.text.trim());
    const chapterSoFar = episode.runningSummary?.trim() ||
      compressOmittedTurns(ctx.turns.slice(-10), ctx.characters, episode.guests ?? []);

    const raw = await utilityCall<unknown>({
      world,
      system: currentsSystem(stance, !!season.storyline),
      user: currentsPrompt({
        world,
        stance,
        today: storyMoment(world, storyNow(episode, cal)),
        timeOfYear: timeOfYearLine(parts.monthName, parts.monthIndex, cal.months.length, cal.system),
        dueEvents,
        todayDay: day,
        premise: season.premise ?? '',
        ...(season.storyline ? {
          plan: planForOutline(season.storyline, (id) => chapters.find((e) => e.id === id)?.number),
          places: ctx.locations.map((l) => l.name.trim()).filter(Boolean)
        } : {}),
        around: ctx.walkOns.map(walkOnTag),
        out: ctx.out,
        things: keepsThings(world, ctx.characters, ctx.locations) ? thingsBrief(ctx.characters, ctx.locations, 10) : '',
        authorTargets,
        earlierCurrents: liveCurrents(episode.plotTargets),
        soFar: soFarLines(ctx.priorEpisodes.slice(0, -1), 2400),
        priorRecap: ctx.priorEpisode?.wrap?.recap ?? '',
        meanwhile: offscreenLines(ctx.priorEpisode?.wrap?.offscreen),
        chapterSoFar,
        threads: ctx.threads.map((t) => t.text),
        people: ctx.characters,
        presentIds: episode.castIds,
        playerName: player?.name ?? ''
      }),
      // What a chapter is about is writing, so the writing model outlines it.
      maxTokens: 1400, signal: opts.signal, timeoutMs: 60_000, create: 'write'
    });
    const drafted = cleanCurrents(raw, {
      names: [...ctx.characters, ...ctx.walkOns].map((p) => p.name).filter(Boolean),
      playerName: player?.name ?? '',
      cap: stanceGuide(stance).max,
      makeId: uid
    }).filter((beat) => namesIn(beat.text, ctx.out).length === 0);
    // Read again: the author may have edited targets while the call ran.
    const fresh = await db.episodes.get(episodeId);
    if (!fresh || fresh.status !== 'active') return 0;
    await guardStorage(() => db.episodes.update(episodeId, {
      plotTargets: withCurrents(fresh.plotTargets, drafted),
      currentsAt: Date.now(),
      updatedAt: Date.now()
    }));
    return drafted.length;
  } catch (e) {
    if (opts.force) throw e;
    if ((e as Error).name !== 'AbortError') logAppError(e, 'chapter currents');
    return 0;
  }
}

// ---------- Changing what is written ----------

const chapterLines = (episodeId: string): Promise<Turn[]> => db.turns.where('episodeId').equals(episodeId).sortBy('createdAt');

/** A change to the story, and what putting it back takes. */
export interface StoryUndo {
  episodeId: string;
  /** The lines it took out. */
  removed: Turn[];
  diff: StoryDiff;
  /** The page it turned back, so that it can be turned back again after an undo. */
  closing?: TurnCheckpoint;
  /** The latest reply it changed: what that causes is worked out again. */
  refile?: string;
  /** It took the last lines back: whatever has been written since goes when it is undone. */
  tail?: boolean;
}

type UndoNotes = Pick<StoryUndo, 'closing' | 'refile' | 'tail'>;

/**
 * A change to what is written. The lines it takes out are off the page at once: a pass still
 * running for one of them stops by itself, and is waited for before what it did is taken back.
 */
async function undoable(chapter: Pick<Turn, 'worldId' | 'episodeId'>, removed: Turn[], change: (notes: UndoNotes) => Promise<void>): Promise<StoryUndo> {
  if (removed.length > 0) await tombstoneAndDeleteTurns(removed);
  await waitForPostTurn();
  const notes: UndoNotes = {};
  const { diff } = await whatChanged(chapter.worldId, [chapter.episodeId], async () => {
    await change(notes);
    await keepPageTexts(chapter.worldId, chapter.episodeId);
  });
  diff.gone.push(...removed.map((row) => ({ table: 'turns' as const, row: { ...row } })));
  return { episodeId: chapter.episodeId, removed, diff, ...notes };
}

/** Somebody goes: out of the scene for now, or `forGood` out of the story. */
export async function seeOff(
  worldId: string, chapter: Pick<Episode, 'id'> | null, who: Pick<Character, 'id' | 'name'> & Partial<Pick<EpisodeGuest, 'role' | 'brief'>>, forGood: boolean
): Promise<StoryUndo> {
  const { diff } = await whatChanged(worldId, [], () => (forGood || !chapter ? writeOut(worldId, who) : leaveScene(chapter.id, who)));
  return { episodeId: chapter?.id ?? '', removed: [], diff };
}

/** A change to the story from another screen. A reply that is being written has the story to itself. */
export async function betweenReplies<T>(change: () => Promise<T>): Promise<T> {
  const token = tryBeginStoryWrite();
  if (!token) throw new AIError('A reply is being written. Try again when it is done.');
  try {
    return await change();
  } finally {
    endStoryWrite(token);
  }
}

/** Put the story back as it was before a change. Lines written since a rewind go. */
export async function undoStory(undo: StoryUndo): Promise<void> {
  // A pass for a line written since must not land after the undo.
  await waitForPostTurn();
  const last = undo.tail ? undo.removed.at(-1) : undefined;
  const since = last ? (await chapterLines(last.episodeId)).filter((t) => t.createdAt > last.createdAt) : [];
  if (since.length > 0) await takeBack(since);
  const refiled = undo.refile ? await db.turns.get(undo.refile) : undefined;
  if (refiled) await rewindStory(refiled.worldId, refiled.episodeId, [refiled]);
  await undoDiff(undo.diff);
  if (undo.closing) await db.checkpoints.put(undo.closing);
  if (undo.episodeId) await keepPageTexts(undo.diff.worldId, undo.episodeId);
  if (undo.refile) fileAgain(undo.refile);
}

/** Nothing read of the chapter yet. */
const NO_DIGESTS = { runningSummary: null, runningSummaryAtChars: 0, liveStateAtChars: 0, liveCanonAtChars: 0, sceneLedger: [] } satisfies Partial<Episode>;

/** What the passes made of the old prose is dropped, so the next reply reads the lines as they are now. */
async function clearDigests(episodeId: string): Promise<void> {
  await db.episodes.update(episodeId, { ...NO_DIGESTS, updatedAt: Date.now() });
}

/**
 * Whether a chapter can still be played: it is open, or its page turned by itself and nothing has
 * been written since. Then the page is turned back, with everything the close did.
 */
async function openAgain(episodeId: string, notes: UndoNotes): Promise<boolean> {
  const chapter = await db.episodes.get(episodeId);
  if (chapter?.status === 'active') return true;
  const turned = chapter && await closingOf(episodeId);
  if (!turned?.closing) return false;
  const next = await db.episodes.get(turned.closing.nextId);
  if (next?.status !== 'active' || (await db.turns.where('episodeId').equals(next.id).count()) > 0) return false;
  await undoDiff(turned.closing.diff);
  await db.checkpoints.delete(turned.id);
  notes.closing = turned;
  return true;
}

/**
 * Take the last lines of a chapter back, with all they caused: things are as they were just before
 * them. `toLine`: as the last line left them, so a walk or a time set by hand since it goes too.
 */
async function takeBack(removed: Turn[], toLine = false): Promise<void> {
  const { worldId, episodeId } = removed[0];
  const out = new Set(removed.map((t) => t.id));
  const lines = (await chapterLines(episodeId)).filter((t) => !out.has(t.id));
  const left = lines.at(-1);
  await tombstoneAndDeleteTurns(removed);
  const then = await rewindStory(worldId, episodeId, removed);
  if (!then) {
    await forgetMemoriesSince(removed, episodeId);
    await linesChanged(episodeId, [...lines, ...removed]);
  } else if (toLine && left) await undoWalkAfter(episodeId, left.id);
  await dropPicturesOf(removed);
  await backToLastLine(episodeId, toLine && left ? undefined : then?.time);
}

/** A picture the story made of a passage goes with it. One the player asked for stays. */
async function dropPicturesOf(removed: Turn[]): Promise<void> {
  const out = new Set(removed.map((t) => t.id));
  const pictures = (await db.episodes.get(removed[0].episodeId))?.illustrations ?? [];
  const left = pictures.filter((p) => !((p.auto || p.closeUp) && p.afterTurnId && out.has(p.afterTurnId)));
  if (left.length < pictures.length) await db.episodes.update(removed[0].episodeId, { illustrations: left, updatedAt: Date.now() });
}

/** Lines in the middle of the story say something else now, or are gone: so is what only they told. */
async function linesChanged(episodeId: string, was: Turn[]): Promise<void> {
  const chapter = await db.episodes.get(episodeId);
  if (!chapter) return;
  await forgetUntold(chapter, was, await chapterLines(episodeId));
  await clearDigests(episodeId);
  if (chapter.status === 'ended') enqueuePostTurn(() => tellAgain(episodeId));
}

/** Drop everything after this turn, and what it caused. Returns what Undo needs, or null when nothing came after. */
export async function rewindTo(turn: Turn): Promise<StoryUndo | null> {
  const later = (await chapterLines(turn.episodeId)).filter((t) => t.createdAt > turn.createdAt);
  const undo = await undoable(turn, later, async (notes) => {
    const live = await openAgain(turn.episodeId, notes);
    if (live && later.length > 0) await takeBack(later, true);
    notes.tail = true;
  });
  return later.length > 0 || undo.closing ? undo : null;
}

/** Take a passage out (`fromHere`: and the rest of its chapter) with whatever only it told. The last one goes as if it had never been written. */
export async function deletePassage(turn: Turn, fromHere = false): Promise<StoryUndo> {
  const was = await chapterLines(turn.episodeId);
  const at = was.findIndex((t) => t.id === turn.id);
  const removed = at < 0 ? [] : fromHere ? was.slice(at) : [was[at]];
  return undoable(turn, removed, async (notes) => {
    if (removed.length === 0) return;
    if (at + removed.length === was.length && await openAgain(turn.episodeId, notes)) {
      await takeBack(removed);
      notes.tail = true;
    } else {
      await dropPicturesOf(removed);
      await linesChanged(turn.episodeId, was);
    }
  });
}

/** What a line of the player's sends, now that it says something else. */
async function textedNow(line: Turn): Promise<Turn['texted']> {
  const [world, people, texts] = await Promise.all([
    db.worlds.get(line.worldId), db.characters.where('worldId').equals(line.worldId).toArray(), db.messages.where('worldId').equals(line.worldId).sortBy('createdAt')
  ]);
  return world && textedIn(line, sentByHere(world), withFamilyNames(people), texts);
}

/** A text that was written in the story is taken off its page, and so out of the phone. */
export async function deletePageText(message: TextMessage): Promise<void> {
  await betweenReplies(async () => {
    const turn = message.fromTurn ? await db.turns.get(message.fromTurn) : undefined;
    if (!turn) return deleteMessages([message.id]);
    const left = withoutSent(turn, message);
    if (!left) throw new AIError('This message can’t be taken out of the story by itself. Edit the passage it is in.');
    if (left.text) await changePassage(turn.id, left);
    else await deletePassage(turn);
  });
}

/** A passage says something else now: it was edited, a line was cut from it, or another version of it is shown. */
export async function changePassage(turnId: string, patch: Partial<Turn>, onNotice?: (message: string) => void): Promise<StoryUndo | null> {
  const turn = await db.turns.get(turnId);
  if (!turn) return null;
  const was = await chapterLines(turn.episodeId);
  const texted = turn.role === 'user' && patch.text !== undefined ? { texted: await textedNow({ ...turn, text: patch.text }) } : {};
  await guardStorage(() => db.turns.update(turn.id, { ...patch, ...texted, updatedAt: Date.now() }));
  const now = await db.turns.get(turn.id);
  if (!now || sameTelling(turn.text, now.text)) {
    await keepPageTexts(turn.worldId, turn.episodeId);
    return null;
  }
  const undo = await undoable(turn, [], async (notes) => {
    const last = (await chapterLines(turn.episodeId)).at(-1)?.id === turn.id;
    if (turn.role !== 'user' && last && await openAgain(turn.episodeId, notes) && await storyBefore(turn.episodeId, turn)) notes.refile = turn.id;
    else await linesChanged(turn.episodeId, was);
  });
  const change = rowChange('turns', turn, now);
  if (change) undo.diff.changed.push(change);
  if (undo.refile) fileAgain(undo.refile, onNotice);
  return undo;
}

/** Show another kept version of a rewritten reply. */
export async function switchTurnAlt(turnId: string, index: number): Promise<boolean> {
  const turn = await db.turns.get(turnId);
  const patch = turn && switchAltPatch(turn, index);
  return !!patch && !!(await changePassage(turnId, patch));
}

/** The latest reply says something else now. What it caused is taken back, and worked out again from what it says. */
function fileAgain(turnId: string, onNotice?: (message: string) => void): void {
  enqueuePostTurn(async () => {
    const turn = await db.turns.get(turnId);
    const episode = turn && await db.episodes.get(turn.episodeId);
    const world = turn && await db.worlds.get(turn.worldId);
    const season = episode && await db.seasons.get(episode.seasonId);
    if (!world || !season || episode?.status !== 'active') return;
    const lines = await chapterLines(episode.id);
    if (lines.at(-1)?.id !== turn.id) return;
    const then = await rewindStory(world.id, episode.id, [turn]);
    if (!then) return;
    await backToLastLine(episode.id, then.time);
    const line = lines.at(-2)?.role === 'user' ? lines.at(-2) : undefined;
    const move = parseDeliveryTone(line?.text ?? '').body.trim();
    const { beats } = turn;
    if (beats) {
      const ctx = await loadContext(world, season, (await db.episodes.get(episode.id))!);
      const away = [...(ctx.episode.guests ?? []).filter((g) => !activeGuests(ctx.episode).includes(g)), ...notInChapter(ctx.walkOns, ctx.episode, ctx.characters)];
      // Someone only this version brought in went when another took its place.
      const known = new Set([...hereIds(ctx), ...away.map((g) => g.id)]);
      const madeUp = new Map(beats.flatMap((b) => (b.kind === 'guest' && b.speakerId && b.name && !known.has(b.speakerId) && !isOneOf(ctx.out, b.name)
        ? [[b.speakerId, { id: b.speakerId, name: b.name, brief: '' }] as const] : [])));
      const before = lines.filter((t) => t.role !== 'user' && t.id !== turn.id).at(-1);
      const came = cameIn(ctx.episode, beats, ctx.characters, [...away, ...madeUp.values()], (id) => heardIn(before, id) || maybeOnlyAVoice(move, beats, id));
      if (came) await db.episodes.update(episode.id, { ...came.scene, updatedAt: Date.now() });
      await db.turns.update(turn.id, { seenBy: [...ctx.episode.castIds, ...arrivedSpeakers(beats, ctx.episode.castIds, ctx.characters).map((c) => c.id)] });
    } else {
      // An edit does not say who speaks, so whoever was there still is; the pass sees who is not.
      await db.episodes.update(episode.id, { ...pickFields(episode, SCENE_FIELDS), updatedAt: Date.now() });
    }
    await afterReply({ world, season, episodeId: episode.id, turnId: turn.id, mode: line?.mode ?? 'continue', move, filed: new Map([[turn.id, turn.text]]), saved: 1, onNotice });
  });
}

/**
 * Without a checkpoint: a rewind un-happens events, so nobody should still remember them.
 * Drops memories filed in this chapter at or after the earliest removed turn.
 */
async function forgetMemoriesSince(removed: Turn[], episodeId: string): Promise<void> {
  const since = Math.min(...removed.map((t) => t.createdAt));
  const people = await db.characters.where('worldId').equals(removed[0].worldId).toArray();
  const now = Date.now();
  for (const person of people) {
    const kept = forgetFiledSince(person.memories, episodeId, since);
    if (kept) await db.characters.update(person.id, { memories: kept, updatedAt: now });
  }
}

/** A chapter that has ended reads differently now: its recap and its line are told again. */
async function tellAgain(episodeId: string): Promise<void> {
  const episode = await db.episodes.get(episodeId);
  const world = episode && await db.worlds.get(episode.worldId);
  if (!world || episode?.status !== 'ended' || !episode.wrap) return;
  const turns = await chapterLines(episodeId);
  const people = await db.characters.where('worldId').equals(world.id).toArray();
  const close = chapterCloseDigest(turns, people, episode.guests ?? []);
  if (!close.trim()) {
    await db.episodes.update(episodeId, { wrap: { ...episode.wrap, recap: '', line: undefined }, updatedAt: Date.now() });
    return;
  }
  const told = await utilityJson<{ recap?: unknown; line?: unknown }>(
    world,
    `${RECAP_RULES} Then the same chapter in one sentence of at most 25 words, naming who did what and what it changed. ` +
      'Call return_json with this shape: {"recap":"...","line":"..."}. Only what the chapter below shows.',
    `World: ${world.title}. ${chapterLabel(episode)}. It ends on ${storyMoment(world, { day: episodeSceneDay(episode, worldCalendar(world)) })}.\n\n${close}`,
    700, undefined, 45_000, 'wrap'
  );
  const said = (v: unknown, max: number) => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, max);
  const recap = said(told.recap, 1200);
  // Changed again meanwhile: the task that change queued tells it.
  const now = await db.episodes.get(episodeId);
  if (!recap || !now?.wrap || !sameLines(turns, await chapterLines(episodeId))) return;
  const line = said(told.line, 240);
  await db.episodes.update(episodeId, { wrap: { ...now.wrap, recap, ...(line ? { line } : {}) }, updatedAt: Date.now() });
}

const sameLines = (a: Turn[], b: Turn[]) => a.length === b.length && a.every((t, i) => t.id === b[i].id && t.text === b[i].text);

// ---------- Utility calls (JSON tasks on the utility model) ----------

async function utilityJson<T>(
  world: World | null,
  system: string,
  user: string,
  maxTokens = 3000,
  signal?: AbortSignal,
  timeoutMs = UTILITY_TIMEOUT_MS,
  job: 'utility' | 'wrap' = 'utility',
  tool?: ToolSpec
): Promise<T> {
  return utilityCall<T>({ world, system, user, maxTokens, signal, timeoutMs, job, tool });
}

/** Every step that builds a world: the creation brief, more room, and a second model to ask (see utilityCall). */
async function createJson<T>(
  world: World | null, system: string, user: string, maxTokens: number, call: CreateCall = {}, create: 'write' | 'assist' = 'write'
): Promise<T> {
  return utilityCall<T>({
    world, system: `${system}\n\n${creationBrief(world)}`, user, maxTokens,
    signal: call.signal, timeoutMs: call.timeoutMs ?? CREATE_TIMEOUT_MS, create
  });
}

/** Per-character handoff so next episode opens with current goals/feelings/place. */
export interface EpisodeWrapCharacterUpdate {
  /** Exact cast name */
  name: string;
  goal?: string;
  emotion?: string;
  location?: string;
  condition?: string;
}

/**
 * Close the listed threads the filing pass called settled, and remove the ones it called
 * repeats (the earliest copy stays). Read from the stored rows: the player may have pinned,
 * resolved or removed one since the list was shown, and those are left alone.
 */
async function applyThreadPass(listed: OpenThread[], done?: number[], repeated?: number[]): Promise<void> {
  if (!done?.length && !repeated?.length) return;
  const stored = await db.threads.bulkGet(listed.map((t) => t.id));
  // A row no longer open keeps its number but is treated as untouchable.
  const current = listed.map((t, i) => {
    const row = stored[i];
    return row && row.status === 'open' ? row : { ...t, pinned: true };
  });
  const { close, remove } = threadPassChanges(current, done, repeated);
  const doomed = current.filter((t) => remove.includes(t.id));
  if (doomed.length > 0) {
    await recordTombstones(doomed.map((t) => ({ table: 'threads' as const, id: t.id, worldId: t.worldId, seasonId: t.seasonId })));
    await db.threads.bulkDelete(doomed.map((t) => t.id));
  }
  const now = Date.now();
  for (const id of close) await db.threads.update(id, { status: 'resolved', updatedAt: now });
}

/** Resolve season-open place from the prior season's last episode (pure — easy to test). */
export function seasonOpenPlaceFromLastEpisode(
  lastEp: { location: string; locationId?: string | null } | undefined,
  resolveLocation: (id: string) => { id: string; name: string } | undefined
): { location: string; locationId: string | null } {
  if (!lastEp) return { location: '', locationId: null };
  if (lastEp.locationId) {
    const loc = resolveLocation(lastEp.locationId);
    if (loc) {
      return { locationId: loc.id, location: loc.name || lastEp.location || '' };
    }
  }
  if (lastEp.location.trim()) {
    return { location: lastEp.location.trim(), locationId: null };
  }
  return { location: '', locationId: null };
}

/** What a sequel hands the next season: the plan the person reviewed. */
export interface NextSeasonPlan {
  premise: string;
  /** Index into GAP_LABELS. */
  gap: number;
  /** "Previously": what the writer reads before this season. */
  recap: string;
  carried: CarriedBeat[];
  /** What changed while time passed. */
  offscreen: string;
  /** What this season works toward. */
  aims: string[];
  /** Open threads the sequel settled: resolved, not carried. */
  settledThreadIds: string[];
  /** The season that ends here, in a sentence or two. */
  inShort?: string;
  /** The day it opens on. Without one, as long after the last as the gap says. */
  openDay?: number;
  /** The place it opens at. Without one, where the last season ended. */
  placeId?: string;
}

/**
 * Open season N+1 in the same world: its "previously", premise and aims; its first chapter on
 * the day and at the place the plan says, with whoever fits there and has not gone; facts carried,
 * open threads moved (settled ones resolved), memories faded.
 * Sheets are not touched here: the sequel applies the reviewed changes first.
 */
export async function openNextSeason(world: World, season: Season, plan: NextSeasonPlan): Promise<Season> {
  const gapLabel = GAP_LABELS[plan.gap] ?? null;
  const plotTargets = buildNextSeasonPlotTargets({
    raiseBeats: plan.carried.filter((b) => b.disposition === 'raise'),
    plotArc: plan.aims.map((text) => ({ text })),
    carried: season.plotTargets
  });
  const now = Date.now();
  const next: Season = {
    id: uid(), worldId: world.id, number: season.number + 1,
    title: '', premise: plan.premise.trim(), timeGap: gapLabel,
    bible: { recap: plan.recap.trim(), carriedBeats: plan.carried, offscreenChanges: plan.offscreen.trim() },
    plotTargets: plotTargets.length > 0 ? plotTargets : undefined,
    status: 'active', createdAt: now, updatedAt: now
  };

  const calForSeason = worldCalendar(world);
  const seasonOpenDay = Math.max(calForSeason.currentDay, plan.openDay ?? calForSeason.currentDay + (GAP_DAYS[plan.gap] ?? 0));

  const allCharacters = await db.characters.where('worldId').equals(world.id).toArray();
  const playerId = allCharacters.find((c) => c.isPlayer)?.id;
  const priorEps = await db.episodes.where('seasonId').equals(season.id).toArray();
  const lastEp = [...priorEps].sort((a, b) => b.number - a.number)[0];
  const worldPlaces = await db.locations.where('worldId').equals(world.id).toArray();
  const placeById = new Map(worldPlaces.map((l) => [l.id, { id: l.id, name: l.name }]));
  const { location: openLocation, locationId: openLocationId } = seasonOpenPlaceFromLastEpisode(
    placeById.has(plan.placeId ?? '') ? { location: '', locationId: plan.placeId } : lastEp, (id) => placeById.get(id)
  );
  const openPlace = openLocationId
    ? worldPlaces.find((l) => l.id === openLocationId)
    : worldPlaces.find((l) => l.name.trim() && l.name.trim().toLowerCase() === openLocation.trim().toLowerCase());
  const fittingIds = openingFittingIds(allCharacters.filter((c) => !c.isPlayer && !isDeparted(c) && characterFitsPlace(c, {
    name: openPlace?.name || openLocation,
    inhabitants: openPlace?.inhabitants ?? '',
    residentIds: openPlace?.residentIds
  })));
  const castIds = playerId ? [playerId, ...fittingIds.filter((id) => id !== playerId)] : fittingIds;

  const firstEpisode: Episode = {
    id: uid(), seasonId: next.id, worldId: world.id, number: 1,
    title: '', location: openLocation, locationId: openLocationId,
    castIds,
    storyDay: seasonOpenDay,
    storyDayEnd: null,
    afterGap: true,
    dateNote: null,
    status: 'active', createdAt: now, updatedAt: now
  };

  await db.transaction('rw', [db.seasons, db.episodes, db.worlds, db.characters, db.threads, db.continuity], async () => {
    await db.seasons.update(season.id, { status: 'wrapped', ...(plan.inShort ? { inShort: plan.inShort } : {}), updatedAt: now });
    // The chapter still open ends here; its pages stay readable.
    for (const ep of priorEps) {
      if (ep.status === 'active') await db.episodes.update(ep.id, { status: 'ended', storyDayEnd: calForSeason.currentDay, updatedAt: now });
    }
    await db.seasons.add(next);
    await db.episodes.add(firstEpisode);
    const liveWorld = await db.worlds.get(world.id);
    await db.worlds.update(world.id, {
      activeSeasonId: next.id,
      calendar: calendarPatch(liveWorld ?? world, { currentDay: seasonOpenDay }),
      updatedAt: now
    });

    // Last season's memories fade a step; who is gone stays gone.
    for (const c of await db.characters.where('worldId').equals(world.id).toArray()) {
      const memories = fadeForNewSeason(c.memories);
      if (memories) await db.characters.update(c.id, { memories, updatedAt: now });
    }

    // Facts carry (prompts load them by season), the strongest carried beats first.
    const priorFacts = await db.continuity.where('seasonId').equals(season.id).toArray();
    const beatFacts = plan.carried
      .filter((b) => b.disposition === 'raise' || b.disposition === 'keep')
      .slice(0, 8)
      .map((b) => `${b.text.trim()}${b.consequence?.trim() ? ` → ${b.consequence.trim()}` : ''}`);
    const migrated = [...priorFacts].sort((a, b) => b.createdAt - a.createdAt).slice(0, 24);
    const seen = new Set<string>();
    const toAdd = [
      ...beatFacts.map((text) => ({ text, source: 'auto' as const })),
      // Where it came from and who knows it go along with it.
      ...migrated.map(({ text, source, episodeId, fromChat, knownBy }) => ({
        text, source, ...(episodeId ? { episodeId } : {}), ...(fromChat ? { fromChat } : {}), ...(knownBy ? { knownBy } : {})
      }))
    ].filter((f) => {
      const key = f.text.trim().toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 32).map((f) => ({ id: uid(), worldId: world.id, seasonId: next.id, ...f, createdAt: now }));
    if (toAdd.length > 0) await db.continuity.bulkAdd(toAdd);

    // Settled threads close; every other open thread moves forward.
    const settled = new Set(plan.settledThreadIds);
    const threads = await db.threads.where('seasonId').equals(season.id).filter((t) => t.status === 'open').toArray();
    for (const t of threads) {
      await db.threads.update(t.id, settled.has(t.id) && !t.pinned
        ? { status: 'resolved', updatedAt: now }
        : { seasonId: next.id, updatedAt: now });
    }
  });

  // Close out overdue calendar texture on the wrapped season across the time gap.
  await evaluateCalendarEvents({
    worldId: world.id,
    seasonId: season.id,
    fromDay: calForSeason.currentDay,
    toDay: seasonOpenDay,
    mode: 'wrap',
    world
  });

  await daysWentBy(world.id, calForSeason.currentDay, seasonOpenDay);

  return next;
}

/** AI-assisted character draft from a one-line description. */
export async function draftCharacter(
  world: World | null,
  description: string,
  call: CreateCall = {}
): Promise<Partial<Character>> {
  /** Described as a child or teenager: the adult parts are not even asked for. */
  const young = sceneNamesMinor(description);
  const result = await createJson<{
    name: string; role: string; age: string; pronouns?: string; appearance: string; mannerisms: string;
    backstory: string; summary: string;
    speechStyle: string; exampleLines: string[]; traits: string; desires: string; lifeNow?: string;
    fears: string; flaws: string; secrets: string; mustNotKnow?: string; anchors: string[];
    importance?: string;
    intimacy?: string;
    looks?: Record<string, unknown>;
    state?: { goal?: string; emotion?: string; location?: string; condition?: string };
  }>(
    world,
    `You write the sheet of one person in a story. ${SHEET_RULE}\nCall return_json with this shape:\n` +
    characterSheetShape({ adult: !world?.ai.mature || young ? 'no' : 'if-adult', importance: true }),
    `${world ? `World: ${world.title} — ${world.line}\nWorld bible:\n${worldWithLore(world, 'character', 2600, description)}\n\n` : ''}` +
    `${call.context ? `The rest of the world (fit it; use its names; do not contradict it):\n${call.context}\n\n` : ''}` +
    `Character to create: ${description}`,
    2000,
    call
  );
  const state: CharacterState | undefined = result.state
    ? {
        goal: sheetText(result.state.goal),
        emotion: sheetText(result.state.emotion),
        location: sheetText(result.state.location),
        condition: sheetText(result.state.condition)
      }
    : undefined;
  const { state: _s, importance: rawImportance, looks: rawLooks, intimacy, ...raw } = result;
  const rest = normalizeSheetFields(raw as Record<string, unknown>);
  // The intimate parts are kept only for an adult in an adult world.
  const allowIntimate = !young && intimateAllowed(world, {
    age: result.age ?? '', appearance: result.appearance, role: result.role,
    looks: rawLooks as Character['looks']
  });
  const looks = mergeLooks(undefined, rawLooks as Character['looks'], allowIntimate);
  return {
    ...rest,
    ...(looks ? { looks } : {}),
    ...(allowIntimate && sheetText(intimacy) ? { intimacy: sheetText(intimacy) } : {}),
    importance: parseCharacterImportance(rawImportance) ?? 'regular',
    mustNotKnow: sheetText(result.mustNotKnow),
    ...(state ? { state } : {})
  };
}

/**
 * A sheet field as text, whatever shape the model sent: some models answer a text field with a
 * list ("fears": ["fire", "debt"]) or a number. A list reads as a sentence-like run.
 */
export function sheetText(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (Array.isArray(v)) return v.map((x) => sheetText(x)).filter(Boolean).join('; ');
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}

const SHEET_TEXT_FIELDS = ['name', 'role', 'age', 'pronouns', 'appearance', 'mannerisms', 'backstory', 'summary', 'speechStyle', 'traits', 'desires', 'lifeNow', 'fears', 'flaws', 'secrets', 'mustNotKnow'] as const;
const SHEET_LIST_FIELDS = ['exampleLines', 'anchors'] as const;

/** The model's sheet with every text field a string and every list a list of strings. */
export function normalizeSheetFields(raw: Record<string, unknown>): Partial<Character> {
  const out: Record<string, unknown> = { ...raw };
  for (const k of SHEET_TEXT_FIELDS) if (k in out) out[k] = sheetText(out[k]);
  for (const k of SHEET_LIST_FIELDS) {
    if (!(k in out)) continue;
    const v = out[k];
    out[k] = Array.isArray(v) ? v.map(sheetText).filter(Boolean) : sheetText(v) ? [sheetText(v)] : [];
  }
  return out as Partial<Character>;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const strList = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);

/** What every sheet needs. A habit, a fear, or a secret may be empty: not everyone has one. */
export function missingDepth(c: Character): string[] {
  const out: string[] = [];
  if (!hasLooks(c.looks)) out.push('looks');
  for (const k of ['backstory', 'lifeNow'] as const) {
    if (!sheetText(c[k])) out.push(k);
  }
  // One anchor can be the stand-in the write-ready repair adds; real ones come in threes.
  if (c.anchors.filter((a) => a.trim()).length < 2) out.push('anchors');
  return out;
}

/**
 * What a cut-short draft left out: looks, history, life lately, hard rules.
 * Runs after the world is usable. Fills only what is still empty, so edits made
 * meanwhile are kept; a failure leaves the sheet as it was.
 */
export async function fillCharacterDepth(world: World, characterIds: string[]): Promise<number> {
  const rows = (await db.characters.bulkGet(characterIds))
    .filter((c): c is Character => !!c && missingDepth(c).length > 0);
  let filledSheets = 0;
  await runLimited(rows, CREATE_PARALLEL, async (character) => {
    try {
      const adult = intimateAllowed(world, character);
      const result = await createJson<Record<string, unknown>>(
        world,
        'You finish a story character sheet. Call return_json with this shape: ' +
        '{"looks":{"face":"<features and expression>","hair":"<color, length, style>","body":"<build, height, how they move>",' +
        '"clothing":"<their usual outfit>","details":"<scars, tattoos, jewellery, glasses, or empty>","senses":"<voice timbre and scent, or empty>"' +
        (adult ? adultLooksShape() : '') + '}, ' +
        '"backstory":"<where they come from, 1-3 plain sentences>",' +
        '"lifeNow":"<2-3 small things going on lately that they would bring up: work, school, a worry, news they heard, a hobby>",' +
        '"anchors":[<2-3 things they would never do, or always do>]}. ' +
        'Stay consistent with the sheet.',
        `World: ${world.title} — ${world.line}\n${bibleFor(world.bible, 'character', 1600)}\n\n` +
        `Character: ${character.name} — ${character.role}. Age: ${character.age || 'unknown'}.\n` +
        `Appearance: ${character.appearance}\nSummary: ${clip(character.summary, 500)}\n` +
        `Traits: ${clip(character.traits, 200)}\nWants: ${clip(character.desires, 200)}\n` +
        `Speech: ${clip(character.speechStyle, 200)}`,
        1100
      );
      const fresh = await db.characters.get(character.id);
      if (!fresh) return;
      const patch: Partial<Character> = {};
      if (!hasLooks(fresh.looks)) {
        const looks = mergeLooks(fresh.looks, result.looks as Character['looks'], intimateAllowed(world, fresh));
        if (looks) patch.looks = looks;
      }
      for (const k of ['backstory', 'lifeNow'] as const) {
        if (!sheetText(fresh[k]) && sheetText(result[k])) patch[k] = sheetText(result[k]);
      }
      const anchors = strList(result.anchors);
      const kept = fresh.anchors.filter((a) => a.trim());
      if (kept.length < 2 && anchors.length > 0) patch.anchors = [...new Set([...anchors, ...kept])].slice(0, 5);
      if (Object.keys(patch).length > 0) {
        patch.aiDraft = stampAiWrite(fresh.aiDraft, characterTexts(fresh), characterTexts({ ...fresh, ...patch }));
        await db.characters.update(fresh.id, { ...patch, updatedAt: Date.now() });
        filledSheets += 1;
      }
    } catch {
      // Optional detail. The author can fill it from the Cast sheet.
    }
  });
  return filledSheets;
}

export interface PlaceFillContext {
  cast?: Character[];
  /** People the author tapped, in addition to names in the text. */
  selectedIds?: string[];
  /** People the author turned off, even if their name is still in the text. */
  dismissedIds?: string[];
  areas?: string[];
  places?: { id?: string; name: string }[];
}

/** Near is not inside: a village by a castle is not one of its rooms. */
const INSIDE_HINT = 'exact name of the place it is a part of, as a room is of a house or a street of a town; empty when it only lies near one';

const PLACE_SHEET_SHAPE =
  '{"name": string, "also": [<0-2 other names people use for it, only if they do: "Hillcrest", "the castle">], ' +
  `"inside": "<${INSIDE_HINT}>", ` +
  '"summary": "<what the place is and what is in it, 2-4 sentences of prose>", ' +
  '"atmosphere": "<sensory detail — sight, sound, smell, feel — the writer leans on>", ' +
  '"currentState": "<its condition right now, one sentence>", ' +
  '"inhabitants": "<who is usually here, or an unnamed role>", ' +
  '"rules": [<0-2 laws or hazards that truly hold here; empty when nothing special>], ' +
  '"hidden": "<something about this place itself that most people there do not know, 1-2 sentences; most places have none, then empty>", ' +
  '"residentNames": [<exact allowed names only>], "belongs": [{"name": "<exact allowed name>", "how": "lives here|works here"}]}';

function placePeople(cast: Character[] | undefined): PlaceCastPerson[] {
  return (cast ?? [])
    .filter((person) => person.name.trim())
    .map((person) => ({ id: person.id, name: person.name, aliases: person.aliases }));
}

function placeFillParts(authorText: string, fill?: PlaceFillContext, selfId?: string) {
  const cast = placePeople(fill?.cast);
  const allowed = resolveResidents({
    authorText,
    cast,
    selectedIds: fill?.selectedIds,
    dismissedIds: fill?.dismissedIds
  });
  const areas = [...new Set((fill?.areas ?? []).map((area) => area.trim()).filter(Boolean))];
  const places = (fill?.places ?? []).filter((place) => place.name.trim() && place.id !== selfId);
  return { cast, allowed, areas, places };
}

function sheetFromLocation(location: Location): PlaceDraftSheet {
  return {
    hidden: location.hidden ?? '',
    name: location.name,
    tagline: location.tagline,
    summary: location.summary,
    atmosphere: location.atmosphere,
    features: location.features,
    history: location.history,
    inhabitants: location.inhabitants,
    rules: location.rules,
    secrets: location.secrets,
    currentState: location.currentState,
    area: location.area,
    near: location.near,
    residentIds: location.residentIds
  };
}

function partialFromSheet(sheet: PlaceDraftSheet, places: { id?: string; name: string }[] = []): Partial<Location> {
  const patch: Partial<Location> = {
    name: sheet.name,
    summary: sheet.summary,
    atmosphere: sheet.atmosphere,
    inhabitants: sheet.inhabitants,
    rules: sheet.rules,
    hidden: sheet.hidden ?? '',
    currentState: sheet.currentState,
    residentIds: sheet.residentIds
  };
  const inside = looseName(sheet.inside ?? '');
  const parent = inside ? places.find((p) => p.id && looseName(p.name) === inside) : undefined;
  if (parent?.id) patch.parentId = parent.id;
  return patch;
}

/** AI-assisted location draft from a one-line description. */
export async function draftLocation(
  world: World | null,
  description: string,
  fill?: PlaceFillContext,
  call: CreateCall = {}
): Promise<Partial<Location>> {
  const { cast, allowed, areas, places } = placeFillParts(description, fill);
  const guidance = placeFillGuidance({ cast, allowed, areas, places });
  const result = await createJson<PlaceDraftModel>(
    world,
    'You design deep location sheets for longform interactive fiction. Call return_json with this shape:\n' +
    PLACE_SHEET_SHAPE + (world ? `\n${stancePlaybook(storyStanceOf(world))}` : ''),
    `${world ? `World: ${world.title} — ${world.line}\nWorld bible:\n${worldWithLore(world, 'place', 2200, description)}\n\n` : ''}` +
    `${call.context ? `The rest of the world (fit it; use its names; do not contradict it):\n${call.context}\n\n` : ''}` +
    `${guidance}\n\nLocation to create: ${description}`,
    1000,
    call
  );
  const applied = applyPlaceDraft({
    name: '', tagline: '', summary: '', atmosphere: '', features: '', history: '',
    inhabitants: '', rules: [], secrets: '', currentState: '', hidden: ''
  }, result, { authorText: description, cast, allowed, areas, places });
  const aliases = otherNames(textList(result.also), applied.name, places.map((p) => p.name));
  return { ...partialFromSheet(applied, places), ...(aliases.length > 0 ? { aliases } : {}) };
}

/** Set a resident's current location when it is still blank. Does not move anyone already placed. */
export async function seedBlankResidentLocations(
  residentIds: string[] | undefined,
  placeName: string
): Promise<void> {
  const name = placeName.trim();
  const ids = residentIds ?? [];
  if (!name || ids.length === 0) return;
  const rows = await db.characters.bulkGet(ids);
  const people = rows.filter((row): row is Character => !!row);
  for (const seed of residentLocationSeeds(people, ids, name)) {
    const row = people.find((person) => person.id === seed.id);
    if (!row) continue;
    await db.characters.update(row.id, {
      state: { ...row.state, location: seed.location },
      updatedAt: Date.now()
    });
  }
}

// ---------- AI-assisted flesh-out (enrich existing cards, never remove detail) ----------

function playbookFor(world: World | null | undefined): string {
  return stancePlaybook(world ? storyStanceOf(world) : 'longform');
}

const NON_DESTRUCTIVE_RULE =
  'Fields that are empty: generate them fresh from the name/role and the world context provided. ' +
  'Fields that already contain text: you may correct grammar and spelling and reformat for clarity, and you may add ' +
  'supporting detail — but you must never delete, shorten, or contradict any detail already present. Every fact the ' +
  'author already wrote must still be present in your output, verbatim or better-phrased.';

const RELATIONSHIP_POV_RULES =
  'Write each relationship FROM the Subject TO the target, in third person about the Subject ' +
  '(e.g. "Mara still owes Ivo for the forge debt"). Never address the Subject as "you". ' +
  'Never treat the Subject as the player/reader unless Subject.isPlayer is true. ' +
  'When the target is the player protagonist (isPlayer true, often named "you"), refer to them as ' +
  '"the protagonist" or by their role — not as if the Subject were the reader. ' +
  'Two or three links are plenty. When other NPCs are on the roster, include peer NPC links, not only Subject↔protagonist.';

function worldFleshPreamble(world: World | null, opts: { subjectIsPlayer?: boolean; opening?: string; /** What the sheet is about, for the lorebook. */ about?: string } = {}): string {
  if (!world) return '';
  const lineLabel = opts.subjectIsPlayer
    ? `addresses the player protagonist, who is the Subject, in ${povPersonLabel(world.ai.pov)}; canon for who they are`
    : `addresses the player protagonist in ${povPersonLabel(world.ai.pov)}; does NOT describe the Subject`;
  const opening = (opts.opening ?? '').trim();
  return (
    `World: ${world.title}\n` +
    `World logline (${lineLabel}): ${world.line}\n` +
    `World bible:\n${opts.about ? worldWithLore(world, 'character', 2200, opts.about) : bibleFor(world.bible, 'character', 2200)}\n\n` +
    (opening
      ? `The opening (canon: where the story starts${opts.subjectIsPlayer ? '; what it says about the protagonist is canon for this sheet' : ''}):\n${opening.slice(0, 1500)}\n\n`
      : '')
  );
}

/** The opening a character draft should fit: the caller's, or the world's season's. */
async function openingFor(world: World | null, call: CreateCall): Promise<string> {
  if (call.opening !== undefined) return call.opening;
  if (!world?.activeSeasonId) return '';
  return (await db.seasons.get(world.activeSeasonId))?.premise ?? '';
}

function castRosterEntry(c: Character, summaryLen = 200) {
  return {
    name: c.name,
    role: c.role,
    isPlayer: !!c.isPlayer,
    label: c.isPlayer
      ? `player protagonist (${(c.role.match(/first|second|third/)?.[0] ?? 'second')} person in story — do not confuse with Subject)`
      : 'npc',
    summary: clip(c.summary, summaryLen),
    traits: clip(c.traits, 120),
    says: c.exampleLines.find((l) => l.trim())?.trim().slice(0, 160) ?? ''
  };
}

/** Union two line lists without ever dropping an existing line (case-insensitive de-dupe). */
function mergeLines(existing: string[], incoming: unknown): string[] {
  // A model may send one line as a bare string, or lines that are not strings.
  const lines = (Array.isArray(incoming) ? incoming : [incoming]).map(sheetText);
  const seen = new Set(existing.map((s) => s.trim().toLowerCase()));
  return [...existing, ...lines.filter((s) => s && !seen.has(s.toLowerCase()))];
}

/** Defensive fallback: never let a blank AI response wipe out existing text. */
function keepIfBlank(existing: string, incoming: unknown): string {
  const text = sheetText(incoming);
  return text ? text : existing;
}

/**
 * A name someone already has stays; a draft may only complete it ("Rosa" to "Rosa Navarro").
 * The stand-ins the app fills in (the unnamed player, a name cut from the notes) are not names.
 */
function keepName(character: Character, incoming: unknown): string {
  const have = character.name.trim();
  const next = sheetText(incoming);
  const standIn = !have || have.toLowerCase() === YOU || have === character.summary.slice(0, 40).trim();
  if (!next) return character.name;
  return standIn || ` ${next.toLowerCase()} `.includes(` ${have.toLowerCase()} `) ? next : character.name;
}

/** An age already set is never changed by a draft: what may be written about them hangs on it. */
const keepAge = (character: Character, incoming: unknown) => (character.age.trim() ? character.age : sheetText(incoming));

function resolveRelationshipsByName(
  proposed: Array<{ targetName?: string; kind?: string; note?: string }>,
  others: Character[]
): Relationship[] {
  const byName = new Map(others.map((c) => [c.name.trim().toLowerCase(), c.id]));
  const out: Relationship[] = [];
  const seen = new Set<string>();
  for (const p of proposed) {
    const key = (p.targetName ?? '').trim().toLowerCase();
    if (!key) continue;
    const targetId = byName.get(key);
    if (!targetId || seen.has(targetId)) continue;
    const kind = (p.kind ?? '').trim() || 'linked';
    const note = (p.note ?? '').trim();
    seen.add(targetId);
    out.push({ targetId, kind, note });
  }
  return out;
}

/** Merge proposed relationships without deleting author links; enrich blank kind/note. */
export function mergeRelationships(
  existing: Relationship[],
  incoming: Relationship[]
): Relationship[] {
  const map = new Map(existing.map((r) => [r.targetId, { ...r }]));
  for (const r of incoming) {
    const cur = map.get(r.targetId);
    if (!cur) {
      map.set(r.targetId, {
        targetId: r.targetId,
        kind: (r.kind ?? '').trim() || 'linked',
        note: r.note ?? ''
      });
      continue;
    }
    if (cur.locked) continue;
    map.set(r.targetId, {
      ...cur,
      targetId: r.targetId,
      kind: cur.kind.trim() ? cur.kind : r.kind,
      note: cur.note.trim() ? (r.note.trim() && r.note.length > cur.note.length ? r.note : cur.note) : r.note
    });
  }
  return [...map.values()];
}

/** AI-assisted flesh-out of an existing character sheet: fills blanks, enriches filled fields, never removes detail. */
export async function fleshOutCharacter(
  world: World | null,
  character: Character,
  cast: Character[] = [],
  call: CreateCall = {}
): Promise<Partial<Character>> {
  const others = cast.filter((c) => c.id !== character.id && c.name.trim());
  const subjectFrame = character.isPlayer
    ? `SUBJECT is the player protagonist sheet (${povPersonLabel(world?.ai.pov ?? 'second')} in play). Fill their card; relationships still use third-person notes about them as the protagonist. ` +
      'Who the protagonist is comes from the author: the notes and answers at the top of the bible, the logline, and the opening. ' +
      'Keep everything those say about them (name, situation, past, what they want, who they know) and invent only what they leave open; ' +
      'the sheet must read as the same person the opening describes.'
    : 'SUBJECT is this NPC — not the player. Do not rewrite them as the reader or address them as "you".';
  // What the player's own character is like in bed is theirs to say.
  const adult = !character.isPlayer && intimateAllowed(world, character);
  const current = {
    isPlayer: !!character.isPlayer,
    name: character.name, role: character.role, age: character.age, pronouns: character.pronouns ?? '', appearance: character.appearance,
    looks: character.looks ?? {},
    mannerisms: character.mannerisms, backstory: character.backstory, summary: character.summary,
    speechStyle: character.speechStyle, exampleLines: character.exampleLines, traits: character.traits,
    desires: character.desires, lifeNow: character.lifeNow ?? '', fears: character.fears, flaws: character.flaws, secrets: character.secrets,
    mustNotKnow: character.mustNotKnow,
    anchors: character.anchors,
    ...(adult ? { intimacy: character.intimacy ?? '' } : {}),
    ...(character.customInstructions.trim() ? { authorNotes: character.customInstructions.trim() } : {}),
    state: character.state,
    relationships: character.relationships.map((r) => {
      const target = others.find((c) => c.id === r.targetId);
      return { targetName: target?.name ?? '', kind: r.kind, note: r.note };
    })
  };
  const roster = others.map((c) => castRosterEntry(c, 160));

  const result = await createJson<{
    name: string; role: string; age: string; pronouns?: string; appearance: string; mannerisms: string;
    backstory: string; summary: string;
    speechStyle: string; exampleLines: string[]; traits: string; desires: string; lifeNow?: string;
    fears: string; flaws: string; secrets: string; mustNotKnow?: string; anchors: string[];
    looks?: Record<string, unknown>;
    intimacy?: string;
    state?: { goal?: string; emotion?: string; location?: string; condition?: string };
    relationships?: { targetName?: string; kind?: string; note?: string }[];
  }>(
    world,
    `You write the sheet of one person in a story. ${subjectFrame} ${NON_DESTRUCTIVE_RULE} ${SHEET_RULE}\n` +
    `Call return_json with this shape:\n${characterSheetShape({ adult: adult ? (character.age.trim() ? 'yes' : 'if-adult') : 'no', ties: true })}\n` +
    `Only link to names listed in Other cast. Prefer unlinked cast first. If Other cast is empty, return relationships: []. ` +
    `state is live opening condition (goal/emotion/where/condition), separate from enduring voice fields. ${RELATIONSHIP_POV_RULES}`,
    worldFleshPreamble(world, {
      subjectIsPlayer: !!character.isPlayer, opening: await openingFor(world, call), about: `${character.name}. ${character.role}. ${character.summary}`
    }) +
    (call.context ? `The rest of the world (fit it; use its names):\n${call.context}\n\n` : '') +
    `Other cast (relationship targets):\n${JSON.stringify(roster, null, 2)}\n\n` +
    `SUBJECT sheet (JSON, blank strings/arrays mean unset):\n${JSON.stringify(current, null, 2)}` + draftNoteLine(call.note),
    2000,
    call
  );

  const castIds = cast.map((c) => c.id);
  const relIncoming = others.length > 0
    ? resolveRelationshipsByName(result.relationships ?? [], others)
    : [];

  const stateIncoming = result.state ?? {};
  const state: CharacterState = {
    ...character.state,
    goal: keepIfBlank(character.state.goal, stateIncoming.goal),
    emotion: keepIfBlank(character.state.emotion, stateIncoming.emotion),
    location: keepIfBlank(character.state.location, stateIncoming.location),
    condition: keepIfBlank(character.state.condition, stateIncoming.condition)
  };

  const allowIntimate = intimateAllowed(world, {
    age: keepAge(character, result.age), appearance: keepIfBlank(character.appearance, result.appearance),
    role: keepIfBlank(character.role, result.role),
    looks: { ...(character.looks ?? {}), ...((result.looks ?? {}) as Character['looks']) }
  });

  return {
    name: keepName(character, result.name),
    role: keepIfBlank(character.role, result.role),
    age: keepAge(character, result.age),
    pronouns: keepIfBlank(character.pronouns ?? '', result.pronouns),
    appearance: keepIfBlank(character.appearance, result.appearance),
    looks: mergeLooks(character.looks, result.looks as Character['looks'], allowIntimate),
    mannerisms: keepIfBlank(character.mannerisms, result.mannerisms),
    backstory: keepIfBlank(character.backstory, result.backstory),
    summary: keepIfBlank(character.summary, result.summary),
    speechStyle: keepIfBlank(character.speechStyle, result.speechStyle),
    exampleLines: mergeLines(character.exampleLines, result.exampleLines ?? []),
    traits: keepIfBlank(character.traits, result.traits),
    ...(allowIntimate && !character.isPlayer ? { intimacy: keepIfBlank(character.intimacy ?? '', result.intimacy) } : {}),
    desires: keepIfBlank(character.desires, result.desires),
    lifeNow: keepIfBlank(character.lifeNow ?? '', result.lifeNow),
    fears: keepIfBlank(character.fears, result.fears),
    flaws: keepIfBlank(character.flaws, result.flaws),
    secrets: keepIfBlank(character.secrets, result.secrets),
    mustNotKnow: keepIfBlank(character.mustNotKnow, result.mustNotKnow),
    anchors: mergeLines(character.anchors, result.anchors ?? []),
    state,
    relationships: normalizeRelationships(
      mergeRelationships(character.relationships, relIncoming),
      castIds,
      character.id
    )
  };
}

/** Focused AI pass: propose/enrich typed links to other cast members. */
export async function fleshOutRelationships(
  world: World | null,
  character: Character,
  cast: Character[],
  call: CreateCall = {}
): Promise<Relationship[]> {
  const others = cast.filter((c) => c.id !== character.id && c.name.trim());
  if (others.length === 0) return character.relationships;

  const roster = others.map((c) => castRosterEntry(c, 200));
  const existing = character.relationships.map((r) => {
    const target = others.find((c) => c.id === r.targetId);
    return { targetName: target?.name ?? '', kind: r.kind, note: r.note };
  });
  const subject = {
    isPlayer: !!character.isPlayer,
    name: character.name,
    role: character.role,
    age: character.age,
    appearance: clip(character.appearance, 280),
    mannerisms: clip(character.mannerisms, 200),
    summary: clip(character.summary, 500),
    backstory: clip(character.backstory, 600),
    traits: clip(character.traits, 280),
    desires: clip(character.desires, 280),
    fears: clip(character.fears, 280),
    flaws: clip(character.flaws, 280),
    secrets: clip(character.secrets, 280),
    anchors: character.anchors.slice(0, 8),
    speechStyle: clip(character.speechStyle, 200),
    existingRelationships: existing
  };

  const result = await createJson<{
    relationships: { targetName?: string; kind?: string; note?: string }[];
  }>(
    world,
    `You design relationship links between cast members for longform interactive fiction. ${NON_DESTRUCTIVE_RULE}\n` +
    `Call return_json with this shape: {"relationships":[{"targetName":"<exact name from roster>","kind":"friend|ex|family|coworker|rival|…","note":"<one line: how they know each other and how it is between them>"}]}\n` +
    `${RELATIONSHIP_POV_RULES} Prefer roster members the Subject is not yet linked to. Never invent cast names not in the roster.`,
    worldFleshPreamble(world) +
    (call.context ? `The rest of the world (fit it; use its names):\n${call.context}\n\n` : '') +
    `SUBJECT (the character whose outbound relationships you are writing — not the player unless isPlayer is true):\n` +
    `${JSON.stringify(subject, null, 2)}\n\n` +
    `Other cast roster:\n${JSON.stringify(roster, null, 2)}` + draftNoteLine(call.note),
    700,
    call
  );

  const castIds = cast.map((c) => c.id);
  const incoming = resolveRelationshipsByName(result.relationships ?? [], others);
  return normalizeRelationships(
    mergeRelationships(character.relationships, incoming),
    castIds,
    character.id
  );
}

function parsedMarks(rows: unknown): ScoreMark[] {
  return rowList<{ at?: unknown; text?: string }>(rows).map((row) => ({ at: Number(row.at), text: row.text ?? '' }));
}

/**
 * Meanings for a bond whose tracking is already on.
 * An author-written list is left alone unless replace is set. An untracked tie is not enrolled.
 */
export async function draftBondMeanings(
  world: World | null,
  from: Character,
  player: Character,
  rel: Relationship,
  opts?: { replace?: boolean }
): Promise<ScoreMark[]> {
  const replace = !!opts?.replace;
  if (!shouldDraftBondMeanings(rel, replace)) return authoredMarks(rel.marks);
  const result = await utilityJson<{ marks?: Array<{ at?: number; text?: string }> }>(
    world,
    'You write what a bond\'s points mean between two people in a story. ' +
      'Call return_json with {"marks":[{"at":0,"text":"..."}]}. ' +
      'Three or four steps, rising from a low at to a high at between 0 and 100. ' +
      'Each text is one concrete sentence about what is now true. No digits in the sentence.',
    `From ${from.name || 'them'} toward ${player.name || 'the player'}. ` +
      `Kind: ${rel.kind || 'linked'}. Note: ${rel.note || '(none)'}.`
  );
  return marksToKeep(rel.marks, parsedMarks(result.marks), true);
}

/**
 * Player goals, only when the list is still empty. A goal the author already wrote is left alone.
 */
export async function draftPlayerGoals(
  world: World | null,
  player: Character,
  cast: Character[]
): Promise<PlayerGoal[]> {
  const existing = player.goals ?? [];
  if (existing.some((goal) => goal.text.trim())) return existing.slice(0, PLAYER_GOAL_CAP);
  const names = cast
    .filter((person) => !person.isPlayer && person.name.trim())
    .map((person) => person.name.trim())
    .slice(0, 8);
  const result = await utilityJson<{
    goals?: Array<{ text?: string; marks?: Array<{ at?: number; text?: string }> }>;
  }>(
    world,
    'You draft the player\'s longer aims for a story. ' +
      'Call return_json with {"goals":[{"text":"...","marks":[{"at":0,"text":"..."}]}]}. ' +
      `At most ${PLAYER_GOAL_CAP} aims. Each text is one concrete aim, not a scene want. ` +
      'Each goal has three or four rising marks between 0 and 100. ' +
      'A mark\'s text is one sentence about what is now true. No digits in that sentence.',
    `Player: ${player.name || 'the protagonist'}. Who they are: ${clip(player.summary, 400)}. ` +
      `What they want: ${clip(player.desires, 240)}. ` +
      `Cast: ${names.join(', ') || '(none yet)'}.`
  );
  const incoming: PlayerGoal[] = rowList<NonNullable<typeof result.goals>[number]>(result.goals).slice(0, PLAYER_GOAL_CAP).map((goal) => ({
    id: uid(),
    text: (goal.text ?? '').trim(),
    score: 0,
    marks: authoredMarks(parsedMarks(goal.marks))
  }));
  return goalsToKeep(existing, incoming, true);
}

/** Meanings for one player goal. An author-written list is left alone unless replace is set. */
export async function draftGoalMeanings(
  world: World | null,
  goal: PlayerGoal,
  opts?: { replace?: boolean }
): Promise<ScoreMark[]> {
  const replace = !!opts?.replace;
  if (!shouldDraftGoalMeanings(goal, replace)) return authoredMarks(goal.marks);
  const result = await utilityJson<{ marks?: Array<{ at?: number; text?: string }> }>(
    world,
    'You write what a player goal\'s points mean. ' +
      'Call return_json with {"marks":[{"at":0,"text":"..."}]}. ' +
      'Three or four steps, rising from a low at to a high at between 0 and 100. ' +
      'Each text is one concrete sentence about what is now true. No digits in the sentence.',
    `Goal: ${goal.text.trim()}.`
  );
  return marksToKeep(goal.marks, parsedMarks(result.marks), true);
}

/** AI-assisted flesh-out of an existing location sheet: fills blanks, enriches filled fields, never removes detail. */
export async function fleshOutLocation(
  world: World | null,
  location: Location,
  fill?: PlaceFillContext,
  call: CreateCall = {}
): Promise<Partial<Location>> {
  const authorText = placeAuthorText(location);
  const { cast, allowed, areas, places } = placeFillParts(authorText, {
    ...fill,
    selectedIds: [...(location.residentIds ?? []), ...(fill?.selectedIds ?? [])]
  }, location.id);
  const guidance = placeFillGuidance({ cast, allowed, areas, places });
  const current = {
    name: location.name,
    inside: places.find((p) => p.id && p.id === location.parentId)?.name ?? '',
    summary: location.summary, atmosphere: location.atmosphere, currentState: location.currentState,
    inhabitants: location.inhabitants, rules: location.rules, hidden: location.hidden ?? ''
  };
  const result = await createJson<PlaceDraftModel>(
    world,
    `You flesh out location sheets for longform interactive fiction. ${NON_DESTRUCTIVE_RULE}\n` +
    `Call return_json with this shape: ${PLACE_SHEET_SHAPE}`,
    `${world ? `World: ${world.title} — ${world.line}\nWorld bible:\n${worldWithLore(world, 'place', 2200, `${location.name}. ${location.summary}`)}\n\n` : ''}` +
    `${guidance}\n\nCurrent location sheet (JSON, blank strings/arrays mean unset):\n${JSON.stringify(current, null, 2)}` + draftNoteLine(call.note),
    1000,
    call
  );
  const filled = partialFromSheet(applyPlaceDraft(sheetFromLocation(location), result, {
    authorText, cast, allowed, areas, places
  }), places);
  // Filling in never moves a place the author already put somewhere.
  if (location.parentId) delete filled.parentId;
  const aliases = location.aliases?.length ? [] : otherNames(textList(result.also), location.name, places.map((p) => p.name));
  if (aliases.length > 0) filled.aliases = aliases;
  return filled;
}

/** What the person told the creator, beyond the world sheet itself. */
export interface WorldSeedHints {
  /** Answers to the creator's questions, one "Q: … A: …" per line. */
  answers?: string;
}

export interface WorldLoreResult {
  title: string;
  line: string;
  bible: string;
  calendarSystem?: string;
  /** The day the story begins, as the model gave it. Asked for only in a new world with no date of its own. */
  opens?: unknown;
  /** The world's draft marks after this write. Save them with the rest. */
  aiDraft: Record<string, string>;
}

export interface WorldQuestion {
  question: string;
  /** The answer used when the person leaves it as is. */
  suggestion: string;
}

/** A seed shorter than this gets a few questions before the bible is written. */
export const THIN_SEED_CHARS = 400;

/**
 * Two or three sharp questions about a thin seed, each with a suggested answer, so the bible
 * is built on the author's choices instead of the model's guesses. Skipping them still works.
 */
export async function askWorldQuestions(
  world: World, call: CreateCall = {}, /** Who is in it already. */ people: ReadonlyArray<Pick<Character, 'name' | 'role'>> = []
): Promise<WorldQuestion[]> {
  const result = await createJson<{ questions?: unknown }>(
    world,
    'You help an author start a story. Ask the 2-3 things you most need to know to write the one they have in mind: ' +
    'who they play, who they want to meet, how they know each other, what they want it to feel like, ' +
    'and when it is built on a story that already exists, when it takes place and what has changed since. ' +
    'Never ask what the notes already answer. Each question is short and friendly, with a suggested answer that fits the notes. ' +
    'Call return_json with this shape: {"questions":[{"question":"<one line>","suggestion":"<one line, a real choice, not \'it depends\'>"}]}',
    `Title: ${world.title.trim() || '(unset)'}\n` +
    `Notes:\n${world.bible.trim() || '(none yet)'}` +
    (people.length ? `\nAlready in it: ${people.map((c) => [c.name.trim(), c.role.trim()].filter(Boolean).join(', ')).join('; ')}` : ''),
    600,
    call,
    'assist'
  );
  return rowList<{ question?: string; suggestion?: string }>(result.questions, 'question')
    .map((q) => ({ question: (q.question ?? '').trim(), suggestion: (q.suggestion ?? '').trim() }))
    .filter((q) => q.question)
    .slice(0, 3);
}

/** Answered questions as the lore pass reads them. */
export function worldAnswersText(answers: Array<{ question: string; answer: string }>): string {
  return answers
    .filter((a) => a.question.trim() && a.answer.trim())
    .map((a) => `Q: ${a.question.trim()} A: ${a.answer.trim()}`)
    .join('\n');
}

/**
 * The author's notes with their answers to the start questions kept under them. The answers
 * are canon, and often the only place the author said who they are in the story: every later
 * draft (you, the people, the opening) reads the notes, so the answers must stay with them.
 */
export function notesWithAnswers(notes: string, answers?: string): string {
  const a = (answers ?? '').trim();
  if (!a || notes.includes(a)) return notes;
  return `${notes.trim()}\n\nFrom my answers:\n${a}`.trim();
}

/**
 * The world bible, in sections. The author's own text is kept word for word as the notes at
 * the top, and sections they already wrote are kept; only missing sections are drafted.
 */
export async function fleshOutWorldLore(world: World, call: CreateCall = {}, hints: WorldSeedHints = {}): Promise<WorldLoreResult> {
  const parsed = parseBible(world.bible);
  // A bible with no known headings is the author's own notes, whole.
  const hasKnown = parsed.sections.some((s) => s.key);
  const notes = hasKnown ? parsed.preamble : world.bible.trim();
  const kept = hasKnown ? parsed.sections : [];
  const missing = missingSections(hasKnown ? world.bible : '');
  // Offered, not required: a high school needs no factions, and no laws of magic.
  const wanted = [...missing, ...optionalSections(hasKnown ? world.bible : '')];
  const asks = BIBLE_SECTIONS.filter((d) => wanted.includes(d.key))
    .map((d) => `"${d.key}": "<${d.title}: ${d.ask}${d.core ? '' : '; else leave this key out'}>"`)
    .join(', ');
  const written = kept.filter((s) => s.body.trim()).map((s) => `## ${s.title}\n${s.body.trim()}`).join('\n\n');
  // The placeholder a new world gets is not a title.
  const titleSet = !!world.title.trim() && world.title.trim() !== 'Untitled world';
  const lineSet = !!world.line.trim();
  const heads = [
    titleSet ? '' : '"title": "<the world\'s name: short and plain>"',
    lineSet ? '' : `"line": "<what the story is, in one plain sentence, in ${povPersonLabel(world.ai.pov)}>"`
  ].filter(Boolean).map((h) => `${h}, `).join('');
  const dated = undated(world);
  const result = await createJson<{
    title?: string; line?: string; calendarSystem?: string; opens?: unknown; sections?: Partial<Record<BibleSectionKey, string>>;
  }>(
    world,
    `You write the reference notes for a story world: what the story's writer reads before every scene. ${playbookFor(world)}\n` +
    `Call return_json with this shape: {${heads}` +
    `"calendarSystem": "<what people here call their calendar, only in an invented world; else empty>", ` +
    `${dated ? `"opens": {"month": "<one of: ${dated.months.join(', ')}>", "date": <day of the month>, "year": <number>}, ` : ''}"sections": {${asks}}}\n` +
    'Rules:\n' +
    '- The author\'s notes and any sections already written are canon. Build on them; never contradict or repeat them.\n' +
    '- Name real things: streets, shops, people, prices, dates. Each section is as long as this idea needs and no longer: a small everyday world gets a short page.\n' +
    `- Leave out a section that does not belong in this world.${heads ? ' The title and logline asked for are required.' : ''}` +
    (dated ? '\n- opens: the day the story begins: the one the author gives, else when a story like it would (a school year in September, a harvest in autumn). year: the real one where the setting has one, 1 where nobody would say.' : ''),
    `World title: ${titleSet ? world.title.trim() : '(unset: write one)'}\nLogline: ${lineSet ? world.line.trim() : '(unset: write one)'}\n` +
    `\nAuthor's notes (canon):\n${notes || '(none)'}\n` +
    (hints.answers?.trim() ? `\nThe author's answers (canon):\n${hints.answers.trim()}\n` : '') +
    (call.context ? `\nThe people and places the author has already approved (canon):\n${call.context}\n` : '') +
    (written ? `\nSections already written (canon, keep):\n${written}\n` : '') +
    `\nWrite these sections: ${missing.join(', ') || '(none are required)'}. The rest only if this idea needs them.` + draftNoteLine(call.note),
    2800,
    call
  );
  // Some models leave out the wrapper and put the sections at the top.
  const drafted = result.sections ?? (result as Partial<Record<BibleSectionKey, string>>);
  if (missing.length > 0 && !missing.some((k) => typeof drafted[k] === 'string' && drafted[k]!.trim())) {
    throw new AIError('The model did not write any of the world bible. Try again or switch models.');
  }
  const sections = [
    ...kept,
    ...BIBLE_SECTIONS
      .filter((d) => wanted.includes(d.key) && typeof drafted[d.key] === 'string' && drafted[d.key]!.trim())
      .map((d) => ({ key: d.key, title: d.title, body: drafted[d.key]!.trim() }))
  ];
  const bible = composeBible({ preamble: notesWithAnswers(notes, hints.answers), sections });
  const next = {
    title: titleSet ? world.title : (result.title?.trim() || world.title),
    line: keepIfBlank(world.line, result.line),
    bible,
    ai: world.ai
  };
  return {
    title: next.title,
    line: next.line,
    bible,
    calendarSystem: (result.calendarSystem ?? '').trim() || undefined,
    opens: result.opens,
    aiDraft: stampAiWrite(world.aiDraft, worldTexts(world), worldTexts(next))
  };
}

/**
 * What a lore draft saves onto the world: its text and marks, and the calendar's name when
 * the world has none yet. The one save for the build, the start screen, and the world editor.
 */
export function lorePatch(world: World, lore: WorldLoreResult): Partial<World> {
  const calendar = {
    ...(lore.calendarSystem && !(world.calendar?.system ?? '').trim() ? { system: lore.calendarSystem } : {}),
    ...openingDay(world, lore.opens)
  };
  return {
    title: lore.title, line: lore.line, bible: lore.bible, aiDraft: lore.aiDraft,
    ...(Object.keys(calendar).length > 0 ? { calendar: calendarPatch(world, calendar) } : {})
  };
}

/** The calendar of a world still being made whose first day nobody has picked. */
function undated(world: World): ReturnType<typeof worldCalendar> | null {
  const cal = worldCalendar(world);
  return world.creation && !startIsPicked(cal) ? cal : null;
}

/** The first day the draft asks for, in a world that has none of its own. */
function openingDay(world: World, raw: unknown): Partial<NonNullable<World['calendar']>> {
  const cal = undated(world);
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const monthIndex = cal ? monthNamed(cal, planStr(r.month)) : -1;
  if (!cal || monthIndex < 0) return {};
  const whole = (v: unknown) => Math.max(1, Math.floor(Number(v)) || 1);
  return startDatePatch(cal, { year: whole(r.year), monthIndex, dayOfMonth: whole(r.date) });
}

/** AI-assisted flesh-out of the season premise (the plot). */
export async function fleshOutPremise(world: World, season: Season, call: CreateCall = {}): Promise<string> {
  const cal = worldCalendar(world);
  const { premise } = await createJson<{ premise?: string }>(
    world,
    `You flesh out season premises for longform interactive fiction. ${playbookFor(world)} ${NON_DESTRUCTIVE_RULE} If the premise is blank, write one from the world context: one paragraph, 2-5 sentences, present tense, one concrete situation on the day the story opens. Call return_json with this shape: {"premise": string}`,
    `World: ${world.title} — ${world.line}\nWorld bible:\n${bibleFor(world.bible, 'premise', 3200)}\n\n${call.context ? `The people and places in it (canon):\n${call.context}\n\n` : ''}${startIsPicked(cal) ? `It is ${formatStoryDateLong(cal, cal.currentDay)}.\n` : ''}Season ${season.number} current premise (may be blank):\n${season.premise || '(blank)'}` + draftNoteLine(call.note),
    900,
    call
  );
  return keepIfBlank(season.premise, premise);
}

/** AI-assisted flesh-out of the narrator's hard rules. */
export async function fleshOutNarratorRules(world: World, call: CreateCall = {}): Promise<string[]> {
  const result = await createJson<{ rules: string[] }>(
    world,
    `You write the standing rules for the writer of one interactive story: what always holds in this world and this story, and a good writer would otherwise get wrong. ${NON_DESTRUCTIVE_RULE} Call return_json with this shape: {"rules": string[]}. Include every existing rule (reworded for clarity if needed) plus 2-4 new ones, each one sentence of at most 30 words. ` +
    'Leave out what holds for any story (never deciding for the player, pace, tone, content), how the story opens, who is in it, and anything that will change as it goes on: the writer has those already.',
    `World: ${world.title} — ${world.line}\nWorld bible:\n${bibleFor(world.bible, 'rules', 2000)}\n\nExisting narrator rules (may be empty):\n${world.ai.narratorRules.join('\n') || '(none)'}` + draftNoteLine(call.note),
    700,
    call
  );
  return mergeLines(world.ai.narratorRules, result.rules ?? []);
}

const EMPTY_WORLD_DRAFT =
  'The model did not draft a world. Try again or switch models.';

export function isEmptyRosterProposal(
  roster: { characters: readonly unknown[]; locations: readonly unknown[] },
  counts: { characters: number; locations: number }
): boolean {
  if (counts.characters <= 0 && counts.locations <= 0) return false;
  return roster.characters.length === 0 && roster.locations.length === 0;
}

export interface PlannedPerson {
  name: string;
  /** In years, as text. */
  age: string;
  role: string;
  /** Who they are and what they are doing as the story opens. */
  description: string;
  /** One line they would say, so the cast is written to sound different from each other. */
  line: string;
  want: string;
  /** What the author's notes say about them, word for word. */
  fromAuthor: string;
  /** Where they are usually found: a planned or existing place name. */
  place: string;
  /** What the author asked to change on their card, in the author's words. */
  asked?: string[];
  /** The author wants this one: a new set of people leaves them in. */
  kept?: boolean;
  /** Copied from another world: their sheet is there already, and this card only says who they are. */
  here?: true;
}

/** The protagonist's card. */
export interface PlannedYou {
  /** Empty when the author has not said. */
  name: string;
  age: string;
  role: string;
  description: string;
}

export interface PlannedPlace {
  name: string;
  description: string;
  /** A planned or existing place it sits within. */
  inside: string;
  /** Planned or existing cast who live or work here. */
  people: string[];
  /** Copied from another world, so it is there already. */
  here?: true;
}

export interface PlannedLink {
  from: string;
  to: string;
  kind: string;
  note: string;
}

/**
 * The whole opening at once: people, places, and who is tied to whom. Drafting each sheet
 * against this plan is what keeps a cast from being strangers to each other and the world.
 */
export interface WorldPlan {
  characters: PlannedPerson[];
  locations: PlannedPlace[];
  links: PlannedLink[];
  openingLocationIndex: number;
  /** Everyone else the author's notes name, a few words each: they become background people. */
  around?: string[];
  /** A world to live in: it also gets a lorebook, things that matter, and more faces and places. */
  big?: boolean;
  /** Only in a plan that starts a world. In its links the protagonist is "you". */
  you?: PlannedYou;
  feel?: StoryStance;
}

/** How many to plan. 'fit': as many as the idea needs, and the protagonist's card with them. */
export type PlanCounts = { characters: number; locations: number } | 'fit';
const FIT_MAX = { characters: 6, locations: 7 };
/** Places in a story between a few people. */
const FEW_PLACES = 4;
const AROUND_MAX = 14;

const planStr = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const planClip = (text: string, max: number) => (text.trim().length <= max ? text.trim() : `${text.trim().slice(0, max - 1).trimEnd()}…`);

/** One person as the model writes them, in a plan or on a single card. */
const PERSON_SHAPE =
  '{"name":"<the full name someone of their age from there would really have>","age":"<in years>","role":"<what they do · what already connects them to the protagonist: your sister, same class, the next bed>",' +
  '"fromAuthor":"<what the author\'s notes or answers say about this person, copied word for word, or empty>",' +
  '"description":"<two plain sentences: what they are like, and how things stand between them and the protagonist before the first page. When they have not met: that, and what they have heard>",' +
  '"line":"<something they would say on an ordinary day>","want":"<what they want in their own life>",' +
  '"place":"<exact name of a place below or already in the world where they are usually found>"}';
const LINK_SHAPE = '{"from":"<name>","to":"<name>","kind":"friend|ex|family|coworker|boss|rival|not met yet|…","note":"<one line: how they know each other and how it is between them before the first page>"}';

function plannedPerson(row: Record<string, unknown>): PlannedPerson {
  return {
    name: planStr(row.name), description: planStr(row.description),
    age: planStr(row.age) || (typeof row.age === 'number' ? String(row.age) : ''), role: planStr(row.role),
    line: planStr(row.line).replace(/^["“”]+|["“”]+$/g, ''), want: planStr(row.want), fromAuthor: planStr(row.fromAuthor), place: planStr(row.place)
  };
}

function plannedYou(raw: unknown): PlannedYou {
  const row = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const { name, age, role, description } = plannedPerson(row);
  return { name: name.toLowerCase() === YOU ? '' : name, age, role, description };
}

/** Links between known names, with the protagonist as "you" whatever the model called them. */
function plannedLinks(raw: unknown, youName: string): PlannedLink[] {
  const own = (name: string) =>
    (/^(?:you|me|(?:the )?protagonist|(?:the )?player)$/i.test(name) || (youName && name.toLowerCase() === youName.toLowerCase()) ? YOU : name);
  return rowList<Record<string, unknown>>(raw, 'note')
    .map((row) => ({ from: own(planStr(row.from)), to: own(planStr(row.to)), kind: planStr(row.kind) || 'linked', note: planStr(row.note) }))
    .filter((l) => l.from && l.to);
}

/** Model output → a plan with unique names and links only between known people. */
export function normalizeWorldPlan(
  raw: unknown,
  counts: { characters: number; locations: number },
  known: { people: string[]; places: string[]; avoid?: string[] }
): WorldPlan {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const taken = new Set([...known.people, ...(known.avoid ?? [])].map((n) => n.toLowerCase()));
  const characters: PlannedPerson[] = [];
  for (const row of rowList<Record<string, unknown>>(r.characters, 'description')) {
    const name = planStr(row.name);
    const description = planStr(row.description);
    if (!description && !name) continue;
    if (name && taken.has(name.toLowerCase())) continue;
    if (name) taken.add(name.toLowerCase());
    characters.push(plannedPerson(row));
    if (characters.length >= counts.characters) break;
  }
  const saved = known.places.map((name) => emptyLocation('', { name }));
  const locations: PlannedPlace[] = [];
  for (const row of rowList<Record<string, unknown>>(r.locations, 'description')) {
    const name = planStr(row.name);
    const description = planStr(row.description);
    if (!description && !name) continue;
    const inside = planStr(row.inside);
    if (name && samePlace(name, saved, { inside })) continue;
    if (name) saved.push(emptyLocation('', { name, summary: description, parentId: samePlace(inside, saved)?.id ?? null }));
    locations.push({ name, description, inside, people: textList(row.people).map((p) => p.trim()).filter(Boolean) });
    if (locations.length >= counts.locations) break;
  }
  const people = new Set([...known.people, ...characters.map((c) => c.name)].filter(Boolean).map((n) => n.toLowerCase()));
  const seen = new Set<string>();
  const links: PlannedLink[] = [];
  for (const row of rowList<Record<string, unknown>>(r.links, 'note')) {
    const from = planStr(row.from);
    const to = planStr(row.to);
    const key = `${from.toLowerCase()}→${to.toLowerCase()}`;
    if (!from || !to || from.toLowerCase() === to.toLowerCase()) continue;
    if (!people.has(from.toLowerCase()) || !people.has(to.toLowerCase()) || seen.has(key)) continue;
    seen.add(key);
    links.push({ from, to, kind: planStr(row.kind) || 'linked', note: planStr(row.note) });
  }
  const idx = Number(r.openingLocationIndex);
  const openingLocationIndex = locations.length === 0 || !Number.isFinite(idx)
    ? 0
    : Math.max(0, Math.min(locations.length - 1, Math.floor(idx)));
  const around = textList(r.around).map((line) => planClip(line.replace(/\s+/g, ' '), 160))
    .filter((line) => line && ![...people, ...locations.map((l) => l.name.toLowerCase())].some((name) => name && name !== YOU && line.toLowerCase().startsWith(name))).slice(0, AROUND_MAX);
  return {
    characters, locations, links, openingLocationIndex,
    ...(around.length > 0 ? { around } : {}), ...(/^big\b/i.test(planStr(r.size)) ? { big: true } : {})
  };
}

/** The plan as text, for each sheet drafted from it. */
/** Where the first scene is, for whoever writes the opening: the chapter's place is already set. */
export function opensAt(place: string | undefined): string {
  return place?.trim() ? `The story opens at ${place.trim()}: its first scene is there.` : '';
}

export function worldPlanContext(plan: WorldPlan, premise: string): string {
  const people = plan.characters.map((c) =>
    `- ${c.name}${c.age || c.role ? ` (${[c.age, c.role].filter(Boolean).join(', ')})` : ''}: ${c.description}` +
    `${c.line ? ` Says things like: "${c.line}"` : ''}${c.place ? ` Usually at: ${c.place}.` : ''}`
  );
  const places = plan.locations.map((l) =>
    `- ${l.name}${l.inside ? ` (inside ${l.inside})` : ''}: ${l.description}${l.people.length ? ` People: ${l.people.join(', ')}.` : ''}`
  );
  const links = plan.links.map((l) => `- ${l.from} → ${l.to}: ${l.kind}${l.note ? `, ${l.note}` : ''}`);
  return [
    premise.trim() ? `Opening premise: ${premise.trim()}` : '',
    people.length ? `People:\n${people.join('\n')}` : '',
    places.length ? `Places:\n${places.join('\n')}` : '',
    links.length ? `Ties:\n${links.join('\n')}` : '',
    plan.around?.length ? `Also around:\n${plan.around.map((p) => `- ${p}`).join('\n')}` : '',
    opensAt(plan.locations[plan.openingLocationIndex]?.name)
  ].filter(Boolean).join('\n\n');
}

/** Plan the opening cast and places together, against the bible and the premise. Does not save. */
export async function planWorld(
  world: World,
  premise: string,
  counts: PlanCounts,
  existing: {
    /** `toYou`: how they know the protagonist already. */
    characters: Array<Pick<Character, 'name' | 'role' | 'summary' | 'isPlayer'> & { age?: string; toYou?: string }>;
    locations: Array<Pick<Location, 'name'> & { summary?: string }>;
    /** Names not to use: people the author passed on. */
    avoid?: string[];
  },
  call: CreateCall = {}
): Promise<WorldPlan> {
  const fit = counts === 'fit';
  const nChars = fit ? FIT_MAX.characters : Math.max(0, Math.min(6, counts.characters));
  const nPlaces = fit ? FIT_MAX.locations : Math.max(0, Math.min(5, counts.locations));
  if (nChars === 0 && nPlaces === 0) return { characters: [], locations: [], links: [], openingLocationIndex: 0 };
  const known = {
    people: existing.characters.map((c) => c.name.trim()).filter(Boolean),
    places: existing.locations.map((l) => l.name.trim()).filter(Boolean),
    avoid: existing.avoid ?? []
  };
  const player = existing.characters.find((c) => c.isPlayer);
  const cast = existing.characters
    .filter((c) => c.name.trim())
    .map((c) => `- ${c.name}${c.isPlayer ? ' (the protagonist, played by the person)' : ''}${fit && c.age ? `, ${c.age}` : ''}${c.role ? `, ${c.role}` : ''}: ` +
      `${planClip(c.summary, fit ? 320 : 160)}${c.toYou ? ` To the protagonist: ${c.toYou}` : ''}`)
    .join('\n');
  /** A new world some people come along to from another: only who is still missing is planned. */
  const along = fit ? existing.characters.filter((c) => !c.isPlayer && c.name.trim()).length : 0;
  const missing = Math.max(0, 3 - along);
  const howMany = along > 0
    ? `As many new people as this idea still needs and no more, most often ${along < 5 ? `${missing} to ${5 - along}` : 'none'}, never over ${nChars}`
    : `As many people as this idea needs and no more, most often 3 to 5, never over ${nChars}`;
  const minLinks = Math.min(2, nChars - 1 + (existing.characters.length > 0 ? 1 : 0));
  const pull = async (note = '') => {
    const raw = await createJson<unknown>(
    world,
    `You plan who is in a story and where it happens, all together, before anyone is written in full.${fit ? '' : ` ${playbookFor(world)}`}\n` +
    'Call return_json with this shape:\n{"size":"<small: a few people and the places they share | big: a world with rules, groups, and a past of its own, or one to live in over many chapters>",' +
    (fit
      ? '"feel":"<story: chapters that build on each other | person: mostly about getting to know one person | place: daily life to wander through, with no plot>",' +
        '"you":{"name":"<the protagonist\'s name if the author gives one, else empty>","age":"<in years>","role":"<what they do>",' +
        '"description":"<two plain sentences to them, as \'you\': who they are and what is going on in their life. What the author said about them is canon; what the author leaves unexplained stays unexplained>"},'
      : '') +
    '"fromNotes":["<every person the author\'s notes or answers name or describe, other than the protagonist>"],' +
    `"characters":[${PERSON_SHAPE}],` +
    '"around":["<name: who they are, for everyone else the notes name>"],' +
    '"locations":[{"name":"<name>","description":"<two plain sentences: what it is, and why the story goes there>",' +
    `"inside":"<${INSIDE_HINT}>","people":["<whoever lives in it or runs it; for most places nobody>"]}],` +
    `"links":[${LINK_SHAPE}],` +
    '"openingLocationIndex":<0-based index into locations where the story opens>}\n' +
    (fit
      ? `${howMany}; and ${known.places.length > 0 ? 0 : 1} to ${FEW_PLACES}${known.places.length > 0 ? ' new' : ''} places, up to ${nPlaces} in a big world. The protagonist is not one of the characters; in links they are "you".\n`
      : `Exactly ${nChars} new character(s) and ${nPlaces} new place(s); empty arrays when 0. No player or protagonist among them.\n`) +
    'Rules:\n' +
    (along > 0
      ? '- The people already in the world are in this story from the start, as they are. Never plan them again; link each of them to "you" and to the new people they know.\n'
      : '') +
    '- Each person in fromNotes who is not already in the world is one of the new characters, as the notes describe them, those closest to the protagonist first. Whoever there is no room for, or the notes only mention in passing, goes in around instead. Invent only who is still missing.\n' +
    '- The people differ in temper, humour, and what they care about. Read their lines together: with the names covered, each should be easy to tell apart.\n' +
    `- Every new character knows ${fit ? 'someone else here' : `at least ${Math.max(1, minLinks)} other(s) (new or existing)`}. The protagonist has somebody from the first page on: a person already in their life, or one who would walk up to a newcomer.\n` +
    (nPlaces > 1 ? '- The first place is the broad setting (a town, ship, school, district), once, under the name people use. The others are where scenes would go, in it or near it.\n' : '') +
    '- No two people share a first name, and a surname only when they are family. None reuses a name already taken. Links name only people in this plan or already in the world.',
    `World: ${world.title} — ${world.line}\nBible:\n${bibleFor(world.bible, 'plan', 4200)}\n\n` +
    `Opening premise: ${premise.trim() || '(not written yet)'}\n\n` +
    `Already in the world:\n${cast || '(nobody yet)'}\n` +
    (known.places.length
      ? `Places already in the world: ${fit
        ? existing.locations.filter((l) => l.name.trim()).map((l) => `\n- ${l.name.trim()}${l.summary?.trim() ? `: ${planClip(l.summary, 160)}` : ''}`).join('')
        : known.places.join(', ')}\n`
      : '') +
    (player?.name.trim() ? `The protagonist is ${player.name.trim()}.\n` : '') +
    `Names already taken: ${[...known.people, ...known.avoid].join(', ') || '(none)'}\n\nPlan the opening.` + note,
    3200,
    call
    );
    const fromNotes = textList((raw as { fromNotes?: unknown } | null)?.fromNotes).map((n) => n.trim()).filter(Boolean);
    if (!fit) return { plan: normalizeWorldPlan(raw, { characters: nChars, locations: nPlaces }, known), fromNotes };
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const you = plannedYou(r.you);
    if (player?.name.trim()) you.name ||= player.name.trim();
    if (player?.age?.trim()) you.age ||= player.age.trim();
    const plan = normalizeWorldPlan(
      { ...r, links: plannedLinks(r.links, you.name) },
      { characters: nChars, locations: nPlaces },
      { ...known, people: [...known.people, YOU, ...(you.name ? [you.name] : [])] }
    );
    // A card needs a name: the build finds what it already made by it.
    return { plan: { ...plan, characters: plan.characters.filter((c) => c.name), you, feel: stanceFromFeel(r.feel) }, fromNotes };
  };

  let { plan, fromNotes } = await pull();
  // With people there already, nobody new can be the answer.
  const empty = () => isEmptyRosterProposal(plan, { characters: nChars, locations: nPlaces }) && !(along > 0 && plan.you?.description);
  if (empty()) ({ plan, fromNotes } = await pull());
  if (empty()) throw new AIError(EMPTY_WORLD_DRAFT);
  // The people the author described come first, and nobody gets a name every AI story uses: a plan
  // that misses either is asked for once more.
  const authorText = [bibleNotes(world.bible), premise, call.note ?? '', ...known.people].join('\n');
  const left = notesPeopleLeftOut(fromNotes, plan, known.people);
  const stock = stockNamed(plan.characters.map((c) => c.name), authorText);
  if ((left.length > 0 || stock.length > 0) && nChars > 0) {
    const again = await pull(
      (left.length ? `\n\nThe author's notes describe these people, and the plan must include them as described: ${left.join(', ')}.` : '') +
      (stock.length ? `\n\nThese names are worn out in AI stories. Give those people names someone of their age from that place would really have: ${stock.join(', ')}.` : '')
    ).catch(() => null);
    if (again && !isEmptyRosterProposal(again.plan, { characters: nChars, locations: nPlaces })) {
      const stillLeft = notesPeopleLeftOut(fromNotes, again.plan, known.people).length;
      const stillStock = stockNamed(again.plan.characters.map((c) => c.name), authorText).length;
      if (stillLeft < left.length || (stillLeft === left.length && stillStock < stock.length)) plan = again.plan;
    }
  }
  // Only words the author really wrote are kept as theirs.
  return { ...plan, characters: plan.characters.map((c) => ({ ...c, fromAuthor: authorWords(c.fromAuthor, authorText) })) };
}

/** One card as the model reads it back. */
const cardLine = (c: PlannedPerson) =>
  `- ${c.name} (${[c.age, c.role].filter(Boolean).join(', ')}): ${c.description}${c.line ? ` Says things like: "${c.line}"` : ''}`;

/**
 * One card at a time, against the rest of the plan: a different person ('swap'), the same person
 * changed as the author asks ('change'), someone the author wants added ('add'), or a change to
 * the protagonist ('you'). Does not save.
 */
export async function repitch(
  world: World,
  creation: WorldCreation,
  what: { kind: 'swap'; index: number } | { kind: 'change'; index: number; ask: string } | { kind: 'add'; ask: string } | { kind: 'you'; ask: string },
  call: CreateCall = {}
): Promise<WorldPlan> {
  const plan = creation.plan;
  if (!plan) throw new AIError(EMPTY_WORLD_DRAFT);
  const ask = 'ask' in what ? what.ask.trim().slice(0, 600) : '';
  const index = 'index' in what ? what.index : null;
  const old = index === null ? undefined : plan.characters[index];
  const you = plan.you ?? { name: '', age: '', role: '', description: '' };
  const youLine = `- The protagonist ("you" in links)${you.name ? `, ${you.name}` : ''}${you.age || you.role ? ` (${[you.age, you.role].filter(Boolean).join(', ')})` : ''}: ${you.description}`;
  const others = plan.characters.filter((_, i) => i !== index);
  const ties = plan.links.map((l) => `- ${l.from} → ${l.to}: ${l.kind}${l.note ? `, ${l.note}` : ''}`).join('\n');
  const setting =
    `World: ${world.title}\nNotes:\n${bibleFor(world.bible, 'plan', 3000)}\n\nPlaces: ${plan.locations.map((l) => l.name).join(', ') || '(none)'}\n\n`;

  if (what.kind === 'you') {
    const raw = await createJson<unknown>(
      world,
      'You plan who is in a story before anyone is written in full. Change the protagonist the way the author asks, and keep everything the request does not touch.\n' +
      'Call return_json with this shape: {"you":{"name":"<their name, or empty while the author has not given one>","age":"<in years>","role":"<what they do>",' +
      '"description":"<two plain sentences to them, as \'you\': who they are and what is going on in their life>"}}',
      `${setting}The other people:\n${plan.characters.map(cardLine).join('\n')}\n\nThe protagonist now:\n${JSON.stringify(you)}\n\nThe author asks: "${ask}"`,
      600, call
    );
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const next = plannedYou(r.you ?? r);
    if (!next.description && !next.name) throw new AIError('Nothing came back for this card. Try again.');
    return { ...plan, you: { ...next, description: next.description || you.description } };
  }

  const job = what.kind === 'swap'
    ? 'The author passed on one person. Write someone else for the same part of the story: a different name, temper, and way of talking.'
    : what.kind === 'change'
      ? 'Change one person the way the author asks, and keep everything the request does not touch, their name included.'
      : 'Add the person the author asks for.';
  const avoid = [...(creation.passedOn ?? []), ...(what.kind === 'swap' && old ? [old.name] : [])];
  const pull = async (note = '') => {
    const raw = await createJson<unknown>(
      world,
      `You plan who is in a story before anyone is written in full. ${job}\n` +
      `Call return_json with this shape:\n{"person":${PERSON_SHAPE},\n"links":[${LINK_SHAPE}]}\n` +
      'links: every tie this person has with the others, "you" for the protagonist. Covering the names, their line should be easy to tell from everyone else\'s.',
      `${setting}The others:\n${[youLine, ...others.map(cardLine)].join('\n')}\n\n${ties ? `Ties now:\n${ties}\n\n` : ''}` +
      (old ? `${what.kind === 'swap' ? 'The person they passed on' : 'The person to change'}:\n${JSON.stringify({ ...old, kept: undefined })}\n\n` : '') +
      `Names already taken: ${[...others.map((c) => c.name), you.name, ...avoid].filter(Boolean).join(', ') || '(none)'}\n` +
      (ask ? `\nThe author asks: "${ask}"` : '') + note,
      900, call
    );
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const person = plannedPerson((r.person && typeof r.person === 'object' ? r.person : r) as Record<string, unknown>);
    return { person, links: plannedLinks(r.links, you.name) };
  };
  const clash = (name: string) => [...others.map((c) => c.name), ...avoid].some((n) => n.toLowerCase() === name.toLowerCase());
  const authorText = [bibleNotes(world.bible), ask, ...(what.kind === 'change' && old ? [old.name] : [])].join('\n');
  let got = await pull();
  if (!got.person.name && old && what.kind === 'change') got.person.name = old.name;
  if (!got.person.name || !got.person.description || clash(got.person.name) || stockNamed([got.person.name], authorText).length > 0) {
    const again = await pull(got.person.name ? `\n\nThe name ${got.person.name} is taken or worn out. Give them another.` : '').catch((e) => {
      if (isAbortError(e)) throw e;
      return null;
    });
    if (again?.person.name && again.person.description && !clash(again.person.name)) got = again;
  }
  if (!got.person.name || !got.person.description || clash(got.person.name)) throw new AIError('Nobody new came back for this card. Try again.');
  const person: PlannedPerson = {
    ...got.person,
    fromAuthor: what.kind === 'add' ? ask : what.kind === 'change' && old ? old.fromAuthor : authorWords(got.person.fromAuthor, authorText),
    // A person the author has shaped is one they want.
    ...(what.kind === 'swap' ? {} : { kept: true }),
    ...(what.kind === 'change' ? { asked: [...(old?.asked ?? []), ask] } : {})
  };
  return withPerson(plan, index, person, got.links);
}

/** New people in place of everyone the author did not mark to keep. Does not save. */
export async function repitchCast(world: World, creation: WorldCreation, call: CreateCall = {}): Promise<WorldPlan> {
  const plan = creation.plan;
  if (!plan) throw new AIError(EMPTY_WORLD_DRAFT);
  const kept = plan.characters.filter((c) => c.kept);
  const passed = plan.characters.filter((c) => !c.kept).map((c) => c.name);
  if (passed.length === 0) return plan;
  const fresh = await planWorld(world, '', { characters: passed.length, locations: 0 }, {
    characters: [
      { name: YOU, role: plan.you?.role ?? '', summary: plan.you?.description ?? '', isPlayer: true },
      ...kept.map((c) => ({ name: c.name, role: c.role, summary: c.description, isPlayer: false }))
    ],
    locations: plan.locations,
    avoid: [...(creation.passedOn ?? []), ...passed]
  }, call);
  const named = fresh.characters.filter((c) => c.name);
  if (named.length === 0) throw new AIError(EMPTY_WORLD_DRAFT);
  return withNewPeople(plan, { characters: named, links: fresh.links });
}

/** People the author's notes describe who are neither already in the world nor in the plan. Matched by any shared name word; a two-letter word (Jo, Li) speaks for a name only when it has no longer one. */
export function notesPeopleLeftOut(fromNotes: string[], plan: Pick<WorldPlan, 'characters' | 'around'>, existing: string[]): string[] {
  const words = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}' -]/gu, ' ').split(/\s+/)
    .filter((w) => w.length >= 2 && !isTitle(w));
  const have = new Set([...existing, ...plan.characters.map((c) => c.name), ...(plan.around ?? [])].flatMap(words));
  return fromNotes.filter((n) => {
    const all = words(n);
    const long = all.filter((w) => w.length >= 3);
    const own = long.length > 0 ? long : all;
    return own.length > 0 && !own.some((w) => have.has(w));
  });
}

/** A planned person as the brief their sheet is drafted from. */
function plannedBrief(p: PlannedPerson): string {
  return [
    p.name ? `${p.name}${p.role ? `, ${p.role}` : ''}.` : p.role,
    /^\d+$/.test(p.age) ? `${p.age} years old.` : p.age ? `Age: ${p.age}.` : '',
    p.fromAuthor ? `The author says: "${p.fromAuthor}" All of it stays true.` : '',
    p.asked?.length ? `The author asked for this: ${p.asked.map((a) => `"${a}"`).join('; ')}.` : '',
    p.description,
    p.line ? `Says things like: "${p.line}"` : '',
    p.want ? `Wants: ${p.want}.` : '',
    p.place ? `Usually found at: ${p.place}.` : '',
    p.name ? `(Their name is ${p.name}; keep it exactly.)` : ''
  ].filter(Boolean).join(' ');
}

/** A planned place as the brief its sheet is drafted from. */
function plannedPlaceBrief(p: PlannedPlace): string {
  return [
    p.name ? `${p.name}.` : '',
    p.description,
    p.inside ? `It sits inside ${p.inside}.` : '',
    p.people.length ? `Who belongs here: ${p.people.join(', ')}.` : '',
    p.name ? `(Its name is ${p.name}; keep it exactly.)` : ''
  ].filter(Boolean).join(' ');
}

export interface FleshOutEverythingOpts {
  /** The people and places the author approved: they are written, and nothing is planned again. */
  approved?: WorldPlan;
  /** How many the world should end up with. Not read with an approved plan. */
  targetCharacters?: number;
  targetLocations?: number;
  onProgress?: (label: string) => void;
  /** Cancels every call still running or waiting. What finished stays saved. */
  signal?: AbortSignal;
  /** What the person started from and told the creator. */
  hints?: WorldSeedHints;
  /** Only the text, the people and the places: no lorebook, background people, things or season. */
  bare?: boolean;
}

/** Four at a time: a whole cast in one round, and few enough for provider rate limits (429s retry once). */
const CREATE_PARALLEL = 4;
/** Mistakes the final check has to find in one read before it reads the world again. */
const READ_AGAIN_AT = 3;

/**
 * Which opening sections still need a model call.
 * A premise, rule, or player summary/goal is left as written; a bible is filled out
 * around the author's text until it has its sections.
 */
export function fleshSectionsToRun(input: {
  bible: string;
  premise: string;
  narratorRules: string[];
  hasPlayer: boolean;
  playerSummary: string;
  playerGoal: string;
}): { lore: boolean; premise: boolean; rules: boolean; player: boolean } {
  const playerBlank = !input.playerSummary.trim() && !input.playerGoal.trim();
  return {
    // Any section still empty is written; the author's notes and written sections are kept.
    lore: missingSections(input.bible).length > 0,
    premise: !input.premise.trim(),
    rules: !input.narratorRules.some((rule) => rule.trim()),
    player: input.hasPlayer && playerBlank
  };
}

/** Link opening place; set episode title from place name when title is blank. */
async function linkEpisodeOpening(episode: Episode, open: Location): Promise<Episode> {
  const patch: Partial<Episode> = {
    location: open.name,
    locationId: open.id,
    updatedAt: Date.now()
  };
  if (!(episode.title ?? '').trim() && open.name.trim()) {
    patch.title = open.name.trim();
  }
  await db.episodes.update(episode.id, patch);
  return { ...episode, ...patch };
}

export interface FleshOutEverythingResult {
  characterIds: string[];
  locationIds: string[];
  continuityIds: string[];
  threadIds: string[];
  /** Steps that failed and were skipped. Pressing again fills them. */
  missed: string[];
  /** What the final check repaired, and what it found but left alone (the author's own text). */
  checked: { repaired: number; flagged: string[] };
}

/**
 * Seed 2–4 opening continuity facts + open threads from bible/premise/cast.
 * Skips if the season already has continuity.
 */
export async function seedOpeningMemory(
  world: World,
  season: Season,
  episode: Episode,
  cast: Character[],
  call: CreateCall = {},
  opts: { redraft?: boolean } = {}
): Promise<{ continuityIds: string[]; threadIds: string[] }> {
  // A redraft has already taken the drafted memory away; facts the author wrote stay beside the new ones.
  const existingFacts = await db.continuity.where('seasonId').equals(season.id).count();
  if (existingFacts > 0 && !opts.redraft) return { continuityIds: [], threadIds: [] };

  const castBrief = cast
    .filter((c) => c.name.trim())
    .map((c) => ({
      name: c.name,
      role: c.role,
      isPlayer: !!c.isPlayer,
      summary: clip(c.summary, 160),
      goal: clip(c.state.goal, 80)
    }));

  const result = await createJson<{ facts: string[]; threads: string[] }>(
    world,
    `You seed opening continuity for episode 1 of a longform interactive story. ${playbookFor(world)} Call return_json with this shape:\n` +
    '{"facts":[<2-4 durable facts already true as the story opens>],' +
    '"threads":[<2-4 unresolved tensions or live situations already true as the story opens>]}\n' +
    'Facts are things that will still be true next episode (debts, alliances, injuries, public rules). ' +
    'Threads are unresolved tensions or live situations, not resolved.',
    `World: ${world.title} — ${world.line}\nBible:\n${bibleFor(world.bible, 'memory', 2400)}\n\n` +
    `Season ${season.number} premise:\n${season.premise || '(blank)'}\n\n` +
    `Opening location: ${episode.location || '(unset)'}\n` +
    `Cast:\n${JSON.stringify(castBrief, null, 2)}` + draftNoteLine(call.note),
    800,
    call
  );

  const now = Date.now();
  const facts = textList(result.facts).map((t) => t.trim()).filter(Boolean).slice(0, 4);
  const threads = textList(result.threads).map((t) => t.trim()).filter(Boolean).slice(0, 4);
  const continuityIds: string[] = [];
  const threadIds: string[] = [];

  if (facts.length > 0) {
    const rows = facts.map((text) => {
      const id = uid();
      continuityIds.push(id);
      return {
        id, worldId: world.id, seasonId: season.id, episodeId: episode.id,
        text, source: 'auto' as const, pinned: false, createdAt: now, updatedAt: now
      };
    });
    await db.continuity.bulkAdd(rows);
  }
  if (threads.length > 0) {
    const rows = threads.map((text) => {
      const id = uid();
      threadIds.push(id);
      return {
        id, worldId: world.id, seasonId: season.id, text,
        openedLabel: `opened S${season.number} · E${episode.number}`,
        status: 'open' as const, pinned: false, createdAt: now, updatedAt: now
      };
    });
    await db.threads.bulkAdd(rows);
  }
  return { continuityIds, threadIds };
}

/** Optional cold-open narrator turn (~80–150 words) when episode has zero turns. */
export async function draftColdOpenNarration(
  world: World,
  season: Season,
  episode: Episode
): Promise<string | null> {
  const turnCount = await db.turns.where('episodeId').equals(episode.id).count();
  if (turnCount > 0) return null;

  const cal = worldCalendar(world);
  const at = storyNow(episode, cal);
  const place = episode.locationId ? await db.locations.get(episode.locationId) : undefined;
  const placeNow = [place?.summary, place?.atmosphere, place?.currentState].map((s) => s?.trim()).filter(Boolean).join(' ');
  const before = season.bible;
  const { provider, model } = proseModelFor(world);
  const { text } = await streamChat({
    provider, model,
    system:
      `You write the opening narrator beat for longform interactive fiction. ${playbookFor(world)} ` +
      `POV: ${world.ai.pov}. Tense: ${world.ai.tense}. ` +
      `80–150 words. Second-person when POV is second. No dialogue. Establish place and situation; do not resolve anything. Return only the prose.\n\n${creationBrief(world)}`,
    messages: [{
      role: 'user',
      content:
        `World: ${world.title} — ${world.line}\nBible:\n${worldWithLore(world, 'opening', 2000, `${season.premise} ${placeNow}`)}\n\n` +
        (before?.recap?.trim() ? `Before this season:\n${before.recap.trim().slice(0, 1500)}\n\n` : '') +
        (before?.offscreenChanges?.trim() ? `While time passed:\n${before.offscreenChanges.trim().slice(0, 800)}\n\n` : '') +
        `Premise:\n${season.premise}\n\n` +
        `Opening location: ${episode.location || '(unnamed)'}${placeNow ? `. ${placeNow.slice(0, 900)}` : ''}\n` +
        `${sceneDateContextLine(formatStoryDate(cal, at.day))}\n` +
        `Write the cold open.`
    }],
    maxTokens: 400, temperature: 0.75
  });
  const body = text.trim();
  if (!body) return null;
  await db.turns.add({
    id: uid(),
    worldId: world.id,
    episodeId: episode.id,
    role: 'narrator',
    mode: null,
    text: body,
    seenBy: [...episode.castIds],
    at,
    createdAt: Date.now()
  });
  return body;
}

/**
 * One more try when the provider went silent. Only for the build's gating steps (the bible and
 * the plan): everything else waits on them, so one stall there would sink the whole build.
 */
async function onceMoreOnStall<T>(job: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  try {
    return await job();
  } catch (e) {
    if (signal?.aborted || isAbortError(e) || !/timed out/i.test((e as Error)?.message ?? '')) throw e;
    return job();
  }
}

/**
 * Build whatever is still missing, in the order each part needs the last:
 * bible → premise (rules and your sheet alongside) → one plan for the whole opening →
 * people and places drafted against that plan → the ties it names, the opening memory, and
 * who else is around (a big world also gets its lorebook, the rest of its map, and the things that matter) →
 * any missing depth → a check for contradictions and loose ends, repaired where the AI
 * wrote the text → the season, planned from all of it. Each part is saved as it lands; a
 * failed part is noted and skipped, and pressing again fills only what is missing.
 */
export async function fleshOutWorldEverything(
  world: World,
  season: Season,
  episode: Episode,
  opts: FleshOutEverythingOpts
): Promise<FleshOutEverythingResult> {
  const progress = opts.onProgress ?? (() => {});
  const call: CreateCall = { signal: opts.signal };
  const approved = opts.approved;
  /** The world text and the opening are written around the people the author approved. */
  const aroundCast: CreateCall = approved ? { ...call, context: worldPlanContext(approved, '') } : call;
  const stopIfCancelled = () => {
    if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  };
  let liveEpisode = episode;
  let live: World = world;
  let liveSeason: Season = season;

  // One pool for every call. A failed person, place, or link is noted and skipped.
  const slot = createLimiter(CREATE_PARALLEL);
  const missed: string[] = [];
  const soft = async (label: string, job: () => Promise<void>) => {
    try {
      await slot(job);
    } catch (e) {
      if (opts.signal?.aborted || isAbortError(e)) throw e;
      logAppError(e, `world build: ${label}`);
      missed.push(label);
    }
  };
  const settle = (...jobs: Promise<unknown>[]) => Promise.all(jobs.map((j) => j.catch(() => {})));
  /** Something was written this press, so the final check has new text to read. */
  let filled = false;

  // 1. The bible comes first: every later step reads it. Too thin to build on, it must be
  // written before anything else; usable but with sections still empty, those are filled and a
  // failure only names them.
  const writeLore = async () => {
    const lore = await fleshOutWorldLore(live, aroundCast, opts.hints);
    const fresh = (await db.worlds.get(world.id)) ?? live;
    const patch = lorePatch(fresh, lore);
    await db.worlds.update(world.id, { ...patch, updatedAt: Date.now() });
    live = { ...live, ...patch };
    filled = true;
  };
  if (!isSectionedBible(world.bible)) {
    progress('Writing the world bible…');
    await onceMoreOnStall(writeLore, opts.signal);
    stopIfCancelled();
  }
  // Also after a first draft that ran out of room: the rest is written now, not on the next press.
  const emptySections = missingSections(live.bible);
  if (emptySections.length > 0) {
    progress('Writing the rest of the world bible…');
    const titles = BIBLE_SECTIONS.filter((d) => emptySections.includes(d.key)).map((d) => d.title.toLowerCase());
    await soft(`the world bible (${titles.join(', ')})`, writeLore);
  }
  stopIfCancelled();

  let allChars = await db.characters.where('worldId').equals(live.id).toArray();
  const player = allChars.find((c) => c.isPlayer);
  let npcs = allChars.filter((c) => !c.isPlayer);
  let existingPlaces = await db.locations.where('worldId').equals(live.id).toArray();
  // Pressed again after a stop: only the approved people and places not made yet.
  const left = approved
    ? planLeft(approved, { people: npcs.map((c) => c.name), places: existingPlaces.map((l) => l.name) })
    : null;
  const charSlots = left ? left.characters.length : Math.max(0, (opts.targetCharacters ?? 4) - npcs.length);
  const placeSlots = left ? left.locations.length : Math.max(0, (opts.targetLocations ?? 3) - existingPlaces.length);
  const sections = fleshSectionsToRun({
    bible: live.bible,
    premise: liveSeason.premise,
    narratorRules: live.ai.narratorRules,
    hasPlayer: !!player,
    playerSummary: player?.summary ?? '',
    playerGoal: player?.state.goal ?? ''
  });
  // An approved card gives the player a summary, and the rest of their sheet is still to write.
  if (approved && player && !player.state.goal.trim()) sections.player = true;
  const needRoster = charSlots > 0 || placeSlots > 0;
  if (needRoster || sections.premise || sections.rules || sections.player) filled = true;

  // 2. The premise: the plan builds the cast around it. Rules and your sheet run alongside.
  progress(sections.premise ? 'Writing the premise…' : needRoster ? 'Planning people and places…' : 'Finishing the opening…');
  const premiseJob = sections.premise
    ? soft('the premise', async () => {
        const premise = await fleshOutPremise(live, liveSeason, aroundCast);
        const aiDraft = stampAiWrite(liveSeason.aiDraft, seasonTexts(liveSeason), seasonTexts({ premise }));
        await db.seasons.update(season.id, { premise, aiDraft, updatedAt: Date.now() });
        liveSeason = { ...liveSeason, premise, aiDraft };
      })
    : Promise.resolve();
  const rulesJob = sections.rules
    ? soft('the narrator rules', async () => {
        const rules = await fleshOutNarratorRules(live, call);
        // Read fresh: the author may have edited AI settings while this ran.
        const fresh = (await db.worlds.get(live.id)) ?? live;
        const ai = { ...fresh.ai, narratorRules: rules };
        const aiDraft = stampAiWrite(fresh.aiDraft, worldTexts(fresh), worldTexts({ ...fresh, ai }));
        await db.worlds.update(live.id, { ai, aiDraft, updatedAt: Date.now() });
        live = { ...live, ai, aiDraft };
      })
    : Promise.resolve();
  const playerJob = sections.player && player
    ? soft('your character', async () => {
        const sheet = await fleshOutCharacter(live, player, allChars, aroundCast);
        // The card they approved is who they are; the draft adds the rest.
        if (approved && player.summary.trim()) sheet.summary = player.summary;
        const aiDraft = stampAiWrite(player.aiDraft, characterTexts(player), characterTexts({ ...player, ...sheet }));
        await db.characters.update(player.id, { ...sheet, aiDraft, isPlayer: true, updatedAt: Date.now() });
      })
    : Promise.resolve();
  const openingJobs = Promise.all([premiseJob, rulesJob, playerJob]);
  await premiseJob;
  stopIfCancelled();

  // 3. One plan for the whole opening.
  let plan: WorldPlan | null = left;
  if (needRoster && !left) {
    progress('Planning people and places…');
    try {
      plan = await slot(() => onceMoreOnStall(() => planWorld(
        live, liveSeason.premise, { characters: charSlots, locations: placeSlots },
        { characters: allChars, locations: existingPlaces }, call
      ), opts.signal));
    } catch (e) {
      await settle(openingJobs);
      throw e;
    }
  }
  stopIfCancelled();
  const whole = approved ?? plan;
  const context = whole ? worldPlanContext(whole, liveSeason.premise) : '';
  // A plan that came back short is said, not passed off as the whole world.
  if (plan && plan.characters.length < charSlots) missed.push('some of the people');
  if (plan && plan.locations.length < placeSlots) missed.push('some of the places');

  const createdCharacterIds: string[] = [];
  /** New people by their place in the plan; drafts finish in any order. */
  const createdByPlan: string[] = [];
  let castDone = 0;
  let placesDone = 0;
  let linksDone = 0;
  let linksTotal = 0;
  let seeding = false;
  /** Lorebook, background people, things: what is being written right now. */
  const writing = new Set<string>();
  const people = plan ? plan.characters.slice(0, charSlots) : [];
  const placePlans = plan ? plan.locations.slice(0, placeSlots) : [];
  const report = () => {
    const parts: string[] = [];
    if (castDone < people.length) parts.push(`people ${castDone}/${people.length}`);
    if (placesDone < placePlans.length) parts.push(`places ${placesDone}/${placePlans.length}`);
    if (linksTotal > 0 && linksDone < linksTotal) parts.push(`ties ${linksDone}/${linksTotal}`);
    if (seeding) parts.push('opening memory');
    parts.push(...writing);
    if (parts.length > 0) progress(`Building the world: ${parts.join(' · ')}…`);
  };

  // 4. People and places, each drafted whole against the plan. The first place is the broad
  // setting and needs nobody, so it runs alongside the people; the rest wait to sit inside it.
  const placeIds = new Array<string>(placePlans.length);
  const knownPlaces = existingPlaces.map((place) => ({ id: place.id, name: place.name }));
  const knownAreas = [...new Set(existingPlaces.map((place) => place.area?.trim() ?? '').filter(Boolean))];
  let castForPlaces: Character[] = allChars;
  const draftPlace = (p: PlannedPlace, index: number) => soft(`a place (${p.name || p.description.slice(0, 48)})`, async () => {
    stopIfCancelled();
    const draft = await draftLocation(live, plannedPlaceBrief(p), {
      cast: castForPlaces,
      areas: [...knownAreas],
      places: [...knownPlaces]
    }, { ...call, context });
    const l = emptyLocation(live.id, { ...draft, updatedAt: Date.now() });
    if (p.name) l.name = p.name;
    if (!l.name.trim()) l.name = p.description.slice(0, 40);
    if (l.aliases) l.aliases = otherNames(l.aliases, l.name, []);
    l.aiDraft = stampDrafted(undefined, placeTexts(l));
    await db.locations.add(l);
    placeIds[index] = l.id;
    knownPlaces.push({ id: l.id, name: l.name });
    const area = l.area?.trim();
    if (area && !knownAreas.includes(area)) knownAreas.push(area);
    await seedBlankResidentLocations(l.residentIds, l.name);
  }).finally(() => { placesDone += 1; report(); });

  report();
  const castJob = Promise.all(people.map((p, planIndex) => soft(`a character (${p.name || p.description.slice(0, 48)})`, async () => {
    stopIfCancelled();
    const draft = await draftCharacter(live, plannedBrief(p), { ...call, context });
    const c = emptyCharacter(live.id, { ...draft, isPlayer: false, customInstructions: p.fromAuthor, updatedAt: Date.now() });
    if (p.age) c.age = p.age;
    if (approved && p.role) c.role = p.role;
    // The planned age decides, whatever the draft said.
    if (!intimateAllowed(live, c)) {
      c.looks = mergeLooks(undefined, c.looks, false);
      delete c.intimacy;
    }
    if (p.name) c.name = p.name;
    if (!c.name.trim()) c.name = p.description.slice(0, 40);
    c.aiDraft = stampDrafted(undefined, characterTexts(c));
    await db.characters.add(c);
    createdCharacterIds.push(c.id);
    createdByPlan[planIndex] = c.id;
  }).finally(() => { castDone += 1; report(); })));
  const firstPlaceJob = placePlans.length > 0 ? draftPlace(placePlans[0], 0) : Promise.resolve();
  try {
    await castJob;
  } catch (e) {
    await settle(openingJobs, firstPlaceJob);
    throw e;
  }
  stopIfCancelled();

  allChars = await db.characters.where('worldId').equals(live.id).toArray();
  npcs = allChars.filter((c) => !c.isPlayer);
  if (npcs.length === 0) {
    await settle(openingJobs, firstPlaceJob);
    throw new AIError(missed.length > 0
      ? 'None of the cast could be written: the model failed or went silent on every one. Everything else that finished was kept.'
      : EMPTY_WORLD_DRAFT);
  }
  castForPlaces = allChars;
  const placeJobs: Promise<void>[] = [
    firstPlaceJob,
    ...placePlans.slice(1).map((p, i) => firstPlaceJob.then(() => draftPlace(p, i + 1)))
  ];
  const placesJob = Promise.all(placeJobs);

  // What there is besides the cast. The lorebook and the map first: who is around and what they carry read them.
  const extra = async (label: string, job: () => Promise<unknown>) => {
    writing.add(label);
    report();
    await soft(label, async () => { await job(); filled = true; });
    writing.delete(label);
    report();
  };
  const morePlaceIds: string[] = [];
  const extrasJob = opts.bare ? Promise.resolve() : (async () => {
    const big = !!whole?.big;
    const row = await db.worlds.get(live.id);
    const placesNow = () => db.locations.where('worldId').equals(live.id).toArray();
    await Promise.all([
      big && !row?.lore?.length ? extra('the lorebook', () => draftLore(live.id, call)) : undefined,
      placesJob.then(async () => {
        // More places than the plan has: it was written on an earlier press.
        if (!big || (await placesNow()).length > (whole?.locations.length ?? 0)) return;
        await extra('the rest of the map', async () => { morePlaceIds.push(...(await draftPlaces(live.id, { ...call, whole: true })).map((p) => p.id)); });
      })
    ]);
    await Promise.all([
      row?.walkOns?.length ? undefined
        : extra('background people', () => draftBackground(live.id, { ...call, include: whole?.around, size: !whole ? undefined : big ? 'big' : 'small' })),
      big && !keepsThings(row ?? live, allChars, await placesNow()) ? extra('the things that matter', () => draftThings(live.id, call)) : undefined
    ]);
  })();
  // Waited for further down; a stop in between is not an error of its own.
  extrasJob.catch(() => {});

  // 5. Ties. The plan's links are saved as written; only people it left unlinked get a call.
  if (plan && plan.links.length > 0) {
    const byName = new Map<string, Character>();
    for (const c of allChars) {
      const full = c.name.trim().toLowerCase();
      if (full) byName.set(full, c);
    }
    for (const c of allChars) {
      const first = c.name.trim().split(/\s+/)[0]?.toLowerCase();
      if (first && !byName.has(first) && allChars.filter((x) => x.name.trim().split(/\s+/)[0]?.toLowerCase() === first).length === 1) {
        byName.set(first, c);
      }
    }
    const incoming = new Map<string, Relationship[]>();
    for (const link of plan.links) {
      const from = byName.get(link.from.toLowerCase());
      const to = byName.get(link.to.toLowerCase());
      if (!from || !to || from.id === to.id) continue;
      incoming.set(from.id, [...(incoming.get(from.id) ?? []), { targetId: to.id, kind: link.kind, note: link.note }]);
    }
    const castIds = allChars.map((c) => c.id);
    for (const [id, rels] of incoming) {
      const c = allChars.find((x) => x.id === id)!;
      const relationships = normalizeRelationships(mergeRelationships(c.relationships, rels), castIds, c.id);
      const marked = withCharacterMarks(c, { relationships });
      await db.characters.update(id, { ...marked, updatedAt: Date.now() });
      c.relationships = relationships;
      c.aiDraft = marked.aiDraft;
    }
  }
  // The player too: the cast's ties to them are not theirs to the cast. And someone who came along
  // from another world, when nobody new knows them or is known to them.
  const made = allChars.filter((c) => createdCharacterIds.includes(c.id));
  const strangers = (c: Character) => made.length > 0 && !made.some((n) =>
    c.relationships.some((r) => r.targetId === n.id) || n.relationships.some((r) => r.targetId === c.id));
  const along = new Set(approved?.characters.filter((p) => p.here).map((p) => p.name.trim().toLowerCase()));
  const unlinked = allChars.filter((c) => c.relationships.length === 0 || (along.has(c.name.trim().toLowerCase()) && strangers(c)));
  linksTotal = unlinked.length;
  if (unlinked.length > 0) filled = true;
  const linksJob = Promise.all(unlinked.map((npc) => soft(`${npc.isPlayer ? 'your' : npc.name.trim() || 'a character'}: relationships`, async () => {
    stopIfCancelled();
    const relationships = await fleshOutRelationships(live, npc, allChars, { ...call, context });
    const row = (await db.characters.get(npc.id)) ?? npc;
    await db.characters.update(npc.id, { ...withCharacterMarks(row, { relationships }), updatedAt: Date.now() });
  }).finally(() => { linksDone += 1; report(); })));
  const rest = () => settle(placesJob, linksJob, openingJobs, extrasJob);

  if (createdCharacterIds.length > 0) {
    // The plan lists people by how much the opening needs them. Two begin it, whoever came along first.
    const there = npcs.filter((c) => liveEpisode.castIds.includes(c.id)).length;
    const openingCast = createdByPlan.filter(Boolean).slice(0, Math.max(0, 2 - there));
    const castIds = [...new Set([...liveEpisode.castIds, ...openingCast])];
    await db.episodes.update(liveEpisode.id, { castIds, updatedAt: Date.now() });
    liveEpisode = { ...liveEpisode, castIds };
  }

  // Opening memory needs only where chapter 1 opens, so it waits for that one place.
  const openIdx = plan && placePlans.length > 0
    ? Math.max(0, Math.min(placePlans.length - 1, plan.openingLocationIndex))
    : 0;
  try {
    await (placeJobs[openIdx] ?? Promise.resolve());
  } catch (e) {
    await rest();
    throw e;
  }
  if (!liveEpisode.locationId && !liveEpisode.location.trim()) {
    const openId = placeIds[openIdx] ?? placeIds.find(Boolean);
    const open = openId ? await db.locations.get(openId) : undefined;
    if (open) liveEpisode = await linkEpisodeOpening(liveEpisode, open);
  }
  existingPlaces = await db.locations.where('worldId').equals(live.id).toArray();
  if (!liveEpisode.locationId && existingPlaces.length > 0) {
    liveEpisode = await linkEpisodeOpening(liveEpisode, existingPlaces[0]);
  } else if (liveEpisode.locationId && !(liveEpisode.title ?? '').trim()) {
    const open = existingPlaces.find((l) => l.id === liveEpisode.locationId)
      ?? await db.locations.get(liveEpisode.locationId);
    if (open?.name.trim()) {
      await db.episodes.update(liveEpisode.id, { title: open.name.trim(), updatedAt: Date.now() });
      liveEpisode = { ...liveEpisode, title: open.name.trim() };
    }
  }

  // 6. Opening memory reads the premise and your sheet too.
  try {
    await openingJobs;
  } catch (e) {
    await rest();
    throw e;
  }
  stopIfCancelled();
  allChars = await db.characters.where('worldId').equals(live.id).toArray();
  let memory: { continuityIds: string[]; threadIds: string[] } = { continuityIds: [], threadIds: [] };
  seeding = true;
  report();
  const memoryJob = soft('the opening memory', async () => {
    memory = await seedOpeningMemory(live, liveSeason, liveEpisode, allChars, call);
    if (memory.continuityIds.length + memory.threadIds.length > 0) filled = true;
  }).finally(() => {
    seeding = false;
    report();
  });
  try {
    await Promise.all([memoryJob, placesJob, linksJob, extrasJob]);
  } catch (e) {
    await settle(memoryJob, placesJob, linksJob, extrasJob);
    throw e;
  }
  // Written side by side: a room can be done before the home it is in is saved.
  for (const [i, p] of placePlans.entries()) {
    const all = await db.locations.where('worldId').equals(live.id).toArray();
    const within = p.inside && placeIds[i] ? placeMeant(p.inside, all.filter((l) => l.id !== placeIds[i])) : undefined;
    if (within && !wouldCreateLoop(placeIds[i], within.id, all)) await db.locations.update(placeIds[i], { parentId: within.id, updatedAt: Date.now() });
  }
  const createdLocationIds = [...placeIds.filter(Boolean), ...morePlaceIds];
  if (!liveEpisode.locationId) {
    existingPlaces = await db.locations.where('worldId').equals(live.id).toArray();
    if (existingPlaces.length > 0) liveEpisode = await linkEpisodeOpening(liveEpisode, existingPlaces[0]);
  }

  // 7. Whatever depth a sheet still lacks: new people, and older ones a cut-short draft left thin.
  stopIfCancelled();
  const thin = (await db.characters.where('worldId').equals(live.id).toArray()).filter((c) => !c.isPlayer).map((c) => c.id);
  if ((await fillCharacterDepth(live, thin)) > 0) filled = true;

  // 8. The whole world, checked before anyone plays it. Nothing written this press and nothing
  // edited since the last check passed means there is nothing new to check.
  stopIfCancelled();
  const checked: FleshOutEverythingResult['checked'] = { repaired: 0, flagged: [] };
  const lastChecked = (await db.worlds.get(live.id))?.checkedAt ?? 0;
  const unchanged = !filled && lastChecked > 0 && await worldUnchangedSince(live.id, season.id, lastChecked);
  let checkPassed = unchanged;
  if (!unchanged) progress('Checking the world for contradictions…');
  if (!unchanged) await soft('the final check', async () => {
    const read = async () => ({
      world: (await db.worlds.get(live.id)) ?? live,
      season: (await db.seasons.get(season.id)) ?? liveSeason,
      characters: await db.characters.where('worldId').equals(live.id).toArray(),
      locations: await db.locations.where('worldId').equals(live.id).toArray()
    });
    const audit = (w: Awaited<ReturnType<typeof read>>) =>
      auditWorld({ bible: w.world.bible, premise: w.season.premise, characters: w.characters, locations: w.locations });
    let fresh = await read();
    let issues = audit(fresh);
    // People tied to nobody are fixed with a links call; the review handles the rest.
    const isolated = issues
      .filter((i) => i.kind === 'isolated')
      .map((i) => fresh.characters.find((c) => `character:${c.id}` === i.target))
      .filter((c): c is Character => !!c);
    if (isolated.length > 0) {
      await runLimited(isolated, CREATE_PARALLEL, async (npc) => {
        try {
          const relationships = await fleshOutRelationships(fresh.world, npc, fresh.characters, { ...call, context });
          const marked = withCharacterMarks(npc, { relationships });
          await db.characters.update(npc.id, { ...marked, updatedAt: Date.now() });
          npc.relationships = relationships;
          npc.aiDraft = marked.aiDraft;
        } catch (e) {
          if (isAbortError(e)) throw e;
        }
      });
      issues = audit(fresh);
    }
    const mend = async () => {
      const review = await reviewWorld({ ...fresh, issues, signal: opts.signal });
      const patches = repairPatches(review, fresh);
      const now = Date.now();
      await db.transaction('rw', db.worlds, db.seasons, db.characters, db.locations, async () => {
        if (patches.world) await db.worlds.update(fresh.world.id, { ...patches.world, updatedAt: now });
        if (patches.season) await db.seasons.update(fresh.season.id, { ...patches.season, updatedAt: now });
        for (const p of patches.characters) await db.characters.update(p.id, { ...p.patch, updatedAt: now });
        for (const p of patches.locations) await db.locations.update(p.id, { ...p.patch, updatedAt: now });
      });
      checked.repaired += review.repairs.length;
      checked.flagged = [...new Set([...checked.flagged, ...review.flagged])];
      checkPassed = true;
      return review.repairs.length;
    };
    // One read finds about half of what is wrong. Where it found several mistakes there are more.
    if ((await mend()) < READ_AGAIN_AT) return;
    fresh = await read();
    issues = audit(fresh);
    await mend().catch((e) => {
      if (isAbortError(e)) throw e;
      logAppError(e, 'world check, second read');
    });
  });

  // 9. Read from the finished world, once each. The season, so the first chapter has somewhere to
  // go when it opens. Its look: palette, typefaces, texture, cover: a world that has one keeps it
  // (Redraft makes a new one), and every world has a derived look meanwhile.
  stopIfCancelled();
  const big = !!whole?.big;
  const toPlan = !opts.bare && currentsOn(live) && (big || storyStanceOf(live) === 'longform') && liveSeason.storyline === undefined;
  const toDress = !(await db.worlds.get(live.id))?.look;
  if (toPlan || toDress) progress(!toDress ? 'Planning the season…' : toPlan ? 'Planning the season, and choosing its look…' : 'Choosing its look…');
  await Promise.all([
    toPlan ? soft('the season', async () => {
      const { storyline } = await withPlan(live, liveSeason, opts.signal, { big });
      if (storyline === undefined) throw new AIError('No plan came back for the season.');
    }) : undefined,
    toDress ? soft('the look', async () => {
      const fresh = (await db.worlds.get(live.id)) ?? live;
      if (fresh.look) return;
      const look = await suggestWorldLook(fresh, opts.signal);
      await db.worlds.update(live.id, { look, updatedAt: Date.now() });
    }) : undefined
  ]);

  await repairWriteReadyFields(live, liveEpisode);
  // Stamped last, after every write of this press, so they all count as checked.
  const finished = Date.now();
  await db.worlds.update(live.id, { updatedAt: finished, ...(checkPassed ? { checkedAt: finished } : {}) });

  return {
    characterIds: createdCharacterIds,
    locationIds: createdLocationIds,
    continuityIds: memory.continuityIds,
    threadIds: memory.threadIds,
    missed,
    checked
  };
}

/** No world row, season, person, or place changed after `since`. */
async function worldUnchangedSince(worldId: string, seasonId: string, since: number): Promise<boolean> {
  const [world, season, people, places] = await Promise.all([
    db.worlds.get(worldId),
    db.seasons.get(seasonId),
    db.characters.where('worldId').equals(worldId).toArray(),
    db.locations.where('worldId').equals(worldId).toArray()
  ]);
  return checkStillValid(since, [world, season, ...people, ...places]);
}

/** A check stamped at `checkedAt` still covers rows none of which changed after it. */
export function checkStillValid(checkedAt: number, rows: Array<{ updatedAt?: number } | undefined>): boolean {
  return checkedAt > 0 && rows.every((row) => !row || (row.updatedAt ?? 0) <= checkedAt);
}

/** Fill the three write-ready holes generation often leaves empty. */
async function repairWriteReadyFields(world: World, episode: Episode): Promise<void> {
  const now = Date.now();
  const liveEpisode = (await db.episodes.get(episode.id)) ?? episode;
  const row = await db.worlds.get(world.id);
  if (row) {
    const line = row.line.trim() || world.line.trim();
    const patch: Partial<World> = { updatedAt: now };
    const title = row.title.trim();
    if (!title || title === 'Untitled world') {
      patch.title = line.slice(0, 72) || 'New world';
    }
    const bible = row.bible.trim();
    if (bible.length < BIBLE_MIN_CHARS) {
      // Real text only. A bible still short after this shows up on the checklist instead.
      const season = await db.seasons.get(liveEpisode.seasonId);
      const extra = [line, season?.premise?.trim() ?? ''].filter(Boolean);
      const next = [bible, ...extra].filter((s, i, arr) => s && arr.indexOf(s) === i).join('\n\n').trim();
      if (next !== bible) patch.bible = next;
    }
    if (patch.title || patch.bible) await db.worlds.update(row.id, patch);
  }

  // Places need no rules to be written in. Nothing is invented here.

  const npcsAll = (await db.characters.where('worldId').equals(world.id).toArray())
    .filter((c) => !c.isPlayer);
  const inScene = new Set(liveEpisode.castIds);
  for (const npc of npcsAll.filter((c) => inScene.has(c.id))) {
    if (npc.anchors.some((a) => a.trim())) continue;
    const fromTrait = npc.traits.split(/[.;\n]/)[0]?.trim();
    const fromDesire = npc.desires.split(/[.;\n]/)[0]?.trim();
    const anchor = fromTrait || fromDesire
      || `${npc.name.trim() || 'They'} will not break on a first meeting.`;
    // A stand-in: marked as the AI's, so the depth pass or a Redraft may replace it.
    const aiDraft = stampAiWrite(npc.aiDraft, characterTexts(npc), characterTexts({ ...npc, anchors: [anchor] }));
    await db.characters.update(npc.id, { anchors: [anchor], aiDraft, updatedAt: now });
  }
}
