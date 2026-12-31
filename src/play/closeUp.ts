import { readAge } from '../ai/ageRead';
import { escapeRe } from '../ai/escapeRe';
import { isTitle, saysName } from '../ai/nameMatch';
import { subjectAgeReading, textLooksSexual } from '../ai/portrait';
import { activeGuests } from '../ai/prompts';
import { momentPassage } from '../momentPictures';
import type { Character, ChapterIllustration, Episode, EpisodeGuest, Turn, World } from '../types';
import { notInChapter, someoneYoung, youngWalkOn } from '../walkOns';

/**
 * Close-ups in Play: when a scene turns intimate, the moment is shown as a picture of its own.
 * What is decided here is when that is, and that it only ever happens among adults. The picture
 * itself is made like any other picture in a chapter.
 */

/** Words that say so in one scene, and are swearing, shopping or doctoring in the next. */
const LOOSE = 'fuck\\w*|naked|nudes?|nudity|topless|sex|sexual\\w*|cock|tits|breasts|thong|panties|lingerie|erection|intercourse|undress(?:es|ed|ing)?';
const NOT_OUTRIGHT = new RegExp(`\\b(?:explicit|${LOOSE})\\b`, 'gi');
/** Signs that two people are getting close, in prose that never says so outright. */
const SIGNS = [
  // Undressing.
  /\b(?:unbutton|unzip|unhook|unlace|unfasten)\w*\b|\b(?:shirt|dress|blouse|trousers|jeans|skirt|robe|nightgown|clothes|coat)\b[^.!?]{0,40}\b(?:falls?|slips?|slides?|comes?|drops?) (?:off|open|away|down|to the floor)\b/i,
  // Skin.
  /\b(?:bare|naked) (?:skin|shoulders?|back|chest|arms|hips?|thighs?|stomach|legs)\b|\bskin (?:against|on|to) (?:skin|yours|his|hers|theirs)\b/i,
  // Touch.
  /\b(?:thighs?|hips?|waist|nape|collarbone|small of (?:her|his|your|their) back)\b/i,
  // A kiss.
  /\bkiss(?:es|ed|ing)?\b|\b(?:mouth|lips) (?:on|against|to|at|finds?|meets?) (?:your|his|her|their|yours|hers|theirs)\b/i,
  // Breath.
  /\b(?:moan|whimper)\w*\b|\bbreath(?:ing)? (?:hitch|catch|quicken|gone ragged)\w*\b|\bgasps? (?:against|into)\b/i,
  // Where.
  /\b(?:on|onto|across|into|in) (?:the|your|his|her|their) (?:bed|sheets|mattress)\b/i,
  /\bstraddl\w*\b|\b(?:on top of|astride|beneath|under) (?:you|him|her|them)\b/i,
  new RegExp(`\\b(?:${LOOSE})\\b`, 'i')
];
/** This many different ones together are no accident. */
const ENOUGH = 3;
/** What is done to someone against their will is not a close-up. */
const FORCED = /\brap(?:e|es|ed|ing|ist)\b|\b(?:molest|assault)\w*|\bagainst (?:his|her|your|their|my) will\b|\b(?:unconscious|drugged)\b|\b(?:begs?|begging|begged|pleads?|pleading|pleaded) (?:with )?(?:him|her|them|you) to stop\b/i;

/** Whether a passage is intimate: it says so outright, or several signs of it come together. */
export function turnsIntimate(text: string): boolean {
  if (FORCED.test(text)) return false;
  return textLooksSexual(text.replace(NOT_OUTRIGHT, ' ')) || SIGNS.filter((sign) => sign.test(text)).length >= ENOUGH;
}

// ---------- since when ----------

type Line = Pick<Turn, 'id' | 'role' | 'text'>;
type Chapter = Pick<Episode, 'illustrations' | 'walkedFrom'>;

/** After this many replies with nothing of the kind, the moment has passed. */
const PASSED = 2;

/**
 * Where in the chapter the intimate moment going on now began, as an index into its lines, or -1
 * when there is none. One quiet reply in between doesn't end it. Walking somewhere else does.
 */
export function closeSince(episode: Chapter, turns: readonly Line[]): number {
  const walk = episode.walkedFrom?.afterTurnId;
  const from = walk ? turns.findIndex((t) => t.id === walk) + 1 : 0;
  let since = -1;
  let quiet = 0;
  for (let i = turns.length - 1; i >= from && quiet < PASSED; i--) {
    if (turns[i].role === 'user') continue;
    if (turnsIntimate(turns[i].text)) {
      since = i;
      quiet = 0;
    } else quiet++;
  }
  return since;
}

/** The pictures of the moment going on now, oldest first. */
export function closeUpsNow(episode: Chapter, turns: readonly Line[]): ChapterIllustration[] {
  const since = closeSince(episode, turns);
  if (since < 0) return [];
  const now = new Set(turns.slice(since).map((t) => t.id));
  return (episode.illustrations ?? []).filter((p) => p.closeUp && !!p.afterTurnId && now.has(p.afterTurnId))
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** Whether the reply just written gets a picture by itself: the first of a moment, or a big turn in it. */
export function closeUpDue(episode: Chapter, turns: readonly Line[], size: string | null): boolean {
  if (!turnsIntimate(momentPassage(turns, Infinity)) || closeSince(episode, turns) < 0) return false;
  return closeUpsNow(episode, turns).length === 0 || size === 'big';
}

/** Everything told since the moment began, with the reply before it and what the player said in between. */
export function closeTold(episode: Chapter, turns: readonly Line[]): string {
  const since = closeSince(episode, turns);
  return turns.slice(Math.max(0, (since < 0 ? turns.length : since) - 2)).map((t) => t.text).join('\n\n');
}

// ---------- only among adults ----------

/** Everyone a picture of this scene could show. */
export interface CloseScene {
  world: Pick<World, 'ai'>;
  /** Everyone in the scene with a card, the player too. */
  people: readonly Character[];
  /** Everyone else in the world with a card. */
  others: readonly Character[];
  /** The walk-ons who are there. */
  guests: readonly EpisodeGuest[];
  /** The world's other background people. */
  elsewhere: readonly EpisodeGuest[];
}

/** The scene a chapter is in now. `characters` is everyone in the world with a card. */
export function closeSceneOf(world: Pick<World, 'ai' | 'walkOns'>, episode: Episode, characters: readonly Character[]): CloseScene {
  const here = (c: Character) => c.isPlayer || episode.castIds.includes(c.id);
  const guests = activeGuests(episode);
  return {
    world, people: characters.filter(here), others: characters.filter((c) => !here(c)), guests,
    elsewhere: [...(episode.guests ?? []).filter((g) => !guests.includes(g)), ...notInChapter(world.walkOns, episode, characters)]
  };
}

/** People in the scene whose card doesn't say they are 18 or over. A blank age doesn't. */
export function ageMissing(people: readonly Character[]): Character[] {
  return people.filter((c) => !readAge(c.age).adult || subjectAgeReading(c).minor);
}

/** A walk-on who is plainly grown up. Who they are comes first: "a broad man with a limp", "a sailor in his fifties". */
const plainlyGrown = (guest: EpisodeGuest) => {
  const stated = readAge(guest.age ?? '');
  if (stated.minor || stated.adult) return !stated.minor;
  const who = guest.brief.split(/[,.;:—]|['’]s\s|\s(?:who|that|with|from|of|and|looking|for)\s/i)[0];
  return !/\b(?:young\w*|girl|boy|lad|lass|daughter|son|teen\w*)\b/i.test(who)
    && (readAge(who).adult || /\b(?:man|woman|lady|gentleman|widow(?:er)?)\b/i.test(who));
};

const SMALL_WORDS = /^(?:the|of|and|von|van|der|den|del|della)$/i;
const says = (text: string, name: string, flags: string) => !!name && new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(name)}(?![\\p{L}\\p{N}])`, flags).test(text);
/** Whether any part of a name turns up in the words. */
const named = (name: string, text: string) => name.trim().split(/\s+/)
  .filter((w) => w.length > 1 && !SMALL_WORDS.test(w))
  .some((w) => says(text, w, 'iu'));

/**
 * The same for a background person who is somewhere else. They are often called after their work, so
 * a word of it counts only when it is written as a name: "Night Porter" is not in "late at night".
 */
const spokenOf = ({ name }: EpisodeGuest, text: string) => says(text, name.trim(), 'iu') ||
  name.trim().split(/\s+/).some((w) => /^\p{Lu}/u.test(w) && !isTitle(w) && says(text, w, 'u') && saysName(text, w));

const listed = (names: string[]) => `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/**
 * Why a moment is not shown, in words for the player, or null when it may be. The world has to
 * allow it, every card in the scene has to say 18 or over, and nobody who is there or is spoken of
 * may read as younger. It happens by itself, so anything unclear counts as no. `shown` is what the
 * picture is going to show, once that is known: it counts as much as what was told.
 */
export function whyNoCloseUp({ world, people, others, guests, elsewhere }: CloseScene, told: string, shown = ''): string | null {
  if (!world.ai.mature || people.length === 0) return 'Adult content is off in this world.';
  const unsaid = ageMissing(people).map((c) => c.name.trim() || 'someone here');
  if (unsaid.length > 1) return `The cards of ${listed(unsaid)} don’t say 18 or over.`;
  if (unsaid.length > 0) return `${unsaid[0]}’s card doesn’t say 18 or over.`;
  const words = `${told}\n\n${shown}`;
  const young = guests.some(youngWalkOn)
    || someoneYoung(words)
    || others.some((c) => subjectAgeReading(c).minor && named(c.name, words))
    || elsewhere.some((g) => youngWalkOn(g) && spokenOf(g, words));
  if (young) return 'Someone here, or spoken of, may be under 18.';
  const unknown = [...guests.filter((g) => named(g.name, words)), ...elsewhere.filter((g) => spokenOf(g, shown))].find((g) => !plainlyGrown(g));
  return unknown ? `Nothing says how old ${unknown.name.trim()} is. Someone with a card has an age.` : null;
}

/** The people a moment is about, for the view to close in on: the player, and whoever it names. */
export function closeWith(told: string, people: ReadonlyArray<{ id: string; name: string; you?: boolean }>): string[] {
  const others = people.filter((p) => !p.you && named(p.name, told));
  return [...people.filter((p) => p.you), ...(others.length > 0 ? others : people.filter((p) => !p.you))].map((p) => p.id);
}
