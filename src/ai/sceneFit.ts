/**
 * Who belongs in this kind of place. Local string checks only — no model call.
 * The roster is sticky. People enter when the line names them, or when the
 * player arrives in a closed room that their role matches. A location string
 * alone does not pull anyone in.
 */

import type { Character, Turn, TurnBeat } from '../types';
import { autoStagePool, characterImportance, importanceRank, isDeparted } from './characterWeight';
import {
  addressStrength,
  distinctiveTokens,
  tokensLooselyMatch
} from './roomDynamics';
import { escapeRe } from './escapeRe';
import { isShortName, keepShortName, showsShortName } from './nameMatch';

/** Named bodies kept on the scene card when a place fits many people. */
export const ROOM_NAMED_CAP = 6;
/** Others who fit, shown to the director and not yet in the room. */
export const ALSO_FITS_CAP = 4;

const VAGUE_PLACE =
  /^(the\s+)?(city|town|village|world|area|district|region|kingdom|country|land|realm|place)$/i;

const OPEN_INHABITANTS =
  /\b(anyone|anybody|crowd|crowds|public|passersby|passers-by|patrons?|travell?ers?|customers?|whoever|everybody|everyone|guests?|visitors?)\b/i;

const YOUTH_PLACE =
  /\b(students?|pupils?|high\s*school|classroom)\b/i;

const YOUTH_OPEN =
  /\b(parents?|adults?)\b/i;

const ADULT_AGE =
  /\b(adult|grown|middle-aged|elder|parents?|fathers?|mothers?|thirties|forties|fifties|sixties|seventies)\b|\b[3-9]\d\b/i;

const STAFF_ROLE =
  /\b(teachers?|professors?|instructors?|principals?|headmasters?|headmistresses?|coaches?|nurses?|counsellors?|counselors?|registrars?|faculty|staff|aides?)\b/i;

const BRING =
  'bring|brings|brought|take|takes|took|taking';
/** "with" brings someone only alongside a move: "head out with Ada", not "fight with the guard". */
const GO_WITH =
  'go|goes|went|going|come|comes|came|coming|head|heads|headed|heading|walk|walks|walked|walking|' +
  'travel|travels|travelled|traveled|ride|rides|rode|leave|leaves|left|set off|sets off|arrive|arrives|arrived';

export interface ScenePlace {
  name: string;
  inhabitants: string;
  /** Extra fit only. Missing or empty leaves the existing checks unchanged. */
  residentIds?: string[];
}


function wordIn(hay: string, needle: string): boolean {
  const n = needle.trim();
  if (isShortName(n)) return showsShortName(hay, n);
  if (n.length < 3 || !hay.trim()) return false;
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(n)}([^\\p{L}\\p{N}]|$)`, 'iu').test(hay);
}

function stripArticle(text: string): string {
  return text.trim().replace(/^the\s+/i, '').trim();
}

function isVaguePlace(text: string): boolean {
  return VAGUE_PLACE.test(text.trim());
}

/** A limited set of roles, rather than a public room anyone can walk into. */
export function placeIsClosed(inhabitants: string): boolean {
  const text = inhabitants.trim();
  if (!text || OPEN_INHABITANTS.test(text)) return false;
  return distinctiveTokens(text).length > 0;
}

function youthClass(inhabitants: string): boolean {
  return YOUTH_PLACE.test(inhabitants) && !YOUTH_OPEN.test(inhabitants);
}

function readsAsAdult(age: string): boolean {
  return ADULT_AGE.test(age);
}

function staffRole(role: string): boolean {
  return STAFF_ROLE.test(role);
}

export function locationsMatch(charLoc: string, placeName: string): boolean {
  const a = stripArticle(charLoc);
  const b = stripArticle(placeName);
  if (a.length < 4 || b.length < 4) return false;
  if (isVaguePlace(charLoc) || isVaguePlace(placeName)) return false;
  return wordIn(a, b) || wordIn(b, a);
}

/** Role words overlap the room's inhabitants. A location string does not count. */
export function roleMatchesRoom(character: Character, inhabitants: string): boolean {
  if (character.isPlayer) return false;
  if (!roleOverlaps(character, inhabitants)) return false;
  if (youthClass(inhabitants) && readsAsAdult(character.age) && !staffRole(character.role)) {
    return false;
  }
  return true;
}

function roleOverlaps(character: Character, inhabitants: string): boolean {
  if (!inhabitants.trim()) return false;
  const inhab = distinctiveTokens(inhabitants);
  const labels = [
    character.name,
    ...(character.aliases ?? []),
    ...distinctiveTokens(character.role)
  ];
  return labels.some((label) => {
    const token = label.trim().toLowerCase();
    if (!token) return false;
    if (wordIn(inhabitants, label.trim())) return true;
    return inhab.some((h) => tokensLooselyMatch(h, token));
  });
}

/** True when this person is the kind of person that place already holds. */
export function characterFitsPlace(character: Character, place: ScenePlace): boolean {
  if (character.isPlayer) return false;
  if (place.residentIds?.includes(character.id)) return true;
  // An adult who is not staff does not belong in a room of children, whatever their role says.
  if (youthClass(place.inhabitants) && readsAsAdult(character.age) && !staffRole(character.role)) {
    return false;
  }
  if (roleOverlaps(character, place.inhabitants)) return true;
  return locationsMatch(character.state?.location ?? '', place.name);
}

/**
 * The line summons them by name, alias, a role word only they have, or "I take my uncle".
 * A two-letter name counts only as written on the card, so "al dente" does not summon Al.
 * With `everyone`, a role word two people share ("guard") summons nobody: it is not clear who.
 */
export function lineBringsCharacter(playerText: string, character: Character, everyone?: Character[]): boolean {
  const roleWords = distinctiveTokens(character.role).filter((tok) => !everyone || everyone.filter((c) =>
    !c.isPlayer && distinctiveTokens(c.role).some((t) => tokensLooselyMatch(t, tok))
  ).length <= 1);
  const labels = [character.name, ...(character.aliases ?? []), ...roleWords]
    .map((l) => l.trim()).filter((l) => l.length >= 3 || isShortName(l));
  for (const label of labels) {
    const line = keepShortName(playerText, label);
    // Strict: asking *about* someone ("What do you make of Corin?") must not bring them in.
    const strength = addressStrength(line, label, { strict: true });
    if (strength === 'vocative' || strength === 'directed') return true;
    // "took the guard's sword" takes the sword, not the guard.
    const n = `${escapeRe(label)}\\b(?!['’]s\\b)`;
    if (new RegExp(`\\b(?:${BRING})\\b(?:\\s+\\w+){0,4}\\s+${n}`, 'iu').test(line)) return true;
    if (new RegExp(`\\b(?:${GO_WITH})\\b(?:\\s+\\w+){0,4}\\s+with\\s+(?:\\w+\\s+){0,2}${n}`, 'iu').test(line)) return true;
  }
  return false;
}

export interface RosterMove {
  id: string;
  name: string;
  action: 'enter' | 'leave';
  reason: 'named' | 'place';
}

/**
 * The scene card.
 * Same place: the roster stays, plus anyone this line names.
 * Arrival in a closed room: leads and regulars whose role matches the inhabitants
 * come in, up to the cap, and people who were not named and do not match leave.
 * An open place keeps the company already with you and does not summon a crowd.
 */
export function stageSceneCast(opts: {
  castIds: string[];
  characters: Character[];
  placeName: string;
  inhabitants: string;
  playerText: string;
  turns?: Turn[];
  placeChanged: boolean;
  /** Extra people this place holds. Omitted leaves role matching unchanged. */
  residentIds?: string[];
}): { castIds: string[]; alsoFits: Character[]; changes: RosterMove[] } {
  const player = opts.characters.find((c) => c.isPlayer);
  const npcs = opts.characters.filter((c) => !c.isPlayer);
  const arrivedClosed = opts.placeChanged && placeIsClosed(opts.inhabitants);
  const brought = new Set(npcs.filter((c) => lineBringsCharacter(opts.playerText, c, npcs)).map((c) => c.id));
  const residents = new Set(opts.residentIds ?? []);
  const holdsPlace = (c: Character) => roleMatchesRoom(c, opts.inhabitants) || residents.has(c.id);
  const matching = npcs.filter((c) => !isDeparted(c) && holdsPlace(c));
  const changes: RosterMove[] = [];

  const ids: string[] = [];
  const push = (id: string) => {
    if (id && !ids.includes(id)) ids.push(id);
  };
  if (player) push(player.id);

  const note = (c: Character, action: RosterMove['action'], reason: RosterMove['reason']) => {
    changes.push({ id: c.id, name: c.name, action, reason });
  };

  if (!arrivedClosed) {
    for (const id of opts.castIds) {
      if (player && id === player.id) continue;
      const c = npcs.find((x) => x.id === id);
      if (c) push(c.id);
    }
  } else {
    for (const id of opts.castIds) {
      if (player && id === player.id) continue;
      const c = npcs.find((x) => x.id === id);
      if (!c) continue;
      if (brought.has(c.id) || holdsPlace(c)) push(c.id);
      else note(c, 'leave', 'place');
    }

    const namedCount = () => ids.filter((id) => id !== player?.id).length;
    const pool = autoStagePool(matching)
      .filter((c) => !ids.includes(c.id))
      .sort((a, b) => importanceRank(b) - importanceRank(a));
    for (const c of pool) {
      if (namedCount() >= ROOM_NAMED_CAP) break;
      push(c.id);
      note(c, 'enter', 'place');
    }
  }

  for (const c of npcs) {
    if (!brought.has(c.id) || ids.includes(c.id)) continue;
    push(c.id);
    note(c, 'enter', 'named');
  }

  const alsoFits = matching
    .filter((c) => !ids.includes(c.id) && characterImportance(c) !== 'background')
    .sort((a, b) => importanceRank(b) - importanceRank(a))
    .slice(0, ALSO_FITS_CAP);
  return { castIds: ids, alsoFits, changes };
}

/**
 * Cast the reply gave lines to who were not in the room. A credited line means
 * they are here now, so the scene should hold them (their card, their face, and
 * someone the player can answer). Never the player.
 */
export function arrivedSpeakers(
  beats: TurnBeat[] | undefined,
  castIds: string[],
  characters: Character[]
): Character[] {
  const here = new Set(castIds);
  const out: Character[] = [];
  for (const beat of beats ?? []) {
    if (beat.role !== 'character' || beat.kind === 'guest' || !beat.speakerId) continue;
    if (here.has(beat.speakerId) || out.some((c) => c.id === beat.speakerId)) continue;
    const c = characters.find((x) => x.id === beat.speakerId);
    if (c && !c.isPlayer) out.push(c);
  }
  return out;
}

/** One sentence the player can read when the room changes. */
export function rosterChangeNotice(changes: RosterMove[]): string {
  return changes.map((c) => {
    if (c.action === 'leave') return `${c.name} left — this place does not hold them.`;
    if (c.reason === 'named') return `${c.name} is here — you named them.`;
    return `${c.name} is here — this place holds them.`;
  }).join(' ');
}

const NAME = "([A-Z][\\p{L}'’-]{1,40}(?:\\s+[A-Z][\\p{L}'’-]{1,40})?)";
/** "I met Lila", "meet Otto", or a person named or called someone ("a woman named Ilse"). */
const INTRODUCE_NAME = new RegExp(
  `\\b(?:meet|meets|met|meeting)\\s+${NAME}|` +
  `\\b(?:man|woman|girl|boy|kid|child|person|guy|lady|fellow|stranger|someone|traveller|traveler|soldier|sailor|merchant|priest|old man|old woman)\\s+(?:named|called)\\s+${NAME}`,
  'u'
);

/** A proper name the line introduces, when nobody in the cast already has it. */
export function namedNewcomer(playerText: string, knownNames: string[]): string | null {
  const match = playerText.match(INTRODUCE_NAME);
  const name = (match?.[1] ?? match?.[2] ?? '').trim();
  if (!name) return null;
  // "Ada Vey" when Ada is known, or "Vey" when Ada Vey is: the same person, not a walk-on.
  const known = new Set(knownNames.flatMap((n) => n.trim().toLowerCase().split(/\s+/)).filter((w) => w.length >= 2));
  if (name.toLowerCase().split(/\s+/).some((w) => known.has(w))) return null;
  return name;
}

/** Season-open roster: leads and regulars who fit, then occasionals if the place has no one more central. */
export function openingFittingIds(fitting: Character[], cap = ROOM_NAMED_CAP): string[] {
  return autoStagePool(fitting)
    .slice()
    .sort((a, b) => importanceRank(b) - importanceRank(a))
    .slice(0, cap)
    .map((c) => c.id);
}
