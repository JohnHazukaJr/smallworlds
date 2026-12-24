import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Just enough of the Dexie tables for applying and undoing a change set. */
const fake = vi.hoisted(() => {
  type Row = Record<string, unknown> & { id: string };
  const clone = <T>(v: T): T => (v === undefined ? v : structuredClone(v));
  class Table {
    rows = new Map<string, Row>();
    async get(id: string) { return clone(this.rows.get(id)); }
    async add(row: Row) { this.rows.set(row.id, clone(row)); return row.id; }
    async put(row: Row) { this.rows.set(row.id, clone(row)); return row.id; }
    async update(id: string, patch: Record<string, unknown>) {
      const row = this.rows.get(id);
      if (!row) return 0;
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) delete row[k];
        else row[k] = clone(v);
      }
      return 1;
    }
    async bulkPut(rows: Row[]) { for (const row of rows) this.rows.set(row.id, clone(row)); }
    async delete(id: string) { this.rows.delete(id); }
    where(field: string) {
      const match = (v: unknown) => [...this.rows.values()].filter((r) => r[field] === v);
      return {
        equals: (v: unknown) => ({
          toArray: async () => match(v).map(clone),
          count: async () => match(v).length
        })
      };
    }
  }
  const names = ['worlds', 'seasons', 'characters', 'locations', 'continuity', 'episodes', 'turns', 'worldEdits', 'sceneArt'] as const;
  const tables = Object.fromEntries(names.map((n) => [n, new Table()])) as Record<typeof names[number], Table>;
  const db = {
    ...tables,
    table: (n: typeof names[number]) => tables[n],
    transaction: async (_mode: string, _tables: unknown, fn: () => Promise<unknown>) => fn()
  };
  const tombstones: string[] = [];
  return { db, tables, tombstones, reset: () => { for (const t of Object.values(tables)) t.rows.clear(); tombstones.length = 0; } };
});

vi.mock('../db', () => ({
  db: fake.db,
  uid: () => crypto.randomUUID(),
  guardStorage: (work: () => Promise<unknown>) => work(),
  recordTombstones: async (items: Array<{ table: string; id: string }>) => { fake.tombstones.push(...items.map((i) => `${i.table}:${i.id}`)); },
  clearTombstones: async (keys: string[]) => {
    for (const k of keys) {
      const at = fake.tombstones.indexOf(k);
      if (at >= 0) fake.tombstones.splice(at, 1);
    }
  }
}));

vi.mock('./engine', () => ({
  draftCharacter: async (_w: unknown, brief: string) => ({ name: 'Drafted', role: 'smuggler', summary: `From: ${brief}` }),
  draftLocation: async (_w: unknown, brief: string) => ({ name: 'Drafted place', summary: `From: ${brief}` }),
  // Ties the new person to the first other person, as the real call would tie them to someone.
  fleshOutRelationships: async (_w: unknown, c: { id: string }, cast: Array<{ id: string }>) =>
    [{ targetId: cast.find((x) => x.id !== c.id)!.id, kind: 'drafted', note: 'from the model' }],
  seedBlankResidentLocations: async () => {}
}));

import type { Character, ContinuityFact, Episode, Location, Season, World } from '../types';
import { emptyCharacter, emptyLocation } from '../worldOps';
import { originOf, stampDrafted } from '../provenance';
import { sectionBody } from './worldBible';
import {
  applyWorldEdit, findMentions, loadWorldSnapshot, matchFact, normalizeWorldEdit, undoWorldEdit, type WorldEditProposal
} from './worldEdit';

const BIBLE = '## Setting\nSaltmere, a tidal port.\n\n## Power and factions\nThe Harbour Guild owns the cranes.\n\n## How the world works\nOaths bind.';

async function seedWorld(opts: { played?: boolean } = {}) {
  fake.reset();
  const world = {
    id: 'w', title: 'Saltmere', line: 'A port of public debts.', bible: BIBLE, activeSeasonId: 's',
    ai: { narratorRules: ['Never skip time.'] }, aiDraft: stampDrafted(undefined, { 'bible:setting': 'Saltmere, a tidal port.' }),
    createdAt: 1, updatedAt: 1
  } as unknown as World;
  const season = { id: 's', worldId: 'w', number: 1, premise: 'The grain ship is late.' } as unknown as Season;
  const ada: Character = { ...emptyCharacter('w', { name: 'Ada Vey', role: 'registrar', summary: 'Keeps the books for the Harbour Guild.', secrets: 'Forged a page.' }), id: 'ada' };
  const ben: Character = { ...emptyCharacter('w', { name: 'Ben Hollis', role: 'crane boss', relationships: [{ targetId: 'ada', kind: 'rival', note: 'The tax.' }] }), id: 'ben' };
  const room: Location = { ...emptyLocation('w', { name: 'Long Room', summary: 'Ledgers.', residentIds: ['ada'] }), id: 'room' };
  const cellar: Location = { ...emptyLocation('w', { name: 'Cellar', parentId: 'room' }), id: 'cellar' };
  const episode = { id: 'e', worldId: 'w', seasonId: 's', number: 1, castIds: ['ada', 'ben'], locationId: 'room', location: 'Long Room' } as unknown as Episode;
  const fact: ContinuityFact = { id: 'f', worldId: 'w', seasonId: 's', text: 'The Harbour Guild has owned the cranes for forty years.', source: 'auto', createdAt: 1 };
  await fake.db.worlds.add(world as never);
  await fake.db.seasons.add(season as never);
  for (const c of [ada, ben]) await fake.db.characters.add(c as never);
  for (const l of [room, cellar]) await fake.db.locations.add(l as never);
  await fake.db.episodes.add(episode as never);
  await fake.db.continuity.add(fact as never);
  if (opts.played) await fake.db.turns.add({ id: 't', worldId: 'w' } as never);
}

beforeEach(async () => { await seedWorld(); });

describe('normalizeWorldEdit', () => {
  it('resolves names and fields, records what each change replaces and who wrote it', async () => {
    const snap = await loadWorldSnapshot('w');
    const p = normalizeWorldEdit({
      reply: 'Done.',
      changes: [
        { target: 'bible:Power and factions', text: 'The Harbour Guild owns the cranes and the night watch.' },
        { target: 'bible:setting', text: 'Saltmere, a tidal port sinking a hand a year.' },
        { target: 'character:Ada', field: 'wants', text: 'To pay off the Guild.' },
        { target: 'place:Long Room', field: 'feel', text: 'Damp paper, lamp smoke.' },
        { target: 'link:Ada Vey -> Ben Hollis', text: 'debt: She owes him a winter of tariffs.' },
        { target: 'remove-character:Ben', text: '' },
        { target: 'new-character', name: 'Ilse Marr', text: 'A smuggler who wants the ledger.' },
        { target: 'character:Nobody', field: 'summary', text: 'x' },
        { target: 'premise', text: 'The grain ship is late.' }
      ],
      conflicts: [{ fact: 'The Harbour Guild has owned the cranes for forty years', retcon: 'The Guild bought the cranes last spring.', forward: 'The Guild lost the cranes this winter.' }]
    }, snap, 'Make the Guild more powerful');
    const byLabel = Object.fromEntries(p.changes.map((c) => [c.label, c]));
    expect(byLabel['Bible · Power and factions'].before).toBe('The Harbour Guild owns the cranes.');
    expect(byLabel['Bible · Power and factions'].origin).toBe('author');
    expect(byLabel['Bible · Setting'].origin).toBe('drafted');
    expect(byLabel['Ada Vey · desires'].after).toBe('To pay off the Guild.');
    expect(byLabel['Long Room · atmosphere']).toBeDefined();
    expect(byLabel['Ada Vey → Ben Hollis'].origin).toBe('empty');
    expect(byLabel['Remove Ben Hollis'].ticked).toBe(false);
    expect(byLabel['New person · Ilse Marr'].ticked).toBe(true);
    expect(byLabel['Established fact'].forward).toBe('The Guild lost the cranes this winter.');
    // An unchanged premise is not a change; an unknown person is reported, not guessed.
    expect(p.changes.some((c) => c.kind === 'premise')).toBe(false);
    expect(p.dropped).toEqual(['character:Nobody']);
  });

  it('refuses a new person who already exists', async () => {
    const p = normalizeWorldEdit({ changes: [{ target: 'new-character', name: 'Ada Vey', text: 'Again.' }] }, await loadWorldSnapshot('w'), 'x');
    expect(p.changes).toEqual([]);
    expect(p.dropped[0]).toContain('already exists');
  });

  it('refuses a new place that is there under another name', async () => {
    const p = normalizeWorldEdit({ changes: [
      { target: 'new-place', name: 'The Long Room', text: 'Again.' }, { target: 'new-place', name: 'The long-room', text: 'And again.' }, { target: 'new-place', name: 'The Short Room', text: 'New.' }
    ] }, await loadWorldSnapshot('w'), 'x');
    expect(p.changes.map((c) => c.label)).toEqual(['New place · The Short Room']);
    expect(p.dropped[0]).toBe('The Long Room (already there)');
  });
});

describe('findMentions and matchFact', () => {
  it('shows where a named thing already appears', async () => {
    const lines = findMentions('Rename the Harbour Guild to the Crane Lords', await loadWorldSnapshot('w'));
    expect(lines.join('\n')).toMatch(/"Harbour" appears in: .*bible:powers.*character:Ada Vey \(summary\)/);
  });

  it('matches a paraphrased fact, and nothing loosely related', async () => {
    const { facts } = await loadWorldSnapshot('w');
    expect(matchFact('the harbour guild has owned the cranes for forty years', facts)?.id).toBe('f');
    expect(matchFact('Ships are late.', facts)).toBeUndefined();
  });
});

const proposalOf = async (raw: unknown, request = 'request'): Promise<WorldEditProposal> =>
  normalizeWorldEdit(raw, await loadWorldSnapshot('w'), request);

describe('applyWorldEdit and undoWorldEdit', () => {
  it('applies the ticked changes, hands them to the author, and undoes exactly them', async () => {
    const p = await proposalOf({ changes: [
      { target: 'bible:laws', text: 'Oaths bind, and cost a year of life.' },
      { target: 'character:Ada Vey', field: 'secrets', text: 'Forged two pages.' },
      { target: 'character:Ada Vey', field: 'anchors', text: '- Never lies in writing\n- Never sits with her back to the door' },
      { target: 'rules', text: 'Never skip time.\nNever name the drowned.' },
      { target: 'title', text: 'Saltmere Ledger' }
    ] });
    const untick = p.changes.find((c) => c.kind === 'world')!;
    const selected = new Set(p.changes.filter((c) => c !== untick).map((c) => c.id));
    await applyWorldEdit({ worldId: 'w', proposal: p, selected });

    const world = (await fake.db.worlds.get('w')) as unknown as World;
    const ada = (await fake.db.characters.get('ada')) as unknown as Character;
    expect(sectionBody(world.bible, 'laws')).toBe('Oaths bind, and cost a year of life.');
    expect(world.title).toBe('Saltmere');
    expect(world.ai.narratorRules).toEqual(['Never skip time.', 'Never name the drowned.']);
    expect(ada.secrets).toBe('Forged two pages.');
    expect(ada.anchors).toEqual(['Never lies in writing', 'Never sits with her back to the door']);
    // The setting was the AI's and was not touched, so it still is.
    expect(originOf(world.aiDraft, 'bible:setting', sectionBody(world.bible, 'setting'))).toBe('drafted');

    // Play moves Ada meanwhile; undo must not roll that back.
    await fake.db.characters.update('ada', { state: { goal: 'leave', emotion: '', location: '', condition: '' } });
    const [edit] = [...fake.tables.worldEdits.rows.values()] as unknown as Array<{ id: string }>;
    await undoWorldEdit(edit.id);
    const back = (await fake.db.worlds.get('w')) as unknown as World;
    const adaBack = (await fake.db.characters.get('ada')) as unknown as Character;
    expect(back.bible).toBe(BIBLE);
    expect(back.ai.narratorRules).toEqual(['Never skip time.']);
    expect(adaBack.secrets).toBe('Forged a page.');
    expect(adaBack.state.goal).toBe('leave');
  });

  it('removes a person with every link to them, and undo brings it all back', async () => {
    const p = await proposalOf({ changes: [{ target: 'remove-character:Ada Vey', text: '' }] });
    await applyWorldEdit({ worldId: 'w', proposal: p, selected: new Set(p.changes.map((c) => c.id)) });
    expect(await fake.db.characters.get('ada')).toBeUndefined();
    expect(((await fake.db.characters.get('ben')) as unknown as Character).relationships).toEqual([]);
    expect(((await fake.db.locations.get('room')) as unknown as Location).residentIds).toEqual([]);
    expect(((await fake.db.episodes.get('e')) as unknown as Episode).castIds).toEqual(['ben']);
    expect(fake.tombstones).toContain('characters:ada');

    const [edit] = [...fake.tables.worldEdits.rows.values()] as unknown as Array<{ id: string }>;
    await undoWorldEdit(edit.id);
    expect(((await fake.db.characters.get('ada')) as unknown as Character).name).toBe('Ada Vey');
    expect(((await fake.db.characters.get('ben')) as unknown as Character).relationships).toHaveLength(1);
    expect(((await fake.db.locations.get('room')) as unknown as Location).residentIds).toEqual(['ada']);
    expect(((await fake.db.episodes.get('e')) as unknown as Episode).castIds).toEqual(['ada', 'ben']);
    expect(fake.tombstones).not.toContain('characters:ada');
  });

  it('removes a place: children move up, chapters there lose the link', async () => {
    const p = await proposalOf({ changes: [{ target: 'remove-place:Long Room', text: '' }] });
    await applyWorldEdit({ worldId: 'w', proposal: p, selected: new Set(p.changes.map((c) => c.id)) });
    expect(((await fake.db.locations.get('cellar')) as unknown as Location).parentId).toBeNull();
    expect(((await fake.db.episodes.get('e')) as unknown as Episode).locationId).toBeNull();
    const [edit] = [...fake.tables.worldEdits.rows.values()] as unknown as Array<{ id: string }>;
    await undoWorldEdit(edit.id);
    expect(((await fake.db.locations.get('cellar')) as unknown as Location).parentId).toBe('room');
    expect(((await fake.db.episodes.get('e')) as unknown as Episode).locationId).toBe('room');
  });

  it('merges two cards of one place: everything there moves along, gaps are filled, and undo brings the card back', async () => {
    const add = (id: string, name: string, patch: Partial<Location> = {}) => fake.db.locations.add({ ...emptyLocation('w', { name, ...patch }), id } as never);
    await add('twin', 'Longroom', { atmosphere: 'Lamp smoke.', residentIds: ['ben'], hidden: 'A drain under the floor.', portrait: 'data:x' });
    await add('nook', 'Reading nook', { parentId: 'twin', nearIds: ['twin'] });
    await fake.db.episodes.add({
      id: 'e2', worldId: 'w', seasonId: 's', number: 2, title: 'Longroom', castIds: [], locationId: 'twin', location: 'Longroom', guests: [{ id: 'g', name: 'Clerk', brief: '', placeId: 'twin' }]
    } as never);
    await fake.db.characters.update('ben', { state: { location: 'Longroom', goal: 'Rest' } });
    await fake.db.sceneArt.add({ id: 'place:twin', worldId: 'w', ownerId: 'twin', kind: 'place' } as never);
    const before = structuredClone([...fake.tables.locations.rows.values()]);

    const p = await proposalOf({ changes: [{ target: 'merge-place:Longroom -> Long Room', text: '' }] });
    expect(p.changes[0]).toMatchObject({ kind: 'merge-place', targetId: 'twin', intoId: 'room', ticked: true, label: 'Longroom is the same place as Long Room' });
    const { edit } = await applyWorldEdit({ worldId: 'w', proposal: p, selected: new Set([p.changes[0].id]) });

    expect(await fake.db.locations.get('twin')).toBeUndefined();
    expect(await fake.db.locations.get('room')).toMatchObject({
      name: 'Long Room', aliases: ['Longroom'], summary: 'Ledgers.', atmosphere: 'Lamp smoke.', residentIds: ['ada', 'ben'], hidden: 'A drain under the floor.', portrait: 'data:x'
    });
    expect(await fake.db.locations.get('nook')).toMatchObject({ parentId: 'room', nearIds: ['room'] });
    expect(await fake.db.episodes.get('e2')).toMatchObject({ locationId: 'room', location: 'Long Room', title: 'Long Room', guests: [{ placeId: 'room' }] });
    expect(await fake.db.characters.get('ben')).toMatchObject({ state: { location: 'Long Room', goal: 'Rest' } });
    expect(await fake.db.sceneArt.get('place:room')).toMatchObject({ ownerId: 'room' });
    expect(fake.tombstones).toEqual(['locations:twin']);

    await undoWorldEdit(edit.id);
    const strip = (rows: Array<Record<string, unknown>>) => rows.map(({ updatedAt: _at, ...row }) => row).sort((a, b) => String(a.id).localeCompare(String(b.id)));
    expect(strip([...fake.tables.locations.rows.values()])).toEqual(strip(before));
    expect(await fake.db.episodes.get('e2')).toMatchObject({ locationId: 'twin', location: 'Longroom', title: 'Longroom', guests: [{ placeId: 'twin' }] });
    expect(fake.tombstones).toEqual([]);
  });

  it('puts a room in its home, one the same proposal adds too, and never a place inside itself', async () => {
    await fake.db.locations.add({ ...emptyLocation('w', { name: 'Attic' }), id: 'attic' } as never);
    const p = await proposalOf({ changes: [
      { target: 'place:Attic', field: 'inside', text: 'Long Room' },
      { target: 'place:Long Room', field: 'inside', text: 'Cellar' },
      { target: 'place:Cellar', field: 'inside', text: 'Long Room' }
    ] });
    expect(p.changes.map((c) => c.label)).toEqual(['Attic goes inside Long Room']);
    expect(p.dropped).toHaveLength(2);
    const { edit } = await applyWorldEdit({ worldId: 'w', proposal: p, selected: new Set([p.changes[0].id]) });
    expect(await fake.db.locations.get('attic')).toMatchObject({ parentId: 'room' });
    await undoWorldEdit(edit.id);
    expect(((await fake.db.locations.get('attic')) as unknown as Location).parentId).toBeUndefined();

    const q = await proposalOf({ changes: [{ target: 'new-place', name: 'Ben’s house', text: 'By the crane.' }, { target: 'place:Attic', field: 'inside', text: 'Ben’s house' }] });
    await applyWorldEdit({ worldId: 'w', proposal: q, selected: new Set(q.changes.map((c) => c.id)) });
    const house = [...fake.tables.locations.rows.values()].find((r) => r.name === 'Ben’s house')!;
    expect(await fake.db.locations.get('attic')).toMatchObject({ parentId: house.id });
    const alone = await applyWorldEdit({ worldId: 'w', proposal: { ...q, changes: [{ ...q.changes[1], inside: 'Nowhere' }] }, selected: new Set([q.changes[1].id]) });
    expect(alone.skipped[0]).toContain('Nowhere was not added');
    expect(alone.edit.summary).toEqual([]);
  });

  it('adds a new person drafted in full, and undo deletes them', async () => {
    const p = await proposalOf({ changes: [{ target: 'new-character', name: 'Ilse Marr', text: 'A smuggler who wants the ledger.' }] });
    await applyWorldEdit({ worldId: 'w', proposal: p, selected: new Set(p.changes.map((c) => c.id)) });
    const added = [...fake.tables.characters.rows.values()].find((r) => r.name === 'Ilse Marr') as unknown as Character;
    expect(added.summary).toContain('A smuggler who wants the ledger.');
    expect(originOf(added.aiDraft, 'summary', added.summary)).toBe('drafted');
    const [edit] = [...fake.tables.worldEdits.rows.values()] as unknown as Array<{ id: string }>;
    await undoWorldEdit(edit.id);
    expect(await fake.db.characters.get(added.id)).toBeUndefined();
    expect(fake.tombstones).toContain(`characters:${added.id}`);
  });

  it('reads a new person and ties however the model writes them, and saves the ties both ways', async () => {
    const p = await proposalOf({ changes: [
      { target: 'character:new-character', name: 'Ilse Marr', text: 'A smuggler.' },
      { target: 'character:Ben Hollis', field: 'relationships', text: 'Ilse Marr: debt: he owes her a hull.' },
      { target: 'link:Ilse -> Ada Vey', text: 'rival: both want the page.' }
    ] });
    expect(p.dropped).toEqual([]);
    expect(p.changes.map((c) => c.label)).toEqual(['New person · Ilse Marr', 'Ben Hollis → Ilse Marr', 'Ilse Marr → Ada Vey']);
    await applyWorldEdit({ worldId: 'w', proposal: p, selected: new Set(p.changes.map((c) => c.id)) });
    const ilse = [...fake.tables.characters.rows.values()].find((r) => r.name === 'Ilse Marr') as unknown as Character;
    const ben = (await fake.db.characters.get('ben')) as unknown as Character;
    expect(ilse.relationships).toEqual([{ targetId: 'ada', kind: 'rival', note: 'both want the page.' }]);
    expect(ben.relationships).toContainEqual({ targetId: ilse.id, kind: 'debt', note: 'he owes her a hull.' });
  });

  it('ties in a new person the proposal left untied', async () => {
    const p = await proposalOf({ changes: [{ target: 'new-character', name: 'Ilse Marr', text: 'A smuggler.' }] });
    await applyWorldEdit({ worldId: 'w', proposal: p, selected: new Set(p.changes.map((c) => c.id)) });
    const ilse = [...fake.tables.characters.rows.values()].find((r) => r.name === 'Ilse Marr') as unknown as Character;
    expect(ilse.relationships).toHaveLength(1);
  });

  it('keeps history and adds what changed, or rewrites it, as the author chose', async () => {
    await seedWorld({ played: true });
    const raw = { changes: [], conflicts: [{ fact: 'The Harbour Guild has owned the cranes for forty years.', retcon: 'The Guild bought the cranes last spring.', forward: 'The Guild lost the cranes this winter.' }] };
    const p = await proposalOf(raw);
    const id = p.changes[0].id;
    await applyWorldEdit({ worldId: 'w', proposal: p, selected: new Set([id]), choice: { facts: { [id]: 'forward' } } });
    const facts = [...fake.tables.continuity.rows.values()].map((f) => f.text);
    expect(facts).toEqual(expect.arrayContaining(['The Harbour Guild has owned the cranes for forty years.', 'The Guild lost the cranes this winter.']));

    await seedWorld({ played: true });
    const q = await proposalOf(raw);
    await applyWorldEdit({ worldId: 'w', proposal: q, selected: new Set([q.changes[0].id]), choice: { facts: { [q.changes[0].id]: 'retcon' } } });
    expect([...fake.tables.continuity.rows.values()].map((f) => f.text)).toEqual(['The Guild bought the cranes last spring.']);
  });

  it('edits the author\'s notes without touching the sections, and undoes it', async () => {
    await fake.db.worlds.update('w', { bible: `A port of public debts. Forgery is a hanging offence.\n\n${BIBLE}` });
    const p = await proposalOf({ changes: [{ target: 'notes', text: 'A port of public debts. A forger is struck from every ledger.' }] });
    expect(p.changes[0]).toMatchObject({ kind: 'notes', origin: 'author', before: 'A port of public debts. Forgery is a hanging offence.' });
    await applyWorldEdit({ worldId: 'w', proposal: p, selected: new Set(p.changes.map((c) => c.id)) });
    const world = (await fake.db.worlds.get('w')) as unknown as World;
    expect(world.bible.startsWith('A port of public debts. A forger is struck from every ledger.')).toBe(true);
    expect(sectionBody(world.bible, 'powers')).toBe('The Harbour Guild owns the cranes.');
    const [edit] = [...fake.tables.worldEdits.rows.values()] as unknown as Array<{ id: string }>;
    await undoWorldEdit(edit.id);
    expect(((await fake.db.worlds.get('w')) as unknown as World).bible).toBe(`A port of public debts. Forgery is a hanging offence.\n\n${BIBLE}`);
  });

  it('skips a field the author changed after the suggestion', async () => {
    const p = await proposalOf({ changes: [{ target: 'character:Ada Vey', field: 'secrets', text: 'Forged two pages.' }] });
    await fake.db.characters.update('ada', { secrets: 'Burned the ledger.' });
    const result = await applyWorldEdit({ worldId: 'w', proposal: p, selected: new Set(p.changes.map((c) => c.id)) });
    expect(result.skipped[0]).toContain('changed since the suggestion');
    expect(((await fake.db.characters.get('ada')) as unknown as Character).secrets).toBe('Burned the ledger.');
  });

  it('undoes only the newest change set', async () => {
    const a = await proposalOf({ changes: [{ target: 'character:Ada Vey', field: 'secrets', text: 'One.' }] });
    await applyWorldEdit({ worldId: 'w', proposal: a, selected: new Set(a.changes.map((c) => c.id)) });
    const b = await proposalOf({ changes: [{ target: 'character:Ada Vey', field: 'fears', text: 'Two.' }] });
    await applyWorldEdit({ worldId: 'w', proposal: b, selected: new Set(b.changes.map((c) => c.id)) });
    const edits = [...fake.tables.worldEdits.rows.values()] as unknown as Array<{ id: string; request: string; createdAt: number }>;
    const older = edits.find((e) => e.request === 'request' && edits.indexOf(e) === 0)!;
    // Both were made in the same millisecond in tests; make the order explicit.
    await fake.db.worldEdits.update(edits[0].id, { createdAt: 1 });
    await fake.db.worldEdits.update(edits[1].id, { createdAt: 2 });
    await expect(undoWorldEdit(older.id)).rejects.toThrow('Undo the newer change first.');
  });
});
