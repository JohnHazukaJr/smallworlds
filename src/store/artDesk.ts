import { create } from 'zustand';
import { rememberedPortraitStyle } from '../ai/portrait';
import {
  makeClipArt, makeFrontArt, makeMapArt, makeNightArt, makePersonArt, makePlaceArt, type MadeArt
} from '../ai/sceneArt';
import { blobToDataUrl, db, guardStorage } from '../db';
import { AppError, classifyError, logAppError } from '../errors';
import { after, jobTitle, startable, withSources, type ArtJob } from '../play/artNeeds';
import { artId, madeFrom, type SceneArt, type SceneArtKind } from '../play/artRows';
import { eyesOf } from '../play/floor';
import { heightOf } from '../play/stature';

/**
 * Makes Play's pictures in the background, a few at a time, while the player goes on playing. It
 * belongs to no screen, so closing a sheet or changing layout doesn't stop it.
 */
export interface DeskJob extends ArtJob {
  worldId: string;
  state: 'waiting' | 'making' | 'failed';
  error?: unknown;
}

interface ArtDesk {
  jobs: DeskJob[];
  /** Something worth saying about the last picture, such as another model having made it. */
  note: string;
}

export const useArtDesk = create<ArtDesk>(() => ({ jobs: [], note: '' }));

/** Pictures made at the same time. More would only wait on the provider. */
const AT_ONCE = 3;
const running = new Map<string, AbortController>();

const setJobs = (change: (jobs: DeskJob[]) => DeskJob[]) => useArtDesk.setState((s) => ({ jobs: change(s.jobs) }));

/** Ask for pictures. Ones already on their way are left alone, and ones that failed start over. */
export async function makeArt(worldId: string, jobs: readonly ArtJob[]): Promise<void> {
  const have = new Set((await db.sceneArt.where('worldId').equals(worldId).primaryKeys()) as string[]);
  const wanted = withSources(jobs, have);
  setJobs((now) => {
    const onItsWay = new Set(now.filter((j) => j.state !== 'failed').map((j) => j.id));
    const fresh = wanted.filter((j) => !onItsWay.has(j.id));
    const again = new Set(fresh.map((j) => j.id));
    return [...now.filter((j) => !again.has(j.id)), ...fresh.map((j) => ({ ...j, worldId, state: 'waiting' as const }))];
  });
  useArtDesk.setState({ note: '' });
  pump();
}

/** Stop making pictures, or only one of them. One already sent for may still be paid for. */
export function stopArt(id?: string): void {
  setJobs((now) => now.filter((j) => j.state !== 'waiting' || (!!id && j.id !== id)));
  for (const [job, stop] of running) if (!id || job === id) stop.abort();
}

/** Clear what went wrong. */
export function dismissArt(id?: string): void {
  setJobs((now) => now.filter((j) => j.state !== 'failed' || (!!id && j.id !== id)));
}

function pump(): void {
  for (const job of startable(useArtDesk.getState().jobs, AT_ONCE - running.size)) {
    const stop = new AbortController();
    running.set(job.id, stop);
    setJobs((now) => now.map((j) => (j.id === job.id ? { ...j, state: 'making' as const } : j)));
    void run(job, stop);
  }
}

async function run(job: DeskJob, stop: AbortController): Promise<void> {
  try {
    await makeOne(job, stop.signal);
    setJobs((now) => now.filter((j) => j.id !== job.id));
  } catch (e) {
    const lost = after(job);
    if (!stop.signal.aborted) logPicture(job, e);
    // A bad key or an empty balance would only fail the rest the same way.
    const status = (e as { status?: unknown } | null)?.status;
    const stopAll = status === 401 || status === 402;
    setJobs((now) => now.flatMap((j) => {
      if (j.id === job.id) return stop.signal.aborted ? [] : [{ ...j, state: 'failed' as const, error: e }];
      return j.state === 'waiting' && (lost.has(j.id) || stopAll) ? [] : [j];
    }));
  } finally {
    running.delete(job.id);
    pump();
  }
}

/** For the problem list: what was being made and what the service said, without anyone's name. */
function logPicture(job: DeskJob, e: unknown): void {
  const { code, detail, userMessage } = classifyError(e);
  const said = detail || userMessage;
  const name = job.name.trim();
  logAppError(new AppError({ code, userMessage, detail: name ? said.replaceAll(name, '…') : said }), `play picture: ${job.kind}`);
}

/** One picture, from the cards as they are now, saved over the one before it. */
async function makeOne(job: DeskJob, signal: AbortSignal): Promise<void> {
  const world = await db.worlds.get(job.worldId);
  if (!world) return;
  const player = await db.characters.where('worldId').equals(world.id).filter((c) => c.isPlayer).first();
  const eyes = eyesOf(player && heightOf(player));
  const kept = async (kind: SceneArtKind): Promise<Blob> => {
    const row = await db.sceneArt.get(artId(kind, job.ownerId));
    if (!row) throw new AppError({ code: 'unknown', userMessage: `The picture ${jobTitle(job)} is made from is missing. Make that one first.` });
    return row.blob;
  };
  const shared = { world, style: rememberedPortraitStyle(), signal, onNote: (note: string) => useArtDesk.setState({ note }) };
  const place = async () => {
    const row = await db.locations.get(job.ownerId);
    if (!row) throw new AppError({ code: 'unknown', userMessage: 'That place is gone.' });
    return row;
  };
  const person = async () => {
    const row = await db.characters.get(job.ownerId);
    if (!row) throw new AppError({ code: 'unknown', userMessage: 'That person is gone.' });
    return row;
  };
  const make: Record<SceneArtKind, () => Promise<MadeArt>> = {
    place: async () => makePlaceArt({ ...shared, place: await place(), eyes }),
    night: async () => makeNightArt({ ...shared, place: await place(), day: await blobToDataUrl(await kept('place')) }),
    front: async () => makeFrontArt({ ...shared, place: await place(), day: await blobToDataUrl(await kept('place')) }),
    standing: async () => makePersonArt({ ...shared, character: await person(), view: 'standing', eyes }),
    face: async () => makePersonArt({ ...shared, character: await person(), view: 'face', eyes, standing: await blobToDataUrl(await kept('standing')) }),
    side: async () => makePersonArt({ ...shared, character: await person(), view: 'side', eyes, standing: await blobToDataUrl(await kept('standing')) }),
    idle: async () => makeClipArt('idle', { picture: await kept('standing'), signal }),
    walk: async () => makeClipArt('walk', { picture: await kept('side'), signal }),
    listen: async () => makeClipArt('listen', { picture: await kept('face'), signal }),
    talk: async () => makeClipArt('talk', { picture: await kept('face'), signal }),
    map: async () => makeMapArt({ ...shared, places: await db.locations.where('worldId').equals(world.id).toArray() })
  };
  const made = await make[job.kind]();
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  await keepArt({ worldId: world.id, ownerId: job.ownerId, kind: job.kind, ...made });
}

/** Save a finished picture. What was made from the one it replaces no longer fits, so that goes. */
export async function keepArt(made: Omit<SceneArt, 'id' | 'createdAt'>): Promise<void> {
  const row: SceneArt = { ...made, id: artId(made.kind, made.ownerId), createdAt: Date.now() };
  await guardStorage(() => db.transaction('rw', [db.sceneArt, db.characters, db.locations, db.worlds], async () => {
    // Its place or person may have been deleted while it was being made.
    const owner = await db.characters.get(row.ownerId) ?? await db.locations.get(row.ownerId) ?? await db.worlds.get(row.ownerId);
    if (!owner) return;
    await db.sceneArt.bulkDelete(madeFrom(row.kind).map((k) => artId(k, row.ownerId)));
    await db.sceneArt.put(row);
  }));
}

/** Delete one picture and what was made from it. */
export async function deleteArt(kind: SceneArtKind, ownerId: string): Promise<void> {
  await db.sceneArt.bulkDelete([kind, ...madeFrom(kind)].map((k) => artId(k, ownerId)));
}

// ---------- addresses ----------

const urls = new Map<string, { at: number; url: string }>();
/** Time enough for whoever still draws the old picture to have moved on. */
const LET_GO_MS = 10_000;

/** An address the page can show a kept picture from: one for each picture, for as long as the app is open. */
export function artUrl(row: Pick<SceneArt, 'id' | 'createdAt' | 'blob'>): string {
  const had = urls.get(row.id);
  if (had?.at === row.createdAt) return had.url;
  if (had) window.setTimeout(() => URL.revokeObjectURL(had.url), LET_GO_MS);
  const url = URL.createObjectURL(row.blob);
  urls.set(row.id, { at: row.createdAt, url });
  return url;
}
