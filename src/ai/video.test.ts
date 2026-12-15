import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Character, ProviderConfig, World } from '../types';

vi.mock('./image', () => ({ downscaleForVideo: async (src: string) => src }));

import {
  OPENROUTER_VIDEO_MODELS, VENICE_ADULT_VIDEO_MODEL, VENICE_VIDEO_MODEL, asVideoBlob,
  livingAvatarModel, livingAvatarPrompt, makeLivingAvatar, openRouterVideoBody, pickVideoShape,
  readOpenRouterPoll, readVenicePoll, veniceVideoBody, videoRouteFor
} from './video';
import { useSettings } from '../store/settings';

const openrouter: ProviderConfig = { id: 'or', kind: 'openai', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'or-key' };
const venice: ProviderConfig = { id: 've', kind: 'openai', label: 'Venice', baseUrl: 'https://api.venice.ai/api/v1', apiKey: 've-key' };
const other: ProviderConfig = { id: 'oa', kind: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', apiKey: 'k' };

const world = (mature: boolean) => ({ ai: { mature } }) as unknown as World;
const person = (over: Partial<Character> = {}) => ({
  id: 'c1', worldId: 'w1', name: 'Ada', age: '30', appearance: 'tall', role: 'clerk', mannerisms: 'taps her pen. Hums.', ...over
}) as Character;

describe('which model makes a clip', () => {
  it('knows the OpenRouter and Venice hosts and nothing else', () => {
    expect(videoRouteFor(openrouter)).toBe('openrouter');
    expect(videoRouteFor(venice)).toBe('venice');
    expect(videoRouteFor(other)).toBeNull();
  });

  it('sends an adult in an adult world to Venice\'s adult model when its key is set', () => {
    const pick = livingAvatarModel(world(true), person(), { providers: [openrouter, venice] });
    expect(pick).toMatchObject({ route: 'venice', model: VENICE_ADULT_VIDEO_MODEL });
  });

  it('never uses the adult model for a minor or outside an adult world', () => {
    expect(livingAvatarModel(world(true), person({ age: '' }), { providers: [venice] })?.model).toBe(VENICE_ADULT_VIDEO_MODEL);
    for (const [w, c] of [
      [world(true), person({ age: '16' })],
      [world(false), person()]
    ] as const) {
      const pick = livingAvatarModel(w, c, { providers: [venice] });
      expect(pick?.model).toBe(VENICE_VIDEO_MODEL);
    }
  });

  it('does not let the picked model reach the adult one outside the gate', () => {
    const pick = livingAvatarModel(world(false), person(), {
      providers: [venice], videoModel: { providerId: 've', model: VENICE_ADULT_VIDEO_MODEL }
    });
    expect(pick?.model).toBe(VENICE_VIDEO_MODEL);
  });

  it('uses the picked model, else OpenRouter, else nothing', () => {
    expect(livingAvatarModel(null, person(), {
      providers: [openrouter], videoModel: { providerId: 'or', model: 'bytedance/seedance-2.0' }
    })?.model).toBe('bytedance/seedance-2.0');
    expect(livingAvatarModel(null, person(), { providers: [openrouter] })?.model).toBe(OPENROUTER_VIDEO_MODELS[0]);
    expect(livingAvatarModel(null, person(), { providers: [other] })).toBeNull();
  });
});

describe('the clip request', () => {
  it('asks only for idle motion, and nothing sexual unless the gate allows it', () => {
    const p = livingAvatarPrompt(person(), { adult: false });
    expect(p).toMatch(/breathing/);
    expect(p).toMatch(/taps her pen/);
    expect(p).toMatch(/Nothing sexual/);
    expect(livingAvatarPrompt(person(), { adult: true })).not.toMatch(/Nothing sexual/);
  });

  it('picks a short, small, upright shape the model supports', () => {
    expect(pickVideoShape({
      id: 'm', supported_durations: [2, 4, 8], supported_resolutions: ['1080p', '720p'], supported_aspect_ratios: ['16:9', '9:16']
    })).toEqual({ duration: 4, resolution: '720p', aspect_ratio: '9:16' });
    expect(pickVideoShape(null)).toEqual({ duration: 4, resolution: '720p' });
  });

  it('pins the portrait as the first frame, and the last when looping back', () => {
    const body = openRouterVideoBody({ model: 'm', prompt: 'p', frame: 'data:image/jpeg;base64,AA', loopBack: true, shape: { duration: 4 } });
    expect(body.frame_images).toEqual([
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AA' }, frame_type: 'first_frame' },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AA' }, frame_type: 'last_frame' }
    ]);
    expect(body.generate_audio).toBe(false);
    expect(veniceVideoBody({ model: 'v', prompt: 'p', frame: 'x' })).toEqual({
      model: 'v', prompt: 'p', duration: '5s', resolution: '480p', image_url: 'x'
    });
  });

  it('reads job states from both providers', () => {
    expect(readOpenRouterPoll({ status: 'in_progress' })).toEqual({ state: 'waiting' });
    expect(readOpenRouterPoll({ status: 'completed', unsigned_urls: ['u'], usage: { cost: 0.3 } })).toEqual({ state: 'done', url: 'u', cost: 0.3 });
    expect(readOpenRouterPoll({ status: 'failed', error: 'Content policy violation' })).toEqual({ state: 'failed', error: 'Content policy violation' });
    expect(readVenicePoll({ status: 'PROCESSING', average_execution_time: 100, execution_duration: 50 })).toEqual({ state: 'waiting', progress: 0.5 });
    expect(readVenicePoll({ status: 'COMPLETED', download_url: 'd' })).toEqual({ state: 'done', url: 'd' });
  });
});

describe('what gets kept as a clip', () => {
  it('refuses an error message saved as a video, and an empty file', async () => {
    await expect(asVideoBlob(new Blob(['{"error":"Content policy violation"}'], { type: 'application/json' })))
      .rejects.toThrow(/Content policy violation/);
    await expect(asVideoBlob(new Blob(['x'], { type: 'video/mp4' }))).rejects.toThrow(/empty/);
  });

  it('labels a generic download as MP4 so browsers play it', async () => {
    const out = await asVideoBlob(new Blob([new Uint8Array(4096)], { type: 'application/octet-stream' }));
    expect(out.type).toBe('video/mp4');
    expect(out.size).toBe(4096);
  });
});

describe('making a clip through OpenRouter', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('falls back to a first frame only, polls, and keeps the key on OpenRouter', async () => {
    vi.useFakeTimers();
    useSettings.setState({ providers: [openrouter], videoModel: null });
    const calls: Array<{ url: string; auth?: string; body?: Record<string, unknown> }> = [];
    let polls = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
      const auth = (init.headers as Record<string, string> | undefined)?.Authorization;
      calls.push({ url, auth, body: init.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/videos/models')) return new Response(JSON.stringify({ data: [] }));
      if (url.endsWith('/videos') && init.method === 'POST') {
        const frames = (JSON.parse(String(init.body)).frame_images as unknown[]).length;
        return frames === 2
          ? new Response('{"error":"last_frame not supported"}', { status: 400 })
          : new Response(JSON.stringify({ id: 'j1', polling_url: 'https://evil.example/poll' }), { status: 202 });
      }
      if (url.endsWith('/videos/j1')) {
        polls += 1;
        return new Response(JSON.stringify(polls < 2
          ? { status: 'in_progress' }
          : { status: 'completed', urls: ['https://storage.example/clip.mp4'], usage: { cost: 0.2 } }));
      }
      if (url === 'https://storage.example/clip.mp4') return new Response(new Blob(['mp4'.repeat(1000)], { type: 'video/mp4' }));
      throw new Error(`unexpected ${url}`);
    }));
    const made = makeLivingAvatar({ world: world(false), character: person(), portrait: 'data:image/png;base64,AA' });
    await vi.advanceTimersByTimeAsync(11_000);
    const out = await made;
    expect(out).toMatchObject({ route: 'openrouter', loopsBack: false, cost: 0.2, model: OPENROUTER_VIDEO_MODELS[0] });
    expect(out.blob.type).toBe('video/mp4');
    expect(out.blob.size).toBe(3000);
    // The job's own polling URL pointed elsewhere, so it was not used.
    expect(calls.some((c) => c.url.startsWith('https://evil.example'))).toBe(false);
    // The signed download on another host got no key.
    expect(calls.find((c) => c.url.startsWith('https://storage.example'))?.auth).toBeUndefined();
    expect(calls.filter((c) => c.url.startsWith('https://openrouter.ai')).every((c) => c.auth === 'Bearer or-key')).toBe(true);
  });
});
