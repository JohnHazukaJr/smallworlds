/**
 * Living avatars: a short looping clip made from a character's portrait.
 *
 * Two routes, both asynchronous (submit, poll, download):
 * - OpenRouter `POST /videos`, with the portrait pinned as the first frame and, where the
 *   model takes it, the last frame too, so the clip ends where it began.
 * - Venice `POST /video/queue`, image-to-video from the portrait. Adults go here
 *   for adult characters, on Venice's adult-capable model.
 *
 * The player fades back to the portrait still at the end of every pass, so a clip loops
 * without a seam on either route.
 */
import { adultPicturesAllowed, characterLookLine } from './portrait';
import { AIError } from './client';
import { isHostedProvider, isOpenRouterHost } from './providers';
import { useSettings } from '../store/settings';
import type { Character, ModelRef, ProviderConfig } from '../types';

export type VideoRoute = 'openrouter' | 'venice';

/**
 * Suggested OpenRouter video models for living avatars (2026-12, from OpenRouter's
 * /videos/models catalog and the image-to-video arenas). Every one takes the portrait
 * as both first and last frame, so the clip ends where it began. Ranked for this job:
 * keeping the face, an upright frame, then price for a ~4s clip at 480p.
 */
export const OPENROUTER_VIDEO_CHOICES: Array<{ id: string; note: string }> = [
  { id: 'bytedance/seedance-2.5', note: 'best at keeping the face' },
  { id: 'minimax/hailuo-3-max', note: 'near the top of the arena, about $0.25 a clip' },
  { id: 'alibaba/wan-3.0', note: 'strong and cheap, about $0.20 a clip' },
  { id: 'x-ai/grok-imagine-video-1.5', note: 'natural motion, about $0.32 a clip' },
  { id: 'bytedance/seedance-2.0-mini', note: 'budget' },
  { id: 'google/veo-3.1-lite', note: 'cheapest, about $0.12 a clip; 9:16 only' }
];
export const OPENROUTER_VIDEO_MODELS = OPENROUTER_VIDEO_CHOICES.map((c) => c.id);
export const VENICE_VIDEO_MODEL = 'wan-2.5-preview-image-to-video';
/** Venice's adult-capable image-to-video model. Used only for adults. */
export const VENICE_ADULT_VIDEO_MODEL = 'wan-2-7-enhanced-image-to-video';

const POLL_MS = 5_000;
const GIVE_UP_MS = 12 * 60_000;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function videoRouteFor(provider: ProviderConfig): VideoRoute | null {
  if (isHostedProvider(provider)) return null;
  if (isOpenRouterHost(provider.baseUrl)) return 'openrouter';
  if (hostOf(provider.baseUrl) === 'api.venice.ai') return 'venice';
  return null;
}

export interface LivingAvatarModel {
  provider: ProviderConfig;
  model: string;
  route: VideoRoute;
}

/**
 * Which model makes this character's clip. An adult goes to Venice's
 * adult-capable model when a Venice key is set, since the other video models refuse
 * adult portraits. Everyone else uses the picked video model, or a sensible default
 * from whichever key is set.
 */
export function livingAvatarModel(
  character: Pick<Character, 'age' | 'appearance' | 'role' | 'looks'>,
  settings: { providers: ProviderConfig[]; videoModel?: ModelRef | null } = useSettings.getState()
): LivingAvatarModel | null {
  const venice = settings.providers.find((p) => videoRouteFor(p) === 'venice');
  if (venice && adultPicturesAllowed(character)) {
    return { provider: venice, model: VENICE_ADULT_VIDEO_MODEL, route: 'venice' };
  }
  return ordinaryClipModel(settings);
}

/** The picked video model, or a sensible default from whichever key is set. Never the adult one. */
export function ordinaryClipModel(
  settings: { providers: ProviderConfig[]; videoModel?: ModelRef | null } = useSettings.getState()
): LivingAvatarModel | null {
  const picked = settings.videoModel
    ? settings.providers.find((p) => p.id === settings.videoModel?.providerId)
    : undefined;
  const pickedRoute = picked ? videoRouteFor(picked) : null;
  if (picked && pickedRoute && settings.videoModel?.model.trim()) {
    const model = pickedRoute === 'venice' && settings.videoModel.model === VENICE_ADULT_VIDEO_MODEL
      ? VENICE_VIDEO_MODEL // the adult model is only ever used through the gate above
      : settings.videoModel.model.trim();
    return { provider: picked, model, route: pickedRoute };
  }
  const openrouter = settings.providers.find((p) => videoRouteFor(p) === 'openrouter');
  if (openrouter) return { provider: openrouter, model: OPENROUTER_VIDEO_MODELS[0], route: 'openrouter' };
  const venice = settings.providers.find((p) => videoRouteFor(p) === 'venice');
  if (venice) return { provider: venice, model: VENICE_VIDEO_MODEL, route: 'venice' };
  return null;
}

/** The idle motion asked for. Nothing in it changes the picture's content. */
export function livingAvatarPrompt(
  c: Pick<Character, 'name' | 'age' | 'appearance' | 'role' | 'looks' | 'mannerisms'> & { state?: Character['state'] },
  opts: { adult: boolean }
): string {
  const habit = (c.mannerisms ?? '').split(/[.;\n]/)[0]?.trim();
  const look = characterLookLine({ ...c, role: c.role ?? '' }, undefined, { adult: opts.adult });
  return [
    'A living portrait: the same person, framing, clothing, lighting, and background as the picture, held still as if on a camera.',
    look ? `Keep them exactly as their card describes. ${look}` : '',
    'Only small idle motion: slow breathing, a natural blink or two, a slight shift of the head and eyes, hair and fabric stirring a little.',
    habit ? `If it fits, a hint of their habit: ${habit.slice(0, 120)}.` : '',
    'No talking, no camera movement, no cuts, no new people or objects. End in the same pose it starts in so it loops.',
    opts.adult ? '' : 'Nothing sexual.'
  ].filter(Boolean).join(' ');
}

export interface VideoModelInfo {
  id: string;
  supported_durations?: number[];
  supported_resolutions?: string[];
  supported_aspect_ratios?: string[];
  /** Prices in US dollars, by the second or by the token. */
  pricing_skus?: Record<string, string>;
}

export interface VideoShape {
  duration?: number;
  resolution?: string;
  aspect_ratio?: string;
}

/** What a clip is for decides its shape. Each list runs best first. */
export interface ClipWant {
  ratios: string[];
  resolutions: string[];
  /** The shortest worth having, in seconds. The model's next length up is asked for. */
  seconds: number;
}

/** A living portrait: small, short, upright. */
const PORTRAIT_CLIP: ClipWant = { ratios: ['3:4', '2:3', '9:16', '1:1'], resolutions: ['480p', '720p', '768p'], seconds: 3 };

/** A short clip in the wanted shape, within what the model says it takes. */
export function pickVideoShape(info?: VideoModelInfo | null, want: ClipWant = PORTRAIT_CLIP): VideoShape {
  if (!info) return { duration: 4, resolution: '720p' };
  const durations = (info.supported_durations ?? []).filter((d) => Number.isFinite(d) && d > 0).sort((a, b) => a - b);
  const duration = durations.length
    ? (durations.find((d) => d >= want.seconds && d <= 6) ?? durations[0])
    : 4;
  const resolutions = info.supported_resolutions ?? [];
  const resolution = want.resolutions.find((r) => resolutions.includes(r)) ?? resolutions[0];
  const ratios = info.supported_aspect_ratios ?? [];
  const aspect_ratio = want.ratios.find((r) => ratios.includes(r));
  return {
    duration,
    ...(resolution ? { resolution } : {}),
    ...(aspect_ratio ? { aspect_ratio } : {})
  };
}

/** What a silent clip of this shape costs in US dollars, for a model priced by the second. */
export function clipRate(info: VideoModelInfo | null, shape: VideoShape): number | null {
  const skus = info?.pricing_skus ?? {};
  const size = shape.resolution ? `_${shape.resolution}` : '';
  const find = (names: string[]) => names.flatMap((name) => [`${name}${size}`, name]).map((name) => Number(skus[name])).find((rate) => rate > 0);
  const cents = find(['cents_per_video_output_second_without_audio', 'cents_per_video_output_second']);
  const rate = find(['duration_seconds_without_audio', 'duration_seconds']) ?? (cents && cents / 100);
  return rate && shape.duration ? rate * shape.duration : null;
}

export function openRouterVideoBody(opts: {
  model: string; prompt: string; frame: string; loopBack: boolean; shape: VideoShape;
}): Record<string, unknown> {
  const frame = (frame_type: 'first_frame' | 'last_frame') => ({
    type: 'image_url', image_url: { url: opts.frame }, frame_type
  });
  return {
    model: opts.model,
    prompt: opts.prompt,
    ...opts.shape,
    generate_audio: false,
    frame_images: opts.loopBack ? [frame('first_frame'), frame('last_frame')] : [frame('first_frame')]
  };
}

export function veniceVideoBody(opts: { model: string; prompt: string; frame: string }): Record<string, unknown> {
  return {
    model: opts.model,
    prompt: opts.prompt,
    duration: '5s',
    resolution: '480p',
    image_url: opts.frame
  };
}

export type VideoPoll =
  | { state: 'waiting'; progress?: number }
  | { state: 'done'; url?: string; cost?: number }
  | { state: 'failed'; error: string };

export function readOpenRouterPoll(json: unknown): VideoPoll {
  const j = (json ?? {}) as {
    status?: string; unsigned_urls?: string[]; urls?: string[]; error?: unknown; usage?: { cost?: number };
  };
  const status = (j.status ?? '').toLowerCase();
  if (status === 'completed') {
    const url = j.unsigned_urls?.[0] ?? j.urls?.[0];
    return { state: 'done', url, cost: typeof j.usage?.cost === 'number' ? j.usage.cost : undefined };
  }
  if (status === 'failed' || status === 'cancelled' || status === 'expired') {
    const err = typeof j.error === 'string' ? j.error
      : (j.error as { message?: string } | undefined)?.message;
    return { state: 'failed', error: err || `The clip ${status === 'failed' ? 'failed' : status}.` };
  }
  return { state: 'waiting' };
}

export function readVenicePoll(json: unknown): VideoPoll {
  const j = (json ?? {}) as { status?: string; average_execution_time?: number; execution_duration?: number; download_url?: string; error?: unknown };
  const status = (j.status ?? '').toUpperCase();
  if (status === 'COMPLETED') return { state: 'done', url: j.download_url };
  if (j.error) {
    const err = typeof j.error === 'string' ? j.error : (j.error as { message?: string }).message;
    return { state: 'failed', error: err || 'The clip failed.' };
  }
  const avg = j.average_execution_time ?? 0;
  const ran = j.execution_duration ?? 0;
  return { state: 'waiting', progress: avg > 0 ? Math.min(0.95, ran / avg) : undefined };
}

export type LivingAvatarStatus = { stage: 'sending' | 'waiting' | 'downloading'; progress?: number };

/**
 * Make sure what came back is a video before it is kept: an error page saved as a clip
 * plays as a blank box. A generic content type is labelled as MP4 so every browser plays it.
 */
export async function asVideoBlob(blob: Blob): Promise<Blob> {
  const type = blob.type.toLowerCase();
  if (type.includes('json') || type.startsWith('text/')) {
    let detail = '';
    try { detail = (await blob.text()).slice(0, 200); } catch { /* unreadable */ }
    throw new AIError(`The provider sent back a message instead of a video${detail ? `: ${detail}` : '.'}`);
  }
  if (blob.size < 1024) throw new AIError('The provider sent back an empty clip. Try again or pick another video model.');
  return type.startsWith('video/') ? blob : new Blob([blob], { type: 'video/mp4' });
}

export interface LivingAvatarResult {
  blob: Blob;
  model: string;
  route: VideoRoute;
  /** True when the model was given the portrait as its last frame as well as its first. */
  loopsBack: boolean;
  cost?: number;
}

export function headersFor(provider: ProviderConfig): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (provider.apiKey) h.Authorization = `Bearer ${provider.apiKey}`;
  if (isOpenRouterHost(provider.baseUrl)) {
    h['HTTP-Referer'] = 'https://smallworlds.local';
    h['X-Title'] = 'Small Worlds AI';
  }
  return h;
}

export function baseOf(provider: ProviderConfig): string {
  return provider.baseUrl.replace(/\/+$/, '');
}

/** The key only ever goes back to the provider's own host. */
function sameHost(url: string, provider: ProviderConfig): boolean {
  return !!hostOf(url) && hostOf(url) === hostOf(provider.baseUrl);
}

/** What the service said was wrong, or nothing. */
export async function whyRefused(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    const j = JSON.parse(text) as { error?: unknown; message?: string };
    const e = j.error;
    return typeof e === 'string' ? e : (e as { message?: string } | undefined)?.message ?? j.message ?? '';
  } catch {
    return text.slice(0, 200);
  }
}

async function httpError(res: Response, what: string): Promise<AIError> {
  const detail = await whyRefused(res);
  return new AIError(`${what} (${res.status})${detail ? `: ${detail}` : ''}`, res.status);
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    }, { once: true });
  });
}

async function openRouterModelInfo(provider: ProviderConfig, model: string, signal?: AbortSignal): Promise<VideoModelInfo | null> {
  try {
    const res = await fetch(`${baseOf(provider)}/videos/models`, { headers: headersFor(provider), signal, redirect: 'error' });
    if (!res.ok) return null;
    const j = await res.json() as { data?: VideoModelInfo[] };
    return j.data?.find((m) => m.id === model) ?? null;
  } catch (e) {
    if (signal?.aborted) throw e;
    return null;
  }
}

/**
 * The shape a model will make a clip in, so its first frame can be drawn to fit. Free to ask.
 * Venice goes by the frame itself.
 */
export async function clipShape(pick: LivingAvatarModel, want: ClipWant, signal?: AbortSignal): Promise<VideoShape> {
  return pick.route === 'venice' ? {} : pickVideoShape(await openRouterModelInfo(pick.provider, pick.model, signal), want);
}

async function viaOpenRouter(
  pick: LivingAvatarModel, prompt: string, frame: string, shape: VideoShape,
  signal: AbortSignal | undefined, onStatus: (s: LivingAvatarStatus) => void
): Promise<LivingAvatarResult> {
  const { provider, model } = pick;
  const submit = (loopBack: boolean) => fetch(`${baseOf(provider)}/videos`, {
    method: 'POST',
    headers: headersFor(provider),
    body: JSON.stringify(openRouterVideoBody({ model, prompt, frame, loopBack, shape })),
    signal,
    redirect: 'error'
  });
  let loopsBack = true;
  let res = await submit(true);
  // Not every model takes a last frame; the player's fade covers the seam without one.
  if (res.status === 400) {
    loopsBack = false;
    res = await submit(false);
  }
  if (!res.ok) throw await httpError(res, 'The video model refused the request');
  const job = await res.json() as { id?: string; polling_url?: string };
  if (!job.id) throw new AIError('The video model did not start a job.');
  const pollUrl = job.polling_url && sameHost(job.polling_url, provider)
    ? job.polling_url
    : `${baseOf(provider)}/videos/${encodeURIComponent(job.id)}`;
  const started = Date.now();
  for (;;) {
    onStatus({ stage: 'waiting' });
    await wait(POLL_MS, signal);
    const poll = await fetch(pollUrl, { headers: headersFor(provider), signal, redirect: 'error' });
    if (!poll.ok) throw await httpError(poll, 'Checking on the clip failed');
    const state = readOpenRouterPoll(await poll.json());
    if (state.state === 'failed') throw new AIError(state.error);
    if (state.state === 'done') {
      if (!state.url) throw new AIError('The clip finished but no file came back.');
      onStatus({ stage: 'downloading' });
      // Unsigned content links need the key and stay on OpenRouter; signed links need none.
      const own = sameHost(state.url, provider);
      const file = await fetch(state.url, own
        ? { headers: headersFor(provider), signal, redirect: 'error' }
        : { signal });
      if (!file.ok) throw await httpError(file, 'Downloading the clip failed');
      return { blob: await asVideoBlob(await file.blob()), model, route: 'openrouter', loopsBack, cost: state.cost };
    }
    if (Date.now() - started > GIVE_UP_MS) throw new AIError('The clip is taking too long. Try again later.');
  }
}

/** Venice's price for one clip, in US dollars, or null when it cannot say. */
export async function quoteLivingAvatar(pick: LivingAvatarModel, signal?: AbortSignal): Promise<number | null> {
  if (pick.route !== 'venice') return null;
  try {
    const res = await fetch(`${baseOf(pick.provider)}/video/quote`, {
      method: 'POST',
      headers: headersFor(pick.provider),
      body: JSON.stringify({ model: pick.model, duration: '5s', resolution: '480p' }),
      signal
    });
    if (!res.ok) return null;
    const j = await res.json() as { quote?: number };
    return typeof j.quote === 'number' ? j.quote : null;
  } catch {
    return null;
  }
}

/** What a clip will cost in US dollars, or null when that can't be said beforehand. Free to ask. */
export async function quoteClip(pick: LivingAvatarModel, want: ClipWant, signal?: AbortSignal): Promise<number | null> {
  if (pick.route === 'venice') return quoteLivingAvatar(pick, signal);
  const info = await openRouterModelInfo(pick.provider, pick.model, signal);
  return clipRate(info, pickVideoShape(info, want));
}

async function viaVenice(
  pick: LivingAvatarModel, prompt: string, frame: string,
  signal: AbortSignal | undefined, onStatus: (s: LivingAvatarStatus) => void
): Promise<LivingAvatarResult> {
  const { provider, model } = pick;
  const base = baseOf(provider);
  const res = await fetch(`${base}/video/queue`, {
    method: 'POST',
    headers: headersFor(provider),
    body: JSON.stringify(veniceVideoBody({ model, prompt, frame })),
    signal
  });
  if (!res.ok) throw await httpError(res, 'Venice refused the request');
  const job = await res.json() as { queue_id?: string; download_url?: string };
  if (!job.queue_id) throw new AIError('Venice did not start a job.');
  const done = async (raw: Blob): Promise<LivingAvatarResult> => {
    const blob = await asVideoBlob(raw);
    // Tidy up Venice's copy; the clip is ours now.
    void fetch(`${base}/video/complete`, {
      method: 'POST', headers: headersFor(provider), body: JSON.stringify({ model, queue_id: job.queue_id })
    }).catch(() => undefined);
    return { blob, model, route: 'venice', loopsBack: false };
  };
  const started = Date.now();
  for (;;) {
    await wait(POLL_MS, signal);
    const poll = await fetch(`${base}/video/retrieve`, {
      method: 'POST',
      headers: headersFor(provider),
      body: JSON.stringify({ model, queue_id: job.queue_id }),
      signal
    });
    if (!poll.ok) throw await httpError(poll, poll.status === 422 ? 'Venice would not make this clip' : 'Checking on the clip failed');
    const type = poll.headers.get('content-type') ?? '';
    if (type.startsWith('video/')) {
      onStatus({ stage: 'downloading' });
      return done(await poll.blob());
    }
    const state = readVenicePoll(await poll.json());
    if (state.state === 'failed') throw new AIError(state.error);
    if (state.state === 'done') {
      const url = state.url ?? job.download_url;
      if (!url) throw new AIError('The clip finished but no file came back.');
      onStatus({ stage: 'downloading' });
      const file = await fetch(url, { signal });
      if (!file.ok) throw await httpError(file, 'Downloading the clip failed');
      return done(await file.blob());
    }
    onStatus({ stage: 'waiting', progress: state.progress });
    if (Date.now() - started > GIVE_UP_MS) throw new AIError('The clip is taking too long. Try again later.');
  }
}

/** Send one picture and a prompt off to become a clip that ends where it began. */
export function makeClip(opts: {
  pick: LivingAvatarModel;
  prompt: string;
  /** The first frame, and the last where the model takes one. */
  frame: string;
  /** From `clipShape`. */
  shape: VideoShape;
  signal?: AbortSignal;
  onStatus?: (s: LivingAvatarStatus) => void;
}): Promise<LivingAvatarResult> {
  const onStatus = opts.onStatus ?? (() => undefined);
  return opts.pick.route === 'openrouter'
    ? viaOpenRouter(opts.pick, opts.prompt, opts.frame, opts.shape, opts.signal, onStatus)
    : viaVenice(opts.pick, opts.prompt, opts.frame, opts.signal, onStatus);
}

/** Make a looping clip from a character's portrait. The portrait must already exist. */
export async function makeLivingAvatar(opts: {
  character: Character;
  portrait: string;
  signal?: AbortSignal;
  onStatus?: (s: LivingAvatarStatus) => void;
}): Promise<LivingAvatarResult> {
  const pick = livingAvatarModel(opts.character);
  if (!pick) throw new AIError('Living avatars need an OpenRouter or Venice key. Add one in Settings.');
  const onStatus = opts.onStatus ?? (() => undefined);
  onStatus({ stage: 'sending' });
  const { downscaleForVideo, madeHere } = await import('./image');
  const frame = await downscaleForVideo(opts.portrait);
  // An uploaded photo may be of a real person: it moves, with none of the card's adult details.
  const adult = adultPicturesAllowed(opts.character) && madeHere(opts.character, opts.portrait);
  const prompt = livingAvatarPrompt(opts.character, { adult });
  const shape = await clipShape(pick, PORTRAIT_CLIP, opts.signal);
  return makeClip({ pick, prompt, frame, shape, signal: opts.signal, onStatus });
}

/** Whether any key that can make clips is set. */
export function canMakeLivingAvatars(): boolean {
  return useSettings.getState().providers.some((p) => !!videoRouteFor(p) && !!p.apiKey);
}
