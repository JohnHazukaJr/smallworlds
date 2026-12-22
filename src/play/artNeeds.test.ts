import { describe, expect, it } from 'vitest';
import { after, artJob, jobTitle, pastPrice, personJobs, priceText, sceneJobs, startable, withSources, type ArtPrices } from './artNeeds';

const quay = { id: 'q', name: 'The Quay' };
const mara = { id: 'm', name: 'Mara' };
const jo = { id: 'j', name: 'Jo' };
const ids = (jobs: Array<{ id: string }>) => jobs.map((j) => j.id);

describe('what a scene needs', () => {
  it('the place and the people come first, so the scene can open', () => {
    expect(ids(sceneJobs({ place: quay, people: [mara, jo], walks: true }))).toEqual([
      'place:q', 'standing:m', 'standing:j', 'night:q', 'front:q', 'side:m', 'walk:m', 'side:j', 'walk:j'
    ]);
    expect(ids(sceneJobs({ place: null, people: [mara], walks: false }))).toEqual(['standing:m']);
  });

  it('asks for what a picture is made from first, once, unless it is there', () => {
    expect(ids(withSources([artJob('walk', mara)], new Set()))).toEqual(['standing:m', 'side:m', 'walk:m']);
    expect(ids(withSources([artJob('walk', mara)], new Set(['side:m'])))).toEqual(['walk:m']);
    expect(ids(withSources(personJobs(mara, true), new Set(['standing:m'])))).toEqual(['standing:m', 'side:m', 'walk:m']);
  });

  it('says what is being made in plain words', () => {
    expect((['place', 'night', 'front', 'walk'] as const).map((kind) => jobTitle(artJob(kind, quay)))).toEqual([
      'The Quay', 'The Quay at night', 'the foreground of The Quay', 'The Quay walking'
    ]);
  });
});

describe('what can start', () => {
  const waiting = sceneJobs({ place: quay, people: [mara], walks: true }).map((j) => ({ ...j, state: 'waiting' }));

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
    expect([...after({ kind: 'standing', ownerId: 'm' })]).toEqual(['side:m', 'walk:m']);
  });
});

describe('the price', () => {
  const prices: ArtPrices = { place: 0.043, night: 0.043, front: 0.028, standing: 0.028, side: 0.036, walk: 0.12, map: 0.035 };
  const jobs = sceneJobs({ place: quay, people: [mara], walks: true });

  it('adds up, and is honest about what it does not know', () => {
    expect(priceText(jobs, prices)).toBe('about $0.30');
    expect(priceText(jobs, { ...prices, walk: null })).toBe('about $0.18, and more for the walking clips');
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
