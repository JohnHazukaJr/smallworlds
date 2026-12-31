/**
 * Who belongs in this kind of place, and who is in the scene. Local checks only — no model call.
 * The roster is sticky, and saying a name puts nobody on it: someone enters when the page shows
 * them there, or when the player arrives in a closed room that their role matches.
 */

import type { Character, Location, Turn, TurnBeat } from '../types';
import { autoStagePool, importanceRank, isDeparted } from './characterWeight';
import { distinctiveTokens, findPerson, isShortName, saysName, showsShortName, tokensLooselyMatch } from './nameMatch';
import { escapeRe } from './escapeRe';

/** Named bodies kept on the scene card when a place fits many people. */
export const ROOM_NAMED_CAP = 6;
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

/** Someone a text can mean: one of the cast, or a walk-on. */
type Person = Pick<Character, 'id' | 'name'> & Partial<Pick<Character, 'aliases' | 'role'>>;

/** What they are, by their role: "night nurse at the hospital · your sister" is a nurse and a sister. */
const workNouns = (role = '') => role.toLowerCase().split(/[,;/&(·—–]|\s-\s|\band\b/)
  .map((part) => part.trim().split(/\s+(?:at|of|in|on|for|from|with|to|who|and)\s/)[0].match(/[\p{L}-]+$/u)?.[0] ?? '')
  .filter(Boolean);

/**
 * Who a text means of the people who are not here: by full name, alias or first name, or by what
 * only they are ("the barista", "my sister"). It says who is meant, and brings nobody in.
 */
export function namedElsewhere<T extends Person>(text: string, everyone: readonly T[], hereIds: readonly string[]): T[] {
  const saysWork = (noun: string) =>
    new RegExp(`\\b(?:the|my|our|your)\\s+(?:[\\p{L}'’-]+\\s+){0,2}${escapeRe(noun)}(?![\\p{L}\\p{N}])`, 'iu').test(text);
  const works = everyone.map((p) => workNouns(p.role));
  return everyone.filter((p, i) => {
    if (hereIds.includes(p.id)) return false;
    // "Dr. Li" is Li, and "The Registrar" is the registrar.
    const first = p.name.trim().split(/\s+/).find((word) => !/^the$|\.$/i.test(word)) ?? '';
    return [p.name, first, ...(p.aliases ?? [])].some((label) => saysName(text, label)) ||
      works[i].some((noun) => saysWork(noun) && works.filter((w) => w.includes(noun)).length === 1);
  });
}

/**
 * The cast in the scene once it has moved. `company` is who the page shows there with the player.
 * When it does not say, everyone who was with them came along, except into a closed room (a class,
 * an office) they do not belong in. A closed room also holds its own: leads and regulars whose role
 * matches, up to the cap. An open place does not summon a crowd.
 */
export function stageSceneCast(opts: {
  castIds: readonly string[];
  characters: Character[];
  place: Pick<Location, 'inhabitants' | 'residentIds'>;
  company?: readonly string[];
}): string[] {
  const { place, characters } = opts;
  const closed = placeIsClosed(place.inhabitants);
  const holds = (c: Character) => roleMatchesRoom(c, place.inhabitants) || !!place.residentIds?.includes(c.id);
  const before = new Set(opts.castIds);
  const with_ = opts.company ?? opts.castIds.filter((id) => {
    const c = characters.find((x) => x.id === id);
    return !!c && (!closed || holds(c));
  });
  const player = characters.find((c) => c.isPlayer);
  const ids = [...new Set([...(player ? [player.id] : []), ...with_])].filter((id) => characters.some((c) => c.id === id));
  if (!closed) return ids;
  // Whoever was with the player and is not now stayed behind, so they are not here either.
  const pool = autoStagePool(characters.filter((c) => !c.isPlayer && !before.has(c.id) && !ids.includes(c.id) && !isDeparted(c) && holds(c)))
    .sort((a, b) => importanceRank(b) - importanceRank(a));
  const room = Math.max(0, ROOM_NAMED_CAP - ids.filter((id) => id !== player?.id).length);
  return [...ids, ...pool.slice(0, room).map((c) => c.id)];
}

/**
 * Cast the reply gave lines to who were not in the room. A credited line means
 * they are here now, so the scene should hold them (their card, their face, and
 * someone the player can answer). A text does not. Never the player.
 */
export function arrivedSpeakers(
  beats: TurnBeat[] | undefined,
  castIds: string[],
  characters: Character[]
): Character[] {
  const here = new Set(castIds);
  const out: Character[] = [];
  for (const beat of beats ?? []) {
    if (beat.role !== 'character' || beat.kind === 'guest' || !beat.speakerId || beat.via) continue;
    if (here.has(beat.speakerId) || out.some((c) => c.id === beat.speakerId)) continue;
    const c = characters.find((x) => x.id === beat.speakerId);
    if (c && !c.isPlayer) out.push(c);
  }
  return out;
}

/**
 * Signs that a voice may come from somewhere else: a phone, a radio, a dream. The pass that reads
 * the reply then says whether the person is there, so one sign too many only makes that pass decide.
 */
const FROM_AFAR = new RegExp(`\\b(?:${[
  '(?:tele|smart)?phon(?:es?|ed|ing)', 'call(?:s|ed|ing|er)?', 'ring(?:s|ing)?', 'rang', 'dial(?:s|led|ling)?', 'voice ?mail', 'speaker(?:phone)?', 'video',
  'face ?time', 'zoom', 'the line', 'h[ua]ng(?:s|ing)? up', 'pick(?:s|ed)? up', 'intercom', 'radios?', 'walkie', 'comms?', 'headset', 'text(?:s|ed|ing)?', 'hologram',
  'remember(?:s|ed|ing)?', 'memory', 'dream(?:s|ed|ing)?'
].join('|')})\\b`, 'i');

/** Whether the words before someone's first line leave it open that they are only a voice. */
export function maybeOnlyAVoice(line: string, beats: TurnBeat[], speakerId: string): boolean {
  const at = beats.findIndex((b) => b.speakerId === speakerId && !b.via);
  return FROM_AFAR.test([line, ...beats.slice(0, at + 1).map((b) => b.text)].join('\n'));
}

/**
 * What the pass after a reply says about where everyone is, one row a person. Someone it leaves out
 * is where they were. `there` is who is with the player now.
 */
export function whoMoved<T extends Person>(rows: ReadonlyArray<{ name?: string; now?: string }> | undefined, here: readonly T[], elsewhere: readonly T[]) {
  const everyone = [...here, ...elsewhere];
  const at = new Map((rows ?? []).map((row) => [findPerson(everyone, row.name)?.id, row.now?.trim().toLowerCase()]));
  const gone = here.filter((p) => ['away', 'phone'].includes(at.get(p.id) ?? ''));
  const came = elsewhere.filter((p) => at.get(p.id) === 'here');
  return { gone, came, onPhone: elsewhere.filter((p) => at.get(p.id) === 'phone'), there: [...here.filter((p) => !gone.includes(p)), ...came] };
}

/** Pages a background person may go without a word or a mention and still count as there. */
const QUIET_PAGES = 3;

/** Background people the last pages neither hear nor mention: they have gone back to what they were doing. */
export function driftedOff<T extends Person>(walkOns: readonly T[], pages: ReadonlyArray<Pick<Turn, 'role' | 'text'>>): T[] {
  const from = pages.flatMap((t, i) => (t.role === 'user' ? [] : [i])).at(-QUIET_PAGES);
  if (from === undefined) return [];
  const lately = namedElsewhere(pages.slice(from).map((t) => t.text).join('\n'), walkOns, []);
  return walkOns.filter((p) => !lately.includes(p));
}

const NAME = "([A-Z][\\p{L}'’-]{1,40}(?:\\s+[A-Z][\\p{L}'’-]{1,40})?)";
/** "I met Lila", "meet Otto", or a person named or called someone ("a woman named Ilse"). */
const INTRODUCE_NAME = new RegExp(
  `\\b(?:meet|meets|met|meeting)\\s+${NAME}|` +
  `\\b(?:man|woman|girl|boy|kid|child|person|guy|lady|fellow|stranger|someone|traveller|traveler|soldier|sailor|merchant|priest|old man|old woman)\\s+(?:named|called)\\s+${NAME}`,
  'u'
);

/** A proper name the line introduces, when nobody in the cast already has it. They are a walk-on once the page gives them a line. */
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
