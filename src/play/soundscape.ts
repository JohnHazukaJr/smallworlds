import type { Location } from '../types';
import type { Bed } from './beds';
import type { Sky } from './sky';

/**
 * What there is to hear at a place, read from the words it is described with, the weather and the
 * hour. No AI call. How loud each sound is goes from 0 to 1.
 */
export type Mix = Partial<Record<Bed, number>>;

type Told = Pick<Location, 'name' | 'summary' | 'atmosphere' | 'tagline' | 'features' | 'currentState'>;
const wordsOf = (place: Partial<Told> | null | undefined) => (
  place ? [place.name, place.tagline, place.summary, place.atmosphere, place.features, place.currentState].filter(Boolean).join('. ') : ''
);

const SEA = /\b(?:sea(?:side|front|shore)?(?! of\b)|ocean|harbou?r(?:side)?|quay(?:side)?|(?<!loading )docks?|dockside|pier|wharf|jetty|beach|shore(?:line)?|coast(?:al|line)?|cove|surf|lighthouse|marina|gulls?|on deck)\b/i;
const STREAM = /\b(?:river(?:side|bank)?|streams?(?! of\b)|brook|creek|waterfalls?|fountain|weir|rapids|canal|watermill)\b/i;
const FIRE = /\b(?:fire(?:place|side|pit|light)?s?|hearth|campfires?|bonfires?|braziers?|forge|stove)\b/i;
/** A fire of another kind, or one that isn't burning. */
const NO_FIRE = /\bfire[\s-](?:station|escapes?|exits?|alarms?|brigade|doors?|engines?|trucks?|extinguishers?|department|hydrant|drill|hazard|hall|chief)\b|\b(?:gas|electric|camping) (?:fire|stove)s?\b|\b(?:cold|dead|empty|unlit|unused|blocked|bricked[\s-]up)[\s-](?:hearth|fireplace|stove|grate|forge|fire)\b|\bfire (?:is|has gone|had gone|went|long) out\b|\bno fire\b/gi;
/** Where a stove is something to cook on. */
const NEW_KITCHEN = /\b(?:fridge|refrigerator|microwave|oven|dishwasher|hob|induction)\b/i;
const WILD = /\b(?:forests?|woods?|woodland|groves?|meadows?|fields?|gardens?|orchard|farm\w*|moor(?:s|land)?|marsh(?:es)?|swamp|hill\w*|valley|trail|lake\w*|pond|countryside|village|park|cemetery|graveyard|camp|campsite|jungle|glade|clearing|heath|vineyard|ranch)\b/i;
const OPEN = /\b(?:cliffs?|moor(?:s|land)?|hill(?:s|top|side)?|mountain\w*|ridge|peak|roof(?:top)?|tower|lighthouse|pier|headland|desert|plains?|tundra|beach|shore|coast|on deck)\b/i;
/** Nothing from under the sky gets in. */
const SHUT_IN = /\b(?:caves?|cavern|cellar|basement|tunnels?|dungeon|crypt|vault|mines?|mineshaft|catacombs?|sewers?|underground|bunker|subway|metro|spaceship|starship|spacecraft|space station|airlock|submarine)\b/i;
const COLD = /\b(?:snow\w*|ice|icy|frozen|frost\w*|winter|tundra|glacier|arctic)\b/i;

const WIND: Record<Sky['weather'], number> = { clear: 0.28, fog: 0.15, rain: 0.35, snow: 0.45, storm: 0.9 };
/** What is left of it behind walls. They take the edge off it as well. */
const INSIDE: Partial<Record<Bed, number>> = { rain: 0.75, wind: 0.35, sea: 0.4, stream: 0.3, night: 0.3, thunder: 0.85 };

/** `around` is what the place lies in: from an office on the quay you hear the sea too. */
export function soundsOf({ place, around, sky, indoors }: { place: Partial<Told>; around?: Partial<Told> | null; sky: Sky; indoors: boolean }): Mix {
  const { light, weather } = sky;
  const [own, near] = [wordsOf(place), wordsOf(around)];
  const mix: Mix = {};
  const add = (bed: Bed, loud: number) => { if (loud > 0.02) mix[bed] = Math.min(1, Math.round(loud * (indoors ? INSIDE[bed] ?? 1 : 1) * 100) / 100); };

  const lit = own.replace(NO_FIRE, ' ');
  if (FIRE.test(NEW_KITCHEN.test(own) ? lit.replace(/\bstove\b/gi, ' ') : lit)) add('fire', 0.9);
  if (STREAM.test(own)) add('stream', 0.7);
  if (SHUT_IN.test(own)) return mix;

  const bySea = SEA.test(own) || SEA.test(near);
  if (STREAM.test(near) && !mix.stream) add('stream', 0.35);
  if (bySea) add('sea', weather === 'storm' ? 1 : weather === 'fog' ? 0.55 : 0.75);
  if (weather === 'rain') add('rain', 0.8);
  if (weather === 'storm') {
    add('rain', 1);
    add('thunder', 1);
  }
  add('wind', WIND[weather] * (OPEN.test(own) ? 1.6 : 1));
  const dark = light === 'night' ? 0.8 : light === 'dusk' ? 0.45 : 0;
  if ((weather === 'clear' || weather === 'fog') && !COLD.test(`${own} ${near}`)) add('night', dark * (WILD.test(`${own} ${near}`) ? 1 : 0.4) * (bySea ? 0.5 : 1));
  return mix;
}
