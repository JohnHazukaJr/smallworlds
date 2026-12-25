import type { Character, EpisodeGuest, Location, ProviderConfig, World } from '../types';
import { PORTRAIT_JPEG_QUALITY, PORTRAIT_MAX_PX } from '../ui/image';
import { characterPortraits, faceRefFor, portraitKey } from '../worldOps';
import { AIError, providerTagFor } from './client';
import { allLooksText } from '../looks';
import { readAge, sceneNamesMinor } from './ageRead';
import { configuredBackupImageModel, configuredExtraImageModel, configuredImageModel, configuredMatureImageModel } from './models';
import {
  buildCharacterPortraitPrompt,
  characterLookLine,
  minorRefusalMessage,
  portraitStyleLine,
  refIdentityLine,
  subjectAgeReading,
  textLooksSexual,
  unfitForMinor,
  wantsFullBody,
  type PortraitFraming,
  type PortraitStyle
} from './portrait';
import { isProviderTimeout, isZaiProvider, providerFetch } from './providerFetch';
import { declinesMaturePictures, isOpenRouterHost, VENICE_ADULT_EDIT_MODEL, VENICE_ADULT_GENERATE_MODEL } from './providers';
import { utilityCall } from './utilityCall';

export interface SceneImageRef {
  name: string;
  dataUrl: string;
  kind: 'face' | 'place';
}

export interface SceneImageResult {
  dataUrl: string;
  warning?: string;
}

const FACE_REF_CAP = 3;
const REF_MAX_PX = 384;

/**
 * Build a short image prompt from the active location sheet.
 * When matching cast photos, name each ref instead of banning people.
 */
export function sceneImagePrompt(
  world: World,
  location: Location,
  atmosphereNote?: string,
  refs?: SceneImageRef[],
  style?: PortraitStyle
): string {
  const faces = (refs ?? []).filter((r) => r.kind === 'face');
  const places = (refs ?? []).filter((r) => r.kind === 'place');
  const look = style ?? 'realistic';
  const identity = faces.map((r, i) => refIdentityLine(look, i + 1, r.name, 'face')).join('. ');
  const placeRef = places.length > 0 ? refIdentityLine(look, faces.length + 1, `"${location.name}"`, 'place') : '';
  const peopleLine = faces.length > 0
    ? 'People in frame must match the named reference faces. No extra invented faces. No text, no watermark'
    : 'No people, no text, no watermark';
  // Style leads: with face photos attached it used to be left out, so the photos decided it.
  const bits = [
    portraitStyleLine(look),
    `Atmospheric wide establishing shot of "${location.name}"`,
    location.tagline,
    location.atmosphere || location.summary,
    location.features,
    atmosphereNote,
    world.line,
    identity,
    placeRef,
    peopleLine
  ].filter((s) => s && String(s).trim());
  return bits.join('. ').slice(0, 1600);
}

/** Primary portraits of in-scene cast (player first), max 3, plus optional location place-ref. */
export function collectSceneImageRefs(opts: {
  characters: Character[];
  castIds: string[];
  location?: Location | null;
  style?: PortraitStyle;
}): SceneImageRef[] {
  const { characters, castIds, location } = opts;
  const inScene = characters.filter((c) => castIds.includes(c.id) || c.isPlayer);
  const player = inScene.filter((c) => c.isPlayer);
  const others = inScene.filter((c) => !c.isPlayer);
  const ordered = [...player, ...others];
  const faces: SceneImageRef[] = [];
  for (const c of ordered) {
    const face = faceRefFor(c, opts.style);
    if (!face) continue;
    faces.push({ name: c.name || 'someone', dataUrl: face, kind: 'face' });
    if (faces.length >= FACE_REF_CAP) break;
  }
  const refs = [...faces];
  if (location?.portrait) {
    refs.push({ name: location.name || 'this place', dataUrl: location.portrait, kind: 'place' });
  }
  return refs;
}

export function sceneHasPortraitRefs(characters: Character[], castIds: string[]): boolean {
  return collectSceneImageRefs({ characters, castIds }).some((r) => r.kind === 'face');
}

function nameInPrompt(name: string, prompt: string): boolean {
  const n = name.trim().toLowerCase();
  if (n.length < 2) return false;
  const hay = prompt.toLowerCase();
  let from = 0;
  while (from <= hay.length - n.length) {
    const at = hay.indexOf(n, from);
    if (at < 0) return false;
    const before = at === 0 ? '' : hay[at - 1];
    const after = hay[at + n.length] ?? '';
    const edge = (ch: string) => ch === '' || !/[a-z0-9]/i.test(ch);
    if (edge(before) && edge(after)) return true;
    from = at + n.length;
  }
  return false;
}

function namesOverlap(a: string, b: string): boolean {
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
}

/** People the picture is about: names in the prompt, otherwise everyone in the chapter. */
export function chapterPictureSubjects(opts: {
  characters: Character[];
  castIds: string[];
  prompt: string;
}): Character[] {
  const named = opts.characters
    .filter((c) => nameInPrompt(c.name, opts.prompt))
    .sort((a, b) => b.name.trim().length - a.name.trim().length);
  const picked: Character[] = [];
  for (const character of named) {
    if (picked.some((have) => namesOverlap(have.name, character.name))) continue;
    picked.push(character);
  }
  if (picked.length > 0) return picked;
  const inScene = opts.characters.filter((c) => opts.castIds.includes(c.id) || c.isPlayer);
  return [...inScene.filter((c) => c.isPlayer), ...inScene.filter((c) => !c.isPlayer)];
}

/** A picture this app drew, not a photo someone uploaded. */
export function madeHere(c: Pick<Character, 'portraitStyles'>, url: string): boolean {
  return !!c.portraitStyles?.[portraitKey(url)];
}

/**
 * The face for an explicit picture: only one this app drew. An uploaded photo may be of a real
 * person, so it is left out and the person is drawn from their written look instead.
 */
export function drawnFaceFor(
  c: Pick<Character, 'portrait' | 'portraits' | 'portraitStyles'>,
  style?: PortraitStyle
): string | undefined {
  const drawn = characterPortraits(c).filter((url) => madeHere(c, url));
  return faceRefFor({ portrait: null, portraits: drawn, portraitStyles: c.portraitStyles }, style);
}

/** Main photos for the picture, at most three, in subject order. */
export function chapterPictureFaces(opts: {
  characters: Character[];
  castIds: string[];
  prompt: string;
  style?: PortraitStyle;
}): SceneImageRef[] {
  const explicit = textLooksSexual(opts.prompt);
  const faces: SceneImageRef[] = [];
  for (const character of chapterPictureSubjects(opts)) {
    const face = explicit ? drawnFaceFor(character, opts.style) : faceRefFor(character, opts.style);
    if (!face) continue;
    faces.push({ name: character.name.trim() || 'someone', dataUrl: face, kind: 'face' });
    if (faces.length >= FACE_REF_CAP) break;
  }
  return faces;
}

const PICTURE_PROMPT_MAX = 1600;
/** A look shorter than this says too little to be worth sending. */
const LOOK_MIN = 60;

/** One subject's written look. `look` is a characterLookLine. */
export interface PictureLook {
  name: string;
  look: string;
}

export function chapterPicturePrompt(opts: {
  userPrompt: string;
  refs: SceneImageRef[];
  style: PortraitStyle;
  contentNotes: string;
  /** Someone in the picture reads as under 18. */
  minor: boolean;
  /** How each subject looks. A photo keeps the face; this keeps the body, build, and clothes. */
  looks?: PictureLook[];
  /** Ask for the whole figure, head to feet. */
  fullBody?: boolean;
}): string {
  const identity = opts.refs
    .map((ref, i) => refIdentityLine(opts.style, i + 1, ref.name, ref.kind === 'place' ? 'place' : 'face'))
    .join('. ');
  const audience = opts.minor
    ? 'Fully clothed, non-sexual, no nudity, no suggestive pose'
    : '';
  const looks = (opts.looks ?? []).filter((l) => l.look.trim());
  // Style leads. Last in the prompt, after "keep their face from that photo", the photos won,
  // and a long prompt could cut it off altogether.
  const head = [
    portraitStyleLine(opts.style),
    opts.userPrompt.trim(),
    opts.fullBody ? 'Show the whole figure, head to feet' : '',
    identity
  ];
  const tail = [
    looks.length > 0
      ? 'Everyone named must match their description: no invented outfits, builds, or faces.'
      : opts.refs.length > 0 ? 'People in frame must match the named reference photos. No extra invented faces.' : '',
    opts.contentNotes.trim() ? `Boundaries: ${opts.contentNotes.trim()}` : '',
    audience,
    'No text, no watermark'
  ];
  const join = (parts: string[]) => parts.filter((part) => part && part.trim()).join('. ');
  const fixed = join([...head, ...tail]);
  // The written looks give way first, so the user's own words are never cut.
  const room = PICTURE_PROMPT_MAX - fixed.length - looks.length * 2 - 2;
  const each = looks.length > 0 ? Math.floor(room / looks.length) : 0;
  const lookLines = each >= LOOK_MIN
    ? looks.map((l) => {
      const hasPhoto = opts.refs.some((ref) => ref.kind === 'face' && ref.name === l.name);
      const prefix = hasPhoto ? 'Body, build, and clothing — ' : 'Looks — ';
      const text = `${prefix}${l.look}`;
      return text.length > each ? `${text.slice(0, each - 1).trimEnd()}…` : text;
    })
    : [];
  return join([...head, ...lookLines, ...tail]).slice(0, PICTURE_PROMPT_MAX);
}

export type ChapterPicturePlan =
  | { ok: false; error: string }
  | {
    ok: true;
    prompt: string;
    refs: SceneImageRef[];
    /** The scene, or a card detail sent with it, is sexual. Never true with a minor in it. */
    explicit: boolean;
    /** Nobody in the picture reads as under 18. */
    adults: boolean;
  };

/**
 * Subjects' written looks, in the same order (and cap) as their photos.
 * The adult parts ride along for adults, unless `figure` says not for this person.
 */
export function chapterPictureLooks(subjects: Character[], figure: (c: Character) => boolean = () => true): PictureLook[] {
  return subjects
    .slice(0, FACE_REF_CAP)
    .map((c) => ({
      name: c.name.trim() || 'someone',
      look: characterLookLine(c, undefined, { adult: !subjectAgeReading(c).minor && figure(c) })
    }))
    .filter((l) => l.look);
}

/** Walk-on people the picture is about: those the prompt names, or all of them when it names nobody. */
function guestsInPicture(guests: EpisodeGuest[], characters: Character[], prompt: string): EpisodeGuest[] {
  const named = guests.filter((g) => nameInPrompt(g.name, prompt));
  if (named.length > 0) return named;
  return characters.some((c) => nameInPrompt(c.name, prompt)) ? [] : guests;
}

/**
 * Decide the prompt and photo refs before any request.
 * Photos are required when the people already have them; a text-only model must not drop them.
 */
export function prepareChapterPicture(opts: {
  characters: Character[];
  castIds: string[];
  /** Walk-on people in this chapter. They have no card, only a line about them. */
  guests?: EpisodeGuest[];
  userPrompt: string;
  style: PortraitStyle;
  contentNotes: string;
  provider: ProviderConfig | null;
  model: string | null;
  /** Ask for the whole figure even when the prompt does not say so. */
  fullBody?: boolean;
  /** The chapter's place. Its photo is sent as the setting when the model takes reference images. */
  place?: Location | null;
}): ChapterPicturePlan {
  const userPrompt = opts.userPrompt.trim();
  if (!userPrompt) return { ok: false, error: 'Say what the picture should show.' };
  if (!opts.provider || !opts.model) {
    return { ok: false, error: 'Set an image model in Settings before making a picture.' };
  }
  const subjects = chapterPictureSubjects({
    characters: opts.characters,
    castIds: opts.castIds,
    prompt: userPrompt
  });
  // Pictures are open in every world, so this is the check that holds: nothing sexual with
  // anyone in it who reads as under 18, whoever says so (a card, a walk-on, or the prompt).
  const guests = guestsInPicture(opts.guests ?? [], opts.characters, userPrompt)
    .map((g) => ({ name: g.name, age: '', appearance: g.brief }));
  const people = [...subjects, ...guests];
  const minor = people.some((c) => subjectAgeReading(c).minor) || sceneNamesMinor(userPrompt);
  const youngCard = people.some((c) => subjectAgeReading(c).minor
    && unfitForMinor([allLooksText(c), 'role' in c ? c.role : ''].join('\n')));
  if (minor && (unfitForMinor(userPrompt) || youngCard)) {
    return { ok: false, error: minorRefusalMessage(people) };
  }
  const refs = chapterPictureFaces({
    characters: opts.characters,
    castIds: opts.castIds,
    prompt: userPrompt,
    style: opts.style
  });
  const takesRefs = imageModelAcceptsRefs(opts.provider, opts.model);
  if (refs.length > 0 && !takesRefs) {
    return {
      ok: false,
      error: 'This image model can’t use character photos. Choose an image model that accepts reference images.'
    };
  }
  if (takesRefs && opts.place?.portrait) {
    refs.push({ name: opts.place.name.trim() || 'this place', dataUrl: opts.place.portrait, kind: 'place' });
  }
  // Nobody's adult details with a minor in frame, and none beside an uploaded photo.
  const looks = chapterPictureLooks(subjects, (c) => {
    const face = faceRefFor(c, opts.style);
    const sent = !!face && refs.some((r) => r.kind === 'face' && r.dataUrl === face);
    return !minor && (!sent || madeHere(c, face));
  });
  return {
    ok: true,
    refs,
    adults: !minor,
    explicit: !minor && (textLooksSexual(userPrompt) || looks.some((l) => textLooksSexual(l.look))),
    prompt: chapterPicturePrompt({
      userPrompt,
      refs,
      style: opts.style,
      contentNotes: opts.contentNotes,
      minor,
      looks,
      fullBody: !!opts.fullBody
    })
  };
}

/**
 * Official Z.ai `glm-image` /images/generations is text-in only.
 * OpenRouter-style multimodal chat models can take reference images.
 */
export function imageModelAcceptsRefs(provider: ProviderConfig, model: string): boolean {
  const m = model.toLowerCase();
  if (m.includes('glm-image')) return false;
  if (isZaiProvider(provider) && (m === 'glm-image' || m.endsWith('/glm-image'))) return false;
  return true;
}

/** `story` is a phone screen, 9:16: photos sent in a chat. `wide` is a place to walk across in Play. */
export type ImageSizeKind = 'portrait' | 'landscape' | 'square' | 'tall' | 'story' | 'wide';

/** Conservative sizes most image APIs accept. Unsized `{ model, prompt }` is tried first. */
export function imageSizeCandidates(kind: ImageSizeKind = 'square'): string[] {
  if (kind === 'portrait') return ['1024x1024', '1024x1536'];
  // A whole figure needs the height: tall first, square if the model refuses it.
  if (kind === 'tall' || kind === 'story') return ['1024x1536', '1024x1024'];
  if (kind === 'landscape') return ['1024x1024', '1792x1024'];
  // A square has no room to walk across.
  if (kind === 'wide') return ['1792x1024', '1536x1024', '1024x1024'];
  return ['1024x1024'];
}

/** The same shapes as ratios, for OpenRouter. A model that refuses one is asked again without it (see wantsPlainerRequest). */
const ASPECT_RATIO: Record<ImageSizeKind, string> = {
  portrait: '3:4', tall: '2:3', landscape: '16:9', square: '1:1', story: '9:16', wide: '21:9'
};

/** What a picture needs beyond its words and shape, for models that can do it. */
export interface PictureExtras {
  /** Nothing behind the subject: a see-through background. */
  clear?: boolean;
  /** How big, when the model has sizes. */
  size?: '1K' | '1.5K' | '2K';
}

/** The values one model takes for each option, from OpenRouter's picture model list. */
export type ImageModelOptions = Partial<Record<'aspect_ratio' | 'resolution' | 'background' | 'output_format', string[]>>;

/** Sizes to ask for, best first, when a model lacks the one wanted. */
const SIZES: Record<NonNullable<PictureExtras['size']>, string[]> = {
  '1K': ['1K'], '1.5K': ['1.5K', '2K', '1K'], '2K': ['2K', '1.5K', '1K']
};

/** Models whose sizes go by the long side, so a wide "2K" comes back only 880 high. They take exact pixels too. */
const WIDE_PIXELS: ReadonlyArray<readonly [RegExp, string]> = [[/seedream-5/i, '3136x1344']];

/**
 * The request fields for `want`, naming only what this model lists. A field a model does not
 * know gets the whole request refused, and the plainer retry drops every option at once.
 */
export function pictureExtrasFor(
  can: ImageModelOptions | null, want: PictureExtras, shape?: ImageSizeKind, model = ''
): Record<string, string> {
  if (!can) return {};
  const out: Record<string, string> = {};
  if (want.clear && can.background?.includes('transparent')) {
    out.background = 'transparent';
    const format = ['webp', 'png'].find((f) => can.output_format?.includes(f));
    if (format) out.output_format = format;
  }
  const size = want.size ? SIZES[want.size].find((r) => can.resolution?.includes(r)) : undefined;
  const exact = shape === 'wide' && want.size === '2K' ? WIDE_PIXELS.find(([re]) => re.test(model))?.[1] : undefined;
  if (exact) out.size = exact;
  else if (size) out.resolution = size;
  if (shape === 'wide' && can.aspect_ratio && !can.aspect_ratio.includes('21:9')) {
    const ratio = ['20:9', '2:1', '16:9', '3:2'].find((r) => can.aspect_ratio?.includes(r));
    if (ratio) out.aspect_ratio = ratio;
  }
  return out;
}

const modelOptions = new Map<string, Promise<Map<string, ImageModelOptions>>>();

/** What a picture model takes, or null when its maker doesn't say. Looked up once a session. */
export async function imageModelOptions(provider: ProviderConfig, model: string): Promise<ImageModelOptions | null> {
  if (!isOpenRouterHost(provider.baseUrl)) return null;
  const base = provider.baseUrl.replace(/\/$/, '');
  let list = modelOptions.get(base);
  if (!list) {
    list = providerFetch(`${base}/images/models`, { method: 'GET' }).then(async (res) => {
      if (!res.ok) throw new AIError(`Could not read the picture model list (${res.status}).`, res.status);
      const rows = (await res.json())?.data as Array<{ id: string; supported_parameters?: Record<string, { values?: string[] }> }>;
      return new Map((rows ?? []).map((m) => {
        const p = m.supported_parameters ?? {};
        return [m.id, {
          aspect_ratio: p.aspect_ratio?.values, resolution: p.resolution?.values,
          background: p.background?.values, output_format: p.output_format?.values
        }];
      }));
    });
    modelOptions.set(base, list);
    // A failed look-up is tried again next time.
    list.catch(() => modelOptions.delete(base));
  }
  try {
    return (await list).get(model) ?? null;
  } catch {
    return null;
  }
}

/** One line of a picture model's price list, as OpenRouter publishes it. */
export interface PictureRate {
  /** What is charged for: `output_image`, `input_image`, `input_reference`. */
  billable: string;
  unit: string;
  cost_usd: number;
  /** Only for this size or quality, such as `high_resolution` or `low_2k`. */
  variant?: string;
}

/**
 * What one picture costs in US dollars with `refs` pictures sent along, for a model priced by the
 * picture. Null when it is priced another way, such as by the token.
 */
export function pictureRate(rates: readonly PictureRate[], refs: number, size?: string): number | null {
  const each = (what: RegExp): number | null => {
    const rows = rates.filter((r) => what.test(r.billable) && /^(?:image|request)$/.test(r.unit) && Number.isFinite(r.cost_usd));
    const sized = rows.filter((r) => !!size && (r.variant === 'high_resolution' ? '2k' : r.variant?.split('_').pop()) === size.toLowerCase());
    const fits = sized.length ? sized : rows.filter((r) => !r.variant);
    // A model with several qualities may use any of them: say the highest price, not the lowest.
    return fits.length ? Math.max(...fits.map((r) => r.cost_usd)) : null;
  };
  const picture = each(/^output_image$/);
  return picture === null ? null : picture + refs * (each(/^input_(?:image|reference)$/) ?? 0);
}

const modelRates = new Map<string, Promise<PictureRate[]>>();

/** What one picture will cost with this model, or null when that can't be said beforehand. Free to ask. */
export async function quotePicture(
  pick: { provider: ProviderConfig; model: string }, shape: ImageSizeKind, want: PictureExtras, refs: number
): Promise<number | null> {
  if (!isOpenRouterHost(pick.provider.baseUrl)) return null;
  const url = `${pick.provider.baseUrl.replace(/\/$/, '')}/images/models/${pick.model}/endpoints`;
  let rates = modelRates.get(url);
  if (!rates) {
    rates = providerFetch(url, { method: 'GET' }).then(async (res) => {
      if (!res.ok) throw new AIError(`Could not read the picture prices (${res.status}).`, res.status);
      const pricing = (await res.json())?.endpoints?.[0]?.pricing;
      return Array.isArray(pricing) ? pricing as PictureRate[] : [];
    });
    modelRates.set(url, rates);
    rates.catch(() => modelRates.delete(url));
  }
  try {
    const extras = pictureExtrasFor(await imageModelOptions(pick.provider, pick.model), want, shape, pick.model);
    return pictureRate(await rates, refs, extras.size ? '2K' : extras.resolution);
  } catch {
    return null;
  }
}

/**
 * One OpenRouter picture request, in its documented shape. Reference photos go in
 * `input_references` and the shape in `aspect_ratio`; the OpenAI-style `image` and `images`
 * fields are not part of its picture API. Its `size` is a shorthand for the resolution, or exact
 * pixels where the maker takes them, so only `pictureExtrasFor` sets it. `plain` leaves out
 * everything optional.
 */
export function openRouterImageBody(opts: {
  model: string;
  prompt: string;
  refs?: SceneImageRef[];
  shape?: ImageSizeKind;
  /**
   * Everyone in frame is an adult: ask for each maker's own documented, less strict screening
   * (OpenAI's moderation "low", Black Forest Labs' safety_tolerance).
   */
  adults?: boolean;
  /** A lower safety_tolerance, when a FLUX model refused the highest. */
  tolerance?: number;
  /** From `pictureExtrasFor`. */
  extras?: Record<string, string>;
  plain?: boolean;
}): Record<string, unknown> {
  const refs = opts.refs ?? [];
  const optional: Record<string, unknown> = opts.plain ? {} : {
    ...(opts.shape ? { aspect_ratio: ASPECT_RATIO[opts.shape] } : {}),
    ...opts.extras,
    ...(opts.adults && /^openai\//i.test(opts.model)
      ? { provider: { options: { openai: { moderation: 'low' } } } }
      : {}),
    ...(opts.adults && isFluxModel(opts.model)
      ? { provider: { options: { 'black-forest-labs': { safety_tolerance: opts.tolerance ?? FLUX_MOST_TOLERANT } } } }
      : {})
  };
  return {
    model: opts.model,
    prompt: opts.prompt,
    ...(refs.length > 0
      ? { input_references: refs.map((r) => ({ type: 'image_url', image_url: { url: r.dataUrl } })) }
      : {}),
    ...optional
  };
}

/** Black Forest Labs' range is 0 (strictest) to 6; some FLUX edit models stop lower. */
const FLUX_MOST_TOLERANT = 6;
/** Their default, which every FLUX model takes. */
const FLUX_DEFAULT_TOLERANCE = 2;

export function isFluxModel(model: string): boolean {
  return /^black-forest-labs\/|flux/i.test(model);
}

/** OpenRouter serves every picture model at `/images` and nowhere else; other hosts use `/images/generations`. */
export function imageGenerationsUrls(baseUrl: string): string[] {
  const base = baseUrl.replace(/\/$/, '');
  return [isOpenRouterHost(baseUrl) ? `${base}/images` : `${base}/images/generations`];
}

/** Minimal body first. Extra fields (`quality`, `response_format`) are what get 400s. */
export function imageGenerationsBodies(opts: {
  model: string;
  prompt: string;
  refs?: SceneImageRef[];
  sizes?: string[];
}): Record<string, unknown>[] {
  const base: Record<string, unknown> = { model: opts.model, prompt: opts.prompt };
  const refs = opts.refs ?? [];
  if (refs.length > 0) {
    const urls = refs.map((r) => r.dataUrl);
    base.image = urls[0];
    base.images = urls;
  }
  const bodies: Record<string, unknown>[] = [{ ...base }];
  for (const size of opts.sizes ?? []) {
    if (!size) continue;
    bodies.push({ ...base, size });
  }
  return bodies;
}

/** Chat + `modalities: image` — Gemini/GPT image models, not Flux-style generators. */
export function imageModelUsesChatFallback(model: string): boolean {
  const m = model.toLowerCase();
  if (m.includes('gemini') && (m.includes('image') || m.includes('nano-banana'))) return true;
  if (m.includes('gpt-image') || (m.includes('gpt') && m.includes('image'))) return true;
  return false;
}

/**
 * Generate a scene backdrop. When matchCast is on, condition on uploaded portraits
 * via multimodal chat (or generations `images` if the gateway accepts them).
 */
export async function generateSceneImage(opts: {
  provider: ProviderConfig;
  model: string;
  world: World;
  location: Location;
  atmosphereNote?: string;
  matchCast?: boolean;
  refs?: SceneImageRef[];
  style?: PortraitStyle;
  signal?: AbortSignal;
}): Promise<SceneImageResult> {
  if (opts.provider.kind !== 'openai') {
    throw new AIError('Scene image generation needs an OpenAI-compatible provider (OpenRouter or Z.ai).');
  }
  const wantedRefs = opts.matchCast ? await prepareSceneImageRefs(opts.refs ?? []) : [];
  const canRef = wantedRefs.length > 0 && imageModelAcceptsRefs(opts.provider, opts.model);
  const refs = canRef ? wantedRefs : [];
  const prompt = sceneImagePrompt(opts.world, opts.location, opts.atmosphereNote, refs, opts.style);
  const url = await requestImage({
    provider: opts.provider,
    model: opts.model,
    prompt,
    refs,
    signal: opts.signal,
    shape: 'landscape'
  });
  const dataUrl = await urlToJpegDataUrl(url);
  let warning: string | undefined;
  if (opts.matchCast && wantedRefs.some((r) => r.kind === 'face') && !canRef) {
    warning =
      'This image model cannot take portrait references (Z.ai glm-image is text-only). ' +
      'Generated a place-only shot. Use an OpenRouter image model to match cast photos.';
  }
  return { dataUrl, warning };
}

/** Generate a place photo from the location sheet and return a JPEG data URL. */
export async function generateLocationPhoto(opts: {
  world: World;
  location: Location;
  style?: PortraitStyle;
  signal?: AbortSignal;
}): Promise<string> {
  const resolved = configuredImageModel(opts.world);
  if (!resolved) {
    throw new AIError('Set an image model in Settings before generating a place photo.');
  }
  if (resolved.provider.kind !== 'openai') {
    throw new AIError('Place photo generation needs an OpenAI-compatible provider (OpenRouter or Z.ai).');
  }
  const result = await generateSceneImage({
    provider: resolved.provider,
    model: resolved.model,
    world: opts.world,
    location: opts.location,
    style: opts.style,
    signal: opts.signal
  });
  return result.dataUrl;
}

/**
 * A picture of one character from their sheet, as a JPEG data URL.
 * Head and shoulders by default. A full figure or a typed scene keeps their
 * main photo's face when the model can take it, and their written look always.
 */
export async function generateCharacterPortrait(opts: {
  world: World;
  character: Character;
  style: PortraitStyle;
  framing?: PortraitFraming;
  /** A scene or pose to put them in. */
  scene?: string;
  /** The picture is only worth making with their own face (a mood face). */
  keepFace?: boolean;
  signal?: AbortSignal;
  /** Told, in words for the player, when the picture was made another way than they would expect. */
  onNote?: (note: string) => void;
}): Promise<string> {
  const framing = opts.framing ?? 'head';
  const scene = opts.scene?.trim() ?? '';
  if (scene) {
    // A scene is a one-person chapter picture: same face photo, same safety checks.
    const who = opts.character.name.trim();
    if (opts.keepFace && textLooksSexual(scene) && !drawnFaceFor(opts.character, opts.style)) {
      const err = new AIError(ADULT_PORTRAIT_ERROR);
      err.userFacing = true;
      throw err;
    }
    return generateChapterPicture({
      world: opts.world,
      characters: [opts.character],
      castIds: [opts.character.id],
      userPrompt: who && !scene.toLowerCase().includes(who.toLowerCase()) ? `${who}, ${scene}` : scene,
      style: opts.style,
      fullBody: framing === 'full',
      signal: opts.signal,
      onNote: opts.onNote
    });
  }
  const resolvedFirst = configuredImageModel(opts.world);
  const reading = subjectAgeReading(opts.character);
  // Explicit in the overall line or the role: every picture of them is, so only a drawn face goes.
  const plainlyExplicit = textLooksSexual([opts.character.appearance, opts.character.role].join('\n'));
  const face = framing !== 'full' ? undefined
    : plainlyExplicit ? drawnFaceFor(opts.character, opts.style) : faceRefFor(opts.character, opts.style);
  const useFace = !!face && !!resolvedFirst && imageModelAcceptsRefs(resolvedFirst.provider, resolvedFirst.model);
  // An uploaded photo may be of a real person: the card's adult parts are never sent beside one.
  const figure = !face || madeHere(opts.character, face);
  const built = buildCharacterPortraitPrompt({
    framing,
    faceRef: useFace,
    figure,
    name: opts.character.name,
    age: opts.character.age,
    appearance: opts.character.appearance,
    looks: opts.character.looks,
    pronouns: opts.character.pronouns,
    role: opts.character.role,
    contentNotes: opts.world.ai.contentNotes ?? '',
    style: opts.style
  });
  if (!built.ok) throw new AIError(built.error);

  // An explicitly described adult goes to the adult image route, the same as a chapter
  // picture would. Anyone under 18 never does.
  const venice = veniceAdultProvider();
  const explicit = !reading.minor && figure && textLooksSexual([allLooksText(opts.character), opts.character.role].join('\n'));
  // The adult route is photoreal. A comic portrait stays on the configured model unless there is none.
  const comicOnConfigured = opts.style === 'comic' && !!resolvedFirst && resolvedFirst.provider.kind === 'openai';
  if (venice && !comicOnConfigured && explicit) {
    if (framing === 'full' && face) {
      const kept = buildCharacterPortraitPrompt({
        framing, faceRef: true,
        name: opts.character.name, age: opts.character.age, appearance: opts.character.appearance,
        looks: opts.character.looks, pronouns: opts.character.pronouns,
        role: opts.character.role,
        contentNotes: opts.world.ai.contentNotes ?? '', style: opts.style
      });
      if (!kept.ok) throw new AIError(kept.error);
      const refs = await prepareSceneImageRefs([{ name: opts.character.name.trim() || 'them', dataUrl: face, kind: 'face' }]);
      const url = await requestVeniceFaceEdit({ provider: venice.provider, prompt: kept.prompt, refs, signal: opts.signal });
      return urlToJpegDataUrl(url, 1280, 0.8);
    }
    const request = veniceGenerateRequest({ baseUrl: venice.provider.baseUrl, prompt: built.prompt, tall: true });
    const res = await providerFetch(request.url, {
      method: 'POST',
      headers: imageHeaders(venice.provider),
      signal: opts.signal,
      body: JSON.stringify(request.body)
    });
    if (!res.ok) throw await imageHttpError(res, venice.provider);
    const url = await responseBytesToDataUrl(res);
    return framing === 'full'
      ? urlToJpegDataUrl(url, 1280, 0.8)
      : urlToJpegDataUrl(url, PORTRAIT_MAX_PX, PORTRAIT_JPEG_QUALITY);
  }

  const resolved = configuredImageModel(opts.world);
  if (!resolved) {
    throw new AIError('Set an image model in Settings before generating a portrait.');
  }
  if (resolved.provider.kind !== 'openai') {
    throw new AIError('Portrait generation needs an OpenAI-compatible provider (OpenRouter or Z.ai).');
  }
  const refs = useFace && face
    ? await prepareSceneImageRefs([{ name: opts.character.name.trim() || 'them', dataUrl: face, kind: 'face' }])
    : [];
  const { url } = await requestWithBackup({
    main: resolved,
    levels: [{ prompt: built.prompt, explicit, refs }],
    signal: opts.signal,
    adults: !reading.minor,
    shape: framing === 'full' ? 'tall' : 'portrait',
    onNote: opts.onNote
  });
  return framing === 'full'
    ? urlToJpegDataUrl(url, 1280, 0.8)
    : urlToJpegDataUrl(url, PORTRAIT_MAX_PX, PORTRAIT_JPEG_QUALITY);
}

export const ADULT_PORTRAIT_ERROR = 'Generate a portrait first. This picture keeps that face.';

export const UPLOADED_PHOTO_NOTE = 'Drawn from their written look: uploaded photos are not used for explicit pictures. A portrait generated here keeps its face.';

/**
 * True when the age line states an adult age (a number, a decade like
 * "thirties", or a plain word like "adult") and nothing in it reads as under 18.
 */
export function clearAdultAge(age: string): boolean {
  const reading = readAge(age);
  return reading.adult && !reading.minor;
}

export type AdultFaceEditPlan =
  | { action: 'current' }
  | { action: 'refuse'; error: string }
  | { action: 'edit' }
  | { action: 'generate' };

/**
 * Adult chapter pictures with a Venice key: edit existing portraits to keep
 * the faces, or write the picture from text when nobody has a portrait yet.
 * Anyone who reads as under 18 refuses a sexual prompt. Anything else stays
 * on the image model already configured.
 */
export function planAdultFaceEdit(opts: {
  userPrompt: string;
  subjects: { name?: string; age: string; appearance?: string; role?: string; looks?: Character['looks'] }[];
  faceCount: number;
  veniceConfigured: boolean;
  /** A comic picture stays on the configured model: the adult route only draws photos. */
  style?: PortraitStyle;
}): AdultFaceEditPlan {
  // Sexual when the prompt says so, or when the people in it are described that way.
  const asked = textLooksSexual(opts.userPrompt);
  const sexual = asked
    || opts.subjects.some((subject) => textLooksSexual([allLooksText(subject), subject.role ?? ''].join('\n')));
  if (!sexual || !opts.veniceConfigured) {
    return { action: 'current' };
  }
  const readings = opts.subjects.map((subject) => subjectAgeReading(subject));
  if (readings.some((r) => r.minor)) {
    // An ordinary picture of an adult with a child nearby is ordinary, however the adult's card
    // reads: it stays on the picture model, which gets nobody's adult details.
    const youngCard = opts.subjects.some((s, i) => readings[i].minor
      && textLooksSexual([allLooksText(s), s.role ?? ''].join('\n')));
    if (!asked && !youngCard) return { action: 'current' };
    return { action: 'refuse', error: minorRefusalMessage(opts.subjects) };
  }
  if (opts.style === 'comic') return { action: 'current' };
  if (opts.subjects.length === 0) return { action: 'current' };
  return opts.faceCount < 1 ? { action: 'generate' } : { action: 'edit' };
}

/** Venice text-to-image body. Explicit size, unblurred, raw JPEG back. */
export function veniceGenerateRequest(opts: {
  baseUrl: string;
  prompt: string;
  tall: boolean;
}): { url: string; body: Record<string, unknown> } {
  const base = opts.baseUrl.replace(/\/$/, '');
  return {
    url: `${base}/image/generate`,
    body: {
      model: VENICE_ADULT_GENERATE_MODEL,
      prompt: opts.prompt.slice(0, 7500),
      width: opts.tall ? 832 : 1024,
      height: opts.tall ? 1216 : 1024,
      format: 'jpeg',
      return_binary: true,
      safe_mode: false
    }
  };
}

export function stripImageDataUrl(src: string): string {
  const comma = src.indexOf(',');
  if (src.startsWith('data:') && comma >= 0) return src.slice(comma + 1);
  return src;
}

/** Venice edit body. One portrait uses /image/edit. More than one uses /image/multi-edit. */
export function veniceFaceEditRequest(opts: {
  baseUrl: string;
  prompt: string;
  images: string[];
}): { url: string; body: Record<string, unknown> } {
  const base = opts.baseUrl.replace(/\/$/, '');
  const raw = opts.images.map(stripImageDataUrl);
  if (raw.length <= 1) {
    return {
      url: `${base}/image/edit`,
      body: {
        model: VENICE_ADULT_EDIT_MODEL,
        prompt: opts.prompt,
        image: raw[0],
        safe_mode: false
      }
    };
  }
  return {
    url: `${base}/image/multi-edit`,
    body: {
      modelId: VENICE_ADULT_EDIT_MODEL,
      prompt: opts.prompt,
      images: raw,
      safe_mode: false
    }
  };
}

function veniceAdultProvider(): { provider: ProviderConfig; model: string } | null {
  const resolved = configuredMatureImageModel();
  if (!resolved || !isVeniceProvider(resolved.provider)) return null;
  return resolved;
}

function isVeniceProvider(provider: ProviderConfig): boolean {
  try {
    return new URL(provider.baseUrl).hostname.toLowerCase() === 'api.venice.ai';
  } catch {
    return false;
  }
}

/** A picture for the chapter. Uses main photos when the image model can take them. */
export async function generateChapterPicture(opts: {
  world: World;
  characters: Character[];
  castIds: string[];
  /** Walk-on people in this chapter. */
  guests?: EpisodeGuest[];
  userPrompt: string;
  style: PortraitStyle;
  /** Ask for the whole figure even when the prompt does not say so. */
  fullBody?: boolean;
  /** Where the chapter is. Its photo keeps the setting consistent. */
  place?: Location | null;
  /** The picture's shape, when it is not the usual square (or tall for a whole figure). */
  shape?: ImageSizeKind;
  signal?: AbortSignal;
  /** Told, in words for the player, when the picture was made another way than they would expect. */
  onNote?: (note: string) => void;
  /**
   * Plainly tamer versions of the picture, in order, for when every model declines the one asked
   * for. Adults only: with anyone under 18 in frame none is tried.
   */
  tamer?: string[];
  /** Which version was made: -1 for the one asked for, else its index in `tamer`. */
  onMade?: (tamer: number) => void;
}): Promise<string> {
  const fullBody = !!opts.fullBody || wantsFullBody(opts.userPrompt);
  const subjects = chapterPictureSubjects({
    characters: opts.characters,
    castIds: opts.castIds,
    prompt: opts.userPrompt
  });
  const faces = chapterPictureFaces({
    characters: opts.characters,
    castIds: opts.castIds,
    prompt: opts.userPrompt,
    style: opts.style
  });
  const venice = veniceAdultProvider();
  const adult = planAdultFaceEdit({
    userPrompt: opts.userPrompt,
    subjects,
    faceCount: faces.length,
    veniceConfigured: !!venice,
    style: opts.style
  });
  if (adult.action === 'refuse') throw new AIError(adult.error);
  if (textLooksSexual(opts.userPrompt) && subjects.some((c) => faceRefFor(c) && !drawnFaceFor(c))) {
    opts.onNote?.(UPLOADED_PHOTO_NOTE);
  }
  if (adult.action === 'generate' && venice) {
    const plan = prepareChapterPicture({
      characters: opts.characters,
      castIds: opts.castIds,
      guests: opts.guests,
      userPrompt: opts.userPrompt,
      style: opts.style,
      contentNotes: opts.world.ai.contentNotes ?? '',
      provider: venice.provider,
      model: VENICE_ADULT_GENERATE_MODEL,
      fullBody
    });
    if (!plan.ok) throw new AIError(plan.error);
    const request = veniceGenerateRequest({ baseUrl: venice.provider.baseUrl, prompt: plan.prompt, tall: fullBody || opts.shape === 'portrait' || opts.shape === 'story' });
    const res = await providerFetch(request.url, {
      method: 'POST',
      headers: imageHeaders(venice.provider),
      signal: opts.signal,
      body: JSON.stringify(request.body)
    });
    if (!res.ok) throw await imageHttpError(res, venice.provider);
    return urlToJpegDataUrl(await responseBytesToDataUrl(res), 1280, 0.8);
  }
  if (adult.action === 'edit' && venice) {
    const plan = prepareChapterPicture({
      characters: opts.characters,
      castIds: opts.castIds,
      guests: opts.guests,
      userPrompt: opts.userPrompt,
      style: opts.style,
      contentNotes: opts.world.ai.contentNotes ?? '',
      provider: venice.provider,
      model: VENICE_ADULT_EDIT_MODEL,
      fullBody
    });
    if (!plan.ok) throw new AIError(plan.error);
    const refs = await prepareSceneImageRefs(plan.refs);
    const url = await requestVeniceFaceEdit({
      provider: venice.provider,
      prompt: plan.prompt,
      refs,
      signal: opts.signal
    });
    return urlToJpegDataUrl(url, 1280, 0.8);
  }

  const resolved = configuredImageModel(opts.world);
  const plan = prepareChapterPicture({
    characters: opts.characters,
    castIds: opts.castIds,
    guests: opts.guests,
    userPrompt: opts.userPrompt,
    style: opts.style,
    contentNotes: opts.world.ai.contentNotes ?? '',
    provider: resolved?.provider ?? null,
    model: resolved?.model ?? null,
    fullBody,
    place: opts.place
  });
  if (!plan.ok) throw new AIError(plan.error);
  if (!resolved) throw new AIError('Set an image model in Settings before making a picture.');
  if (resolved.provider.kind !== 'openai') {
    throw new AIError('Pictures need an OpenAI-compatible provider (OpenRouter or Z.ai).');
  }
  const levels: PictureLevel[] = [{ prompt: plan.prompt, explicit: plan.explicit, refs: await prepareSceneImageRefs(plan.refs) }];
  for (const userPrompt of plan.adults ? opts.tamer ?? [] : []) {
    const tamer = prepareChapterPicture({
      characters: opts.characters,
      castIds: opts.castIds,
      guests: opts.guests,
      userPrompt,
      style: opts.style,
      contentNotes: opts.world.ai.contentNotes ?? '',
      provider: resolved.provider,
      model: resolved.model,
      fullBody,
      place: opts.place
    });
    if (tamer.ok && tamer.adults) {
      levels.push({ prompt: tamer.prompt, explicit: tamer.explicit, refs: await prepareSceneImageRefs(tamer.refs) });
    }
  }
  const made = await requestWithBackup({
    main: resolved,
    levels,
    signal: opts.signal,
    adults: plan.adults,
    // A phone photo stays a phone screen, whole figure or not.
    shape: opts.shape === 'story' ? 'story' : fullBody ? 'tall' : opts.shape ?? 'square',
    onNote: opts.onNote
  });
  opts.onMade?.(made.level - 1);
  return urlToJpegDataUrl(made.url, 1280, 0.8);
}

async function requestVeniceFaceEdit(opts: {
  provider: ProviderConfig;
  prompt: string;
  refs: SceneImageRef[];
  signal?: AbortSignal;
}): Promise<string> {
  const request = veniceFaceEditRequest({
    baseUrl: opts.provider.baseUrl,
    prompt: opts.prompt,
    images: opts.refs.map((ref) => ref.dataUrl)
  });
  const res = await providerFetch(request.url, {
    method: 'POST',
    headers: imageHeaders(opts.provider),
    signal: opts.signal,
    body: JSON.stringify(request.body)
  });
  if (!res.ok) throw await imageHttpError(res, opts.provider);
  return responseBytesToDataUrl(res);
}

async function responseBytesToDataUrl(res: Response): Promise<string> {
  const blob = await res.blob();
  const type = blob.type || '';
  if (!blob.size || type.includes('json') || type.startsWith('text/')) {
    throw new AIError('The model did not return an image.');
  }
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new AIError('Could not read the generated image.'));
    reader.readAsDataURL(blob);
  });
}

async function imageHttpError(res: Response, provider?: ProviderConfig): Promise<AIError> {
  let detail = '';
  let code = '';
  try {
    const body = await res.json();
    const error = body?.error;
    detail = (typeof error === 'string' ? error : error?.message) ?? body?.message ?? '';
    code = [error?.code, error?.type, error?.metadata ? JSON.stringify(error.metadata) : '']
      .filter((v) => v !== undefined && v !== null && v !== '').join(' ');
  } catch { /* ignore */ }
  const err = new AIError(
    String(detail || '') || `Image request failed (${res.status}).`,
    res.status,
    provider ? providerTagFor(provider) : undefined
  );
  if (code) err.code = code;
  return err;
}

/** A failure that ends the whole attempt: the key, the balance, or the rate limit. */
function endsPictureAttempt(e: unknown): boolean {
  return e instanceof AIError && (e.status === 401 || e.status === 402 || e.status === 429);
}

const DECLINED = new RegExp([
  'moderation', 'content[ _-]?(policy|filter|violation)', 'safety (system|filter|policy|setting)', 'image_safety',
  'sensitive[ _-]?content', 'inappropriate', 'nsfw', 'flagged', 'prohibited[ _]?content',
  '(violat\\w*|against) .{0,40}(polic|guideline|terms)', 'blocked by .{0,30}(filter|policy|safety)'
].join('|'), 'i');

/** The picture model looked at the request and said no, as opposed to failing or being misconfigured. */
export function isPictureDeclined(e: unknown): boolean {
  if (!(e instanceof AIError) || endsPictureAttempt(e) || e.status === 404) return false;
  return DECLINED.test(`${e.message} ${e.code ?? ''}`);
}

/** What each kind of model makes, and where the player picks one. */
const MAKES = { image: ['make this picture', 'this picture', 'in Settings'], video: ['make this clip', 'this clip', 'in Settings'], voice: ['say this line', 'this line', 'under Voices and sound'] } as const;

/** The failure in words the player can act on, naming the model and what it answered. */
export function pictureFailure(e: AIError, model: string, what: keyof typeof MAKES = 'image'): AIError {
  if (e.userFacing || endsPictureAttempt(e)) return e;
  const said = e.message.trim().replace(/[.\s]+$/, '');
  const [make, it, where] = MAKES[what];
  const out = new AIError(
    isPictureDeclined(e)
      ? `${model} declined ${it} (${said}). Another ${what} model may accept it: pick one ${where}.`
      : e.status === 404
        ? `${model} is not available to this key (${said}). Check the privacy settings on your OpenRouter account, or pick another ${what} model ${where}.`
        : `${model} could not ${make}${e.status ? ` (${e.status})` : ''}: ${said}.`,
    e.status
  );
  out.providerLabel = e.providerLabel;
  out.hostedProvider = e.hostedProvider;
  out.code = e.code;
  out.userFacing = true;
  return out;
}

function isAbortError(e: unknown): boolean {
  return e instanceof Error && e.name === 'AbortError';
}

export const IMAGE_TIMEOUT_MESSAGE = 'The picture service didn’t answer in time. Try again, or pick a different image model in Settings.';

export interface PictureModel {
  provider: ProviderConfig;
  model: string;
}

/** One version of the picture: the one asked for first, then plainly tamer ones. */
export interface PictureLevel {
  prompt: string;
  /** Sexual: models whose makers rule those out are not asked. */
  explicit: boolean;
  refs: SceneImageRef[];
}

/** Most picture requests for one picture, every model and version together. */
export const PICTURE_TRIES_MAX = 8;

/**
 * The models a picture may go to, in order: the chosen one, the backup, then the third one.
 * A picture with someone under 18 in it only ever goes to the chosen model.
 */
export function pictureChain(main: PictureModel, adults: boolean): PictureModel[] {
  if (!adults) return [main];
  const out: PictureModel[] = [main];
  for (const m of [configuredBackupImageModel(main), configuredExtraImageModel()]) {
    if (m && !out.some((o) => o.provider.id === m.provider.id && o.model === m.model)) out.push(m);
  }
  return out;
}

/**
 * The first version any model will make. Each version goes to every model before a tamer one is
 * asked for. A declined request only moves on. A failure on the first model (a timeout, the
 * balance, a server error) ends it there, as it would without a chain; another model that fails
 * rather than declines is left out after that. An explicit version skips models that never make
 * one, while another can.
 */
export async function requestDownTheLadder(opts: {
  chain: PictureModel[];
  levels: PictureLevel[];
  request: (model: PictureModel, level: PictureLevel) => Promise<string>;
  max?: number;
}): Promise<{ url: string; level: number; model: PictureModel }> {
  const max = opts.max ?? PICTURE_TRIES_MAX;
  const open = opts.chain.filter((m) => !declinesMaturePictures(m.model));
  const broken = new Set<PictureModel>();
  let tries = 0;
  let failure: unknown = null;
  let declined: unknown = null;
  for (const [i, level] of opts.levels.entries()) {
    for (const model of opts.chain) {
      if (broken.has(model)) continue;
      if (level.explicit && declinesMaturePictures(model.model) && open.some((m) => !broken.has(m))) continue;
      if (level.refs.length > 0 && !imageModelAcceptsRefs(model.provider, model.model)) continue;
      if (tries >= max) throw declined ?? failure ?? new AIError('No picture model made this one.');
      tries++;
      try {
        return { url: await opts.request(model, level), level: i, model };
      } catch (e) {
        if (isAbortError(e) || (e instanceof AIError && (e.status === 401 || e.status === 402))) throw e;
        if (isPictureDeclined(e)) {
          declined = e;
        } else if (model === opts.chain[0]) {
          throw e;
        } else {
          broken.add(model);
          failure ??= e;
        }
      }
    }
  }
  throw declined ?? failure ?? new AIError('No picture model made this one.');
}

/**
 * A picture from the chosen model, or the backup or third one when it declines; then, for
 * adults only, the tamer versions in `levels`, each on every model. Says so only when another
 * model made the picture as asked.
 */
async function requestWithBackup(opts: {
  main: PictureModel;
  levels: PictureLevel[];
  signal?: AbortSignal;
  shape?: ImageSizeKind;
  adults: boolean;
  extras?: PictureExtras;
  /** What each answered request cost, in US dollars, when the provider says. */
  onCost?: (usd: number) => void;
  onNote?: (note: string) => void;
}): Promise<{ url: string; level: number; model: PictureModel }> {
  const { main, levels, onNote, adults, ...request } = opts;
  const made = await requestDownTheLadder({
    chain: pictureChain(main, adults),
    levels: adults ? levels : levels.slice(0, 1),
    request: (model, level) => requestImage({ ...request, ...model, adults, prompt: level.prompt, refs: level.refs })
  });
  if (made.level === 0 && made.model !== main) onNote?.(`Your picture model does not take this one, so ${made.model.model} made it.`);
  return made;
}

async function requestImage(opts: {
  provider: ProviderConfig;
  model: string;
  prompt: string;
  refs: SceneImageRef[];
  signal?: AbortSignal;
  shape?: ImageSizeKind;
  /** Everyone in frame is an adult. */
  adults?: boolean;
  extras?: PictureExtras;
  onCost?: (usd: number) => void;
}): Promise<string> {
  try {
    return isOpenRouterHost(opts.provider.baseUrl)
      ? await requestOpenRouterImage(opts)
      : await requestCompatibleImage(opts);
  } catch (e) {
    if (isAbortError(e)) throw e;
    if (isProviderTimeout(e)) throw new AIError(IMAGE_TIMEOUT_MESSAGE);
    throw e instanceof AIError ? pictureFailure(e, opts.model) : e;
  }
}

/** A 400 about a field the model does not take, which a plainer request can fix. */
function wantsPlainerRequest(e: AIError): boolean {
  return e.status === 400 && !isPictureDeclined(e)
    && /param|aspect|ratio|size|support|provider\.options|passthrough|unrecognized|unknown field|tolerance/i.test(e.message);
}

/**
 * OpenRouter pictures: one address, one request. Trying other addresses with the same prompt
 * ended on one that does not serve picture models, and its 404 hid the real reason.
 */
async function requestOpenRouterImage(opts: {
  provider: ProviderConfig;
  model: string;
  prompt: string;
  refs: SceneImageRef[];
  signal?: AbortSignal;
  shape?: ImageSizeKind;
  adults?: boolean;
  extras?: PictureExtras;
  onCost?: (usd: number) => void;
}): Promise<string> {
  const can = opts.extras ? await imageModelOptions(opts.provider, opts.model) : null;
  const extras = opts.extras ? pictureExtrasFor(can, opts.extras, opts.shape, opts.model) : undefined;
  const send = async (plain: boolean, tolerance?: number, fields = extras): Promise<string> => {
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const res = await providerFetch(imageGenerationsUrls(opts.provider.baseUrl)[0], {
      method: 'POST',
      headers: imageHeaders(opts.provider),
      signal: opts.signal,
      body: JSON.stringify(openRouterImageBody({ ...opts, extras: fields, plain, tolerance }))
    });
    if (!res.ok) throw await imageHttpError(res, opts.provider);
    const picture = await readImagePayload(res, opts.onCost);
    if (!picture) throw new AIError('it answered without an image');
    return picture;
  };
  try {
    return await send(false);
  } catch (e) {
    if (!(e instanceof AIError) || !wantsPlainerRequest(e)) throw e;
    // Exact pixels go first: the shape and a see-through background matter more.
    if (extras?.size && opts.extras) {
      try {
        return await send(false, undefined, pictureExtrasFor(can, opts.extras, opts.shape));
      } catch (again) {
        if (!(again instanceof AIError) || !wantsPlainerRequest(again)) throw again;
      }
    }
    // A model that stops below the highest strictness setting gets the default one before none.
    if (opts.adults && isFluxModel(opts.model) && /tolerance/i.test(e.message)) {
      try {
        return await send(false, FLUX_DEFAULT_TOLERANCE);
      } catch (again) {
        if (!(again instanceof AIError) || !wantsPlainerRequest(again)) throw again;
      }
    }
    return send(true);
  }
}

async function requestCompatibleImage(opts: {
  provider: ProviderConfig;
  model: string;
  prompt: string;
  refs: SceneImageRef[];
  signal?: AbortSignal;
  shape?: ImageSizeKind;
}): Promise<string> {
  const headers = imageHeaders(opts.provider);
  const urls = imageGenerationsUrls(opts.provider.baseUrl);
  const bodies = imageGenerationsBodies({
    model: opts.model,
    prompt: opts.prompt,
    refs: opts.refs,
    sizes: imageSizeCandidates(opts.shape ?? 'square')
  });

  let lastError: AIError | null = null;
  for (const imagesUrl of urls) {
    for (const body of bodies) {
      if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      try {
        const res = await providerFetch(imagesUrl, {
          method: 'POST',
          headers,
          signal: opts.signal,
          body: JSON.stringify(body)
        });
        if (res.ok) {
          const parsed = await readImagePayload(res);
          if (parsed) return parsed;
          lastError = new AIError('The model did not return an image. Pick an image-capable model or upload one.');
          continue;
        }
        lastError = await imageHttpError(res, opts.provider);
        // The same prompt in another shape gets the same answer.
        if (endsPictureAttempt(lastError) || isPictureDeclined(lastError)) throw lastError;
      } catch (e) {
        if (endsPictureAttempt(e) || isPictureDeclined(e) || isAbortError(e)) throw e;
        // No answer in minutes is not a wrong request shape: the next variant would wait
        // just as long, and the provider may still be making (and billing) the first.
        if (isProviderTimeout(e)) throw e;
        lastError = e instanceof AIError
          ? e
          : new AIError(e instanceof Error ? e.message : 'Image request failed.');
      }
    }
  }

  if (imageModelUsesChatFallback(opts.model)) {
    try {
      return await requestImageViaChat(opts);
    } catch (e) {
      if (isAbortError(e) || isProviderTimeout(e) || endsPictureAttempt(e)) throw e;
      // The first answer is the picture address's own; the chat one only says it is not there.
      lastError ??= e instanceof AIError
        ? e
        : new AIError(e instanceof Error ? e.message : 'Image request failed.');
    }
  }

  if (lastError) throw lastError;
  throw new AIError('The model did not return an image. Pick an image-capable model or upload one.');
}

async function requestImageViaChat(opts: {
  provider: ProviderConfig;
  model: string;
  prompt: string;
  refs: SceneImageRef[];
  signal?: AbortSignal;
}): Promise<string> {
  const headers = imageHeaders(opts.provider);
  const chatUrl = `${opts.provider.baseUrl.replace(/\/$/, '')}/chat/completions`;
  const userContent: Array<Record<string, unknown>> = [];
  for (const ref of opts.refs) {
    userContent.push({ type: 'image_url', image_url: { url: ref.dataUrl } });
  }
  userContent.push({ type: 'text', text: opts.prompt });

  const res = await providerFetch(chatUrl, {
    method: 'POST',
    headers,
    signal: opts.signal,
    body: JSON.stringify({
      model: opts.model,
      messages: [
        { role: 'system', content: 'You generate a single image. Return only the image.' },
        { role: 'user', content: userContent }
      ],
      modalities: ['image', 'text'],
      max_tokens: 4096
    })
  });
  if (!res.ok) {
    if (res.status === 401 || res.status === 402 || res.status === 429) {
      throw await imageHttpError(res, opts.provider);
    }
    let detail = '';
    try {
      const body = await res.json();
      detail = body?.error?.message ?? body?.message ?? '';
    } catch { /* ignore */ }
    throw new AIError(
      detail
        ? `Image generation failed (${res.status}). ${detail}`
        : `Image generation failed (${res.status}). Pick an image-capable model in Settings, or upload a photo instead.`,
      res.status,
      providerTagFor(opts.provider)
    );
  }
  const data = await res.json();
  const message = data?.choices?.[0]?.message;
  const images = message?.images as Array<{ image_url?: { url?: string } }> | undefined;
  const fromImages = images?.[0]?.image_url?.url;
  if (fromImages) return fromImages;
  const content = message?.content;
  if (typeof content === 'string') {
    const m = content.match(/data:image\/[a-zA-Z]+;base64,[A-Za-z0-9+/=]+/);
    if (m) return m[0];
    const urlMatch = content.match(/https?:\/\/\S+\.(?:png|jpg|jpeg|webp)/i);
    if (urlMatch) return urlMatch[0];
  }
  if (Array.isArray(content)) {
    for (const part of content) {
      if (part?.type === 'image_url' && part?.image_url?.url) return part.image_url.url as string;
      if (part?.image_url?.url) return part.image_url.url as string;
    }
  }
  throw new AIError('The model did not return an image. Pick an image-capable model or upload one.');
}

function imageHeaders(provider: ProviderConfig): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
  if (isOpenRouterHost(provider.baseUrl)) {
    headers['HTTP-Referer'] = 'https://smallworlds.local';
    headers['X-Title'] = 'Small Worlds AI';
  }
  if (isZaiProvider(provider)) {
    headers['Accept-Language'] = 'en-US,en';
  }
  return headers;
}

async function readImagePayload(res: Response, onCost?: (usd: number) => void): Promise<string | null> {
  const data = await res.json();
  const cost = data?.usage?.cost;
  if (typeof cost === 'number') onCost?.(cost);
  const item = data?.data?.[0] as { b64_json?: string; url?: string; media_type?: string } | undefined;
  const b64 = item?.b64_json;
  const url = item?.url;
  const media = item?.media_type?.startsWith('image/') ? item.media_type : 'image/png';
  if (b64) return `data:${media};base64,${b64}`;
  if (url) return url;
  return null;
}

/**
 * The app's content policy only lets <img> load data: and blob: images. A
 * provider that answers with an https URL is downloaded first (fetch is
 * allowed), then drawn from a blob.
 */
const IMAGE_DOWNLOAD_TIMEOUT_MS = 60_000;

async function localImageSource(src: string): Promise<{ url: string; release: () => void }> {
  if (!/^https?:/i.test(src)) return { url: src, release: () => {} };
  // A stalled download would leave Stop spinning with nothing to stop.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), IMAGE_DOWNLOAD_TIMEOUT_MS);
  let blob: Blob;
  try {
    const res = await fetch(src, { signal: ctrl.signal });
    if (!res.ok) throw new AIError(`Could not download the generated image (${res.status}).`);
    blob = await res.blob();
  } catch (e) {
    if (e instanceof AIError) throw e;
    throw new AIError(ctrl.signal.aborted
      ? 'The generated image took too long to download. Try again.'
      : 'Could not download the generated image. Check your connection and try again.');
  } finally {
    clearTimeout(timer);
  }
  const url = URL.createObjectURL(blob);
  return { url, release: () => URL.revokeObjectURL(url) };
}

/** A portrait sized for a video model's first frame. */
export function downscaleForVideo(src: string): Promise<string> {
  return urlToJpegDataUrl(src, 1024, 0.9);
}

async function urlToJpegDataUrl(src: string, maxDim = 1920, quality = 0.85): Promise<string> {
  if (src.startsWith('data:image/jpeg') && maxDim >= 1920) return src;
  const local = await localImageSource(src);
  let img: HTMLImageElement;
  try {
    img = await loadImage(local.url);
  } finally {
    local.release();
  }
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new AIError('Image processing is not available in this browser.');
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', quality);
}

async function downscaleRef(src: string, maxPx: number): Promise<string> {
  const img = await loadImage(src);
  const scale = Math.min(1, maxPx / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return src;
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.82);
}

export async function prepareSceneImageRefs(refs: SceneImageRef[], maxPx = REF_MAX_PX): Promise<SceneImageRef[]> {
  const out: SceneImageRef[] = [];
  for (const ref of refs) {
    try {
      out.push({ ...ref, dataUrl: await downscaleRef(ref.dataUrl, maxPx) });
    } catch {
      out.push(ref);
    }
  }
  return out;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new AIError('Could not load the generated image.'));
    img.src = src;
  });
}

// ---------- pictures for Play (sceneArt.ts) ----------

export interface ScenePicture {
  /** As it came back: at full size, with any see-through parts kept. */
  image: HTMLImageElement;
  model: string;
  provider: ProviderConfig;
  /** US dollars, when the provider says. */
  cost: number;
}

/** A picture's pixels, whatever kind of address it came back as. */
async function openPicture(url: string): Promise<HTMLImageElement> {
  const local = await localImageSource(url);
  try {
    return await loadImage(local.url);
  } finally {
    local.release();
  }
}

/** One picture for a Play scene, from the player's picture model or its backup. */
export async function requestScenePicture(opts: {
  world: World;
  prompt: string;
  /** Sent at up to `refPx` on the long side: a second look at a place needs its detail. */
  refs?: SceneImageRef[];
  refPx?: number;
  shape: ImageSizeKind;
  extras: PictureExtras;
  /** Everyone in it is an adult. With anyone younger only the chosen model is asked. */
  adults: boolean;
  signal?: AbortSignal;
  onNote?: (note: string) => void;
}): Promise<ScenePicture> {
  const main = configuredImageModel(opts.world);
  if (!main) throw new AIError('Set an image model in Settings before making a picture.');
  if (main.provider.kind !== 'openai') {
    throw new AIError('Pictures need an OpenAI-compatible provider (OpenRouter or Z.ai).');
  }
  const refs = opts.refs?.length && imageModelAcceptsRefs(main.provider, main.model)
    ? await prepareSceneImageRefs(opts.refs, opts.refPx ?? 1024)
    : [];
  let cost = 0;
  const made = await requestWithBackup({
    main,
    levels: [{ prompt: opts.prompt, explicit: false, refs }],
    shape: opts.shape,
    extras: opts.extras,
    adults: opts.adults,
    signal: opts.signal,
    onNote: opts.onNote,
    onCost: (usd) => { cost += usd; }
  });
  return { image: await openPicture(made.url), model: made.model.model, provider: made.model.provider, cost };
}

/** Takes the background out of a finished picture. One cent on OpenRouter. */
const BACKGROUND_REMOVER = 'recraft/remove-background';

/** The same picture with nothing behind the subject, or null when this provider can't do it. */
export async function removeBackground(opts: {
  provider: ProviderConfig;
  image: HTMLImageElement;
  signal?: AbortSignal;
}): Promise<ScenePicture | null> {
  if (!isOpenRouterHost(opts.provider.baseUrl)) return null;
  const canvas = document.createElement('canvas');
  canvas.width = opts.image.naturalWidth;
  canvas.height = opts.image.naturalHeight;
  canvas.getContext('2d')?.drawImage(opts.image, 0, 0);
  const res = await providerFetch(imageGenerationsUrls(opts.provider.baseUrl)[0], {
    method: 'POST',
    headers: imageHeaders(opts.provider),
    signal: opts.signal,
    body: JSON.stringify({
      model: BACKGROUND_REMOVER,
      input_references: [{ type: 'image_url', image_url: { url: canvas.toDataURL('image/jpeg', 0.94) } }]
    })
  });
  if (!res.ok) throw pictureFailure(await imageHttpError(res, opts.provider), BACKGROUND_REMOVER);
  let cost = 0;
  const url = await readImagePayload(res, (usd) => { cost = usd; });
  if (!url) return null;
  return { image: await openPicture(url), model: BACKGROUND_REMOVER, provider: opts.provider, cost };
}

/** What a passage shows, as the start of a picture prompt, when no model can draft one. */
export function passagePictureFallback(passage: string, names: string[]): string {
  const visual = passage
    .replace(/["“”][^"“”]*["”]/g, ' ') // dialogue is heard, not seen
    .replace(/[*_]/g, '')
    .replace(/^\s*[\w .'-]{1,40}:\s*/gm, '') // "Ada:" speaker labels
    .replace(/\s+/g, ' ')
    .trim();
  const clipped = visual.length > 320 ? `${visual.slice(0, 320).replace(/\s+\S*$/, '')}…` : visual;
  const lower = passage.toLowerCase();
  const inFrame = names.filter((n) => n.trim() && lower.includes(n.trim().split(/\s+/)[0].toLowerCase()));
  return [inFrame.join(' and '), clipped].filter(Boolean).join(': ');
}

/**
 * Turn one passage of the story into a picture prompt the player can edit before sending.
 * Names the people in frame exactly, because the picture keeps a named person's face.
 * Visual only, and no art style: the style picker decides that.
 */
export async function draftPassagePicture(opts: {
  world: World;
  passage: string;
  /** Everyone who could be in frame, the player included. */
  names: string[];
  place?: string;
  signal?: AbortSignal;
}): Promise<string> {
  const names = opts.names.map((n) => n.trim()).filter(Boolean);
  const passage = opts.passage.trim();
  if (!passage) return '';
  try {
    const result = await utilityCall<{ prompt?: string }>({
      world: opts.world,
      system:
        'You turn one passage of a story into the description of a single still picture. ' +
        'Reply with only a JSON object: {"prompt": "<one or two sentences, under 60 words>"}. ' +
        'Name each person in frame by their exact name from the list. Say where they are, what they are doing, ' +
        'their expressions, and the light. Visual only: no dialogue, thoughts, sounds, or smells. ' +
        'Do not name an art style; that is chosen elsewhere.',
      user:
        `World: ${opts.world.title}. ${opts.world.line}\n` +
        (opts.place ? `Place: ${opts.place}\n` : '') +
        (names.length ? `People who may be in frame: ${names.join(', ')}\n` : '') +
        `\nPassage:\n${passage.slice(0, 2400)}`,
      maxTokens: 300,
      signal: opts.signal,
      timeoutMs: 20_000
    });
    const drafted = typeof result?.prompt === 'string' ? result.prompt.trim() : '';
    if (drafted) return drafted;
  } catch (e) {
    if (isAbortError(e)) throw e;
    // Fall through: the passage itself still says what the picture is of.
  }
  return passagePictureFallback(passage, names);
}
