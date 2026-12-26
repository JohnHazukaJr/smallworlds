import { parseSpeakSegments } from '../ai/dialogueFormat';
import type { Character, EpisodeGuest } from '../types';

/**
 * Who sounds like what. Every speech model comes with voices of its own. The player picks one for
 * anybody they like, and everyone else gets one that fits their card and is nobody else's.
 */
export interface Voice {
  id: string;
  /** What the player sees. */
  name: string;
  sounds: 'woman' | 'man' | 'either';
  age: Age;
  /** What it is like, in a word or two. */
  note: string;
}
type Age = 'young' | 'grown' | 'old';

export interface VoiceModel {
  id: string;
  name: string;
  /** What is good about it, and what it costs. */
  note: string;
  format: 'wav' | 'mp3';
  /** It can be told who is speaking and how, and acts it. */
  directed: boolean;
  voices: readonly Voice[];
}

const AGES: Record<string, Age> = { y: 'young', g: 'grown', o: 'old' };
/** From a list such as "Kore g firm, Leda y youthful". The id is the name as the service spells it. */
const list = (sounds: Voice['sounds'], text: string, name = (id: string) => id[0].toUpperCase() + id.slice(1)): Voice[] => (
  text.split(',').map((entry) => {
    const [id, age, ...note] = entry.trim().split(' ');
    return { id, name: name(id), sounds, age: AGES[age], note: note.join(' ') };
  })
);
/** Kokoro's names begin with where they are from and who they are, as in "bf_emma". */
const afterMark = (id: string) => id[3].toUpperCase() + id.slice(4);

/** The first is used unless the player picks another. What a reply costs was measured in December 2026. */
export const VOICE_MODELS: readonly VoiceModel[] = [
  {
    id: 'google/gemini-3.8-flash-tts', name: 'Gemini', format: 'wav', directed: true,
    note: 'Acts each line the way the card says they talk. About 0.7¢ a reply. A voice starts a few seconds after its line.',
    voices: [
      ...list('woman', 'Gacrux o mature, Kore g firm, Sulafat g warm, Despina g smooth, Leda y youthful, Aoede g breezy, Callirrhoe g easy-going, Vindemiatrix g gentle, Achernar g soft, Erinome g clear, Pulcherrima g forward, Autonoe y bright, Laomedeia y upbeat, Zephyr y bright'),
      ...list('man', 'Algenib o gravelly, Sadaltager o knowledgeable, Orus g firm, Algieba g smooth, Umbriel g easy-going, Enceladus g breathy, Charon g informative, Alnilam g firm, Schedar g even, Iapetus g clear, Rasalgethi g informative, Achird y friendly, Zubenelgenubi y casual, Puck y upbeat, Fenrir y excitable, Sadachbia y lively')
    ]
  },
  {
    id: 'elevenlabs/eleven-v4-turbo', name: 'ElevenLabs', format: 'mp3', directed: false,
    note: 'Quick and expressive, but it can’t be told how to say a line. About 1.6¢ a reply.',
    voices: [
      ...list('woman', 'sarah g reassuring, alice g clear British, bella g warm, lily g velvety British, matilda g knowledgeable, jessica y playful, laura y quirky'),
      ...list('man', 'bill o wise, george g warm British, brian g deep, daniel g steady British, callum g husky, adam g firm, eric g smooth, chris g down-to-earth, roger g laid-back, charlie y energetic Australian, harry y fierce, liam y energetic, will y relaxed'),
      ...list('either', 'river g relaxed')
    ]
  },
  {
    id: 'hexgrad/kokoro-82m', name: 'Kokoro', format: 'mp3', directed: false,
    note: 'The quickest and cheapest, and plainer: every line sounds much the same. About 0.2¢ a reply.',
    voices: [
      ...list('woman', 'af_heart g American, af_bella g American, bf_emma g British, af_nicole g whispery American, af_sarah g American, af_aoede g American, af_kore g American, bf_isabella g British, af_nova g American, af_alloy g American, af_sky y American', afterMark),
      ...list('man', 'am_michael g American, bm_george g British, am_fenrir g American, bm_fable g British, am_puck y American, bm_lewis g deep British, am_onyx g deep American, am_eric g American, am_echo g American, am_liam y American, bm_daniel g British', afterMark)
    ]
  }
];

export function voiceModel(id: string | undefined): VoiceModel {
  return VOICE_MODELS.find((m) => m.id === id) ?? VOICE_MODELS[0];
}

// ---------- who somebody is, to listen to ----------

export interface Sayer {
  id: string;
  pronouns?: string;
  /** Their age as the card has it. */
  age?: string;
  /** Who they are, in the card's own words. */
  about: string;
  /** How they talk and sound. */
  talks: string;
  /** What else they are like. */
  nature?: string;
  /** The voices the player picked for them, by speech model. */
  voices?: Record<string, string>;
}

const joined = (...parts: Array<string | undefined>) => parts.map((p) => p?.trim()).filter(Boolean).join('. ');

export const sayerOf = (c: Character): Sayer => ({
  id: c.id, pronouns: c.pronouns, age: c.age, about: joined(c.role, c.appearance, c.looks?.bust && 'a woman', c.summary),
  talks: joined(c.speechStyle, c.looks?.senses), nature: c.traits, voices: c.voices
});
/** Someone without a card, who is only in this chapter. */
export const walkOnSayer = (g: EpisodeGuest): Sayer => ({ id: g.id, age: g.age, about: joined(g.role, g.brief), talks: joined(g.voice) });

const WOMAN = /\b(she|her|hers|woman|girl|lady|mother|mum|mom|sister|daughter|wife|widow|aunt|grandmother|granny|niece|queen|princess|nun|landlady|waitress|barmaid|hostess|actress)\b/gi;
const MAN = /\b(he|him|his|man|boy|gentleman|father|dad|brother|son|husband|widower|uncle|grandfather|grandad|nephew|king|prince|monk|landlord|waiter|barman|priest|fisherman|actor)\b/gi;

/** A woman or a man, by their pronouns, or else by the words they are described with. Null when it doesn't say. */
export function soundsLike({ pronouns = '', about }: Pick<Sayer, 'pronouns' | 'about'>): 'woman' | 'man' | null {
  if (/\bshe\b/i.test(pronouns)) return 'woman';
  if (/\bhe\b/i.test(pronouns)) return 'man';
  if (/\bthey\b/i.test(pronouns)) return null;
  const [her, him] = [WOMAN, MAN].map((words) => about.match(words)?.length ?? 0);
  return her === him ? null : her > him ? 'woman' : 'man';
}

function ageOf({ age = '', about }: Pick<Sayer, 'age' | 'about'>): Age {
  const years = Number(age.match(/\d{1,3}/)?.[0] ?? about.match(/\b(\d{1,2})(?=[\s-]years?[\s-]old\b)/i)?.[1] ?? NaN);
  if (years >= 0) return years < 28 ? 'young' : years < 58 ? 'grown' : 'old';
  const words = `${age} ${about}`;
  if (/\b(elderly|aged|ancient|grand(mother|father)|granny|grandad|old (wo)?man|old lady|(six|seven|eigh|nine)ties)\b/i.test(words)) return 'old';
  return /\b(young|youth|child|kid|boy|girl|teen\w*|twenties)\b/i.test(words) ? 'young' : 'grown';
}

/** Which words on a card ask for which kind of voice. */
const SUITS: ReadonlyArray<readonly [voice: RegExp, card: RegExp]> = [
  [/gravelly|husky/, /gravel|\brough|hoarse|\brasp|husky|\bgruff|growl/i],
  [/soft|gentle|breathy|whispery/, /\bsoft|gentle|\bquiet|whisper|murmur|\bshy|breath/i],
  [/warm|friendly|reassuring/, /\bwarm|\bkind|friendly|tender|motherly|fatherly/i],
  [/firm|fierce|forward/, /\bfirm|\bstern|clipped|\bblunt|\bterse|\bcurt|command|\bsharp|\bdry\b/i],
  [/upbeat|bright|lively|playful|energetic/, /\bbright|cheer|upbeat|lively|chatty|\bquick|playful|\bteas|giggl/i],
  [/easy-going|casual|laid-back|relaxed|breezy|down-to-earth/, /\beasy|relaxed|casual|\blazy|drawl|slang|laid-back|unhurried|\bslow/i],
  [/informative|knowledgeable|clear|steady|wise/, /precise|\bformal|educated|lectur|articulate|\bproper|\bwise/i],
  [/smooth|velvety/, /smooth|\bsilk|velvet|charm|sultry|\bpurr|honey/i],
  [/excitable|quirky/, /excit|nervous|restless|\brambl|stammer|\bfast/i],
  [/even/, /\beven\b|\bflat|\bcalm|monoton|\blevel|measured/i],
  [/deep/, /\bdeep|\bbass\b|booming|rumbl|\blow voice/i],
  [/British/, /\b(british|english accent|london|cockney|yorkshire|posh|welsh|scottish|scots|irish)\b/i],
  [/Australian/, /\baustralian|\baussie/i]
];

/** The same number for the same words every time, from 0 up to 1. */
function lot(words: string): number {
  let n = 2166136261;
  for (let i = 0; i < words.length; i++) n = Math.imul(n ^ words.charCodeAt(i), 16777619);
  return ((n ^ (n >>> 15)) >>> 0) / 4294967296;
}

/**
 * A voice for each of them: the one the player picked, or else one that fits and that nobody has yet.
 * Give them in an order that stays the same, and whoever comes later changes nobody.
 */
export function voicesFor(people: readonly Sayer[], model: VoiceModel): Map<string, Voice> {
  const taken = new Map<string, number>();
  const take = (voice: Voice | undefined) => { if (voice) taken.set(voice.id, (taken.get(voice.id) ?? 0) + 1); };
  const pickedFor = (person: Sayer) => model.voices.find((v) => v.id === person.voices?.[model.id]);
  people.forEach((person) => take(pickedFor(person)));
  const out = new Map<string, Voice>();
  for (const person of people) {
    const [sounds, age] = [soundsLike(person), ageOf(person)];
    const suits = (voice: Voice) => {
      const words = SUITS.filter(([kind]) => kind.test(voice.note));
      const said = words.filter(([, card]) => card.test(person.talks)).length * 3 + words.filter(([, card]) => card.test(person.nature ?? '')).length;
      const apart = voice.age === age ? 0 : voice.age === 'grown' || age === 'grown' ? 1.5 : 5;
      const other = sounds && voice.sounds !== 'either' && voice.sounds !== sounds ? 100 : 0;
      return Math.min(said, 6) - apart - other - (taken.get(voice.id) ?? 0) * 12 + lot(person.id + voice.id);
    };
    const own = model.voices.reduce((best, voice) => (suits(voice) > suits(best) ? voice : best));
    // Kept free for them even when the player picked another, or everyone after them would change.
    take(own);
    out.set(person.id, pickedFor(person) ?? own);
  }
  return out;
}

// ---------- how it is to be said ----------

const short = (text: string, most: number) => (text.length > most ? `${text.slice(0, most).replace(/\s+\S*$/, '')}…` : text);
const WHO = { woman: ['girl', 'woman'], man: ['boy', 'man'] } as const;

/** Who is speaking and how, for a model that can act: from the card, their mood, and what they do as they say it. */
export function directionFor(person: Sayer, line: string, mood?: string): string {
  const years = person.age?.match(/\d{1,3}/)?.[0];
  const sounds = soundsLike(person);
  const who = sounds ? WHO[sounds][years && Number(years) < 18 ? 0 : 1] : 'person';
  const doing = parseSpeakSegments(line).filter((s) => s.kind === 'action').map((s) => s.text).join(' ');
  return [
    `A scene in a film. The speaker is a ${years ? `${years}-year-old ` : ''}${who}. They talk to somebody close by, naturally, and don’t read aloud.`,
    person.talks && `How they talk: ${short(person.talks, 240)}`,
    mood?.trim() && `Their mood: ${short(mood.trim(), 80)}`,
    doing && `As they say it: ${short(doing, 200)}`
  ].filter(Boolean).join('\n');
}
