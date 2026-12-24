import Dexie, { type EntityTable } from 'dexie';
import { formatUserError, logAppError } from './errors';
import { worldIdsInImport } from './importFile';
import { useApp } from './store/app';
import { deriveKey, encryptString, randomSalt } from './security/crypto';
import { getStoryKey, setStoryKey, storySealSuspended } from './security/storyKey';
import {
  SEALED_IMPORT_MESSAGE, STORY_TABLES, installStorySeal, isSealedRecord, openRecord, sealRecord
} from './security/storySeal';
import { isQuotaError, markStoragePressure } from './storage/quota';
import { WORLD_CHILD_TABLES, rowsMissingFrom, tombstoneFor, worldTombstones, type WorldRows } from './worldRows';
import type {
  World, Season, Episode, Turn, Character, Location, ContinuityFact, OpenThread, SeasonWrap,
  CalendarEvent, MessagePhoto, TextMessage, WorldEdit
} from './types';
import type { TurnCheckpoint } from './checkpoints';
import { artFromFile, type SceneArt, type SceneArtExport } from './play/artRows';

/**
 * A living avatar: a short looping clip of one character, made from their portrait.
 * Kept on this device only (too large to sync); a world file can carry them.
 */
export interface AvatarClip {
  id: string;
  worldId: string;
  characterId: string;
  blob: Blob;
  model: string;
  createdAt: number;
}

/** Sync entity tables that support soft-delete tombstones. */
export type SyncTableName =
  | 'worlds' | 'seasons' | 'episodes' | 'turns' | 'characters'
  | 'locations' | 'continuity' | 'threads' | 'wraps' | 'calendarEvents';

export interface Tombstone {
  /** `${table}:${id}` */
  key: string;
  table: SyncTableName;
  id: string;
  worldId?: string;
  seasonId?: string;
  episodeId?: string;
  deletedAt: number;
  payload: Record<string, unknown>;
}

export const db = new Dexie('small-worlds') as Dexie & {
  worlds: EntityTable<World, 'id'>;
  seasons: EntityTable<Season, 'id'>;
  episodes: EntityTable<Episode, 'id'>;
  turns: EntityTable<Turn, 'id'>;
  characters: EntityTable<Character, 'id'>;
  locations: EntityTable<Location, 'id'>;
  continuity: EntityTable<ContinuityFact, 'id'>;
  threads: EntityTable<OpenThread, 'id'>;
  wraps: EntityTable<SeasonWrap, 'id'>;
  calendarEvents: EntityTable<CalendarEvent, 'id'>;
  tombstones: EntityTable<Tombstone, 'key'>;
  /** Local undo history for "Suggest a change". Not synced. */
  worldEdits: EntityTable<WorldEdit, 'id'>;
  /** Local rewind checkpoints (see checkpoints.ts). Not synced. */
  checkpoints: EntityTable<TurnCheckpoint, 'id'>;
  /** Living avatar clips (see avatarClips.ts). Not synced, not sealed. */
  avatarClips: EntityTable<AvatarClip, 'id'>;
  /** The pictures Play is drawn from (see src/play/artRows.ts). Not synced, not sealed. */
  sceneArt: EntityTable<SceneArt, 'id'>;
  /** Beta messages with characters (see src/ai/messages.ts). Sealed, not synced. */
  messages: EntityTable<TextMessage, 'id'>;
  /** The opened photos of those chats, by message id. Sealed, not synced. */
  messagePhotos: EntityTable<MessagePhoto, 'id'>;
};

db.version(1).stores({
  worlds: 'id, updatedAt',
  seasons: 'id, worldId, [worldId+number]',
  episodes: 'id, seasonId, worldId, [seasonId+number]',
  turns: 'id, episodeId, worldId, createdAt',
  characters: 'id, worldId',
  continuity: 'id, worldId, seasonId',
  threads: 'id, worldId, seasonId',
  wraps: 'id, seasonId, worldId'
});

db.version(2).stores({
  locations: 'id, worldId'
});

db.version(3).stores({
  tombstones: 'key, table, deletedAt, worldId'
});

db.version(4).stores({
  calendarEvents: 'id, worldId, seasonId, storyDay'
});

db.version(5).stores({
  worldEdits: 'id, worldId, createdAt'
});

db.version(6).stores({
  checkpoints: 'id, episodeId, worldId'
});

db.version(7).stores({
  avatarClips: 'id, characterId, worldId'
});

// characterId is sealed with the rest of a message, so a thread is read by world and filtered.
db.version(8).stores({
  messages: 'id, worldId, createdAt'
});

db.version(9).stores({
  messagePhotos: 'id, worldId'
});

db.version(10).stores({
  sceneArt: 'id, worldId, ownerId'
});

installStorySeal(db);

const storyTableHandles = STORY_TABLES.map((name) => db.table(name));

/** Read every story row and write it back so the active story key seals plaintext. */
export async function resealStoryTables(): Promise<void> {
  if (!getStoryKey()) return;
  await db.transaction('rw', storyTableHandles, async () => {
    for (const name of STORY_TABLES) {
      const rows = await db.table(name).toArray();
      if (rows.length) await db.table(name).bulkPut(rows);
    }
  });
}

/** Snapshot decrypted rows, drop the story key, then write plaintext back. */
export async function unsealStoryTables(): Promise<void> {
  const snap: Record<string, unknown[]> = {};
  for (const name of STORY_TABLES) snap[name] = await db.table(name).toArray();
  setStoryKey(null);
  await db.transaction('rw', storyTableHandles, async () => {
    for (const name of STORY_TABLES) {
      const rows = snap[name];
      if (rows.length) await db.table(name).bulkPut(rows);
    }
  });
}

export const uid = () => crypto.randomUUID();

/** Run a Dexie write and flag storage pressure on QuotaExceededError. */
export async function guardStorage<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isQuotaError(e)) markStoragePressure();
    throw e;
  }
}

/**
 * Guarded write that surfaces a classified error instead of throwing.
 * Returns undefined on failure.
 */
export async function safeWrite<T>(
  fn: () => Promise<T>,
  onError?: (message: string) => void
): Promise<T | undefined> {
  try {
    return await guardStorage(fn);
  } catch (e) {
    logAppError(e, 'safeWrite');
    onError?.(formatUserError(e));
    return undefined;
  }
}

export interface TombstoneInput {
  table: SyncTableName;
  id: string;
  worldId?: string;
  seasonId?: string;
  episodeId?: string;
  payload?: unknown;
}

/**
 * Delete turns and record their tombstones in one transaction, then delete
 * again so a copy sync put back before the tombstone existed does not stay.
 */
export async function tombstoneAndDeleteTurns(turns: Turn[]): Promise<void> {
  if (turns.length === 0) return;
  const now = Date.now();
  const rows = await Promise.all(turns.map(async (turn) => ({
    key: `turns:${turn.id}`,
    table: 'turns' as const,
    id: turn.id,
    worldId: turn.worldId,
    episodeId: turn.episodeId,
    deletedAt: now,
    // Only the id: a deleted turn's text must not linger on disk or in the cloud.
    payload: { id: turn.id }
  })));
  const ids = turns.map((turn) => turn.id);
  await guardStorage(() => db.transaction('rw', db.turns, db.tombstones, async () => {
    await db.turns.bulkDelete(ids);
    await db.tombstones.bulkPut(rows);
    await db.turns.bulkDelete(ids);
  }));
}

export async function recordTombstones(items: TombstoneInput[]): Promise<void> {
  if (items.length === 0) return;
  const now = Date.now();
  // A tombstone keeps only what sync needs to delete the row elsewhere: never the deleted content.
  const rows = items.map((item) => ({
    key: `${item.table}:${item.id}`,
    table: item.table,
    id: item.id,
    worldId: item.worldId,
    seasonId: item.seasonId,
    episodeId: item.episodeId,
    deletedAt: now,
    payload: { id: item.id }
  }));
  await guardStorage(() => db.tombstones.bulkPut(rows));
}

/** Older tombstones kept whole deleted rows. Keep only their ids. */
export async function stripTombstonePayloads(): Promise<void> {
  await db.tombstones
    .filter((t) => !t.payload || typeof t.payload !== 'object' || Object.keys(t.payload as object).length !== 1)
    .modify((t) => { t.payload = { id: t.id }; });
}

export async function clearTombstones(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  await db.tombstones.bulkDelete(keys);
}

// ---------- Export / import (whole-world JSON for moving between devices) ----------

export interface WorldExport {
  format: 'small-worlds-world';
  version: 1;
  exportedAt: number;
  world: World;
  seasons: Season[];
  episodes: Episode[];
  turns: Turn[];
  characters: Character[];
  locations: Location[];
  continuity: ContinuityFact[];
  threads: OpenThread[];
  wraps: SeasonWrap[];
  calendarEvents?: CalendarEvent[];
  /** Living avatar clips, as data URLs. Only in files the author downloads. */
  avatarClips?: AvatarClipExport[];
  /** Beta messages with characters. Only present when there are some. */
  messages?: TextMessage[];
  /** Photos opened in those chats. Only in files the author downloads. */
  messagePhotos?: MessagePhoto[];
  /** The pictures Play is drawn from. Only in files the author downloads. */
  sceneArt?: SceneArtExport[];
}

export interface AvatarClipExport {
  id: string;
  characterId: string;
  model: string;
  createdAt: number;
  data: string;
}

/** Decoded by hand: the page's security policy does not let fetch() read data: URLs. */
export function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',');
  const head = dataUrl.slice(5, comma);
  const type = head.split(';')[0] || 'application/octet-stream';
  const body = dataUrl.slice(comma + 1);
  if (!head.includes(';base64')) return new Blob([decodeURIComponent(body)], { type });
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read a clip'));
    reader.readAsDataURL(blob);
  });
}

async function clipsForExport(worldId: string): Promise<AvatarClipExport[]> {
  const clips = await db.avatarClips.where('worldId').equals(worldId).toArray();
  return Promise.all(clips.map(async (c) => ({
    id: c.id, characterId: c.characterId, model: c.model, createdAt: c.createdAt, data: await blobToDataUrl(c.blob)
  })));
}

async function clipsFromImport(worldId: string, clips: AvatarClipExport[] | undefined): Promise<AvatarClip[]> {
  const out: AvatarClip[] = [];
  for (const c of clips ?? []) {
    if (!c || typeof c.data !== 'string' || !/^data:video\//.test(c.data)) continue;
    try {
      const blob = dataUrlToBlob(c.data);
      out.push({ id: c.id, worldId, characterId: c.characterId, model: c.model, createdAt: c.createdAt, blob });
    } catch { /* a broken clip is skipped; the portrait shows */ }
  }
  return out;
}

async function sceneArtForExport(worldId: string): Promise<SceneArtExport[]> {
  const rows = await db.sceneArt.where('worldId').equals(worldId).toArray();
  return Promise.all(rows.map(async ({ blob, id: _id, worldId: _world, ...rest }) => ({ ...rest, data: await blobToDataUrl(blob) })));
}

/** `withClips` adds living avatar clips, chat photos and Play's pictures: for files the author downloads, never for sync. */
export async function exportWorld(worldId: string, opts: { withClips?: boolean } = {}): Promise<WorldExport> {
  const world = await db.worlds.get(worldId);
  if (!world) throw new Error('World not found');
  const [seasons, episodes, turns, characters, locations, continuity, threads, wraps, calendarEvents] = await Promise.all([
    db.seasons.where('worldId').equals(worldId).toArray(),
    db.episodes.where('worldId').equals(worldId).toArray(),
    db.turns.where('worldId').equals(worldId).toArray(),
    db.characters.where('worldId').equals(worldId).toArray(),
    db.locations.where('worldId').equals(worldId).toArray(),
    db.continuity.where('worldId').equals(worldId).toArray(),
    db.threads.where('worldId').equals(worldId).toArray(),
    db.wraps.where('worldId').equals(worldId).toArray(),
    db.calendarEvents.where('worldId').equals(worldId).toArray()
  ]);
  const messages = await db.messages.where('worldId').equals(worldId).toArray();
  const photos = opts.withClips ? await db.messagePhotos.where('worldId').equals(worldId).toArray() : [];
  const art = opts.withClips ? await sceneArtForExport(worldId) : [];
  const key = getStoryKey();
  const seal = async <T>(row: T): Promise<T> => (
    key ? await sealRecord(row as Record<string, unknown>, key) as T : row
  );
  return {
    format: 'small-worlds-world', version: 1, exportedAt: Date.now(),
    world: await seal(world),
    seasons: await Promise.all(seasons.map(seal)),
    episodes: await Promise.all(episodes.map(seal)),
    turns: await Promise.all(turns.map(seal)),
    characters: await Promise.all(characters.map(seal)),
    locations: await Promise.all(locations.map(seal)),
    continuity: await Promise.all(continuity.map(seal)),
    threads: await Promise.all(threads.map(seal)),
    wraps: await Promise.all(wraps.map(seal)),
    calendarEvents: await Promise.all(calendarEvents.map(seal)),
    ...(opts.withClips ? { avatarClips: await clipsForExport(worldId) } : {}),
    ...(messages.length ? { messages: await Promise.all(messages.map(seal)) } : {}),
    ...(photos.length ? { messagePhotos: await Promise.all(photos.map(seal)) } : {}),
    ...(art.length ? { sceneArt: art } : {})
  };
}

async function materializeRow<T>(row: T): Promise<T> {
  if (storySealSuspended()) return row;
  if (!row || typeof row !== 'object') return row;
  if (!isSealedRecord(row)) return row;
  const key = getStoryKey();
  if (!key) throw new Error(SEALED_IMPORT_MESSAGE);
  return openRecord(row, key) as Promise<T>;
}

/** A picture, not a link to somewhere. A row still sealed with a backup's key can't be read here, so it stays. */
function isImageDataUrlOrSealed(p: MessagePhoto): boolean {
  return isSealedRecord(p) || (typeof p.dataUrl === 'string' && /^data:image\//.test(p.dataUrl));
}

export interface PreparedImport {
  world: World;
  seasons: Season[];
  episodes: Episode[];
  turns: Turn[];
  characters: Character[];
  locations: Location[];
  continuity: ContinuityFact[];
  threads: OpenThread[];
  wraps: SeasonWrap[];
  calendarEvents: CalendarEvent[];
  avatarClips: AvatarClip[];
  messages: TextMessage[];
  messagePhotos: MessagePhoto[];
  sceneArt: SceneArt[];
}

const importStores = () => [
  db.worlds, db.seasons, db.episodes, db.turns, db.characters, db.locations,
  db.continuity, db.threads, db.wraps, db.calendarEvents, db.tombstones, db.worldEdits, db.checkpoints,
  db.avatarClips, db.messages, db.messagePhotos, db.sceneArt
];

function tombKeys(table: SyncTableName, rows: Array<{ id: string }>): string[] {
  return rows.map((row) => `${table}:${row.id}`);
}

/**
 * Every row of one world on this device, one table after another. Read all at once inside a
 * transaction, Dexie loses track of it: the next world of a backup was then written outside, and
 * the restore reported "committed too early" before it had put the backup's own lock in place.
 */
async function worldRowsById(worldId: string): Promise<WorldRows> {
  return {
    world: await db.worlds.get(worldId),
    seasons: await db.seasons.where('worldId').equals(worldId).toArray(),
    episodes: await db.episodes.where('worldId').equals(worldId).toArray(),
    turns: await db.turns.where('worldId').equals(worldId).toArray(),
    characters: await db.characters.where('worldId').equals(worldId).toArray(),
    locations: await db.locations.where('worldId').equals(worldId).toArray(),
    continuity: await db.continuity.where('worldId').equals(worldId).toArray(),
    threads: await db.threads.where('worldId').equals(worldId).toArray(),
    wraps: await db.wraps.where('worldId').equals(worldId).toArray(),
    calendarEvents: await db.calendarEvents.where('worldId').equals(worldId).toArray()
  };
}

/**
 * Replacing a world that is already here: rows the file does not have are deleted (with
 * tombstones, so sync deletes them elsewhere too), and the old copy's undo history goes,
 * since it describes edits to rows that are no longer there.
 */
async function removeRowsReplacedBy(rows: PreparedImport): Promise<void> {
  const worldId = rows.world.id;
  const local = await worldRowsById(worldId);
  const gone = rowsMissingFrom(local, rows);
  const now = Date.now();
  const tombs: Tombstone[] = [];
  for (const table of WORLD_CHILD_TABLES) {
    const ids = new Set(gone[table]);
    if (!ids.size) continue;
    for (const row of local[table] as Array<{ id: string }>) {
      if (ids.has(row.id)) tombs.push(tombstoneFor(table, row, worldId, now));
    }
    await db.table(table).bulkDelete([...ids]);
  }
  if (tombs.length) await db.tombstones.bulkPut(tombs);
  await db.worldEdits.where('worldId').equals(worldId).delete();
  await db.checkpoints.where('worldId').equals(worldId).delete();
}

export async function prepareImport(data: WorldExport): Promise<PreparedImport> {
  if (data.format !== 'small-worlds-world') throw new Error('Not a Small Worlds export file');
  if (isSealedRecord(data.world) && !getStoryKey() && !storySealSuspended()) {
    throw new Error(SEALED_IMPORT_MESSAGE);
  }
  const world = await materializeRow(data.world);
  return {
    world,
    seasons: await Promise.all(data.seasons.map(materializeRow)),
    episodes: await Promise.all(data.episodes.map(materializeRow)),
    turns: await Promise.all(data.turns.map(materializeRow)),
    characters: await Promise.all(data.characters.map(materializeRow)),
    locations: await Promise.all((data.locations ?? []).map(materializeRow)),
    continuity: await Promise.all(data.continuity.map(materializeRow)),
    threads: await Promise.all(data.threads.map(materializeRow)),
    wraps: await Promise.all(data.wraps.map(materializeRow)),
    calendarEvents: await Promise.all((data.calendarEvents ?? []).map(materializeRow)),
    avatarClips: await clipsFromImport(world.id, data.avatarClips),
    messages: (await Promise.all((Array.isArray(data.messages) ? data.messages : []).map(materializeRow)))
      .filter((m) => m && typeof m.id === 'string' && (isSealedRecord(m) || typeof m.text === 'string'))
      .map((m) => ({ ...m, worldId: world.id })),
    messagePhotos: (await Promise.all((Array.isArray(data.messagePhotos) ? data.messagePhotos : []).map(materializeRow)))
      .filter((p) => p && typeof p.id === 'string' && isImageDataUrlOrSealed(p))
      .map((p) => ({ ...p, worldId: world.id })),
    sceneArt: (Array.isArray(data.sceneArt) ? data.sceneArt : [])
      .map((a) => artFromFile(world.id, a, dataUrlToBlob))
      .filter((a): a is SceneArt => a !== null)
  };
}

async function commitImport(rows: PreparedImport): Promise<string> {
  const { world, seasons, episodes, turns, characters, locations, continuity, threads, wraps, calendarEvents } = rows;
  // Asked here, not inside: a step that reads several tables at once and then returns early made
  // Dexie report "committed too early" for a world that had in fact been saved.
  if (await db.worlds.get(world.id)) await removeRowsReplacedBy(rows);
  await db.worlds.put(world);
  await db.seasons.bulkPut(seasons);
  await db.episodes.bulkPut(episodes);
  await db.turns.bulkPut(turns);
  await db.characters.bulkPut(characters);
  await db.locations.bulkPut(locations);
  await db.continuity.bulkPut(continuity);
  await db.threads.bulkPut(threads);
  await db.wraps.bulkPut(wraps);
  if (calendarEvents.length) await db.calendarEvents.bulkPut(calendarEvents);
  if (rows.avatarClips.length) await db.avatarClips.bulkPut(rows.avatarClips);
  // Play's pictures made here stay while their place or person does: a backup leaves them out.
  const owners = new Set([world.id, ...characters.map((c) => c.id), ...locations.map((l) => l.id)]);
  await db.sceneArt.where('worldId').equals(world.id).filter((a) => !owners.has(a.ownerId)).delete();
  const art = rows.sceneArt.filter((a) => owners.has(a.ownerId));
  if (art.length) await db.sceneArt.bulkPut(art);
  if (rows.messages.length) {
    // The file's chats replace this device's for the world, like the rest of it.
    await db.messages.where('worldId').equals(world.id).delete();
    await db.messages.bulkPut(rows.messages);
    // Photos already opened here stay while their message does: a backup leaves them out.
    const kept = new Set(rows.messages.map((m) => m.id));
    await db.messagePhotos.where('worldId').equals(world.id).filter((p) => !kept.has(p.id)).delete();
    if (rows.messagePhotos.length) await db.messagePhotos.bulkPut(rows.messagePhotos);
  }
  await clearTombstones([
    ...tombKeys('worlds', [world]),
    ...tombKeys('seasons', seasons),
    ...tombKeys('episodes', episodes),
    ...tombKeys('turns', turns),
    ...tombKeys('characters', characters),
    ...tombKeys('locations', locations),
    ...tombKeys('continuity', continuity),
    ...tombKeys('threads', threads),
    ...tombKeys('wraps', wraps),
    ...tombKeys('calendarEvents', calendarEvents)
  ]);
  return world.id;
}

/** Write every world in one transaction so a later failure rolls the earlier ones back. */
export async function importWorlds(worlds: WorldExport[]): Promise<string[]> {
  const prepared: PreparedImport[] = [];
  for (const world of worlds) prepared.push(await prepareImport(world));
  return guardStorage(() => db.transaction('rw', importStores(), async () => {
    const ids: string[] = [];
    for (const rows of prepared) ids.push(await commitImport(rows));
    return ids;
  }));
}

/** Titles of worlds in this file that already exist on the device. */
export async function importConflictTitles(data: unknown): Promise<string[]> {
  const titles: string[] = [];
  for (const id of worldIdsInImport(data)) {
    const row = await db.worlds.get(id);
    if (row) titles.push(row.title?.trim() || 'Untitled world');
  }
  return titles;
}

export interface BackupExport {
  format: 'small-worlds-backup';
  version: 1;
  worlds: WorldExport[];
}

export interface EncryptedExport {
  format: 'small-worlds-encrypted';
  version: 1;
  salt: string;
  iv: string;
  ct: string;
}

export async function encryptExport(data: WorldExport | BackupExport, passphrase: string): Promise<EncryptedExport> {
  const salt = randomSalt();
  const key = await deriveKey(passphrase, salt);
  const { iv, ct } = await encryptString(key, JSON.stringify(data));
  return { format: 'small-worlds-encrypted', version: 1, salt, iv, ct };
}

export function isEncryptedExport(data: unknown): data is EncryptedExport {
  return !!data && typeof data === 'object' && (data as EncryptedExport).format === 'small-worlds-encrypted';
}

/** Import a single-world export or a full worlds-only backup. Returns the imported world ids. */
export async function importAny(data: WorldExport | BackupExport): Promise<string[]> {
  if (data.format === 'small-worlds-world') return importWorlds([data]);
  if (data.format === 'small-worlds-backup') return importWorlds(data.worlds);
  throw new Error('Not a Small Worlds file.');
}

/**
 * Import world, backup, or full device bundle (settings + vault).
 * Device format is handled in sync/serialize to avoid circular imports.
 */
export async function importAnyFile(data: unknown): Promise<string[]> {
  const { isDeviceExport, importDevice } = await import('./sync/serialize');
  if (isDeviceExport(data)) return importDevice(data);
  if (data && typeof data === 'object' && 'format' in data) {
    const fmt = (data as { format: string }).format;
    if (fmt === 'small-worlds-world' || fmt === 'small-worlds-backup') {
      return importAny(data as WorldExport | BackupExport);
    }
  }
  throw new Error('Not a Small Worlds file.');
}

/** Deletes everything: stories, characters, settings, keys, vault. Irreversible. */
export async function wipeAllData(): Promise<void> {
  await db.delete();
  // Every key this app keeps starts with one of these (settings, vault, sync, portrait picks, reply size).
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('small-worlds-') || key.startsWith('sw-')) localStorage.removeItem(key);
  }
  sessionStorage.clear();
  location.reload();
}

/**
 * Hard-delete a world and all child rows locally.
 * By default records sync tombstones so cloud sync does not resurrect them.
 * Pass `{ fromRemote: true }` when applying a remote soft-delete (no re-push).
 */
export async function deleteWorld(
  worldId: string,
  opts?: { fromRemote?: boolean }
): Promise<void> {
  await guardStorage(async () => {
    await db.transaction('rw',
      [db.worlds, db.seasons, db.episodes, db.turns, db.characters, db.locations, db.continuity, db.threads, db.wraps, db.calendarEvents, db.tombstones, db.worldEdits, db.checkpoints, db.avatarClips, db.messages, db.messagePhotos, db.sceneArt],
      async () => {
        if (!opts?.fromRemote) {
          const tombs = worldTombstones(await worldRowsById(worldId), worldId, Date.now());
          if (tombs.length > 0) await db.tombstones.bulkPut(tombs);
        }

        await db.worlds.delete(worldId);
        await db.seasons.where('worldId').equals(worldId).delete();
        await db.episodes.where('worldId').equals(worldId).delete();
        await db.turns.where('worldId').equals(worldId).delete();
        await db.characters.where('worldId').equals(worldId).delete();
        await db.locations.where('worldId').equals(worldId).delete();
        await db.continuity.where('worldId').equals(worldId).delete();
        await db.threads.where('worldId').equals(worldId).delete();
        await db.wraps.where('worldId').equals(worldId).delete();
        await db.calendarEvents.where('worldId').equals(worldId).delete();
        await db.worldEdits.where('worldId').equals(worldId).delete();
        await db.checkpoints.where('worldId').equals(worldId).delete();
        await db.avatarClips.where('worldId').equals(worldId).delete();
        await db.messages.where('worldId').equals(worldId).delete();
        await db.messagePhotos.where('worldId').equals(worldId).delete();
        await db.sceneArt.where('worldId').equals(worldId).delete();
      });
  });
  useApp.getState().closeWorldIf(worldId);
}
