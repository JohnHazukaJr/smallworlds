import { describe, expect, it } from 'vitest';
import { after, artJob, jobTitle, pastPrice, personJobs, priceText, sceneJobs, startable, withSources, type ArtPrices } from './artNeeds';

const quay = { id: 'q', name: 'The Quay' };
const mara = { id: 'm', name: 'Mara' };
const jo = { id: 'j', name: 'Jo' };
const you = { id: 'you', name: 'Rowan', isPlayer: true };
const ids = (jobs: Array<{ id: string }>) => jobs.map((j) => j.id);
const all = { walks: true, faces: true, living: true, idles: true };
const some = { ...all, living: false, idles: false };
const none = { walks: false, faces: false, living: false, idles: false };

describe('what a scene needs', () => {
  it('the place and the people come first, so the scene can open', () => {
    expect(ids(sceneJobs({ place: quay, people: [mara, jo], ...some }))).toEqual([
      'place:q', 'standing:m', 'standing:j', 'face:m', 'face:j', 'night:q', 'front:q', 'side:m', 'walk:m', 'side:j', 'walk:j'
    ]);
    expect(ids(sceneJobs({ place: quay, people: [mara], ...all }))).toEqual([
      'place:q', 'standing:m', 'face:m', 'night:q', 'front:q', 'listen:m', 'talk:m', 'idle:m', 'side:m', 'walk:m'
    ]);
    // Without their face there is nothing for its clips to be made from.
    expect(ids(sceneJobs({ place: null, people: [mara], ...none, living: true }))).toEqual(['standing:m']);
  });

  it('never the player’s own face: the scene is seen through their eyes', () => {
    expect(ids(sceneJobs({ place: null, people: [you, mara], ...all, walks: false }))).toEqual([
      'standing:you', 'standing:m', 'face:m', 'listen:m', 'talk:m', 'idle:you', 'idle:m'
    ]);
  });

  it('asks for what a picture is made from first, once, unless it is there', () => {
    expect(ids(withSources([artJob('walk', mara)], new Set()))).toEqual(['standing:m', 'side:m', 'walk:m']);
    expect(ids(withSources([artJob('walk', mara)], new Set(['side:m'])))).toEqual(['walk:m']);
    expect(ids(withSources([artJob('face', mara)], new Set()))).toEqual(['standing:m', 'face:m']);
    expect(ids(withSources([artJob('talk', mara)], new Set()))).toEqual(['standing:m', 'face:m', 'talk:m']);
    expect(ids(withSources(personJobs(mara, some), new Set(['standing:m'])))).toEqual(['standing:m', 'face:m', 'side:m', 'walk:m']);
  });

  it('says what is being made in plain words', () => {
    expect((['place', 'night', 'front'] as const).map((kind) => jobTitle(artJob(kind, quay)))).toEqual([
      'The Quay', 'The Quay at night', 'the foreground of The Quay'
    ]);
    expect((['standing', 'face', 'idle', 'walk', 'listen', 'talk'] as const).map((kind) => jobTitle(artJob(kind, mara)))).toEqual([
      'Mara', 'Mara up close', 'Mara standing at ease', 'Mara walking', 'Mara listening', 'Mara talking'
    ]);
  });
});

describe('what can start', () => {
  const waiting = sceneJobs({ place: quay, people: [mara], ...some }).map((j) => ({ ...j, state: 'waiting' }));

  it('waits for the picture something is made from', () => {
    expect(ids(startable(waiting, 9))).toEqual(['place:q', 'standing:m']);
    const placeDone = waiting.filter((j) => j.id !== 'place:q');
    expect(ids(startable(placeDone, 9))).toEqual(['standing:m', 'night:q', 'front:q']);
    expect(ids(startable(placeDone, 2))).toEqual(['standing:m', 'night:q']);
    expect(startable(waiting, 0)).toEqual([]);
  });

  it('never starts one twice, and knows what falls away with a failure', () => {
    const making = waiting.map((j) => (j.id === 'place:q' ? { ...j, state: 'making' } : j));
    expect(ids(startable(making, 9))).toEqual(['standing:m']);
    expect([...after({ kind: 'standing', ownerId: 'm' })]).toEqual(['face:m', 'side:m', 'idle:m', 'walk:m', 'listen:m', 'talk:m']);
    expect([...after({ kind: 'face', ownerId: 'm' })]).toEqual(['listen:m', 'talk:m']);
  });
});

describe('the price', () => {
  const prices: ArtPrices = { place: 0.043, night: 0.043, front: 0.028, standing: 0.028, face: 0.036, side: 0.036, idle: 0.1, walk: 0.12, listen: 0.1, talk: 0.1, map: 0.035 };
  const jobs = sceneJobs({ place: quay, people: [mara], ...some });

  it('adds up, and is honest about what it does not know', () => {
    expect(priceText(jobs, prices)).toBe('about $0.33');
    expect(priceText(jobs, { ...prices, walk: null })).toBe('about $0.21, and more for the clips');
    expect(priceText(jobs, { ...prices, place: null })).toBe('your picture model gives no price beforehand');
    expect(priceText([], prices)).toBe('');
    expect(priceText(jobs, null)).toBe('');
  });

  it('goes by what earlier ones really cost', () => {
    const row = (model: string, cost?: number) => ({ kind: 'standing' as const, model, ...(cost ? { cost } : {}) });
    const rows = [row('a', 0.02), row('a', 0.04), row('b', 9), row('a')];
    expect(pastPrice(rows, 'standing', 'a')).toBeCloseTo(0.03);
    expect(pastPrice(rows, 'walk', 'a')).toBeNull();
  });
});
