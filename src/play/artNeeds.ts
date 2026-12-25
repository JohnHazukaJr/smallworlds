import { artId, isClip, madeFrom, sourceOf, type SceneArtKind } from './artRows';

/**
 * Which pictures a scene can use, the order they are made in, and what they will cost. No database
 * and no network here, so it can be tested.
 */

/** One picture to make. */
export interface ArtJob {
  /** From `artId`, so the same picture is never asked for twice. */
  id: string;
  kind: SceneArtKind;
  ownerId: string;
  /** Whose or what it is, to say what is being made. */
  name: string;
}

export interface Named {
  id: string;
  name: string;
}

export const artJob = (kind: SceneArtKind, who: Named): ArtJob => ({ id: artId(kind, who.id), kind, ownerId: who.id, name: who.name });

/** What to call a picture while it is being made. */
export function jobTitle(job: Pick<ArtJob, 'kind' | 'name'>): string {
  const name = job.name.trim() || 'someone';
  switch (job.kind) {
    case 'night': return `${name} at night`;
    case 'front': return `the foreground of ${name}`;
    case 'face': return `${name} up close`;
    case 'side': return `${name} from the side`;
    case 'idle': return `${name} standing at ease`;
    case 'walk': return `${name} walking`;
    case 'listen': return `${name} listening`;
    case 'talk': return `${name} talking`;
    case 'map': return 'the map';
    default: return name;
  }
}

/** Everything a place can have, best first. */
export const placeJobs = (place: Named): ArtJob[] => [artJob('place', place), artJob('night', place), artJob('front', place)];

/** What the player has switched on: walking clips, looking people in the face, faces that move, and people who stand at ease. */
export interface PersonParts {
  walks: boolean;
  faces: boolean;
  living: boolean;
  idles: boolean;
}

/**
 * Everything a person can have. The side view is only there to walk from. Nobody looks the player's
 * own character in the face: the scene is seen through their eyes.
 */
export const personJobs = (who: Named & { isPlayer?: boolean }, has: PersonParts): ArtJob[] => {
  const faces = has.faces && !who.isPlayer;
  return [
    artJob('standing', who), ...(faces ? [artJob('face', who)] : []),
    ...(faces && has.living ? [artJob('listen', who), artJob('talk', who)] : []),
    ...(has.idles ? [artJob('idle', who)] : []),
    ...(has.walks ? [artJob('side', who), artJob('walk', who)] : [])
  ];
};

/**
 * Everything one scene can use, in the order worth waiting for: the place and the people first,
 * so the scene can open, then their faces, the night and the foreground, and the clips, which take
 * the longest.
 */
export function sceneJobs(opts: { place: Named | null; people: ReadonlyArray<Named & { isPlayer?: boolean }> } & PersonParts): ArtJob[] {
  const place = opts.place ? placeJobs(opts.place) : [];
  const people = opts.people.flatMap((p) => personJobs(p, opts));
  const of = (...kinds: SceneArtKind[]) => people.filter((j) => kinds.includes(j.kind));
  return [...place.slice(0, 1), ...of('standing'), ...of('face'), ...place.slice(1), ...of('listen', 'talk'), ...of('idle'), ...of('side', 'walk')];
}

/** The jobs with whatever they are made from put in front of them, unless it is there already. */
export function withSources(jobs: readonly ArtJob[], have: ReadonlySet<string>): ArtJob[] {
  const out = new Map<string, ArtJob>();
  const add = (job: ArtJob) => {
    const from = sourceOf(job.kind);
    if (from) {
      const source = artJob(from, { id: job.ownerId, name: job.name });
      if (!have.has(source.id)) add(source);
    }
    if (!out.has(job.id)) out.set(job.id, job);
  };
  jobs.forEach(add);
  return [...out.values()];
}

/** The next jobs to start, at most `room` of them. One waits while what it is made from is on its way. */
export function startable<T extends ArtJob & { state: string }>(jobs: readonly T[], room: number): T[] {
  const onItsWay = new Set(jobs.filter((j) => j.state !== 'failed').map((j) => j.id));
  return jobs.filter((j) => {
    if (j.state !== 'waiting') return false;
    const from = sourceOf(j.kind);
    return !from || !onItsWay.has(artId(from, j.ownerId));
  }).slice(0, Math.max(0, room));
}

/** Everything that can't be made without this one. */
export function after(job: Pick<ArtJob, 'kind' | 'ownerId'>): Set<string> {
  return new Set(madeFrom(job.kind).map((k) => artId(k, job.ownerId)));
}

// ---------- what it costs ----------

/** What each kind of picture costs in US dollars. Null when nobody can say beforehand. */
export type ArtPrices = Record<SceneArtKind, number | null>;

/** What earlier pictures of this kind from this model really cost, on average. */
export function pastPrice(
  rows: ReadonlyArray<{ kind: SceneArtKind; model: string; cost?: number }>, kind: SceneArtKind, model: string
): number | null {
  const paid = rows.filter((r) => r.kind === kind && r.model === model && !!r.cost).map((r) => r.cost ?? 0);
  return paid.length ? paid.reduce((a, b) => a + b, 0) / paid.length : null;
}

/** "about $0.21", or what can be said when a model gives no price beforehand. */
export function priceText(jobs: ReadonlyArray<Pick<ArtJob, 'kind'>>, prices: ArtPrices | null): string {
  if (!prices || jobs.length === 0) return '';
  const known = jobs.map((j) => prices[j.kind]).filter((p): p is number => p !== null);
  const total = `$${Math.max(0.01, known.reduce((a, b) => a + b, 0)).toFixed(2)}`;
  if (known.length === jobs.length) return `about ${total}`;
  const clipsOnly = jobs.every((j) => prices[j.kind] !== null || isClip(j.kind));
  if (known.length && clipsOnly) return `about ${total}, and more for the clips`;
  return 'your picture model gives no price beforehand';
}
