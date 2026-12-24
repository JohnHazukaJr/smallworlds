import { minutesBetween } from '../storyClock';
import type { Location, StoryTime } from '../types';

/**
 * Time of day and weather in a Play scene, read from the story's own words (the note the app
 * already keeps about the scene's light and air, and the latest lines) and its clock. No AI call.
 */

export type DayLight = 'dawn' | 'day' | 'dusk' | 'night';
export type Weather = 'clear' | 'rain' | 'storm' | 'snow' | 'fog';

export interface Sky {
  light: DayLight;
  weather: Weather;
}

export const PLAIN_DAY: Sky = { light: 'day', weather: 'clear' };

/** Words about another time, or not about time at all, taken out before reading. */
const OTHER_TIMES = new RegExp([
  "\\b(?:last|every|each|most|some|the other|other|one|that same|next|tomorrow|yesterday|all|good|opening|first|wedding)[\\s-]+(?:nights?|evenings?|mornings?|afternoons?|days?)\\b",
  '\\b(?:the )?(?:night|morning|evening|day|afternoon)s? (?:before|after|ago)\\b',
  '\\bgood ?night\\b', '\\bto-?night\\b', '\\bby morning\\b', '\\buntil (?:dawn|dark|morning|nightfall|sunset|sunrise)\\b',
  '\\b(?:before|after|by|till|til) (?:dawn|sunrise|noon|sunset|nightfall|morning)\\b',
  '\\bnight (?:shift|watch|school|train|bus|owl|stand|gown|clothes|cap|life|club)s?\\b', '\\bnight(?:stand|gown|club|life|mare|cap|dress)s?\\b',
  '\\bday (?:job|off|shift|trip|dream)s?\\b', '\\bmorning (?:star|person|sickness)\\b', '\\bevening (?:gown|dress|class|paper)(?:es|s)?\\b'
].join('|'), 'gi');

const LIGHT_WORDS: ReadonlyArray<readonly [DayLight, RegExp]> = [
  ['night', /\b(?:night(?:time)?|midnight|moonlight|moonlit|moon|starlight|starlit|stars|after dark|small hours|pitch[- ]dark|night[- ]?sky|(?:in|into|through) the dark)\b/gi],
  ['dusk', /\b(?:dusk|evening|sunset|sundown|twilight|gloaming|nightfall|golden hour|(?:sun|light) (?:is |was )?(?:going|sinking|setting|fading|failing)|last (?:of the )?light)\b/gi],
  ['dawn', /\b(?:dawn|sunrise|daybreak|first light|early morning|sun ?up)\b/gi],
  ['day', /\b(?:morning|midmorning|noon|midday|afternoon|daylight|daytime|sunlight|sunlit|sunny|sunshine|broad day)\b/gi]
];

const WEATHER_WORDS: ReadonlyArray<readonly [Weather, RegExp]> = [
  ['storm', /\b(?:thunder(?:storm)?|lightning|(?:rain|snow)?storm|gale|tempest|squall|downpour)\b/gi],
  ['rain', /\b(?:rain(?:s|ing|y|drops?|fall|water)?|drizzl(?:e|es|ing)|showers|pouring|pelting)\b/gi],
  ['snow', /\b(?:snow(?:s|ing|y|fall|flakes?)?|blizzard|sleet|flurries)\b/gi],
  ['fog', /\b(?:fog(?:gy)?|mist(?:y)?|haze|hazy|murk)\b/gi],
  ['clear', /\b(?:clear (?:sky|skies|night|day|morning|evening|afternoon|air)|cloudless|sunny|sunshine|blue sky|dry (?:day|air|weather))\b/gi]
];

/** The rain that stopped is not falling now. */
const STOPPED = /\b(?:rain|drizzle|storm|downpour|snow|snowfall|fog|mist|thunder|gale)\b[^.!?]{0,24}\b(?:stop(?:s|ped)|end(?:s|ed)|(?:has|had) passed|passes|passed|lift(?:s|ed)|clear(?:s|ed)|eas(?:es|ed) off|let(?:s)? up|gives? out|gave out|burn(?:s|ed|t) off|blew itself out|dies|died)\b/i;

/** The last matching word wins: "rain all morning, and now a clear evening". */
function lastOf<T>(text: string, words: ReadonlyArray<readonly [T, RegExp]>): T | null {
  let best: T | null = null;
  let at = -1;
  for (const [value, re] of words) {
    for (const m of text.matchAll(re)) {
      if ((m.index ?? 0) > at) {
        at = m.index ?? 0;
        best = value;
      }
    }
  }
  return best;
}

/** The hours a light can be seen in, somewhere or in some season. */
const HOURS: Record<DayLight, readonly [from: number, to: number]> = {
  dawn: [3.5 * 60, 9 * 60], day: [5 * 60, 21.5 * 60], dusk: [15.5 * 60, 22 * 60], night: [16.5 * 60, 8 * 60]
};

function canBe(light: DayLight, clock: number): boolean {
  const [from, to] = HOURS[light];
  return from < to ? clock >= from && clock < to : clock >= from || clock < to;
}

/** The light by the clock alone. */
export function lightAt(clock: number): DayLight {
  if (clock < 5.5 * 60 || clock >= 20.5 * 60) return 'night';
  if (clock < 7 * 60) return 'dawn';
  return clock < 18 * 60 ? 'day' : 'dusk';
}

/** What the story said, and when it was. */
export interface SkyLine {
  text: string;
  at?: StoryTime;
}

/** Light lasts about so long, in minutes. */
const LIGHT_LASTS = 90;

/**
 * `lines` run newest first. Light and weather are each taken from the newest one that says. Once the
 * story has a clock, the light is the clock's, unless the last hour or so said otherwise and it could be.
 */
export function readSky(lines: ReadonlyArray<SkyLine>, now?: StoryTime): Sky {
  const clock = now?.clock;
  let light: DayLight | null = null;
  let weather: Weather | null = null;
  for (const { text: said, at } of lines) {
    if (light && weather) break;
    const text = said.replace(OTHER_TIMES, ' ');
    weather ??= STOPPED.test(text) ? 'clear' : lastOf(text, WEATHER_WORDS);
    if (light) continue;
    const word = lastOf(text, LIGHT_WORDS);
    if (word && (clock == null || (canBe(word, clock) && at && (minutesBetween(at, now!) ?? Infinity) <= LIGHT_LASTS))) light = word;
  }
  return { light: light ?? (clock == null ? PLAIN_DAY.light : lightAt(clock)), weather: weather ?? PLAIN_DAY.weather };
}

/**
 * What to read it from, newest first. The app keeps a note of the scene's light and air as it goes
 * over the story, up to `noted` characters into the chapter: lines after that are newer than the
 * note, and lines before it older.
 */
export function skySources(turns: ReadonlyArray<SkyLine>, note: string | null | undefined, noted: number): SkyLine[] {
  const older: SkyLine[] = [];
  const newer: SkyLine[] = [];
  let read = 0;
  for (const { text, at } of turns) {
    (read >= noted ? newer : older).unshift({ text, at });
    read += text.length;
  }
  return [...newer, ...(note?.trim() ? [{ text: note, at: older[0]?.at }] : []), ...older];
}

// ---------- indoors ----------

const INDOOR = /\b(?:rooms?|bedroom|bathroom|kitchen|hall(?:way)?|corridor|cellar|basement|attic|loft|parlou?r|lounge|lobby|foyer|office|study|librar(?:y|ies)|archive|shop|store|bookshop|bakery|caf[eé]|coffee shop|diner|restaurant|bar|pub|inn|tavern|club|hotel|motel|apartments?|flats?|suite|studio|house|home|cottage|cabin|hut|chapel|church|temple|cathedral|school|classroom|hospital|clinic|ward|gym|theat(?:re|er)|cinema|museum|gallery|warehouse|workshop|garage|factory|barn|stable|prison|cell|dungeon|crypt|vault|cave|tunnel|station|lab(?:oratory)?|bridge deck|hold|cockpit|train|carriage|tent|bathhouse|sauna|laundry|laundromat|salon|barbershop|surgery|courtroom|bank|post office|police station)\b/i;
const OUTDOOR = /\b(?:street|road|lane|alley|square|plaza|market(?:place)?|harbou?r|quay|dock(?:s|yard)?|pier|wharf|beach|shore|coast|cove|cliffs?|sea|lake|river(?:side|bank)?|bank of|pond|bridge|field|meadow|farm(?:yard)?|orchard|garden|yard|courtyard|park|playground|forest|woods?|jungle|grove|clearing|trail|path|hill(?:side|top)?|mountain|pass|valley|ridge|canyon|desert|moor|marsh|swamp|cemetery|graveyard|roof(?:top)?|terrace|balcony|porch|veranda|campsite|camp|ruins|gates?|walls?|crossroads|parking lot|car park|town|village|city|district|quarter|neighbou?rhood|island|outside|outdoors)\b/i;

type Told = Pick<Location, 'name' | 'summary' | 'tagline' | 'features'>;

/** Whether a place is under a roof. Its name says it best; then the first line about it. Null when neither does. */
export function underRoof(place: Told): boolean | null {
  const name = place.name ?? '';
  // "Harbour Office" is an office: the last word of a name is the thing itself.
  const last = (re: RegExp) => {
    let at = -1;
    for (const m of name.matchAll(new RegExp(re.source, 'gi'))) at = m.index ?? at;
    return at;
  };
  const inAt = last(INDOOR);
  const outAt = last(OUTDOOR);
  if (inAt >= 0 || outAt >= 0) return inAt > outAt;
  const about = [place.tagline, place.summary, place.features].filter(Boolean).join('. ').slice(0, 280);
  const inFirst = about.search(INDOOR);
  const outFirst = about.search(OUTDOOR);
  if (inFirst < 0) return outFirst < 0 ? null : false;
  return outFirst < 0 || inFirst < outFirst;
}

export const isIndoors = (place: Told | null | undefined): boolean => !!place && underRoof(place) === true;

// ---------- what the picture does with it ----------

export type Rgb = readonly [number, number, number];

/** How the scene is drawn for a sky. */
export interface SkyLook {
  /** How much of the night picture shows, 0 to 1. */
  night: number;
  tint: Rgb;
  exposure: number;
  saturation: number;
  /** Haze over the background, 0 to 1. */
  fog: number;
  fogColour: Rgb;
  rain: number;
  snow: number;
}

/** With a night picture, the evening is a blend of the two and the night is its own. */
const WITH_NIGHT: Record<DayLight, Pick<SkyLook, 'night' | 'tint' | 'exposure' | 'saturation'>> = {
  day: { night: 0, tint: [1, 1, 1], exposure: 1, saturation: 1 },
  dawn: { night: 0.28, tint: [1.06, 0.98, 0.95], exposure: 0.95, saturation: 0.94 },
  dusk: { night: 0.5, tint: [1.12, 0.96, 0.84], exposure: 0.96, saturation: 1.02 },
  night: { night: 1, tint: [1, 1, 1], exposure: 1, saturation: 1 }
};

/** Without one, the day picture is darkened and tinted. It has no lit windows, but it reads as night. */
const DAY_ONLY: Record<DayLight, Pick<SkyLook, 'night' | 'tint' | 'exposure' | 'saturation'>> = {
  day: { night: 0, tint: [1, 1, 1], exposure: 1, saturation: 1 },
  dawn: { night: 0, tint: [1.08, 0.97, 0.94], exposure: 0.84, saturation: 0.88 },
  dusk: { night: 0, tint: [1.16, 0.92, 0.78], exposure: 0.72, saturation: 0.95 },
  night: { night: 0, tint: [0.72, 0.86, 1.24], exposure: 0.36, saturation: 0.62 }
};

/** Indoors the lamps come on, so a day picture without a night one darkens much less. */
const INDOOR_NIGHT: Pick<SkyLook, 'night' | 'tint' | 'exposure' | 'saturation'> = {
  night: 0, tint: [1.12, 0.95, 0.78], exposure: 0.62, saturation: 0.95
};

export function skyLook(sky: Sky, opts: { indoors: boolean; hasNight: boolean }): SkyLook {
  const base = opts.hasNight
    ? WITH_NIGHT[sky.light]
    : opts.indoors && sky.light === 'night' ? INDOOR_NIGHT : DAY_ONLY[sky.light];
  const look: SkyLook = { ...base, fog: 0, fogColour: [0.78, 0.81, 0.84], rain: 0, snow: 0 };
  // Weather stays outside. A wet day is still a little greyer through the windows.
  if (opts.indoors) {
    return sky.weather === 'clear' || sky.light === 'night' ? look : { ...look, exposure: look.exposure * 0.94 };
  }
  const dark = sky.light === 'night' ? 1 : sky.light === 'day' ? 0 : 0.5;
  const mixTint = (t: Rgb): Rgb => [look.tint[0] * t[0], look.tint[1] * t[1], look.tint[2] * t[2]];
  const fogColour: Rgb = [0.78 - dark * 0.62, 0.81 - dark * 0.62, 0.85 - dark * 0.58];
  switch (sky.weather) {
    case 'rain':
      return { ...look, tint: mixTint([0.94, 0.98, 1.03]), exposure: look.exposure * 0.86, saturation: look.saturation * 0.84, fog: 0.16, fogColour, rain: 0.65 };
    case 'storm':
      return { ...look, tint: mixTint([0.9, 0.96, 1.04]), exposure: look.exposure * 0.68, saturation: look.saturation * 0.74, fog: 0.24, fogColour, rain: 1 };
    case 'snow':
      return { ...look, tint: mixTint([0.98, 1, 1.03]), saturation: look.saturation * 0.84, fog: 0.22, fogColour, snow: 1 };
    case 'fog':
      return { ...look, exposure: look.exposure * 0.96, saturation: look.saturation * 0.72, fog: 0.62, fogColour };
    default:
      return look;
  }
}
