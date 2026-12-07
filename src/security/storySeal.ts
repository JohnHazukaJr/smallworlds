/**
 * Seals story rows with the in-memory story key.
 * Index columns stay plaintext so Dexie queries keep working.
 * Everything else sits in one AES-GCM field. Tampered ciphertext fails decrypt.
 */
import Dexie, {
  type DBCore,
  type DBCoreAddRequest,
  type DBCoreCursor,
  type DBCoreGetManyRequest,
  type DBCoreGetRequest,
  type DBCoreMutateRequest,
  type DBCoreOpenCursorRequest,
  type DBCorePutRequest,
  type DBCoreQueryRequest,
  type DBCoreTable
} from 'dexie';
import { decryptString, encryptString, type CipherPayload } from './crypto';
import { getStoryKey, storySealSuspended } from './storyKey';

export const SEAL_FIELD = '_seal';

export const SEALED_IMPORT_MESSAGE = 'This file is encrypted. Unlock the app lock, then import it.';

/** Columns that stay readable so indexes and last-write-wins still work. */
const INDEX_KEYS = new Set([
  'id', 'worldId', 'seasonId', 'episodeId', 'updatedAt', 'createdAt', 'number', 'storyDay'
]);

export const STORY_TABLES = [
  'worlds', 'seasons', 'episodes', 'turns', 'characters',
  'locations', 'continuity', 'threads', 'wraps', 'calendarEvents', 'worldEdits', 'checkpoints'
] as const;

const SEALED_TABLES = new Set<string>(STORY_TABLES);

export function isSealedRecord(row: unknown): row is Record<string, unknown> & { _seal: CipherPayload } {
  if (!row || typeof row !== 'object') return false;
  const seal = (row as { _seal?: unknown })._seal;
  if (!seal || typeof seal !== 'object') return false;
  const payload = seal as CipherPayload;
  return typeof payload.iv === 'string' && typeof payload.ct === 'string';
}

export async function sealRecord(row: Record<string, unknown>, key: CryptoKey): Promise<Record<string, unknown>> {
  if (isSealedRecord(row)) return row;
  const head: Record<string, unknown> = {};
  const body: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (v === undefined) continue;
    if (INDEX_KEYS.has(k)) head[k] = v;
    else body[k] = v;
  }
  head[SEAL_FIELD] = await encryptString(key, JSON.stringify(body));
  return head;
}

/** Throws if the key is wrong or the ciphertext was tampered with. */
export async function openRecord<T extends Record<string, unknown>>(row: T, key: CryptoKey): Promise<T> {
  if (!isSealedRecord(row)) return row;
  const { _seal, ...head } = row;
  const body = JSON.parse(await decryptString(key, _seal)) as Record<string, unknown>;
  return { ...body, ...head } as T;
}

export async function sealPayload(table: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const key = getStoryKey();
  if (!key || !SEALED_TABLES.has(table)) return payload;
  return sealRecord(payload, key);
}

/** Read the object store directly so sync uploads ciphertext, not the decrypted view. */
export function readDiskRows(idb: IDBDatabase, table: string): Promise<Record<string, unknown>[]> {
  return new Promise((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = idb.transaction(table, 'readonly');
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)));
      return;
    }
    const req = tx.objectStore(table).getAll();
    req.onsuccess = () => resolve((req.result ?? []) as Record<string, unknown>[]);
    req.onerror = () => reject(req.error ?? new Error('Could not read stored rows.'));
  });
}

export function clearStoryCache(): void {
  const cache = Dexie.cache as Record<string, unknown> | undefined;
  if (!cache) return;
  for (const key of Object.keys(cache)) delete cache[key];
}

interface Waiter { settled: boolean; finish: () => void; release: () => void }
interface Hold { waiters: Set<Waiter>; spinning: boolean }
const holds = new WeakMap<object, Hold>();

/**
 * Keep an IndexedDB transaction open while crypto runs, and settle inside a request callback
 * so the caller's next request still finds the transaction active. Dexie.waitFor does this
 * for one wait at a time; two sealed reads in parallel in one transaction (Promise.all) hung
 * forever. Here every wait on a transaction shares one spinner.
 */
function holdOpen<T>(trans: unknown, store: string, work: Promise<T>): Promise<T> {
  const idb = trans as IDBTransaction | null;
  if (!idb || typeof idb.objectStore !== 'function') return Dexie.waitFor(work);
  return new Promise<T>((resolve, reject) => {
    const waiter: Waiter = {
      settled: false,
      finish: () => void work.then(resolve, reject),
      release: () => void work.then(resolve, reject)
    };
    work.then(() => { waiter.settled = true; }, () => { waiter.settled = true; });
    let hold = holds.get(idb);
    if (!hold) {
      hold = { waiters: new Set(), spinning: false };
      holds.set(idb, hold);
    }
    hold.waiters.add(waiter);
    if (!hold.spinning) spin(idb, store, hold);
  });
}

function spin(idb: IDBTransaction, store: string, hold: Hold): void {
  hold.spinning = true;
  const tick = () => {
    for (const waiter of [...hold.waiters]) {
      if (!waiter.settled) continue;
      hold.waiters.delete(waiter);
      waiter.finish();
    }
    if (hold.waiters.size === 0) {
      hold.spinning = false;
      return;
    }
    try {
      // A cheap request for a key that never exists: it only keeps the transaction busy.
      const req = idb.objectStore(store).get(-Infinity);
      req.onsuccess = tick;
      req.onerror = (e) => { e.preventDefault(); e.stopPropagation(); tick(); };
    } catch {
      // The transaction already ended (aborted elsewhere): settle when the work does.
      hold.spinning = false;
      for (const waiter of hold.waiters) waiter.release();
      hold.waiters.clear();
    }
  };
  tick();
}

function sealingOn(): CryptoKey | null {
  if (storySealSuspended()) return null;
  return getStoryKey();
}

async function decryptValue<T>(value: T): Promise<T> {
  const key = sealingOn();
  if (!key || value == null || typeof value !== 'object') return value;
  return openRecord(value as Record<string, unknown>, key) as Promise<T>;
}

async function mutateSealed(table: DBCoreTable, req: DBCoreMutateRequest) {
  const key = sealingOn();
  if (!key || req.type === 'delete' || req.type === 'deleteRange') return table.mutate(req);
  if (req.type !== 'add' && req.type !== 'put') return table.mutate(req);
  const values = req.values ?? [];
  if (values.length === 0) return table.mutate(req);
  const sealed = await holdOpen(req.trans, table.name,
    Promise.all(values.map((v) => sealRecord(v as Record<string, unknown>, key)))
  );
  if (req.type === 'add') {
    const next: DBCoreAddRequest = { ...req, values: sealed };
    return table.mutate(next);
  }
  const next: DBCorePutRequest = {
    type: 'put',
    trans: req.trans,
    values: sealed,
    keys: req.keys,
    mutatedParts: req.mutatedParts,
    wantResults: req.wantResults,
    upsert: req.upsert,
    isAdditionalChunk: req.isAdditionalChunk
  };
  return table.mutate(next);
}

function wrapCursor(cursor: DBCoreCursor | null, tableName: string): DBCoreCursor | null {
  if (!cursor) return null;
  let value: unknown = cursor.value;
  const wrapped: DBCoreCursor = {
    get trans() { return cursor.trans; },
    get key() { return cursor.key; },
    get primaryKey() { return cursor.primaryKey; },
    get value() { return value; },
    get done() { return cursor.done; },
    continue(k) { cursor.continue(k); },
    continuePrimaryKey(k, pk) { cursor.continuePrimaryKey(k, pk); },
    advance(n) { cursor.advance(n); },
    start(onNext) {
      return cursor.start(() => {
        const key = sealingOn();
        const raw = cursor.value;
        if (!key || raw == null || typeof raw !== 'object') {
          value = raw;
          onNext();
          return;
        }
        void holdOpen(cursor.trans, tableName, openRecord(raw as Record<string, unknown>, key)).then((opened) => {
          value = opened;
          onNext();
        }).catch((err: unknown) => {
          cursor.fail(err instanceof Error ? err : new Error(String(err)));
        });
      });
    },
    stop(v) { return cursor.stop(v); },
    next() {
      return cursor.next().then((n) => wrapCursor(n, tableName) ?? n);
    },
    fail(e) { cursor.fail(e); }
  };
  return wrapped;
}

export function installStorySeal(db: Dexie): void {
  db.use({
    stack: 'dbcore',
    name: 'storySeal',
    create(down: DBCore) {
      return {
        ...down,
        table(name: string) {
          const table = down.table(name);
          if (!SEALED_TABLES.has(name)) return table;
          return {
            ...table,
            mutate: (req: DBCoreMutateRequest) => mutateSealed(table, req),
            get: async (req: DBCoreGetRequest) => {
              const row = await table.get(req);
              // Keep the transaction alive while decrypting: otherwise the next request in the
              // same transaction finds it already finished.
              if (!sealingOn() || !isSealedRecord(row)) return row;
              return holdOpen(req.trans, name, decryptValue(row));
            },
            getMany: async (req: DBCoreGetManyRequest) => {
              const rows = await table.getMany(req);
              const key = sealingOn();
              if (!key) return rows;
              return holdOpen(req.trans, name, Promise.all(rows.map((row) => decryptValue(row))));
            },
            query: async (req: DBCoreQueryRequest) => {
              const res = await table.query(req);
              const key = sealingOn();
              if (!key || req.values === false) return res;
              const result = await holdOpen(req.trans, name, Promise.all(res.result.map((row) => decryptValue(row))));
              return { ...res, result };
            },
            openCursor: async (req: DBCoreOpenCursorRequest) => wrapCursor(await table.openCursor(req), name)
          };
        }
      };
    }
  });
}
