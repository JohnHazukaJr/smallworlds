import type { WorldCreation } from './castDraft';
import type { Expressions } from './expressions';

// ---------- Core story records (persisted in IndexedDB) ----------

export type Visibility = 'private' | 'invited' | 'public';

/** How the world wants to play — not a crisis slider. */
export type StoryStance = 'longform' | 'wander' | 'intimate' | 'sandbox';

export interface WorldAISettings {
  /** narrator point of view */
  pov: 'second' | 'first' | 'third';
  tense: 'present' | 'past';
  /** 0..100 — restrained to ornamental prose */
  proseDensity: number;
  /** 0..100 — slow-burn to propulsive */
  pacing: number;
  /**
   * How fast a tracked bond or player goal moves.
   * Missing means measured. Prose pacing is separate.
   */
  bondPace?: BondPace;
  /**
   * How often the room, scores, memories, and ideas update after a reply.
   * Missing means every turn. "few" waits for a few turns' worth of story (one call instead of several).
   */
  liveUpdates?: 'turn' | 'few';
  /**
   * When a chapter ends, people who were elsewhere act on their own goals and may hear
   * what happened. Missing means on; false turns it off.
   */
  offscreenLife?: boolean;
  /**
   * Each chapter drafts a few currents (what is in motion) from the story so far and keeps
   * them up to date as play moves them. Missing means on; false turns it off.
   */
  chapterCurrents?: boolean;
  /** free text describing what is/isn't allowed in this world */
  contentNotes: string;
  /** hard rules the narrator must never break */
  narratorRules: string[];
  /** free-text world instructions passed verbatim to the model */
  customInstructions: string;
  mature: boolean;
}

export interface WorldCalendar {
  /** in-fiction day count since the story began — day 1 is the start */
  currentDay: number;
  /** free-text calendar system the narrator follows verbatim, e.g. month/season names — optional */
  system: string;
  /**
   * Weekday names in cycle order (e.g. Earth week, or a custom 5-day market week).
   * Omitted / empty → default Monday–Sunday via worldCalendar().
   */
  weekdays?: string[];
  /** Index into weekdays for what weekday story day 1 falls on (default 0). */
  dayOneWeekday?: number;
  /**
   * How many story days to advance when an episode ends and the next opens.
   * 0 = same day (overnight continuation), 1 = next morning (default), etc.
   */
  episodeAdvanceDays?: number;
  /** Month names in order. Omitted → January–December. */
  months?: string[];
  /** Days in each month (same length as months). Omitted → Earth lengths (non-leap). */
  monthLengths?: number[];
  /** Year number on story day 1 (default 1). */
  yearOne?: number;
  /** 0-based month index for story day 1 (default 0 = first month). */
  dayOneMonth?: number;
  /** 1-based day-of-month for story day 1 (default 1). */
  dayOneDate?: number;
}

export interface World {
  id: string;
  title: string;
  /** one-line logline shown on the card */
  line: string;
  /** the world bible: setting, rules — packed into narrator/character/guest prompts */
  bible: string;
  hue: number;
  visibility: Visibility;
  ai: WorldAISettings;
  /**
   * How this world wants to play. Omitted on older worlds → storyStanceOf() infers
   * from a generated Shape: customInstructions line, else longform.
   */
  storyStance?: StoryStance;
  /** provider/model override for prose; null = use global default */
  proseModel: ModelRef | null;
  /** provider/model override for utility tasks; null = use global default */
  utilityModel: ModelRef | null;
  /** provider/model override for scene images; null = use global default */
  imageModel?: ModelRef | null;
  activeSeasonId: string | null;
  /** in-fiction date tracker — worlds created before this field existed may lack it; read via worldCalendar() */
  calendar: WorldCalendar;
  /**
   * Calendar-tied season events prefs.
   * Omitted on older worlds → defaults via worldCalendarEventPrefs().
   */
  calendarEventPrefs?: WorldCalendarEventPrefs;
  /** Light game rules: hidden checks, with stats and what the player carries. Omitted or off = pure narrative. */
  mechanics?: WorldMechanics;
  /** The story keeps track of who has what. Missing: once there is something to track (see things.ts). */
  things?: boolean;
  /**
   * How this world looks: its palette, typefaces, texture, ornament, and cover (src/ui/worldLook).
   * Missing on older worlds; they get one derived from the world itself.
   * Not a character's appearance, which is Character.looks.
   */
  look?: WorldLook;
  /** Set while the world is still being made, and cleared when its first chapter opens. */
  creation?: WorldCreation;
  /** Beta: how people send word to each other in this world (see src/ai/messages.ts). */
  messaging?: MessagingMedium;
  /** Beta: group chats the player started. Their messages are in `messages` under the group's id. */
  chatGroups?: ChatGroup[];
  /** Background people: everyone worth meeting twice who is not one of the cast (see walkOns.ts). */
  walkOns?: WalkOn[];
  /** Whom the player took out of the story: the writer does not bring them back (see leaving.ts). */
  writtenOut?: WrittenOut[];
  /** What people here know of their world, each read when it comes up (see lore.ts). */
  lore?: LoreEntry[];
  /** When the build's final check last passed. A press that finds nothing new and nothing edited since skips it. */
  checkedAt?: number;
  /** Fingerprints of the fields the AI wrote. A field whose text no longer matches was edited by a person (see provenance.ts). */
  aiDraft?: Record<string, string>;
  createdAt: number;
  updatedAt: number;
}

/** How hard the world pushes back on a risky move. */
export type MechanicsDifficulty = 'forgiving' | 'fair' | 'harsh';

export interface StatDef {
  /** Stable key stored on characters. */
  key: string;
  /** Shown to the player and the referee, e.g. "Might". */
  name: string;
  /** What it covers, for the referee. */
  note?: string;
}

export interface WorldMechanics {
  enabled: boolean;
  /** At most four. */
  stats: StatDef[];
  difficulty: MechanicsDifficulty;
}

/** One entry of a world's lorebook: how something works there, a group, a family, a custom, something in its past. */
export interface LoreEntry {
  id: string;
  /** What people there call it. */
  name: string;
  /** Other words they use for it. */
  also?: string[];
  text: string;
  /** How it stands since the story changed it. What is written above stays as it was. */
  now?: string;
  /** Who wrote it, when it was not the author. 'ai' is still as the AI drafted it, so a redraft may replace it. */
  by?: 'ai' | 'story';
  /** The chapter that added it, or said last how it stands. */
  from?: string;
}

/** A thing that matters, kept with whoever has it or where it lies (see things.ts). */
export interface InventoryItem {
  id: string;
  name: string;
  /** What it is or does, and what has become of it. */
  note?: string;
  qty: number;
  /** At a place: where exactly, or who without a card has it ("under the stair", "with Old Tom"). */
  spot?: string;
  /** Still as the AI drafted it: the story has not shown it, and the author has not touched it. */
  by?: 'ai';
}

export type CheckTier = 'crit' | 'success' | 'partial' | 'fail';
export type CheckDifficulty = 'easy' | 'normal' | 'hard' | 'dire';

/** A settled risky move. The prose must honour the tier. */
export interface CheckResult {
  /** What was attempted, in a few words. */
  intent: string;
  /** Stat name used, when one applied. */
  stat?: string;
  difficulty: CheckDifficulty;
  /** The two dice. */
  dice: [number, number];
  /** Stat + difficulty + world + item. */
  modifier: number;
  total: number;
  tier: CheckTier;
  /** An item that helped. */
  item?: string;
}

export interface SeasonBible {
  /** recap written at the right altitude from kept/raised beats */
  recap: string;
  /** beats carried into this season, with dispositions */
  carriedBeats: CarriedBeat[];
  /** what changed off-screen during the time gap, per character name */
  offscreenChanges: string;
}

export interface CarriedBeat {
  text: string;
  consequence: string;
  disposition: BeatDisposition;
}

export type PlotTargetStatus = 'pending' | 'hit' | 'dropped';

/** What kind of pressure an AI-drafted current is. */
export type CurrentKind = 'agenda' | 'season' | 'consequence' | 'thread' | 'texture';

/** An author's direction that lasts: "From now on Brannoc avoids Rowan." */
export interface StoryDirection {
  id: string;
  text: string;
  createdAt: number;
}

/**
 * A beat the director should work toward (not an open thread).
 * `source: 'outline'` marks a current: something already in motion in the world that the
 * AI drafted from the story so far. Currents are pressures, never a script; the author's
 * own targets (every other source) always outrank them.
 */
export interface PlotTarget {
  id: string;
  text: string;
  status: PlotTargetStatus;
  /** where it was seeded from */
  source: 'wrap-beat' | 'season-raise' | 'manual' | 'carried' | 'outline';
  /** Currents only. */
  kind?: CurrentKind;
  /** Currents only: who is driving it, by name. */
  who?: string[];
  /** Currents only: places it could go. None is required. */
  could?: string[];
  /** Currents only: the latest way play moved it. */
  note?: string;
  /** Currents only: the reply that settled it. Taken out of the story, it leaves the beat still to come. */
  settledBy?: string;
}

export interface Season {
  id: string;
  worldId: string;
  number: number;
  title: string;
  premise: string;
  /** Fingerprints of the fields the AI wrote. A field whose text no longer matches was edited by a person (see provenance.ts). */
  aiDraft?: Record<string, string>;
  /** human label like "Two years" */
  timeGap: string | null;
  bible: SeasonBible | null;
  /** Season-arc plot targets (typically seeded from Raise at season handoff). */
  plotTargets?: PlotTarget[];
  /** A finished season in a sentence or two, for the seasons after the next one. */
  inShort?: string;
  /** Where the season is heading (see storyline.ts). Chapter outlines draw from it. Null: the author wants none this season. */
  storyline?: Storyline | null;
  status: 'active' | 'wrapped';
  createdAt: number;
  /** bumped on mutating writes — used for sync LWW */
  updatedAt?: number;
}

/** One step of a line: something that happens in the world. */
export interface StoryStep {
  id: string;
  text: string;
  /** Still to come, happened, or left behind by the story. */
  status: 'ahead' | 'told' | 'dropped';
  /** The chapter it happened in. */
  episodeId?: string;
  /** Written or changed by the author: planning again leaves it as it is. */
  by?: 'author';
}

/** What runs through a season: the main story, a side story, or how things stand with one person. */
export type StoryLineKind = 'main' | 'side' | 'personal';

export interface StoryLine {
  id: string;
  kind: StoryLineKind;
  title: string;
  /** What is at stake in it, in a sentence. */
  about: string;
  /** Who drives it, by name. */
  who?: string[];
  steps: StoryStep[];
  by?: 'author';
}

/** Something small shown early that turns out to matter. */
export interface StorySeed {
  id: string;
  /** What is seen or heard. */
  show: string;
  /** What it turns out to be. */
  means: string;
  status: 'ahead' | 'shown' | 'paid' | 'dropped';
  episodeId?: string;
}

/** The plan of a season: what the world and its people do if nobody changes it. Never what the player does. */
export interface Storyline {
  /** The question the season answers. */
  question: string;
  /** How it comes to a head if nothing changes its course. */
  ending: string;
  lines: StoryLine[];
  seeds?: StorySeed[];
  /** What the author wrote themselves: planning again keeps it. */
  own?: Array<'question' | 'ending'>;
  /** The story has gone somewhere the steps ahead no longer fit: what changed. They are planned again before the next chapter. */
  off?: string;
}

/** A walk-on: someone in a chapter who has no Cast card. The world keeps the ones worth meeting again, under the same id. */
export interface EpisodeGuest {
  id: string;
  name: string;
  /** What they are, in a few words: "barman at the Long Room". */
  role?: string;
  /** Who they are in a line: how they look, and the one thing you notice. Empty until the story has shown them. */
  brief: string;
  /** In words or a number. */
  age?: string;
  /** optional one-line speech note */
  voice?: string;
  /** Where they are found. Play: the place they were left at. They are there when the player comes back. */
  placeId?: string | null;
  /** What happened between them and the player in earlier chapters, oldest first. */
  past?: string[];
}

/** Someone the world keeps between chapters: a shopkeeper, a classmate, a guard. A few lines, no sheet and no pictures. */
export interface WalkOn extends EpisodeGuest {
  /** Who wrote them. A redraft may replace only the AI's own, and only before the story has met them. */
  by: 'ai' | 'story' | 'author';
  /** The last chapter they were in. */
  lastEpisodeId?: string;
  createdAt: number;
}

/** The name of somebody the player took out of the story. */
export interface WrittenOut {
  id: string;
  name: string;
  /** Out of this chapter only: "Waiter" is somebody else in the next place. */
  chapterId?: string;
}

/** A moment in the story: its day (day 1 is the start), and minutes after midnight when the hour is known. */
export interface StoryTime {
  day: number;
  clock?: number;
}

/** Play: the player has walked on since the chapter's latest line, and the writer doesn't know yet. */
export interface WalkNote {
  /** That line. Once there is a newer one, the walk is old news. */
  afterTurnId: string;
  /** The name of the place they came from. */
  from: string;
  /** Who came along, walk-ons among them. */
  with: string[];
  /** The scene as that line left it, to go back to when it is rewound to. */
  before: Pick<Episode,
    'location' | 'locationId' | 'castIds' | 'guests' | 'activeGuestIds' | 'sceneLedger' | 'atmosphereNote' | 'suggestions'>;
  /** Whereabouts it changed. */
  people: Array<{ id: string; was: string; now: string }>;
}

export interface EpisodeWrapBeat {
  text: string;
  consequence: string;
}

/** Filed when an episode ends — seeds the next episode's "previously" context. */
export interface EpisodeWrap {
  recap: string;
  /** The chapter in one sentence, for the list of everything that happened (see storySoFar.ts). */
  line?: string;
  beats: EpisodeWrapBeat[];
  guestEffects: string[];
  /** What people who were elsewhere did while this chapter happened. Filed once, at End chapter. */
  offscreen?: OffscreenBeat[];
}

/** One person's off-screen turn between chapters. */
export interface OffscreenBeat {
  characterId: string;
  name: string;
  /** What they did, one sentence. */
  did: string;
  /** News of the chapter that reached them, and from whom. */
  heard?: string;
}

export interface ChapterIllustration {
  id: string;
  prompt: string;
  /** JPEG data URL */
  dataUrl: string;
  createdAt: number;
  /** The passage it pictures. It sits right after that line; without one, after the latest line when it was made. */
  afterTurnId?: string;
  /** Made on its own at a big moment, not asked for. Counts toward the chapter's cap. */
  auto?: true;
  /** Made for a close-up in Play, where it fills the scene. */
  closeUp?: true;
  /** A photo of the scene the player took in Play, this large. */
  photo?: { w: number; h: number };
}

export interface Episode {
  id: string;
  seasonId: string;
  worldId: string;
  number: number;
  title: string;
  /** Display copy of the current place's name. Written by setScenePlace; read locationId first. */
  location: string;
  /** The chapter's current place. The one source of truth for where the scene is. */
  locationId?: string | null;
  /** Optional detail within the place, e.g. "the back room". Does not change the place. */
  placeNote?: string;
  /** optional scene image (data URL) shown behind the story text */
  image?: string | null;
  /** Pictures made in this chapter. Shown in the prose; not sent back as narration. */
  illustrations?: ChapterIllustration[];
  /** Weather, light, or time of day right now. The live-state pass writes it; the prompt reads it. */
  atmosphereNote?: string;
  /** when true, location changes won't auto-retarget the global mood */
  moodPinned?: boolean;
  /** Story day this episode opened on (stamped from world calendar). */
  storyDay?: number | null;
  /** The day it has got to when that is later than the one it opened on, or the day it ended on. */
  storyDayEnd?: number | null;
  /** The time it has got to, in minutes after midnight. Missing until the story has said, or when a new day has yet to begin. */
  clock?: number;
  /** The player moved the story's time by hand after this line. Once there is a newer one, that is old news. */
  timeMoved?: { afterTurnId: string; from: StoryTime };
  /** Whom the player saw off after this line (empty before the first): the page after it opens without them. */
  sentOff?: { afterTurnId: string; people: Array<{ id: string; name: string }> };
  /** Time passed before it opened, so nobody is with the player until its scene has begun. */
  afterGap?: boolean;
  /** Optional free-text date note from wrap analysis (e.g. "two nights; ends at dawn"). */
  dateNote?: string | null;
  /** character ids present in the current scene */
  castIds: string[];
  /** ephemeral walk-ons for this episode (not Cast cards) */
  guests?: EpisodeGuest[];
  /** guest ids currently in the scene; omitted means all guests are active */
  activeGuestIds?: string[];
  /** filled when the episode is ended via the wrap flow */
  wrap?: EpisodeWrap | null;
  /**
   * Compressed mid-episode digest when the transcript outgrows the history budget.
   * Injected into prompts so early beats survive packing.
   */
  runningSummary?: string | null;
  /** Episode transcript char count when runningSummary was last refreshed */
  runningSummaryAtChars?: number;
  /**
   * Physical details the prose has established in this scene — the rain that started,
   * the lamp that broke, who is holding what. Refreshed alongside live cast state and
   * replaced wholesale, so details that stop being true drop off.
   */
  sceneLedger?: string[];
  /** Messages (beta): who the player has been texting in this scene, with people around, since the last reply. */
  phoneUse?: string[];
  /**
   * Transcript char count when in-scene cast live state (goal/emotion/…) was last
   * lightly patched mid-episode. Throttles utility updates between wraps.
   */
  liveStateAtChars?: number;
  /**
   * Transcript char count when live canon (facts / threads / place / knowledge)
   * was last filed mid-episode. Throttles the utility pass between wraps.
   */
  liveCanonAtChars?: number;
  /** Episode plot targets the director should work toward (Aim-from-wrap / manual / outline currents). */
  plotTargets?: PlotTarget[];
  /** When this chapter's currents were drafted. Set once, so deleting them does not bring them back. */
  currentsAt?: number;
  /** Next-move ideas for the player, written after the latest turn. Stale once a newer turn lands. */
  suggestions?: { afterTurnId: string; items: string[] };
  walkedFrom?: WalkNote;
  /** The author's directions still in force: they hold on later turns until they have played out. */
  directions?: StoryDirection[];
  status: 'active' | 'ended';
  createdAt: number;
  /** bumped on mutating writes — used for sync LWW */
  updatedAt?: number;
}

export type TurnRole = 'user' | 'narrator' | 'character';
export type ComposeMode = 'continue' | 'steer' | 'speak' | 'act' | 'play';

/** Speak, Act, or combined Speak+Act — player agency turns that expect a reply. */
export function isPlayerAgencyMode(mode: ComposeMode): boolean {
  return mode === 'speak' || mode === 'act' || mode === 'play';
}

/**
 * Reply-size preset for a Write-on (not story structure).
 * Story units are chapters. Stored length ids stay beat / scene / episode.
 * UI labels: Short / Medium / Long.
 */
export type TurnLength = 'beat' | 'scene' | 'episode';

export interface Turn {
  id: string;
  episodeId: string;
  worldId: string;
  role: TurnRole;
  /** for user turns: which mode produced it */
  mode: ComposeMode | null;
  /** When set, the player took this action with that person's hands. Omitted means the player. */
  asCharacterId?: string;
  /** Who this line was said to. A cast id, including the player when an NPC speaks to them. */
  toCharacterId?: string;
  /** Who this line was said to, when they are a walk-on. */
  toGuestId?: string;
  /** set when role === 'character' — which NPC Cast card spoke this turn */
  characterId?: string;
  /** set when role === 'character' — ephemeral episode guest spoke (no Cast card) */
  guestId?: string;
  text: string;
  /**
   * Scene replies written with beat tags: who said what, exactly. Trusted only
   * while it still renders to `text` (an edit falls back to the prose splitter).
   */
  beats?: TurnBeat[];
  /** For a player move: the message it sends, and to whom (see pageTexts.ts). */
  texted?: { text: string; to?: string };
  /** For a player move: the hidden check settled before the reply was written. */
  check?: CheckResult;
  /** Kept versions of a rewritten reply, current one included. */
  alts?: TurnAlt[];
  /** Which of `alts` is showing. */
  altIndex?: number;
  /** Cast who were in the scene for this line, so they could see and hear it. Missing on older lines (see ai/whoKnows.ts). */
  seenBy?: string[];
  /** When this happened in the story: where a reply left off. Missing on older lines. */
  at?: StoryTime;
  /** Written for "Let time pass". */
  timePass?: true;
  createdAt: number;
  updatedAt?: number;
}

/** One kept version of a reply. */
export interface TurnAlt {
  text: string;
  beats?: TurnBeat[];
  createdAt: number;
}

/** How words came that nobody said out loud (see ai/sentWords.ts). */
export type SentBy = 'text' | 'message' | 'letter' | 'telegram';

/** One block of a tagged scene reply. */
export interface TurnBeat {
  role: 'narrator' | 'character';
  text: string;
  /** They sent this and did not say it, so it does not put them in the scene. */
  via?: SentBy;
  /** Cast or walk-on id, for a credited line. */
  speakerId?: string;
  kind?: 'cast' | 'guest';
  /** Name as tagged, so the stored prose survives a rename. */
  name?: string;
}

// ---------- Characters ----------

/** How often this person belongs in the story. Missing on older cards means regular. */
export type CharacterImportance = 'lead' | 'regular' | 'occasional' | 'background';

/** World default for how fast a tracked score moves. */
export type BondPace = 'slow' | 'measured' | 'quick';

/** A track can follow the world, pick its own speed, or stay put until edited. */
export type TrackPace = BondPace | 'manual';

/** What a score means once it reaches `at`. */
export interface ScoreMark {
  at: number;
  text: string;
}

/** A longer aim on the player card. Separate from the scene goal and from plot targets. */
export interface PlayerGoal {
  id: string;
  text: string;
  /** 0–100. Missing on an old row is treated as 0. */
  score: number;
  pace?: TrackPace;
  marks?: ScoreMark[];
}

export interface Relationship {
  targetId: string;
  /** ally, rival, lover, debt, family, ... */
  kind: string;
  note: string;
  /**
   * Opt-in score on this person's tie toward the player.
   * Absent means the tie stays kind and note only.
   */
  track?: true;
  /** 0–100. Present only while tracking is on. */
  score?: number;
  pace?: TrackPace;
  /** Play may move the score, and kind and note stay as written. */
  locked?: true;
  marks?: ScoreMark[];
}

export interface CharacterState {
  goal: string;
  emotion: string;
  location: string;
  condition: string;
  /** What they have on right now, when it differs from their usual clothing. Cleared at chapter end. */
  wearing?: string;
}

/** Appearance broken into parts. The character's `appearance` is the overall impression. */
export interface CharacterLooks {
  face?: string;
  hair?: string;
  body?: string;
  /** Their usual outfit. The story's `state.wearing` tracks changes. */
  clothing?: string;
  /** Scars, tattoos, piercings, jewellery, glasses. */
  details?: string;
  /** Voice and scent: how they sound and smell. */
  senses?: string;
  /** The adult figure, in parts. Adult worlds and characters with a stated age of 18 or over only. */
  figure?: string;
  bust?: string;
  waist?: string;
  hips?: string;
  legs?: string;
  skin?: string;
  /** Adult worlds and adult characters only. */
  intimate?: string;
}

export interface Character {
  id: string;
  worldId: string;
  name: string;
  /** short role line, e.g. "harbour registrar · reluctant ally" */
  role: string;
  /**
   * How often they belong on stage. Missing means regular.
   * The player card has no weight.
   */
  importance?: CharacterImportance;
  /** Messages (beta): explicit texts and photos with this person. Off unless turned on, adults only (chatIntimacy). */
  sexting?: boolean;
  /** Messages (beta): the player has their number. Missing goes by the tie (hasTheirNumber). */
  inPhone?: boolean;
  /** Messages (beta): how they type, in a line or two ("all lowercase, no full stops, laughs in capitals"). Drafted at the first chat; editable. */
  textVoice?: string;
  /** It stays as it is: written as habits only, or by the player. Older ones also say how many messages they send, which made every answer alike. */
  textVoiceKept?: boolean;
  /** Nicknames and forms of address. Missing on older cards means none. */
  aliases?: string[];
  hue: number;
  isPlayer: boolean;
  /** marks this card as representing the author, for reference only — never changes who the narrator writes as "you" */
  selfTag: boolean;
  /**
   * Primary face for story avatars and list chips — kept in sync with portraits[0].
   * Null/unset shows the hue placeholder plate.
   */
  portrait?: string | null;
  /** All uploaded photos as data URLs; index 0 is the primary face */
  portraits?: string[];
  /**
   * The art style each generated portrait was made in, keyed by portraitKey(url).
   * Uploads have none. A picture in one style prefers a face reference in that style.
   */
  portraitStyles?: Record<string, 'realistic' | 'comic'>;
  /**
   * Full-body and scene pictures of this person. Kept apart from `portraits`
   * so they never become the avatar or the face reference.
   */
  figures?: string[];
  /**
   * Their face in other moods, made from the main photo: happy, sad, angry, worried,
   * surprised, flirty, heated. Shown beside lines that read that way. The main photo is calm.
   */
  expressions?: Expressions;
  /**
   * The living avatar shown in place of the still portrait: an id in the local
   * avatarClips table. Clips stay on this device; where the clip is missing the
   * portrait shows.
   */
  avatarClipId?: string | null;
  // identity
  age: string;
  /** "she/her", "they/them", … Missing or empty means the story must not guess. */
  pronouns?: string;
  appearance: string;
  /** Face, hair, body, clothing, and more. Optional; `appearance` stays the overall line. */
  looks?: CharacterLooks;
  /** recurring physical habits, gestures, tics the narrator weaves in */
  mannerisms: string;
  /** the history that shaped them — informs behaviour, never dumped as exposition */
  backstory: string;
  /** prose description — who they are */
  summary: string;
  // voice
  speechStyle: string;
  exampleLines: string[];
  /** Play: the voices the player picked for their lines, by speech model. Without one they get a voice that fits. */
  voices?: Record<string, string>;
  // psychology
  traits: string;
  desires: string;
  /**
   * What is going on in their life lately: a shift, a worry, something they heard, a hobby.
   * The small things they bring up. Missing on older cards means none yet.
   */
  lifeNow?: string;
  /** Their love and sex life, for an adult in an adult world only (intimateAllowed). Never sent or shown for anyone else. */
  intimacy?: string;
  fears: string;
  flaws: string;
  // secrets & knowledge
  secrets: string;
  /** things this character must NOT know yet — the AI must not leak these */
  mustNotKnow: string;
  relationships: Relationship[];
  /**
   * Longer aims, each with its own score. Empty until the author adds one.
   * Not `state.goal`, and not the chapter's plot targets.
   */
  goals?: PlayerGoal[];
  /** hard behavioural rules, never broken */
  anchors: string[];
  /** free-text per-character AI directives, passed verbatim */
  customInstructions: string;
  /** Fingerprints of the fields the AI wrote. A field whose text no longer matches was edited by a person (see provenance.ts). */
  aiDraft?: Record<string, string>;
  state: CharacterState;
  /**
   * What this person lived through on the page, in their own view. Filed after
   * each turn they were present for; the strongest and most relevant few ride
   * on their scene card. Capped and pruned by salience and age.
   */
  memories?: NpcMemory[];
  /** Stat modifiers by StatDef key, -1 to 3. Used when the world has mechanics on. */
  stats?: Record<string, number>;
  /** What they carry. Used when the world has mechanics on. */
  inventory?: InventoryItem[];
  createdAt: number;
  updatedAt: number;
}

/** One remembered moment, from the character's side. */
export interface NpcMemory {
  id: string;
  text: string;
  /** A word or two: how it left them. */
  feeling?: string;
  /** 1 passing, 2 notable, 3 they will never forget. */
  salience: 1 | 2 | 3;
  episodeId: string;
  createdAt: number;
  /** The story day it is from. Older ones take their chapter's. */
  day?: number;
  /** From a chat with the player (Messages), not from a scene. */
  via?: 'text';
  /** The messages it is from. It goes when one of them is deleted. */
  fromChat?: string[];
  /** The points that chat moved their tie with the player by, and the words it left on it. */
  moved?: { by: number; why?: string };
}

// ---------- Messages (beta) ----------

/** How messages look and read in a world. */
export type MessagingStyle = 'phone' | 'letter' | 'telegram' | 'stone' | 'terminal';

export interface MessagingMedium {
  /** What the player sees: "Messages", "Letters", "Sending stone". */
  name: string;
  /** The verb: "text", "write to", "speak through the stone to". */
  verb: string;
  style: MessagingStyle;
  /** How a message reads in this medium, for the character: "short, casual texts". */
  note: string;
}

/** The message another one answers, as it read then. */
export interface TextQuote {
  id: string;
  from: 'player' | 'them';
  /** Who in a group wrote it (theirs only). */
  senderId?: string;
  text: string;
  /** It was a photo with no words to it, and `text` is what it shows. */
  photo?: true;
}

/** A photo sent in a chat. The picture itself is made when the player opens it (see MessagePhoto). */
export interface TextPhoto {
  /** What it shows, in the sender's words. */
  shows: string;
  explicit?: boolean;
}

/** An invitation sent in a chat: something to do together, somewhere, some day. */
export interface TextInvite {
  what: string;
  where: string;
  /** As they put it ("Friday 8pm"). */
  when: string;
  /** The story day it falls on. */
  day: number;
  /**
   * open: not answered; yes / no: the player's answer; played: they went; missed: the day passed
   * without them; passed: they had said yes, but the story skipped over that day.
   */
  status: 'open' | 'yes' | 'no' | 'played' | 'missed' | 'passed';
  /** The calendar event a yes made. */
  eventId?: string;
}

/** A group chat: the player and a few people in their phone. */
export interface ChatGroup {
  id: string;
  name: string;
  /** Never the player, who is always in it. */
  memberIds: string[];
  createdAt: number;
}

/** A message the player passed on from another chat: a screenshot, a letter shown round. */
export interface TextForward {
  /** Who wrote it. */
  fromId: string;
  /** Their name when it was passed on, so the card reads even if they leave the story. */
  fromName: string;
  text: string;
  /** What a passed-on photo shows. Its picture is kept under this message's own id. */
  shows?: string;
}

/** The picture of one photo message, under the message's own id. Sealed, not synced. */
export interface MessagePhoto {
  id: string;
  worldId: string;
  characterId: string;
  dataUrl: string;
  createdAt: number;
}

/**
 * One message between the player and a character, on the side of the story. Never a turn:
 * the story only learns of a chat through the small memory it leaves the character.
 */
export interface TextMessage {
  id: string;
  worldId: string;
  characterId: string;
  from: 'player' | 'them';
  text: string;
  createdAt: number;
  /** The story day it was sent, for the time line in the thread. */
  storyDay?: number;
  /** The story's time then, in minutes after midnight, when it was known. */
  storyClock?: number;
  /** The player has seen it (their messages are always read). */
  read?: boolean;
  /** Already folded into the character's memory of the chat. */
  remembered?: boolean;
  /** A photo. `text` is its caption, and may be empty. */
  photo?: TextPhoto;
  /** An invitation in this message. */
  invite?: TextInvite;
  /** The player passed on someone else's message. */
  forwarded?: TextForward;
  /** In a group chat. `characterId` is then the group's id too, so no one-to-one thread ever holds it. */
  groupId?: string;
  /** Who in the group wrote it (theirs only), or whose story post it is. */
  senderId?: string;
  /**
   * A story post: `characterId` is then FEED_ID and `senderId` whose it is. Read from the start,
   * so it is never in a thread or an unread count. Gone a story day after it was posted.
   */
  post?: { episodeId: string; seen?: boolean };
  /** The player answered one of their story posts: what it showed or said. */
  storyReply?: string;
  /** What the other side reacted with: an emoji (see reactionFace). */
  reaction?: string;
  /** In a group: who reacted, and with what. The player is 'player'. */
  reactions?: { by: string; emoji: string }[];
  /** It answers one message in particular. */
  quote?: TextQuote;
  /** Spoken, not typed: `text` is what they say, and this is how long it runs. */
  voice?: { seconds: number };
  /** Taken back. Its words stay here for whoever had read them: `seen`, by the other side. */
  unsent?: { seen: boolean };
  /**
   * They have not answered this. `until`: when they will, if they put it off; otherwise they left it
   * at that. `seen`: they had read it.
   */
  quiet?: { seen: boolean; why?: string; until?: StoryTime };
  /** They wrote first, unasked, during this chapter. On the first message of the run only. */
  first?: { episodeId: string };
  /** A nudge after the player left them unanswered ("hello??"). At most one per unanswered run. */
  followUp?: boolean;
  /** The nudge was ignored too, and it cost a step on their tie. Once. */
  stung?: boolean;
  /** The story skipped several days while this waited for an answer, so nobody was ignored. */
  letGo?: boolean;
  /** It is on a page of the story, and this is the phone's copy of it (see pageTexts.ts). */
  fromTurn?: string;
  /** What the story took from the chat up to here (plans, promises), shown once under this message. */
  filed?: string[];
}

// ---------- Locations ----------

export interface Location {
  id: string;
  worldId: string;
  name: string;
  /** Other names the story may call it by. A place merged into this one leaves its name here. */
  aliases?: string[];
  /** The place this one sits inside (Saltmere > Harbour > The Long Room). Null or missing = top level. */
  parentId?: string | null;
  /** Story tint: the mood colour the Story screen takes while the scene is here. */
  hue: number;
  /** uploaded portrait image, data URL — null/unset shows the placeholder plate */
  portrait?: string | null;
  /** What it is: first impression and what is here. */
  summary: string;
  /** Feel: sight, sound, smell, texture — what the writer leans on. */
  atmosphere: string;
  /** Who's here: who or what is usually found here. */
  inhabitants: string;
  /**
   * Cast who belong here (home or work). Missing on older places means none.
   * Separate from Character.state.location, which play still moves.
   */
  residentIds?: string[];
  /** Places a short walk or ride away, by id. */
  nearIds?: string[];
  /** Play: where it was dragged to on the map, as shares of its width and height. */
  mapAt?: { x: number; y: number };
  /** Optional rules that hold here (laws, hazards). Not required. */
  rules: string[];
  /** Hidden: history and secrets the writer knows and reveals only when earned. */
  hidden?: string;
  /** Right now: its condition at the moment. Play updates it. */
  currentState: string;
  /** Things that matter and lie here. Play puts them down and picks them up. */
  items?: InventoryItem[];
  /** Notes for the AI while the scene is here. */
  customInstructions: string;
  /** Before the tree. Folded into the fields above on first open; kept so old rows and imports still load. */
  tagline: string;
  features: string;
  history: string;
  secrets: string;
  area?: string;
  near?: string;
  /** Fingerprints of the fields the AI wrote. A field whose text no longer matches was edited by a person (see provenance.ts). */
  aiDraft?: Record<string, string>;
  createdAt: number;
  updatedAt: number;
}

// ---------- Continuity ----------

export interface ContinuityFact {
  id: string;
  worldId: string;
  seasonId: string;
  /** Episode that filed this fact (optional for older rows). Used to keep cross-episode coverage in prompt caps. */
  episodeId?: string;
  text: string;
  source: 'auto' | 'manual';
  /** When true, always included in the director fact cap before soft picks. */
  pinned?: boolean;
  /** Lorebook keys. When set, a beat that mentions one of these pulls the fact even if the wording differs. */
  keys?: string[];
  /** Filed from a chat (Messages): the messages it came from. A story rewind keeps it; deleting them removes it. */
  fromChat?: string[];
  /** Who knows it: whoever was there for every line it was filed from. Missing on older and hand-written facts. */
  knownBy?: string[];
  createdAt: number;
  updatedAt?: number;
}

export interface OpenThread {
  id: string;
  worldId: string;
  seasonId: string;
  text: string;
  /** e.g. "opened S2 · E7" */
  openedLabel: string;
  status: 'open' | 'resolved';
  /** 'auto' when an after-reply pass opened it (a rewind past that reply takes it back). */
  source?: 'auto' | 'manual';
  /** When true, always included in the director thread cap before soft picks. */
  pinned?: boolean;
  /** Opened from a chat (Messages): the messages it came from. A story rewind keeps it; deleting them removes it. */
  fromChat?: string[];
  /** Who knows of it, as for a fact. */
  knownBy?: string[];
  createdAt: number;
  updatedAt?: number;
}

// ---------- Calendar-tied season events ----------

export type CalendarEventKind =
  | 'holiday'
  | 'festival'
  | 'ceremony'
  | 'gathering'
  | 'sport'
  | 'disaster'
  | 'personal'
  | 'mundane'
  | 'custom';

export type CalendarEventScale = 'small' | 'medium' | 'large';

/** UI spoil policy — model always receives full summary for due events. */
export type CalendarEventVisibility = 'spoiler' | 'title' | 'hidden';

export type CalendarEventPromptPolicy = 'soft' | 'hard';

export type CalendarEventStatus =
  | 'scheduled'
  | 'due'
  | 'played'
  | 'missed'
  | 'cancelled';

export type CalendarEventSource = 'manual' | 'ai-seed' | 'ai-suggest';

/** Dated season texture / pressure — separate from undated PlotTarget. */
export interface CalendarEvent {
  id: string;
  worldId: string;
  seasonId: string;
  title: string;
  /** Full beat for the model; may be hidden in UI when visibility ≠ spoiler. */
  summary: string;
  kind: CalendarEventKind;
  scale: CalendarEventScale;
  /** Absolute story day the event becomes due. */
  storyDay: number;
  /** Optional multi-day window end (inclusive). */
  endDay?: number;
  visibility: CalendarEventVisibility;
  promptPolicy: CalendarEventPromptPolicy;
  status: CalendarEventStatus;
  characterIds?: string[];
  source: CalendarEventSource;
  pinned?: boolean;
  createdAt: number;
  updatedAt?: number;
}

export interface WorldCalendarEventPrefs {
  /** Master switch — when false, events are ignored in prompts/evaluation. */
  enabled: boolean;
  /** Default visibility for newly created manual events. */
  defaultVisibility: CalendarEventVisibility;
}

export const DEFAULT_CALENDAR_EVENT_PREFS: WorldCalendarEventPrefs = {
  enabled: true,
  defaultVisibility: 'title'
};

export const CALENDAR_EVENT_CAP = 12;

export function worldCalendarEventPrefs(
  world: Pick<World, 'calendarEventPrefs'> | null | undefined
): WorldCalendarEventPrefs {
  const p = world?.calendarEventPrefs;
  return {
    enabled: p?.enabled ?? DEFAULT_CALENDAR_EVENT_PREFS.enabled,
    defaultVisibility: p?.defaultVisibility ?? DEFAULT_CALENDAR_EVENT_PREFS.defaultVisibility
  };
}

/** Default UI visibility for AI-seeded kinds. */
export function defaultVisibilityForKind(kind: CalendarEventKind): CalendarEventVisibility {
  if (kind === 'personal' || kind === 'disaster') return 'hidden';
  return 'title';
}

// ---------- Season wrap / sequel ----------

export type BeatDisposition = 'drop' | 'soften' | 'keep' | 'raise';

export interface WrapBeat {
  where: string;
  text: string;
  consequence: string;
  disposition: BeatDisposition;
}

export interface WrapCharacterOutcome {
  characterId: string;
  name: string;
  /** proposed end-of-season state / epilogue */
  outcome: string;
  /** what changed off-screen during the time gap (filled in step 3) */
  evolution: string;
  returning: boolean;
  /**
   * Earned psychology / role shifts proposed at season handoff.
   * Never includes voice, anchors, or customInstructions.
   */
  sheetPatch?: {
    role?: string;
    summary?: string;
    traits?: string;
    desires?: string;
    fears?: string;
    flaws?: string;
  };
  /** How they open season N+1 (live state). */
  statePatch?: Partial<CharacterState>;
  knowledge?: {
    nowKnows?: string;
    clearMustNotKnow?: string;
  };
  /** Author Keep flags — default true when patches are present. */
  keepSheet?: boolean;
  keepState?: boolean;
  keepKnowledge?: boolean;
}

export interface SeasonWrapRelationshipUpdate {
  from: string;
  to: string;
  kind?: string;
  note?: string;
  /** Author Keep — default true. */
  keep?: boolean;
}

export interface SeasonWrapPlotArc {
  text: string;
  /** Author Keep — default true. */
  keep?: boolean;
}

export interface SeasonWrap {
  id: string;
  seasonId: string;
  worldId: string;
  beats: WrapBeat[];
  characters: WrapCharacterOutcome[];
  /** Relationship edges that shifted over the gap — staged until Begin. */
  relationshipUpdates?: SeasonWrapRelationshipUpdate[];
  /** Extra season-arc situations beyond Raise beats — staged until Begin. */
  plotArc?: SeasonWrapPlotArc[];
  /** index into GAP_LABELS */
  gap: number;
  premise: string;
  status: 'draft' | 'committed';
  createdAt: number;
  updatedAt?: number;
}

// ---------- Providers & settings (persisted in localStorage) ----------

export type ProviderKind = 'openai' | 'anthropic' | 'gemini';

export interface ProviderConfig {
  id: string;
  kind: ProviderKind;
  label: string;
  baseUrl: string;
  apiKey: string;
}

export interface ModelRef {
  providerId: string;
  model: string;
}

export interface AppSettings {
  providers: ProviderConfig[];
  /** global default for prose generation */
  proseModel: ModelRef | null;
  /** global default for background/utility tasks */
  utilityModel: ModelRef | null;
  /** global default for scene image generation */
  imageModel: ModelRef | null;
  /** Adult pictures on Venice. Null keeps every picture on imageModel and its backup. */
  matureImageModel: ModelRef | null;
  /** Tried once when the picture model declines. Unset picks one on the OpenRouter key; 'off' is none. */
  backupImageModel?: ModelRef | 'off' | null;
  /** Tried after the backup for adult pictures, before a tamer picture is asked for. Unset picks one on the OpenRouter key; 'off' is none. */
  extraImageModel?: ModelRef | 'off' | null;
  matureDefault: boolean;
  defaultVisibility: Visibility;
  /**
   * Author override for the prose context window, in tokens.
   * Null means infer it from the model id.
   */
  contextWindowTokens: number | null;
  /** Pictures a chapter may make on its own at big moments: 0 or unset is off, else 1 to 3. */
  momentPictures?: number;
  /** Model for living avatars (looping portrait clips). Unset picks one from the keys set. */
  videoModel?: ModelRef | null;
  /** Play living avatars. Unset means on; reduced motion always shows the still. */
  livingAvatars?: boolean;
  /** Beta: message characters on the side (see src/ai/messages.ts). Unset means off. */
  messagesBeta?: boolean;
  /** People may write first now and then. Unset means on, once Messages is on. */
  messagesFirst?: boolean;
  /** Beta: the Play layout, where you stand in the scene (see src/play). Unset means off. */
  playBeta?: boolean;
  playOptions?: PlayOptions;
}

/** Choices for the Play layout. */
export interface PlayOptions {
  /** Step up to whoever speaks and look them in the face, with a picture of them for it. Unset means yes. */
  faces?: boolean;
  /**
   * Clips of their face, listening and talking, for while the player looks at them. Unset means they
   * are offered, but only made along the way (`auto`) once the player has asked for some.
   */
  living?: boolean;
  /** Clips of people standing at ease, so nobody in the scene is a still picture. Unset means as for `living`. */
  idles?: boolean;
  /** Make a walking clip along with someone's picture. Unset means yes. */
  walks?: boolean;
  /** Make missing pictures by itself on arriving somewhere. Unset means no: each one costs money. */
  auto?: boolean;
  /** Turn to the next line by itself, at the pace of reading or talking. Unset means no. */
  reads?: boolean;
  /** People say their lines aloud. Unset means no: it costs money. */
  voices?: boolean;
  /** The speech model they say them with. Unset means the first of `VOICE_MODELS`. */
  voiceModel?: string;
  /** How loud the place itself is, up to 1. Unset or 0 means not at all. */
  placeSound?: number;
  /** Show an intimate moment as a picture of its own, in worlds that allow it. Unset means yes. */
  closeUps?: boolean;
}

/** One entry of a list as a change found it and as it left it. Without `was` the change added it, without `made` it took it out. */
export interface EntryChange {
  was?: { id: string };
  /** Where in the list it was. */
  at?: number;
  made?: { id: string };
}

/** One row an applied change touched, and how to put it back. */
export interface WorldEditUndo {
  table: 'worlds' | 'seasons' | 'characters' | 'locations' | 'continuity' | 'episodes' | 'calendarEvents';
  id: string;
  /** patched: restore these fields. created: delete the row. deleted: put the row back. */
  kind: 'patched' | 'created' | 'deleted';
  /** Field values before the change (patched). */
  fields?: Record<string, unknown>;
  /** Lists the story adds to as it goes, by field: only the entries that changed, so what came since stays (patched). */
  entries?: Record<string, EntryChange[]>;
  /** The season's plan before the change and after it (patched). */
  plan?: { was: Storyline; made: Storyline };
  /** The whole row before it was deleted (deleted). */
  row?: Record<string, unknown>;
}

/** One applied change set from "Suggest a change", kept so it can be undone. */
export interface WorldEdit {
  id: string;
  worldId: string;
  /** What the person asked for. */
  request: string;
  /** One line per applied change, for the history list. */
  summary: string[];
  undo: WorldEditUndo[];
  undoneAt?: number;
  createdAt: number;
  updatedAt: number;
}

/** The surface a world's pages sit on. Night stays dark even in the light theme. */
export type WorldGround = 'paper' | 'bone' | 'parchment' | 'ash' | 'slate' | 'night';
export type WorldChroma = 'muted' | 'soft' | 'rich';
export type WorldTypePairing = 'classic' | 'gothic' | 'antique' | 'modern' | 'noir' | 'future' | 'epic' | 'quiet';
export type WorldTexture = 'none' | 'grain' | 'linen' | 'laid' | 'vellum' | 'starfield' | 'weave';
export type WorldOrnament = 'rule' | 'fleuron' | 'asterism' | 'knot' | 'wave' | 'stars' | 'diamond' | 'none';
export type WorldDropCap = 'none' | 'plain' | 'tall' | 'boxed';
export type WorldCoverLayout = 'band' | 'frame' | 'center' | 'spine' | 'emblem' | 'field';
export type WorldCoverMotif = 'circle' | 'arch' | 'diamond' | 'sun' | 'moon' | 'mountain' | 'wave' | 'tree' | 'star' | 'none';

/**
 * A world's visual identity. Stores seeds, never finished colors: the palette is derived for
 * the light and dark theme with contrast checked, so the math can improve without migrating.
 */
export interface WorldLook {
  v: 1;
  palette: {
    /** 0-359: the ground and ink lean toward it. */
    hue: number;
    chroma: WorldChroma;
    /** 0-359: links, buttons, ornaments, the cover's second color. */
    accentHue: number;
    ground: WorldGround;
  };
  type: WorldTypePairing;
  texture: WorldTexture;
  ornament: WorldOrnament;
  dropCap: WorldDropCap;
  cover: { layout: WorldCoverLayout; motif: WorldCoverMotif; image?: string | null };
  /** Who chose it: the AI at creation, derived from the world, or the person. */
  source: 'ai' | 'derived' | 'user';
}
