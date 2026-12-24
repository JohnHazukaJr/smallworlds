import '../test/storagePolyfill';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSettings } from '../store/settings';
import {
  ADULT_PORTRAIT_ERROR,
  chapterPictureFaces,
  chapterPictureSubjects,
  clearAdultAge,
  collectSceneImageRefs,
  generateCharacterPortrait,
  IMAGE_TIMEOUT_MESSAGE,
  imageGenerationsBodies,
  imageGenerationsUrls,
  imageModelAcceptsRefs,
  imageModelUsesChatFallback,
  imageSizeCandidates,
  isPictureDeclined,
  pictureFailure,
  UPLOADED_PHOTO_NOTE,
  generateChapterPicture,
  planAdultFaceEdit,
  prepareChapterPicture,
  sceneImagePrompt,
  veniceFaceEditRequest
} from './image';
import { AIError } from './client';
import type { Character, Location, ProviderConfig, World } from '../types';
import { DEFAULT_AI, portraitKey } from '../worldOps';
import { formatUserError } from '../errors';

const zai: ProviderConfig = {
  id: 'z', kind: 'openai', label: 'Z.ai',
  baseUrl: 'https://api.z.ai/api/paas/v4', apiKey: 'k'
};
const or: ProviderConfig = {
  id: 'o', kind: 'openai', label: 'OpenRouter',
  baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k'
};

const world = (): World => ({
  id: 'w', title: 'Harbour', line: 'Fog.', bible: '', hue: 0, visibility: 'private',
  ai: { ...DEFAULT_AI }, proseModel: null, utilityModel: null, activeSeasonId: 's',
  calendar: { currentDay: 1, system: '', episodeAdvanceDays: 1 }, createdAt: 0, updatedAt: 0
});

const loc = (portrait?: string): Location => ({
  id: 'l', worldId: 'w', name: 'Office', tagline: '', hue: 0,
  summary: 'A desk.', atmosphere: 'salt', features: '', history: '', inhabitants: '',
  secrets: '', currentState: '', rules: [], customInstructions: '',
  portrait: portrait ?? null, createdAt: 0, updatedAt: 0
});

const char = (id: string, name: string, player: boolean, face?: string): Character => ({
  id, worldId: 'w', name, role: '', hue: 0, isPlayer: player, selfTag: false,
  portrait: face ?? null, portraits: face ? [face] : [],
  age: '', appearance: '', mannerisms: '', backstory: '', summary: '',
  speechStyle: '', exampleLines: [], traits: '', desires: '', fears: '', flaws: '',
  secrets: '', mustNotKnow: '', relationships: [], anchors: [], customInstructions: '',
  state: { goal: '', emotion: '', location: '', condition: '' },
  createdAt: 0, updatedAt: 0
});

describe('scene image refs', () => {
  it('treats official glm-image as text-only', () => {
    expect(imageModelAcceptsRefs(zai, 'glm-image')).toBe(false);
    expect(imageModelAcceptsRefs(or, 'z-ai/glm-image')).toBe(false);
    expect(imageModelAcceptsRefs(or, 'black-forest-labs/flux-1.1-pro')).toBe(true);
  });

  it('picks player first, caps faces at 3, adds a place ref', () => {
    const refs = collectSceneImageRefs({
      characters: [
        char('p', 'You', true, 'data:image/jpeg;base64,aaa'),
        char('a', 'Ada', false, 'data:image/jpeg;base64,bbb'),
        char('b', 'Ben', false, 'data:image/jpeg;base64,ccc'),
        char('c', 'Cora', false, 'data:image/jpeg;base64,ddd'),
        char('d', 'Dax', false)
      ],
      castIds: ['p', 'a', 'b', 'c', 'd'],
      location: loc('data:image/jpeg;base64,place')
    });
    expect(refs.filter((r) => r.kind === 'face').map((r) => r.name)).toEqual(['You', 'Ada', 'Ben']);
    expect(refs.some((r) => r.kind === 'place' && r.name === 'Office')).toBe(true);
  });

  it('names a character in the prompt and sends that photo', () => {
    const characters = [
      char('p', 'you', true, 'data:image/jpeg;base64,you'),
      char('m', 'Marisol Vey', false, 'data:image/jpeg;base64,marisol'),
      char('c', 'The Cartwright', false, 'data:image/jpeg;base64,cart')
    ];
    const subjects = chapterPictureSubjects({
      characters,
      castIds: ['p', 'm', 'c'],
      prompt: 'Marisol Vey at the window, the manifest in her hand.'
    });
    expect(subjects.map((c) => c.name)).toEqual(['Marisol Vey']);
    const plan = prepareChapterPicture({
      characters,
      castIds: ['p', 'm', 'c'],
      userPrompt: 'Marisol Vey at the window, the manifest in her hand.',
      style: 'realistic',
      contentNotes: '',
      provider: or,
      model: 'black-forest-labs/flux-1.1-pro'
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.refs.map((r) => r.name)).toEqual(['Marisol Vey']);
    expect(plan.refs[0].dataUrl).toBe('data:image/jpeg;base64,marisol');
    expect(plan.prompt).toMatch(/Image 1 is Marisol Vey/);
  });

  it('uses people in the chapter when the prompt names no one', () => {
    const faces = chapterPictureFaces({
      characters: [
        char('a', 'Ada', false, 'data:image/jpeg;base64,a'),
        char('p', 'you', true, 'data:image/jpeg;base64,you'),
        char('b', 'Ben', false)
      ],
      castIds: ['p', 'a', 'b'],
      prompt: 'A quiet argument over the ledger.'
    });
    expect(faces.map((r) => r.name)).toEqual(['you', 'Ada']);
  });

  it('does not generate when the model cannot take the photos', () => {
    const plan = prepareChapterPicture({
      characters: [char('m', 'Marisol Vey', false, 'data:image/jpeg;base64,marisol')],
      castIds: ['m'],
      userPrompt: 'Marisol Vey at the window.',
      style: 'comic',
      contentNotes: '',
      provider: zai,
      model: 'glm-image'
    });
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.error).toMatch(/can’t use character photos/);
  });

  it('refuses a sexual prompt when someone in the picture reads as under 18', () => {
    const plan = prepareChapterPicture({
      characters: [char('k', 'Mina', false, 'data:image/jpeg;base64,mina')],
      castIds: ['k'],
      userPrompt: 'Mina, nude, in the long room.',
      style: 'realistic',
      contentNotes: '',
      provider: or,
      model: 'black-forest-labs/flux-1.1-pro'
    });
    const minor = { ...char('k', 'Mina', false, 'data:image/jpeg;base64,mina'), age: '16' };
    const blocked = prepareChapterPicture({
      characters: [minor],
      castIds: ['k'],
      userPrompt: 'Mina, nude, in the long room.',
      style: 'realistic',
      contentNotes: '',
      provider: or,
      model: 'black-forest-labs/flux-1.1-pro'
    });
    expect(plan.ok).toBe(true);
    expect(blocked.ok).toBe(false);
  });

  it('keeps a comic picture off the photoreal adult route, but still refuses a minor', () => {
    expect(planAdultFaceEdit({
      userPrompt: 'Marisol, nude, in the long room.',
      subjects: [{ name: 'Marisol', age: '34' }],
      faceCount: 1,
      veniceConfigured: true,
      style: 'comic'
    })).toEqual({ action: 'current' });
    expect(planAdultFaceEdit({
      userPrompt: 'Pip, nude.',
      subjects: [{ name: 'Pip', age: '15' }],
      faceCount: 1,
      veniceConfigured: true,
      style: 'comic'
    }).action).toBe('refuse');
  });

  it('keeps a non-sexual picture on the current image model', () => {
    expect(planAdultFaceEdit({
      userPrompt: 'Marisol at the window.',
      subjects: [{ age: '34' }],
      faceCount: 1,
      veniceConfigured: true
    })).toEqual({ action: 'current' });
  });

  it('edits an adult picture that already has a portrait', () => {
    expect(clearAdultAge('34')).toBe(true);
    expect(clearAdultAge('')).toBe(false);
    // A decade or a plain adult word is a clear adult age; a blank or vague line is not.
    expect(clearAdultAge('thirties')).toBe(true);
    expect(clearAdultAge('unknown')).toBe(false);
    expect(clearAdultAge('16')).toBe(false);
    expect(planAdultFaceEdit({
      userPrompt: 'Marisol, nude, in the long room.',
      subjects: [{ age: '34' }],
      faceCount: 1,
      veniceConfigured: true
    })).toEqual({ action: 'edit' });
  });

  it('treats a blank age as adult unless the description reads under 18, and draws when there is no portrait', () => {
    const sexual = 'Mina, nude, in the long room.';
    // No age given and nothing reads young: adult route.
    expect(planAdultFaceEdit({
      userPrompt: sexual,
      subjects: [{ age: '', appearance: 'Tall, freckled, looks young for her age.' }],
      faceCount: 1,
      veniceConfigured: true
    })).toEqual({ action: 'edit' });
    // No age given but described as a teen: refused.
    expect(planAdultFaceEdit({
      userPrompt: sexual,
      subjects: [{ age: '', appearance: 'A teen in a school uniform.' }],
      faceCount: 1,
      veniceConfigured: true
    }).action).toBe('refuse');
    expect(planAdultFaceEdit({
      userPrompt: sexual,
      subjects: [{ age: '16' }],
      faceCount: 1,
      veniceConfigured: true
    }).action).toBe('refuse');
    // A stated adult age wins over a youthful look.
    expect(planAdultFaceEdit({
      userPrompt: sexual,
      subjects: [{ age: '18', appearance: 'Looks young for her age.' }],
      faceCount: 1,
      veniceConfigured: true
    })).toEqual({ action: 'edit' });
    // No portrait: drawn from the description instead of refused.
    expect(ADULT_PORTRAIT_ERROR).toBeTruthy();
    expect(planAdultFaceEdit({
      userPrompt: sexual,
      subjects: [{ age: '34' }],
      faceCount: 0,
      veniceConfigured: true
    })).toEqual({ action: 'generate' });
    // A neutral prompt about an explicitly described adult still takes the adult route.
    expect(planAdultFaceEdit({
      userPrompt: 'Mina at the window.',
      subjects: [{ age: '30', appearance: 'nude, silver hair' }],
      faceCount: 1,
      veniceConfigured: true
    })).toEqual({ action: 'edit' });
    // A minor nearby keeps an ordinary picture on the ordinary model.
    expect(planAdultFaceEdit({
      userPrompt: 'Mina at the window.',
      subjects: [{ age: '30', appearance: 'nude, silver hair' }, { age: '9' }],
      faceCount: 1,
      veniceConfigured: true
    })).toEqual({ action: 'current' });
    expect(planAdultFaceEdit({
      userPrompt: sexual,
      subjects: [{ age: '34' }],
      faceCount: 1,
      veniceConfigured: false
    })).toEqual({ action: 'current' });
  });

  it('sends one face to the edit endpoint and two faces to multi-edit', () => {
    const one = veniceFaceEditRequest({
      baseUrl: 'https://api.venice.ai/api/v1/',
      prompt: 'Keep the face.',
      images: ['data:image/jpeg;base64,aaa']
    });
    expect(one.url).toBe('https://api.venice.ai/api/v1/image/edit');
    expect(one.body).toEqual({
      model: 'qwen-edit-uncensored',
      prompt: 'Keep the face.',
      image: 'aaa',
      safe_mode: false
    });
    expect(one.body).not.toHaveProperty('enhance_prompt');
    const two = veniceFaceEditRequest({
      baseUrl: 'https://api.venice.ai/api/v1',
      prompt: 'Keep both faces.',
      images: ['data:image/jpeg;base64,aaa', 'data:image/jpeg;base64,bbb']
    });
    expect(two.url).toBe('https://api.venice.ai/api/v1/image/multi-edit');
    expect(two.body).toEqual({
      modelId: 'qwen-edit-uncensored',
      prompt: 'Keep both faces.',
      images: ['aaa', 'bbb'],
      safe_mode: false
    });
    expect(two.body).not.toHaveProperty('model');
    expect(two.body).not.toHaveProperty('enhance_prompt');
  });

  it('names face refs and drops the no-people line when matching', () => {
    const prompt = sceneImagePrompt(world(), loc(), 'rain', [
      { name: 'Ada', dataUrl: 'data:image/jpeg;base64,x', kind: 'face' }
    ]);
    expect(prompt).toMatch(/Image 1 is Ada/);
    expect(prompt).not.toMatch(/no people/);
  });

  it('keeps the realistic establishing shot and uses the comic line only for comic', () => {
    const plain = sceneImagePrompt(world(), loc(), 'rain');
    const realistic = sceneImagePrompt(world(), loc(), 'rain', undefined, 'realistic');
    const comic = sceneImagePrompt(world(), loc(), 'rain', undefined, 'comic');
    const withFace = sceneImagePrompt(world(), loc(), 'rain', [
      { name: 'Ada', dataUrl: 'data:image/jpeg;base64,x', kind: 'face' }
    ]);
    const withFaceRealistic = sceneImagePrompt(world(), loc(), 'rain', [
      { name: 'Ada', dataUrl: 'data:image/jpeg;base64,x', kind: 'face' }
    ], 'realistic');
    expect(realistic).toBe(plain);
    expect(withFaceRealistic).toBe(withFace);
    // Realistic means a photograph, not painted environment art, and the style leads.
    expect(plain).toMatch(/^Photorealistic photograph/);
    expect(plain).not.toMatch(/painterly/);
    // With a face photo attached the style is still stated, so the photo cannot decide it.
    expect(withFace).toMatch(/^Photorealistic photograph/);
    expect(withFace).toMatch(/Image 1 is Ada: use it only for who they are/);
    expect(comic).toMatch(/Comic book illustration/);
    expect(comic).not.toMatch(/painterly/);
    expect(comic).not.toMatch(/cinematic lighting/);
    expect(comic).not.toMatch(/Photorealistic/);
  });
});

describe('image request adapter', () => {
  it('sends a minimal generations body without DALL-E-only fields', () => {
    const bodies = imageGenerationsBodies({
      model: 'black-forest-labs/flux.2-pro',
      prompt: 'Portrait of Ada'
    });
    expect(bodies[0]).toEqual({
      model: 'black-forest-labs/flux.2-pro',
      prompt: 'Portrait of Ada'
    });
    expect(bodies[0]).not.toHaveProperty('quality');
    expect(bodies[0]).not.toHaveProperty('response_format');
    expect(bodies[0]).not.toHaveProperty('n');
  });

  it('adds conservative sizes after the unsized body, not CogView-only 864x1152', () => {
    expect(imageSizeCandidates('portrait')).toEqual(['1024x1024', '1024x1536']);
    expect(imageSizeCandidates('landscape')).toEqual(['1024x1024', '1792x1024']);
    expect(imageSizeCandidates('portrait').join(' ')).not.toMatch(/864x1152/);
    const bodies = imageGenerationsBodies({
      model: 'any-image-model',
      prompt: 'Portrait of Ada',
      sizes: imageSizeCandidates('portrait')
    });
    expect(bodies.map((b) => b.size)).toEqual([undefined, '1024x1024', '1024x1536']);
  });

  it('uses only /images on OpenRouter, and /images/generations elsewhere', () => {
    expect(imageGenerationsUrls(or.baseUrl)).toEqual(['https://openrouter.ai/api/v1/images']);
    expect(imageGenerationsUrls(zai.baseUrl)).toEqual([
      'https://api.z.ai/api/paas/v4/images/generations'
    ]);
  });

  it('skips chat fallback for generation-only models, including glm-image as one of them', () => {
    expect(imageModelUsesChatFallback('black-forest-labs/flux.2-pro')).toBe(false);
    expect(imageModelUsesChatFallback('glm-image')).toBe(false);
    expect(imageModelUsesChatFallback('z-ai/glm-image')).toBe(false);
    expect(imageModelUsesChatFallback('small-worlds/image')).toBe(false);
    expect(imageModelUsesChatFallback('google/gemini-2.5-flash-image')).toBe(true);
    expect(imageModelUsesChatFallback('openai/gpt-5-image')).toBe(true);
  });

  it('attaches refs on every body when the caller passed them', () => {
    const bodies = imageGenerationsBodies({
      model: 'openai/gpt-5-image',
      prompt: 'Keep the face.',
      refs: [{ name: 'Ada', dataUrl: 'data:image/jpeg;base64,x', kind: 'face' }],
      sizes: ['1024x1024']
    });
    expect(bodies[0]).toMatchObject({
      image: 'data:image/jpeg;base64,x',
      images: ['data:image/jpeg;base64,x']
    });
    expect(bodies[1].size).toBe('1024x1024');
    expect(bodies[1].images).toEqual(['data:image/jpeg;base64,x']);
  });
});

describe('generateCharacterPortrait request', () => {
  const calls: { url: string; body: Record<string, unknown> }[] = [];

  beforeEach(() => {
    calls.length = 0;
    localStorage.removeItem('small-worlds-settings');
    useSettings.setState({
      providers: [or],
      proseModel: null,
      utilityModel: null,
      imageModel: { providerId: or.id, model: 'black-forest-labs/flux.2-pro' },
      matureImageModel: null,
      backupImageModel: null,
      matureDefault: true,
      defaultVisibility: 'private',
      vaultPersistError: ''
    });
    vi.stubGlobal('Image', class {
      width = 8;
      height = 8;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        queueMicrotask(() => this.onload?.());
      }
    });
    vi.stubGlobal('document', {
      createElement: (tag: string) => {
        if (tag !== 'canvas') throw new Error(`unexpected element ${tag}`);
        return {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage() { /* jpeg encode stub */ } }),
          toDataURL: () => 'data:image/jpeg;base64,stub'
        };
      }
    });
    vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      calls.push({ url: String(url), body });
      return new Response(JSON.stringify({
        data: [{ b64_json: 'AAAA', media_type: 'image/png' }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.removeItem('small-worlds-settings');
    useSettings.setState({
      providers: [],
      proseModel: null,
      utilityModel: null,
      imageModel: null,
      matureImageModel: null,
      backupImageModel: null,
      matureDefault: true,
      defaultVisibility: 'private',
      vaultPersistError: ''
    });
  });

  it('posts a minimal body to OpenRouter /images for whichever image model is selected', async () => {
    const url = await generateCharacterPortrait({
      world: world(),
      character: { ...char('a', 'Ada', false), appearance: 'grey coat, dark hair' },
      style: 'realistic'
    });
    expect(url).toBe('data:image/jpeg;base64,stub');
    expect(calls[0]?.url).toBe('https://openrouter.ai/api/v1/images');
    expect(calls[0]?.body).toEqual({
      model: 'black-forest-labs/flux.2-pro',
      prompt: expect.stringMatching(/Portrait of Ada/),
      aspect_ratio: '3:4',
      // An adult in frame: FLUX's own most tolerant screening.
      provider: { options: { 'black-forest-labs': { safety_tolerance: 6 } } }
    });
    expect(calls[0]?.body).not.toHaveProperty('quality');
    expect(calls[0]?.body).not.toHaveProperty('response_format');
  });

  it('stops at the first timeout instead of trying every other request shape', async () => {
    let tries = 0;
    vi.stubGlobal('fetch', async () => {
      tries++;
      const late = new Error('The provider did not respond (timed out).');
      late.name = 'ProviderTimeoutError';
      throw late;
    });
    await expect(generateCharacterPortrait({
      world: world(),
      character: { ...char('a', 'Ada', false), appearance: 'grey coat' },
      style: 'realistic'
    })).rejects.toThrow(IMAGE_TIMEOUT_MESSAGE);
    expect(tries).toBe(1);
  });

  const sunburst = 'openai/gpt-image-2.5-sunburst';
  const make = (over: Partial<Character> = {}, framing: 'head' | 'full' = 'head') => generateCharacterPortrait({
    world: world(),
    character: { ...char('a', 'Ada', false), appearance: 'grey coat', ...over },
    style: 'realistic',
    framing
  });
  /** Answer each request in turn, and record every one. */
  const answers = (...list: Array<{ status: number; body: unknown }>) => {
    let n = 0;
    vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> });
      const a = list[Math.min(n++, list.length - 1)];
      return new Response(JSON.stringify(a.body), { status: a.status });
    });
  };
  const picture = { status: 200, body: { data: [{ b64_json: 'AAAA' }] } };
  const fails = (status: number, message: string, more: object = {}) => ({ status, body: { error: { message, ...more } } });

  it('resends once without the optional fields when a field is not supported', async () => {
    answers(fails(400, 'No provider supports the requested parameter(s): aspect_ratio'), picture);
    await expect(make()).resolves.toBe('data:image/jpeg;base64,stub');
    expect(calls).toHaveLength(2);
    expect(calls[1].body).not.toHaveProperty('aspect_ratio');
  });

  it('sends reference photos the way OpenRouter documents them', async () => {
    useSettings.setState({ imageModel: { providerId: or.id, model: sunburst } });
    await make({ portrait: 'data:image/jpeg;base64,face' }, 'full');
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toMatchObject({
      input_references: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,stub' } }],
      aspect_ratio: '2:3',
      provider: { options: { openai: { moderation: 'low' } } }
    });
    for (const old of ['image', 'images', 'size']) expect(calls[0].body).not.toHaveProperty(old);
  });

  it('keeps the standard screening for anyone who reads as under 18', async () => {
    useSettings.setState({ imageModel: { providerId: or.id, model: sunburst } });
    await make({ age: '15' });
    expect(calls[0].body).not.toHaveProperty('provider');
  });

  it('shows the picture model\'s own answer, and never tries the chat address', async () => {
    useSettings.setState({ imageModel: { providerId: or.id, model: sunburst } });
    answers(fails(502, 'Upstream had a problem'));
    const err = await make().catch((e: unknown) => e);
    expect(formatUserError(err)).toMatch(/gpt-image-2\.5-sunburst could not make this picture \(502\): Upstream had a problem/);
    expect(calls.map((c) => c.url)).toEqual(['https://openrouter.ai/api/v1/images']);
  });

  it('says a 404 is about the key or the model', async () => {
    answers(fails(404, 'No endpoints found matching your data policy'));
    const err = await make().catch((e: unknown) => e);
    expect(formatUserError(err)).toMatch(/not available to this key.*privacy settings/);
  });

  it('asks once when the picture is declined, and does not blame the key', async () => {
    useSettings.setState({ backupImageModel: 'off' });
    answers(fails(403, 'Request blocked', { code: 'moderation_blocked' }));
    const err = await make().catch((e: unknown) => e);
    expect(isPictureDeclined(err)).toBe(true);
    expect(formatUserError(err)).toMatch(/declined this picture/);
    expect(calls).toHaveLength(1);
  });

  it('says the same of a clip, with the setting that is about clips', () => {
    const said = new AIError('The video violates our usage guidelines.');
    expect(formatUserError(pictureFailure(said, 'google/veo-3.1-lite', 'video')))
      .toMatch(/veo-3\.1-lite declined this clip \(The video violates our usage guidelines\)\. Another video model may accept it: pick one in Settings/);
  });

  const seedream = 'bytedance-seed/seedream-5-5';
  const declined = fails(400, 'Your request was rejected by the safety system', { code: 'moderation_blocked' });
  const models = () => calls.map((c) => c.body.model);
  /** A general-audience world: pictures do not follow that setting. */
  const plainWorld = () => ({ ...world(), ai: { ...DEFAULT_AI, mature: false } });
  const chapter = (userPrompt: string, over: Partial<Parameters<typeof generateChapterPicture>[0]> = {}) => generateChapterPicture({
    world: plainWorld(), characters: [{ ...char('a', 'Ada', false), age: '34' }], castIds: ['a'],
    userPrompt, style: 'realistic', ...over
  });

  it('gives a declined picture one try on the backup model, and says which made it', async () => {
    useSettings.setState({ imageModel: { providerId: or.id, model: sunburst } });
    answers(declined, picture);
    const notes: string[] = [];
    await chapter('Ada at the window.', { onNote: (n) => notes.push(n) });
    expect(models()).toEqual([sunburst, seedream]);
    expect(notes.join()).toContain(seedream);
  });

  it('names the last model when every one declines, after one request each', async () => {
    useSettings.setState({ imageModel: { providerId: or.id, model: sunburst } });
    answers(declined);
    const err = await chapter('Ada at the window.').catch((e: unknown) => e);
    expect(formatUserError(err)).toMatch(/flux\.2-pro declined this picture/);
    expect(models()).toEqual([sunburst, seedream, 'black-forest-labs/flux.2-pro']);
  });

  it('sends a mature picture of adults straight to the backup, in any world, with nothing added to tone it down', async () => {
    useSettings.setState({ imageModel: { providerId: or.id, model: sunburst } });
    await chapter('Ada, nude, in the long room.');
    expect(models()).toEqual([seedream]);
    expect(String(calls[0].body.prompt)).not.toMatch(/clothed|non-sexual/);
  });

  it('asks a picked model that may take it first, and no backup when it is off', async () => {
    useSettings.setState({ imageModel: { providerId: or.id, model: 'x-ai/grok-imagine-image-2.0' } });
    await chapter('Ada, nude, in the long room.');
    expect(models()).toEqual(['x-ai/grok-imagine-image-2.0']);
    calls.length = 0;
    useSettings.setState({ imageModel: { providerId: or.id, model: sunburst }, backupImageModel: 'off', extraImageModel: 'off' });
    answers(declined);
    await expect(chapter('Ada at the window.')).rejects.toThrow(/declined/);
    expect(models()).toEqual([sunburst]);
    calls.length = 0;
    useSettings.setState({ extraImageModel: null });
    await expect(chapter('Ada at the window.')).rejects.toThrow(/declined/);
    expect(models()).toEqual([sunburst, 'black-forest-labs/flux.2-pro']);
  });

  it('does not use the backup for a timeout, the balance, or a server error', async () => {
    useSettings.setState({ imageModel: { providerId: or.id, model: sunburst } });
    for (const status of [402, 429, 500]) {
      calls.length = 0;
      answers(fails(status, 'no'));
      await expect(chapter('Ada at the window.')).rejects.toThrow();
      expect(models()).toEqual([sunburst]);
    }
  });

  it('refuses anything sexual with someone under 18 in it, before any request, in every world', async () => {
    useSettings.setState({ imageModel: { providerId: or.id, model: sunburst } });
    const pip = { ...char('k', 'Pip', false), age: '15' };
    const walkOn = { id: 'g', name: 'Tam', brief: 'a 12-year-old stable boy' };
    for (const w of [plainWorld(), world()]) {
      await expect(chapter('Pip, nude.', { world: w, characters: [pip], castIds: ['k'] })).rejects.toThrow(/under 18/);
      await expect(chapter('Ada, nude, beside a 15-year-old girl.', { world: w })).rejects.toThrow(/under 18/);
      await expect(chapter('Ada, topless, with a schoolgirl.', { world: w })).rejects.toThrow(/under 18/);
      await expect(chapter('Tam, naked, in the hay.', { world: w, guests: [walkOn] })).rejects.toThrow(/under 18/);
      await expect(chapter('Everyone undressed by the fire.', { world: w, guests: [walkOn] })).rejects.toThrow(/under 18/);
      await expect(chapter('Pip in a seductive pose.', { world: w, characters: [pip], castIds: ['k'] })).rejects.toThrow(/under 18/);
    }
    expect(calls).toHaveLength(0);
  });

  it('keeps an ordinary picture with a minor clothed, without anyone\'s adult details or the backup', async () => {
    useSettings.setState({ imageModel: { providerId: or.id, model: sunburst } });
    answers(declined);
    const ada = { ...char('a', 'Ada', false), age: '34', looks: { bust: 'Full breasts' } };
    const pip = { ...char('k', 'Pip', false), age: '9' };
    await expect(chapter('Ada and Pip on the quay.', { characters: [ada, pip], castIds: ['a', 'k'] })).rejects.toThrow(/declined/);
    expect(models()).toEqual([sunburst]);
    expect(String(calls[0].body.prompt)).toMatch(/Fully clothed, non-sexual/);
    expect(String(calls[0].body.prompt)).not.toMatch(/breasts/);
  });

  it('an ordinary scene full of numbers is not mistaken for a child', async () => {
    await chapter('Ada, nude, one hand on the rail, two candles lit, at 3 in the morning.');
    expect(calls).toHaveLength(1);
  });

  it('an explicit picture uses only a face this app drew, and says when it left a photo out', async () => {
    const face = 'data:image/jpeg;base64,face';
    const uploaded = { ...char('a', 'Ada', false, face), age: '34' };
    const drawn = { ...uploaded, portraitStyles: { [portraitKey(face)]: 'realistic' as const } };
    const notes: string[] = [];
    await chapter('Ada, nude, in the long room.', { characters: [uploaded], onNote: (n) => notes.push(n) });
    expect(calls[0].body).not.toHaveProperty('input_references');
    expect(notes).toContain(UPLOADED_PHOTO_NOTE);
    await chapter('Ada, nude, in the long room.', { characters: [drawn] });
    expect(calls[1].body).toHaveProperty('input_references');
    // An ordinary picture keeps the uploaded photo.
    await chapter('Ada at the window.', { characters: [uploaded] });
    expect(calls[2].body).toHaveProperty('input_references');
  });
});
