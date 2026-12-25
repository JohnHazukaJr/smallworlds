import { describe, expect, it } from 'vitest';
import type { Pixels } from '../play/cutout';
import { areaPlan } from '../play/areaPlan';
import { lightMapOf, mixShade, shadeAt } from '../play/light';
import type { Character, Location, World } from '../types';
import { emptyCharacter, emptyLocation, portraitKey } from '../worldOps';
import { openRouterImageBody, pictureExtrasFor, pictureRate, type ImageModelOptions } from './image';
import { everydayLook, frontPrompt, mapPrompt, nightPrompt, personPrompt, photoFor, placePrompt, clipModelFor, frameSize, idlePrompt, layFace, listenPrompt, talkPrompt, walkPrompt, type PersonView } from './sceneArt';
import { clipRate, ordinaryClipModel, pickVideoShape, VENICE_ADULT_VIDEO_MODEL } from './video';

const world = { id: 'w', title: 'Saltmere', line: 'A harbour town, the present day.', ai: { contentNotes: '' } } as unknown as World;
const place = (o: Partial<Location> = {}) => emptyLocation('w', { name: 'Cooper’s Quay', summary: 'A cobbled quayside.', ...o });
const person = (o: Partial<Character> = {}) => emptyCharacter('w', { name: 'Mara', age: '34', appearance: 'Tall, grey eyes.', ...o });

describe('asking for a place', () => {
  it('sets the camera at the player\'s own eyes, level, with clear ground in front and nobody there', () => {
    const p = placePrompt({ world, place: place(), style: 'realistic', eyes: 1.41, photo: false });
    expect(p).toContain('1.41 metres above the ground');
    expect(p).toMatch(/perfectly level/);
    expect(p).toMatch(/bottom third is open, flat ground/);
    expect(p).toMatch(/no people/);
    expect(p).not.toContain('Image 1');
    expect(placePrompt({ world, place: place(), style: 'realistic', eyes: 1.6, photo: true })).toContain('Image 1');
  });

  it('knows inside from outside', () => {
    const inside = placePrompt({ world, place: place({ name: 'The Long Room' }), style: 'realistic', eyes: 1.6, photo: false });
    expect(inside).toMatch(/far wall/);
    expect(inside).toMatch(/flat floor/);
    expect(nightPrompt({ place: place({ name: 'The Long Room' }), style: 'realistic' })).toMatch(/windows are dark/);
    expect(nightPrompt({ place: place(), style: 'realistic' })).toMatch(/street lamps/);
  });

  it('never sends the place\'s secrets or what is happening there today', () => {
    const p = [
      placePrompt({ world, place: place({ secrets: 'a body under the boards', hidden: 'smugglers', history: 'the fire of 1911', currentState: 'police tape' }), style: 'realistic', eyes: 1.6, photo: false }),
      frontPrompt({ place: place({ secrets: 'a body under the boards' }), style: 'realistic' })
    ].join(' ');
    expect(p).not.toMatch(/body under|smugglers|1911|police/);
  });
});

describe('asking for the map', () => {
  const area = [
    place({ id: 'a', name: 'Cooper’s Quay', tagline: 'Where the boats tie up', hidden: 'smugglers', createdAt: 1 }),
    place({ id: 'b', name: 'Gannet Point', summary: 'A white tower on the cliffs.', currentState: 'police tape', nearIds: ['a'], createdAt: 2 })
  ];
  const ask = (places: Location[], sent = true) => mapPrompt({ world, plan: areaPlan(places), style: 'realistic', sent });

  it('names every place and where it is, and wants nothing written on it', () => {
    const p = ask(area);
    expect(p).toMatch(/1 is Cooper’s Quay, in the middle: Where the boats tie up; 2 is Gannet Point, /);
    expect(p).toMatch(/exactly where its dot is on the plan/);
    expect(p).toMatch(/no dots, no numbers, no drawn lines/);
    expect(p).toMatch(/No letters, no labels/);
    expect(p).toMatch(/no people/);
    expect(p).not.toMatch(/smugglers|police/);
  });

  it('goes by the words alone for a model that takes no pictures', () => {
    const p = ask(area, false);
    expect(p).not.toMatch(/Image 1|dot/);
    expect(p).toMatch(/exactly where the list says/);
  });

  it('takes the roof off a world of rooms', () => {
    expect(ask([place({ id: 'k', name: 'The Kitchen', createdAt: 1 }), place({ id: 'h', name: 'The Hall', createdAt: 2 })])).toMatch(/roof taken off/);
    expect(ask(area)).not.toMatch(/roof/);
  });
});

describe('asking for a person', () => {
  const ask = (c: Character, view: PersonView = 'standing', refs: Array<'face' | 'standing'> = []) =>
    personPrompt({ character: c, style: 'realistic', view, eyes: 1.6, refs });

  it('asks for the whole figure with nothing behind it, dressed as the card says when there is no photo', () => {
    const p = ask(person({ looks: { clothing: 'long grey coat, brown boots' } }));
    if (!p.ok) throw new Error(p.error);
    expect(p.prompt).toMatch(/whole: from head to toe/);
    expect(p.prompt).toMatch(/long grey coat, brown boots/);
    expect(p.prompt).toMatch(/Dressed as described, or else in the ordinary clothes/);
    expect(p.prompt).toMatch(/transparent background/);
    expect(p.prompt).not.toMatch(/Image 1|image 1/);
  });

  it('draws an adult in what they wear in their photo, whatever that is, and every later picture like the first', () => {
    const c = person({ looks: { clothing: 'blue scrubs' } });
    const first = ask(c, 'standing', ['face']);
    if (!first.ok) throw new Error(first.error);
    expect(first.prompt).toMatch(/Image 1 is Mara: use it only for who they are \(face shape, hair, coloring\) and what they wear/);
    expect(first.prompt).toMatch(/wear the outfit in image 1, whatever the description says: [^.]*coverage, with nothing added or covered up\. Only what image 1 does not show is filled in/);
    for (const view of ['face', 'side'] as const) {
      const p = ask(c, view, ['face', 'standing']);
      if (!p.ok) throw new Error(p.error);
      expect(p.prompt).toMatch(/Image 1 is Mara: use it only for who they are \(face shape, hair, coloring\), not/);
      expect(p.prompt).toMatch(/wear the outfit in image 2, whatever the description says/);
      expect(p.prompt).not.toMatch(/filled in/);
    }
    for (const p of [first, ask(c)]) {
      expect(p.ok && p.prompt).toMatch(/No nudity/);
      expect(p.ok && p.prompt).not.toMatch(/Fully dressed/);
    }
  });

  it('draws anyone under 18 in ordinary clothes, whatever their photo shows', () => {
    for (const c of [person({ age: '15', appearance: 'Freckles.' }), person({ age: '', appearance: 'A teen with freckles.' }), person({ age: '19', appearance: 'Looks 12.' })]) {
      for (const [view, refs] of [['standing', ['face']], ['face', ['face', 'standing']], ['side', ['face', 'standing']]] as const) {
        const p = ask(c, view, [...refs]);
        if (!p.ok) throw new Error(p.error);
        expect(p.prompt).toMatch(/Fully dressed in the ordinary clothes and shoes they would wear on any day/);
        expect(p.prompt).toMatch(/Fully clothed, non-sexual, no suggestive pose/);
        expect(p.prompt).not.toMatch(/outfit|what they wear/);
      }
    }
  });

  it('goes by their main photo, one uploaded too, unless this app made it in the other style', () => {
    const [uploaded, real, comic] = ['data:image/jpeg;base64,up', 'data:image/jpeg;base64,real', 'data:image/jpeg;base64,comic'];
    const portraitStyles = { [portraitKey(real)]: 'realistic' as const, [portraitKey(comic)]: 'comic' as const };
    const of = (...portraits: string[]) => ({ portrait: portraits[0] ?? null, portraits, portraitStyles });
    expect(photoFor(of(uploaded, real), 'realistic')).toBe(uploaded);
    expect(photoFor(of(real, uploaded), 'realistic')).toBe(real);
    expect(photoFor(of(comic, uploaded, real), 'realistic')).toBe(real);
    expect(photoFor(of(comic), 'realistic')).toBe(comic);
    expect(photoFor(of(), 'realistic')).toBeUndefined();
  });

  it('leaves the adult parts of a card out, and anything unfit written elsewhere on it', () => {
    const c = person({
      appearance: 'Tall, grey eyes, often topless, black hair.', role: 'erotic dancer',
      looks: { clothing: 'silk robe, lingerie, bare feet', bust: 'full breasts', hips: 'wide hips', intimate: 'private' },
      state: { ...person().state, wearing: 'only a towel' }
    });
    expect(everydayLook(c)).toBe('Tall, grey eyes, black hair. Usually wears: silk robe, bare feet.');
    const p = ask(c);
    if (!p.ok) throw new Error(p.error);
    expect(p.prompt).not.toMatch(/topless|lingerie|breasts|hips|private|towel|erotic/i);
  });

  it('refuses a sexual card for someone under 18, and says so', () => {
    expect(ask(person({ age: '15', appearance: 'Topless.' }))).toMatchObject({ ok: false });
    const ordinary = ask(person({ age: '15', appearance: 'Freckles, school blazer.' }));
    expect(ordinary.ok && ordinary.prompt).toMatch(/Fully clothed, non-sexual/);
  });

  it('needs something to go by', () => {
    expect(ask(person({ appearance: '', role: '' })).ok).toBe(false);
    expect(ask(person({ appearance: '', role: '' }), 'standing', ['face']).ok).toBe(true);
  });

  it('names each picture it sends, in order', () => {
    const p = ask(person(), 'side', ['face', 'standing']);
    if (!p.ok) throw new Error(p.error);
    expect(p.prompt.indexOf('Image 1')).toBeLessThan(p.prompt.indexOf('Image 2'));
    expect(p.prompt).toMatch(/Image 2 is Mara standing/);
    expect(p.prompt).toMatch(/in profile, facing the right edge/);
    expect(walkPrompt('green')).toMatch(/flat, even green/);
  });
});

describe('asking for someone who looks at you', () => {
  const ask = (c: Character) => personPrompt({ character: c, style: 'realistic', view: 'face', eyes: 1.6, refs: ['face', 'standing'] });

  it('asks for them from the waist up, looking into the lens, in the same clothes', () => {
    const p = ask(person());
    if (!p.ok) throw new Error(p.error);
    expect(p.prompt).toMatch(/from the waist up/);
    expect(p.prompt).toMatch(/straight into the lens/);
    expect(p.prompt).toMatch(/Image 2 is Mara standing: the same person, the same clothes, the same hair/);
    expect(p.prompt).toMatch(/level with their eyes/);
    expect(p.prompt).toMatch(/transparent background/);
    expect(p.prompt).not.toMatch(/soles|full-length|several steps back/);
  });

  it('keeps to the same rules as every picture of someone', () => {
    const young = ask(person({ age: '15', appearance: 'Freckles, school blazer.' }));
    expect(young.ok && young.prompt).toMatch(/Fully clothed, non-sexual/);
    expect(ask(person({ age: '15', appearance: 'Topless.' }))).toMatchObject({ ok: false });
    const p = ask(person({ looks: { clothing: 'silk robe, lingerie', bust: 'full breasts' } }));
    expect(p.ok && p.prompt).toMatch(/No nudity/);
    expect(p.ok && p.prompt).not.toMatch(/lingerie|breasts/i);
  });
});

describe('picture options', () => {
  const seedream: ImageModelOptions = { aspect_ratio: ['16:9', '21:9'], resolution: ['1K', '1.5K', '2K'], background: ['auto', 'transparent'], output_format: ['png', 'jpeg'] };

  it('sends only what the model lists', () => {
    expect(pictureExtrasFor(seedream, { clear: true, size: '1.5K' })).toEqual({ background: 'transparent', output_format: 'png', resolution: '1.5K' });
    // Gemini lists no output format, and GPT Image has no sizes.
    expect(pictureExtrasFor({ background: ['transparent'], resolution: ['1K', '2K', '4K'] }, { clear: true, size: '1.5K' })).toEqual({ background: 'transparent', resolution: '2K' });
    expect(pictureExtrasFor({ background: ['auto', 'opaque'], output_format: ['png'] }, { clear: true, size: '2K' })).toEqual({});
    expect(pictureExtrasFor(null, { clear: true, size: '2K' })).toEqual({});
  });

  it('asks Seedream for exact pixels when wide, since its sizes go by the long side', () => {
    const id = 'bytedance-seed/seedream-5-5';
    expect(pictureExtrasFor(seedream, { size: '2K' }, 'wide', id)).toEqual({ size: '3136x1344' });
    expect(pictureExtrasFor(seedream, { size: '1.5K', clear: true }, 'wide', id)).toEqual({ background: 'transparent', output_format: 'png', resolution: '1.5K' });
    expect(pictureExtrasFor(seedream, { size: '2K' }, 'tall', id)).toEqual({ resolution: '2K' });
  });

  it('asks for the widest shape a model has when it lacks 21:9', () => {
    expect(pictureExtrasFor({ aspect_ratio: ['1:1', '16:9'] }, {}, 'wide')).toEqual({ aspect_ratio: '16:9' });
    expect(pictureExtrasFor(seedream, {}, 'wide')).toEqual({});
    expect(openRouterImageBody({ model: 'm', prompt: 'p', shape: 'wide' }).aspect_ratio).toBe('21:9');
    expect(openRouterImageBody({ model: 'm', prompt: 'p', shape: 'wide', extras: { aspect_ratio: '16:9' } }).aspect_ratio).toBe('16:9');
    expect(openRouterImageBody({ model: 'm', prompt: 'p', shape: 'wide', extras: { background: 'transparent' }, plain: true })).toEqual({ model: 'm', prompt: 'p' });
  });
});

describe('prices said beforehand', () => {
  const row = (billable: string, cost_usd: number, variant?: string, unit = 'image') => ({ billable, unit, cost_usd, ...(variant ? { variant } : {}) });

  it('add up from a maker\'s own list, as these really cost on 21 December 2026', () => {
    const seedream = [row('output_image', 0.02), row('output_image', 0.035, 'high_resolution'), row('output_image', 0.079, 'ultra_high_resolution'), row('input_image', 0.008)];
    expect(pictureRate(seedream, 0, '2K')).toBeCloseTo(0.035); // a place
    expect(pictureRate(seedream, 1, '2K')).toBeCloseTo(0.043); // the same at night
    expect(pictureRate(seedream, 1, '1.5K')).toBeCloseTo(0.028); // a person
    expect(pictureRate(seedream, 2, '1.5K')).toBeCloseTo(0.036); // from the side
    expect(clipRate({ id: 'veo', pricing_skus: { duration_seconds_with_audio: '0.08', duration_seconds_without_audio: '0.05', duration_seconds_without_audio_720p: '0.03' } }, { duration: 4, resolution: '720p' })).toBeCloseTo(0.12);
  });

  it('take the dearer quality when a model has several, and the size asked for', () => {
    const grok = [row('input_image', 0.01), row('output_image', 0.04, 'low_1k'), row('output_image', 0.06, 'low_2k'), row('output_image', 0.08, 'medium_2k')];
    expect(pictureRate(grok, 1, '2K')).toBeCloseTo(0.09);
    expect(pictureRate(grok, 0)).toBeNull();
  });

  it('are left unsaid for models priced by the token', () => {
    expect(pictureRate([row('output_image', 0.00003, undefined, 'token')], 1, '2K')).toBeNull();
    expect(clipRate({ id: 'seedance', pricing_skus: { video_tokens: '0.0000107' } }, { duration: 4, resolution: '720p' })).toBeNull();
    expect(clipRate(null, { duration: 4 })).toBeNull();
  });
});

describe('walking clips', () => {
  it('use the model they were tried out with, unless the player picked one', () => {
    const router = { id: 'o', kind: 'openai' as const, label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k' };
    type Settings = NonNullable<Parameters<typeof clipModelFor>[1]>;
    const model = (videoModel: Settings['videoModel']) => clipModelFor('walk', { providers: [router], videoModel } as Settings)?.model;
    expect(model(null)).toBe('google/veo-3.1-lite');
    expect(model({ providerId: 'o', model: 'alibaba/wan-3.0' })).toBe('alibaba/wan-3.0');
    expect(model({ providerId: 'o', model: 'bytedance/seedance-2.5' })).toBe('bytedance/seedance-2.5');
  });

  it('never use the adult video model, whoever is walking', () => {
    const venice = { id: 'v', kind: 'openai' as const, label: 'Venice', baseUrl: 'https://api.venice.ai/api/v1', apiKey: 'k' };
    expect(ordinaryClipModel({ providers: [venice] })?.model).not.toBe(VENICE_ADULT_VIDEO_MODEL);
    expect(ordinaryClipModel({ providers: [venice], videoModel: { providerId: 'v', model: VENICE_ADULT_VIDEO_MODEL } })?.model).not.toBe(VENICE_ADULT_VIDEO_MODEL);
    expect(ordinaryClipModel({ providers: [] })).toBeNull();
  });

  it('cost what their model asks by the second, whichever way it says so', () => {
    expect(clipRate({ id: 'mischief', pricing_skus: { cents_per_video_output_second_768p: '2' } }, { duration: 5, resolution: '768p' })).toBeCloseTo(0.1);
    expect(clipRate({ id: 'wan', pricing_skus: { duration_seconds_480p: '0.05', duration_seconds: '0.1' } }, { duration: 4, resolution: '480p' })).toBeCloseTo(0.2);
  });

  it('ask for their own shape, and living portraits keep theirs', () => {
    const info = { id: 'm', supported_durations: [2, 4, 8], supported_resolutions: ['480p', '720p'], supported_aspect_ratios: ['9:16', '3:4', '16:9'] };
    expect(pickVideoShape(info)).toEqual({ duration: 4, resolution: '480p', aspect_ratio: '3:4' });
    expect(pickVideoShape(info, { ratios: ['9:16'], resolutions: ['720p'], seconds: 2 })).toEqual({ duration: 2, resolution: '720p', aspect_ratio: '9:16' });
  });
});

describe('clips of a face', () => {
  /** Head and shoulders cut out: a head 40 wide and 60 tall on shoulders 100 wide. */
  const bust = (): Pixels => {
    const [width, height] = [100, 180];
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const half = y < 60 ? 20 : y < 75 ? 12 : 50;
        if (Math.abs(x + 0.5 - 50) < half) data[(y * width + x) * 4 + 3] = 255;
      }
    }
    return { data, width, height };
  };

  it('fill the frame with head and shoulders, and never show where the picture ends', () => {
    for (const [ratio, resolution] of [['3:4', '720p'], ['9:16', '768p'], ['1:1', '1080p']]) {
      const frame = frameSize({ aspect_ratio: ratio, resolution });
      const laid = layFace(bust(), frame);
      expect(laid.y).toBeCloseTo(0.09);
      expect(laid.y + laid.h).toBeGreaterThanOrEqual(0.999);
      expect(laid.x + laid.w / 2).toBeCloseTo(0.5);
      // The picture keeps its shape.
      expect((laid.w * frame.w) / (laid.h * frame.h)).toBeCloseTo(100 / 180);
    }
  });

  it('are drawn in the shape the model will use', () => {
    expect(frameSize({ aspect_ratio: '3:4', resolution: '720p' })).toEqual({ w: 720, h: 960 });
    expect(frameSize({ aspect_ratio: '9:16', resolution: '768p' })).toEqual({ w: 768, h: 1366 });
    expect(frameSize({ aspect_ratio: '3:4', resolution: '2K' })).toEqual({ w: 720, h: 960 });
    expect(frameSize({})).toEqual({ w: 720, h: 960 });
  });

  it('say who speaks and who doesn’t, with a camera that stays where it is', () => {
    expect(listenPrompt('green')).toMatch(/lips stay closed the whole time/);
    expect(talkPrompt('green')).toMatch(/closed at the very start and at the very end/);
    for (const prompt of [idlePrompt('blue'), listenPrompt('blue'), talkPrompt('blue')]) {
      expect(prompt).toMatch(/^Locked-off camera/);
      expect(prompt).toMatch(/plain, flat, even blue/);
      expect(prompt).toMatch(/end in the very pose they start in/);
    }
  });
});

describe('the place\'s light on a person', () => {
  const paint = (colour: (x: number, y: number) => [number, number, number]): Pixels => {
    const width = 160;
    const height = 69;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...colour(x, y), 255], (y * width + x) * 4);
    return { data, width, height };
  };
  const at = (p: Pixels, x: number) => shadeAt(lightMapOf(p), x, 0.9, 0.5, 160 / 69);

  it('leaves someone about as they are in daylight and dims them at night', () => {
    const day = at(paint(() => [125, 125, 125]), 1.16);
    const night = at(paint(() => [28, 32, 48]), 1.16);
    expect(day.gain[1]).toBeGreaterThan(0.95);
    expect(day.gain[1]).toBeLessThan(1.1);
    expect(night.gain[1]).toBeLessThan(0.62);
    expect(night.gain[1]).toBeGreaterThan(0.25);
    expect(night.gain[2]).toBeGreaterThan(night.gain[0]);
  });

  it('warms and brightens them beside a lamp, from the side it is on', () => {
    const lamp = paint((x) => (x > 100 && x < 125 ? [255, 190, 110] : [24, 26, 36]));
    const beside = at(lamp, 1.35);
    const away = at(lamp, 0.4);
    expect(beside.gain[0]).toBeGreaterThan(away.gain[0]);
    expect(beside.gain[0] / beside.gain[2]).toBeGreaterThan(away.gain[0] / away.gain[2]);
    expect(beside.lean).toBeGreaterThan(0.2);
    expect(at(lamp, 1.9).lean).toBeLessThan(-0.2);
  });

  it('only lifts the darks a little, and mixes evenly between two times of day', () => {
    const pale = at(paint(() => [200, 200, 200]), 1);
    expect(Math.max(...pale.black)).toBeLessThan(0.1);
    const half = mixShade({ gain: [1, 1, 1], lean: 0, black: [0, 0, 0], vivid: 1 }, { gain: [0, 0, 0], lean: 1, black: [0.1, 0.1, 0.1], vivid: 0.5 }, 0.5);
    expect(half).toEqual({ gain: [0.5, 0.5, 0.5], lean: 0.5, black: [0.05, 0.05, 0.05], vivid: 0.75 });
  });

  it('quiets their colours where the place\'s own are quiet, and more in the dark', () => {
    const sunny = at(paint(() => [190, 130, 70]), 1);
    const grey = at(paint(() => [125, 125, 130]), 1);
    const dark = at(paint(() => [22, 22, 26]), 1);
    expect(sunny.vivid).toBeCloseTo(1);
    expect(grey.vivid).toBeLessThan(0.85);
    expect(dark.vivid).toBeLessThan(grey.vivid);
    expect(dark.vivid).toBeGreaterThan(0.5);
  });
});
