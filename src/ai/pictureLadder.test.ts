import { describe, expect, it } from 'vitest';
import type { Character, ProviderConfig } from '../types';
import { AIError } from './client';
import { openRouterImageBody, requestDownTheLadder, type PictureLevel, type PictureModel } from './image';
import { tamerPhotos } from './messages';

const provider = { id: 'or', kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k', label: 'OpenRouter' } as unknown as ProviderConfig;
const model = (id: string): PictureModel => ({ provider, model: id });
const main = model('openai/gpt-image-2.5-sunburst');
const backup = model('bytedance-seed/seedream-5-5');
const extra = model('black-forest-labs/flux.2-pro');
const level = (prompt: string, explicit: boolean): PictureLevel => ({ prompt, explicit, refs: [] });
const declined = () => new AIError('Your request was rejected by the safety system', 400);

/** A stand-in picture service: says no to what `refuses` picks, and keeps a log. */
function service(refuses: (m: PictureModel, l: PictureLevel) => unknown) {
  const log: string[] = [];
  return {
    log,
    request: async (m: PictureModel, l: PictureLevel) => {
      log.push(`${m.model.split('/')[0]}:${l.prompt}`);
      const err = refuses(m, l);
      if (err) throw err;
      return `url:${m.model}:${l.prompt}`;
    }
  };
}

const levels = [level('nude', true), level('covered', true), level('lingerie', true), level('outfit', false), level('ordinary', false)];

describe('a picture always comes back', () => {
  it('tries every model at a level before asking for less, and skips makers that never make explicit ones', async () => {
    const s = service((_m, l) => (['nude', 'covered'].includes(l.prompt) ? declined() : null));
    const made = await requestDownTheLadder({ chain: [main, backup, extra], levels, request: s.request });
    expect(made.level).toBe(2);
    expect(made.model).toBe(backup);
    expect(s.log).toEqual(['bytedance-seed:nude', 'black-forest-labs:nude', 'bytedance-seed:covered', 'black-forest-labs:covered', 'bytedance-seed:lingerie']);
  });

  it('asks a maker that rules explicit pictures out once the level is not explicit', async () => {
    const s = service((m, l) => (m !== main || l.explicit ? declined() : null));
    const made = await requestDownTheLadder({ chain: [main, backup], levels, request: s.request, max: 20 });
    expect(made.level).toBe(3);
    expect(made.model).toBe(main);
  });

  it('stops at the most requests allowed', async () => {
    const s = service(() => declined());
    await expect(requestDownTheLadder({ chain: [main, backup, extra], levels, request: s.request })).rejects.toThrow(/safety system/);
    expect(s.log).toHaveLength(8);
  });

  it('leaves out a model that fails rather than declines, and goes on', async () => {
    const s = service((m) => (m === backup ? new AIError('not found', 404) : null));
    const made = await requestDownTheLadder({ chain: [main, backup, extra], levels, request: s.request });
    expect(made.model).toBe(extra);
    expect(made.level).toBe(0);
    const s2 = service((m, l) => (m === backup ? new AIError('not found', 404) : l.explicit ? declined() : null));
    await requestDownTheLadder({ chain: [main, backup, extra], levels, request: s2.request, max: 20 });
    expect(s2.log.filter((l) => l.startsWith('bytedance-seed'))).toHaveLength(1);
  });

  it('gives the real failure when every model is broken', async () => {
    const s = service(() => new AIError('bad gateway', 502));
    await expect(requestDownTheLadder({ chain: [main, backup], levels, request: s.request })).rejects.toThrow('bad gateway');
  });

  it('stops at once when the key is out of credit or the request is stopped', async () => {
    const s = service(() => new AIError('payment required', 402));
    await expect(requestDownTheLadder({ chain: [backup, extra], levels, request: s.request })).rejects.toThrow('payment');
    expect(s.log).toHaveLength(1);
    const stop = service(() => new DOMException('Aborted', 'AbortError'));
    await expect(requestDownTheLadder({ chain: [backup, extra], levels, request: stop.request })).rejects.toThrow('Aborted');
    expect(stop.log).toHaveLength(1);
  });

  it('asks the chosen model when it is the only one, whatever it rules out', async () => {
    const s = service(() => null);
    const made = await requestDownTheLadder({ chain: [main], levels: levels.slice(0, 1), request: s.request });
    expect(made.model).toBe(main);
  });
});

describe('the tamer versions of a photo', () => {
  const mara = { id: 'm', name: 'Mara', age: '30' } as Character;

  it('steps down plainly from an intimate photo, ending on an ordinary one', () => {
    const steps = tamerPhotos(mara, 'Mara naked on the bed', true);
    expect(steps).toHaveLength(4);
    expect(steps[0]).toContain('nude, posed so that nothing explicit shows');
    expect(steps[1]).toContain('underwear or lingerie');
    expect(steps[2]).toContain('revealing outfit');
    expect(steps[3]).toContain('an ordinary photo of them');
  });

  it('keeps a mirror shot a mirror shot', () => {
    expect(tamerPhotos(mara, 'naked in the bathroom mirror', true)[1]).toContain('Mara in the mirror in underwear');
  });

  it('offers only an ordinary photo when the chat is not intimate or the photo is not sexual', () => {
    expect(tamerPhotos(mara, 'Mara naked on the bed', false)).toEqual(['Mara, an ordinary photo of them as they are right now']);
    expect(tamerPhotos(mara, 'Mara in a red dress', true)).toHaveLength(1);
  });

  it('has nothing to offer for a photo of what is in front of them', () => {
    expect(tamerPhotos(mara, 'the harbour at dusk', true)).toEqual([]);
  });
});

describe('each maker’s own strictness setting', () => {
  it('asks FLUX for its most tolerant screening for adults only, or a lower one when told', () => {
    const body = (adults: boolean, tolerance?: number) =>
      openRouterImageBody({ model: 'black-forest-labs/flux.2-pro', prompt: 'p', adults, tolerance }).provider;
    expect(body(true)).toEqual({ options: { 'black-forest-labs': { safety_tolerance: 6 } } });
    expect(body(true, 2)).toEqual({ options: { 'black-forest-labs': { safety_tolerance: 2 } } });
    expect(body(false)).toBeUndefined();
    expect(openRouterImageBody({ model: 'bytedance-seed/seedream-5-5', prompt: 'p', adults: true }).provider).toBeUndefined();
    expect(openRouterImageBody({ model: 'black-forest-labs/flux.2-pro', prompt: 'p', adults: true, plain: true }).provider).toBeUndefined();
  });
});
