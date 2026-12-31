/**
 * "Mum" is somebody already. What the player calls their parents and grandparents is read as another
 * name for them: a line that says it means them, and a page that does has not brought in anyone new.
 */
import type { Character } from '../types';
import { givenName } from './nameMatch';

const FAMILY: Array<{ tie: RegExp; called: string[] }> = [
  { tie: /\b(?:mother|mom|mum|mam)\b(?!.?in.?law)/i, called: ['Mum', 'Mom', 'Mam', 'Mummy', 'Mommy'] },
  { tie: /\b(?:father|dad)\b(?!.?in.?law)/i, called: ['Dad', 'Daddy'] },
  { tie: /\b(?:grandmother|grandma|granny|gran|nana?)\b/i, called: ['Grandma', 'Granny', 'Gran', 'Nana'] },
  { tie: /\b(?:grandfather|grandpa|grand?dad)\b/i, called: ['Grandpa', 'Grandad', 'Granddad'] }
];
const yearsOf = (c: Character) => Number(/\d+/.exec(c.age ?? '')?.[0] ?? NaN);

/** The cast, with those names among the others somebody goes by. Not to be stored: they are the player's, and hold while the tie does. */
export function withFamilyNames(cast: Character[]): Character[] {
  const player = cast.find((c) => c.isPlayer);
  if (!player) return cast;
  const theirs = new RegExp(String.raw`\byour\b|\b${givenName(player.name).replace(/[^\p{L}\p{N}]/gu, '.') || 'your'}['’]s`, 'iu');
  const isTo = (c: Character, tie: RegExp) => !c.isPlayer && !(yearsOf(c) <= yearsOf(player)) && (
    [...(c.relationships ?? []).filter((r) => r.targetId === player.id), ...(player.relationships ?? []).filter((r) => r.targetId === c.id)].some((r) => tie.test(r.kind ?? ''))
    || (theirs.test(c.role ?? '') && tie.test(c.role)));
  const names = new Map<string, string[]>();
  for (const { tie, called } of FAMILY) {
    const who = cast.filter((c) => isTo(c, tie));
    if (who.length === 1) names.set(who[0].id, [...(names.get(who[0].id) ?? []), ...called]);
  }
  return names.size === 0 ? cast : cast.map((c) => (names.has(c.id) ? { ...c, aliases: [...(c.aliases ?? []), ...names.get(c.id)!] } : c));
}
