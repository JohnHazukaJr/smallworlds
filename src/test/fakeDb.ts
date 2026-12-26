/**
 * Just enough of the Dexie tables to run what reads and writes the story, in memory:
 * vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());
 */
export type Row = Record<string, unknown> & { id: string };

const clone = <T>(v: T): T => (v === undefined ? v : structuredClone(v));
const patchRow = (row: Row, patch: Record<string, unknown>) => {
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete row[k];
    else row[k] = clone(v);
  }
};

export class FakeTable {
  rows = new Map<string, Row>();
  async get(id: string) { return clone(this.rows.get(id)); }
  async bulkGet(ids: string[]) { return ids.map((id) => clone(this.rows.get(id))); }
  async add(row: Row) { this.rows.set(row.id, clone(row)); return row.id; }
  async put(row: Row) { return this.add(row); }
  async bulkAdd(rows: Row[]) { for (const r of rows) await this.add(r); }
  async bulkPut(rows: Row[]) { return this.bulkAdd(rows); }
  async delete(id: string) { this.rows.delete(id); }
  async bulkDelete(ids: string[]) { for (const id of ids) this.rows.delete(id); }
  async update(id: string, patch: Record<string, unknown>) {
    const row = this.rows.get(id);
    if (row) patchRow(row, patch);
    return row ? 1 : 0;
  }
  async toArray() { return [...this.rows.values()].map(clone); }
  async count() { return this.rows.size; }
  private query(rows: () => Row[]) {
    return {
      toArray: async () => rows().map(clone),
      count: async () => rows().length,
      first: async () => clone(rows()[0]),
      filter: (fn: (r: Row) => boolean) => this.query(() => rows().filter(fn)),
      sortBy: async (key: string) => rows().map(clone).sort((a, b) => Number(a[key]) - Number(b[key])),
      modify: async (change: Record<string, unknown> | ((r: Row) => void)) => {
        for (const r of rows()) {
          if (typeof change === 'function') change(r);
          else patchRow(r, change);
        }
      },
      delete: async () => { for (const r of rows()) this.rows.delete(r.id); }
    };
  }
  where(field: string) {
    const all = () => [...this.rows.values()];
    return {
      equals: (v: unknown) => this.query(() => all().filter((r) => r[field] === v)),
      anyOf: (vs: unknown[]) => this.query(() => all().filter((r) => vs.includes(r[field])))
    };
  }
}

const NAMES = [
  'worlds', 'seasons', 'episodes', 'turns', 'characters', 'locations', 'continuity', 'threads', 'calendarEvents',
  'messages', 'messagePhotos', 'tombstones', 'checkpoints', 'portraits', 'sceneArt', 'avatarClips', 'worldEdits'
] as const;

export const tables = Object.fromEntries(NAMES.map((n) => [n, new FakeTable()])) as Record<typeof NAMES[number], FakeTable>;

export function resetFakeDb(): void {
  for (const t of Object.values(tables)) t.rows.clear();
}

/** What stands in for src/db.ts. */
export function fakeDbModule() {
  const transaction = async (...args: unknown[]) => (args[args.length - 1] as () => Promise<unknown>)();
  return {
    db: { ...tables, transaction, table: (name: typeof NAMES[number]) => tables[name] },
    uid: () => crypto.randomUUID(),
    guardStorage: <T>(work: () => Promise<T>) => work(),
    recordTombstones: async () => undefined,
    clearTombstones: async () => undefined,
    tombstoneAndDeleteTurns: async (turns: Row[]) => tables.turns.bulkDelete(turns.map((t) => t.id))
  };
}
