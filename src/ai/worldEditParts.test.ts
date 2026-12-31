import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../db', async () => (await import('../test/fakeDb')).fakeDbModule());
vi.mock('./engine', () => ({
  draftCharacter: async (_w: unknown, brief: string) => ({ name: 'Drafted', summary: brief }),
  draftLocation: async (_w: unknown, brief: string) => ({ name: 'Drafted place', summary: brief }),
  fleshOutRelationships: async () => [],
  seedBlankResidentLocations: async () => {}
}));
const model = vi.hoisted(() => ({ plan: async (_note?: string): Promise<void> => {} }));
vi.mock('./redraft', () => ({ redraftSeason: async (_w: string, _s: string, opts: { note?: string }) => { await model.plan(opts.note); return true; } }));

import type { Character, Episode, Location, LoreEntry, Season, StoryStep, WalkOn, World } from '../types';
import { resetFakeDb, tables } from '../test/fakeDb';
import { emptyCharacter, emptyLocation } from '../worldOps';
import { partListing, partRules } from './worldEditParts';
import { applyWorldEdit, findMentions, loadWorldSnapshot, mentionTerms, normalizeWorldEdit, undoWorldEdit } from './worldEdit';

const aWorld = (over: Partial<World>): World => ({ id: 'w', title: 'Saltmere', line: '', bible: '', ai: { narratorRules: [] }, createdAt: 1, ...over }) as unknown as World;
const step = (id: string, text: string, over: Partial<StoryStep> = {}): StoryStep => ({ id, text, status: 'ahead', ...over });
const at = async <T,>(table: keyof typeof tables, id: string): Promise<T> => (await tables[table].get(id)) as unknown as T;
const world = () => at<World>('worlds', 'w');
const lore = async (name: string) => (await world()).lore?.find((e) => e.name === name);
const plan = async () => (await at<Season>('seasons', 's')).storyline!;
const has = async (id: string) => ((await at<Character>('characters', id))?.inventory ?? []).map((i) => i.name);

beforeEach(async () => {
  resetFakeDb();
  model.plan = async () => {};
  await tables.worlds.add({
    ...aWorld({ bible: '## Setting\nSaltmere, a tidal port.', activeSeasonId: 's', things: true }),
    lore: [
      { id: 'guild', name: 'Harbour Guild', also: ['the Guild'], text: 'The Harbour Guild owns the cranes and sets the tax.', by: 'ai' },
      { id: 'tide', name: 'Tide Day', text: 'The day the quay floods and nobody works.' }
    ],
    walkOns: [{ id: 'tom', name: 'Old Tom', role: 'barman', age: 'sixties', brief: 'Wipes the same glass all night.', placeId: 'room', by: 'ai', createdAt: 1 }]
  } as never);
  await tables.seasons.add({
    id: 's', worldId: 'w', number: 1, title: '', premise: 'The grain ship is late.',
    storyline: {
      question: 'Who forged the tide book?', ending: 'The Harbour Guild loses the cranes.',
      lines: [{ id: 'main', kind: 'main', title: 'The tide book', about: 'Ada wants the forger named.', steps: [
        step('found', 'The book turns up.', { status: 'told', episodeId: 'e0' }), step('owns', 'Ben owns up to the Harbour Guild.'), step('leaves', 'Ben leaves on the grain ship.')
      ] }],
      seeds: [{ id: 'blot', show: 'A blot like a gull.', means: 'Ben is left-handed.', status: 'ahead' }]
    }
  } as never);
  const person = (id: string, name: string, over: Partial<Character>) => tables.characters.add({ ...emptyCharacter('w', { name, ...over }), id } as never);
  await person('ada', 'Ada Vey', { inventory: [{ id: 'key', name: 'brass key', note: 'opens the cellar', qty: 1, by: 'ai' }, { id: 'pen1', name: 'pen', qty: 1 }] });
  await person('ben', 'Ben Hollis', { inventory: [{ id: 'pen2', name: 'pen', qty: 1 }] });
  await tables.locations.add({ ...emptyLocation('w', { name: 'Long Room', items: [{ id: 'book', name: 'tide book', qty: 1, spot: 'under the counter' }] }), id: 'room' } as never);
  await tables.locations.add({ ...emptyLocation('w', { name: 'Cellar' }), id: 'cellar' } as never);
  await tables.episodes.add({
    id: 'e', worldId: 'w', seasonId: 's', number: 1, status: 'active', castIds: ['ada'], locationId: 'room', location: 'Long Room',
    guests: [{ id: 'tom', name: 'Old Tom', role: 'barman', brief: 'Wipes the same glass all night.', placeId: 'room' }], activeGuestIds: ['tom']
  } as never);
});

const read = async (changes: unknown[], request = 'x') => normalizeWorldEdit({ changes }, await loadWorldSnapshot('w'), request);
async function make(changes: unknown[], request = 'x') {
  const proposal = await read(changes, request);
  const { edit, skipped } = await applyWorldEdit({ worldId: 'w', proposal, selected: new Set(proposal.changes.map((c) => c.id)) });
  return { proposal, skipped, summary: edit.summary, undo: () => undoWorldEdit(edit.id) };
}
/** Everything a change could touch, without the times it was saved at. */
const everything = async () => {
  const rows = await Promise.all((['worlds', 'seasons', 'characters', 'locations', 'episodes', 'calendarEvents'] as const).map((t) => tables[t].toArray()));
  return rows.flat().map(({ updatedAt: _at, ...row }) => row);
};

describe('what the AI is told of them', () => {
  it('names no part the world does not have, but always offers a background person', async () => {
    const plain = { world: aWorld({}), season: { id: 's', premise: '' } as Season, characters: [], locations: [] };
    expect(partRules(plain).targets).toEqual(['new-background']);
    expect(partRules(plain).rules).not.toMatch(/lorebook|season's plan|Fields of a/i);
    expect(partListing(plain, [])).toBe('');
  });

  it('shows each part, things of one name apart, and of the plan only what is still to come', async () => {
    const text = partListing(await loadWorldSnapshot('w'), []);
    expect(text).toContain('- Old Tom (barman, sixties), at Long Room: Wipes the same glass all night.');
    expect(text).toContain('- Harbour Guild: The Harbour Guild owns the cranes and sets the tax.');
    expect(text).toContain('- brass key (opens the cellar): Ada Vey has it');
    expect(text).toContain('- Ada Vey’s pen: Ada Vey has it');
    expect(text).toContain('- tide book: at Long Room, under the counter');
    expect(text).toMatch(/1\. The season asks: Who forged the tide book\?\n2\. It is heading for: .*\n3\. Main line: The tide book\n4\. What it is about: .*\n5\. Ahead: Ben owns up to the Harbour Guild\./);
    expect(text).not.toContain('The book turns up.');
  });

  it('finds a name in all of them, so a new name reaches every one', async () => {
    const lines = findMentions('Call the Harbour Guild the Tide Office, and Tom should hate them', await loadWorldSnapshot('w')).join('\n');
    expect(lines).toMatch(/"Harbour Guild" appears in: .*lore:Harbour Guild.*plan:2, plan:5/);
    expect(lines).toMatch(/"Tom" appears in: .*background:Old Tom/);
  });

  it('only names the entries of a very long lorebook that the request is not about, and those are not rewritten unread', async () => {
    const long = Array.from({ length: 60 }, (_, i): LoreEntry => ({ id: `l${i}`, name: `Custom ${i}`, text: `Entry ${i}. ${'What everybody here knows. '.repeat(20)}` }));
    await tables.worlds.update('w', { lore: long });
    const snap = await loadWorldSnapshot('w');
    const listing = partListing(snap, mentionTerms('Custom 58 is forbidden now', snap));
    expect(listing).toContain('- Custom 58: Entry 58.');
    expect(listing).toMatch(/\(Also there, not shown: .*Custom 59\)/);
    const p = await read([{ target: 'lore:Custom 58', text: 'Forbidden.' }, { target: 'lore:Custom 59', text: 'Written blind.' }], 'Custom 58 is forbidden now');
    expect(p.changes.map((c) => c.name)).toEqual(['Custom 58']);
    expect(p.dropped).toEqual(['Custom 59 (not read this time: name it in your request)']);
  });
});

describe('reading what it sends', () => {
  it('says what each change replaces and whose words those are', async () => {
    const p = await read([
      { target: 'lore:the Guild', field: 'text', text: 'The Tide Office owns the cranes.' },
      { target: 'lore:Tide Day', field: 'now', text: 'Banned this year.' },
      { target: 'new-lore', name: 'The Salt Tax', text: 'A penny on every sack, paid at the Long Room.' },
      { target: 'background:Old Tom', field: 'place', text: 'the cellar' },
      { target: 'new-background', name: 'Pell', role: 'runner', age: 12, text: 'Always out of breath.', inside: 'Long Room' },
      { target: 'thing:brass key', field: 'where', text: 'Ben' },
      { target: "thing:Ben's pen", field: 'note', text: 'Leaks blue.' },
      { target: 'new-thing', name: 'ledger', text: 'Two sets of numbers.', inside: 'the Long Room, behind the clock' },
      { target: 'remove-lore:Tide Day', text: '' },
      { target: 'plan:5', text: 'Ben owns up to the Tide Office.' }, { target: 'plan:2', text: 'The Tide Office loses the cranes.' }
    ]);
    const row = (label: string) => p.changes.find((c) => c.label === label)!;
    expect(row('Lorebook · Harbour Guild')).toMatchObject({ before: 'The Harbour Guild owns the cranes and sets the tax.', origin: 'drafted' });
    expect(row('Lorebook · Tide Day, as it stands now')).toMatchObject({ before: '', after: 'Banned this year.', origin: 'author' });
    expect(row('New lorebook entry · The Salt Tax').ticked).toBe(true);
    expect(row('Old Tom · place')).toMatchObject({ before: 'Long Room', after: 'Cellar' });
    expect(row('New background person · Pell').after).toBe('runner, 12. Usually at Long Room. Always out of breath.');
    expect(row('brass key · where it is')).toMatchObject({ before: 'Ada Vey has it', after: 'Ben Hollis has it' });
    expect(row('Ben Hollis’s pen · what it is').targetId).toBe('pen2');
    expect(row('New thing · ledger').after).toBe('Two sets of numbers (at Long Room, behind the clock)');
    expect(row('Remove Tide Day from the lorebook').ticked).toBe(false);
    // What is still to come is one change, however many of its lines are in it.
    expect(row('The season’s plan').parts?.map((x) => x.id)).toEqual(['owns', 'ending']);
    expect(p.dropped).toEqual([]);
  });

  it('leaves out what it cannot place, and says why', async () => {
    const p = await read([
      { target: 'background:Nobody', text: 'x' }, { target: 'new-background', name: 'Ada', text: 'Again.' }, { target: 'new-lore', name: 'the Guild', text: 'Again.' },
      { target: 'thing:pen', field: 'note', text: 'Which one?' }, { target: 'thing:brass key', field: 'where', text: 'Mars' }, { target: 'plan:99', text: 'Nothing there.' }
    ]);
    expect(p.changes).toEqual([]);
    expect(p.dropped).toEqual(['background:Nobody', 'Ada (already here)', 'the Guild (already in the lorebook)', 'thing:pen', 'brass key to Mars (nobody and nowhere by that name)']);
  });

  it('takes somebody with no sheet for a background person, however the target is written', async () => {
    const p = await read([{ target: 'character:Old Tom', field: 'role', text: 'landlord' }, { target: 'remove-character:Old Tom', text: '' }]);
    expect(p.changes.map((c) => c.kind)).toEqual(['background', 'remove-background']);
  });
});

describe('making the change, and taking it back', () => {
  const all = [
    { target: 'lore:Harbour Guild', field: 'name', text: 'Tide Office' }, { target: 'lore:Harbour Guild', field: 'text', text: 'The Tide Office owns the cranes.' },
    { target: 'new-lore', name: 'The Salt Tax', text: 'A penny on every sack.' }, { target: 'remove-lore:Tide Day', text: '' },
    { target: 'background:Old Tom', field: 'role', text: 'landlord' }, { target: 'background:Old Tom', field: 'place', text: 'Cellar' },
    { target: 'new-background', name: 'Pell', role: 'runner', text: 'Always out of breath.', inside: 'Long Room' },
    { target: 'thing:brass key', field: 'where', text: 'Ben' }, { target: 'thing:tide book', field: 'where', text: 'the cellar, in a barrel' },
    { target: 'new-thing', name: 'ledger', text: 'Two sets of numbers.', inside: 'Ada' }, { target: 'remove-thing:Ada Vey’s pen', text: '' },
    { target: 'plan:5', text: 'Ben owns up to the Tide Office.' }, { target: 'plan:2', text: 'The Tide Office loses the cranes.' }
  ];

  it('makes every kind, as the author’s own, in the chapter being played too', async () => {
    const before = await everything();
    const { undo, skipped } = await make(all);
    expect(skipped).toEqual([]);
    // The story so far knows it by the old name, so that one still finds it.
    expect(await lore('Tide Office')).toEqual({ id: 'guild', name: 'Tide Office', also: ['the Guild', 'Harbour Guild'], text: 'The Tide Office owns the cranes.' });
    expect((await world()).lore?.map((e) => e.name)).toEqual(['Tide Office', 'The Salt Tax']);
    const [tom, pell] = (await world()).walkOns!;
    expect(tom).toMatchObject({ role: 'landlord', placeId: 'cellar', by: 'author' });
    expect(pell).toMatchObject({ name: 'Pell', role: 'runner', placeId: 'room', by: 'author' });
    // In the scene he is the landlord from now on, and he stays where he stands.
    expect((await at<Episode>('episodes', 'e')).guests).toEqual([{ id: 'tom', name: 'Old Tom', role: 'landlord', brief: 'Wipes the same glass all night.', placeId: 'room' }]);
    expect(await has('ada')).toEqual(['ledger']);
    expect(await has('ben')).toEqual(['pen', 'brass key']);
    expect((await at<Location>('locations', 'cellar')).items).toEqual([{ id: 'book', name: 'tide book', qty: 1, spot: 'in a barrel' }]);
    const p = await plan();
    expect(p.ending).toBe('The Tide Office loses the cranes.');
    expect(p.lines[0].steps[1]).toMatchObject({ text: 'Ben owns up to the Tide Office.', by: 'author' });
    expect(p.lines[0].steps[0].status).toBe('told');

    await undo();
    const back = await everything();
    // A list that was empty is empty again, whether or not it is written down.
    const bare = (rows: object[]) => JSON.parse(JSON.stringify(rows, (_k, v) => (Array.isArray(v) && v.length === 0 ? undefined : v)));
    expect(bare(back)).toEqual(bare(before));
  });

  it('leaves what the story has added since, when it is taken back later', async () => {
    const { undo } = await make(all);
    const w = await world();
    await tables.worlds.update('w', {
      lore: [...w.lore!.map((e) => (e.id === 'guild' ? { ...e, now: 'On strike.' } : e)), { id: 'new', name: 'Strike', text: 'Nobody works the cranes.', by: 'story' }],
      walkOns: [...w.walkOns!.map((x) => (x.id === 'tom' ? { ...x, past: ['Lent Ada a coat.'] } : x)), { id: 'mag', name: 'Mag', brief: 'Sells eels.', by: 'story', createdAt: 5 }]
    });
    // Ben passes the key on to Ada, and what he had to say has been said.
    const key = (await at<Character>('characters', 'ben')).inventory!.find((i) => i.id === 'key')!;
    await tables.characters.update('ben', { inventory: [{ id: 'pen2', name: 'pen', qty: 1 }] });
    await tables.locations.update('room', { items: [key] });
    const p = await plan();
    await tables.seasons.update('s', { storyline: { ...p, lines: p.lines.map((l) => ({ ...l, steps: l.steps.map((s) => (s.id === 'owns' ? { ...s, status: 'told', episodeId: 'e' } : s)) })) } });
    await undo();

    expect(await lore('Harbour Guild')).toMatchObject({ text: 'The Harbour Guild owns the cranes and sets the tax.', now: 'On strike.', by: 'ai' });
    expect((await world()).lore?.map((e) => e.name).sort()).toEqual(['Harbour Guild', 'Strike', 'Tide Day']);
    expect((await world()).walkOns).toEqual([
      expect.objectContaining({ id: 'tom', role: 'barman', placeId: 'room', past: ['Lent Ada a coat.'] }), expect.objectContaining({ id: 'mag' })
    ]);
    // The key is where the story put it, once.
    expect(await has('ada')).toEqual(['pen']);
    expect((await at<Location>('locations', 'room')).items?.map((i) => i.name)).toEqual(['tide book', 'brass key']);
    const now = await plan();
    expect(now.ending).toBe('The Harbour Guild loses the cranes.');
    expect(now.lines[0].steps.map((s) => [s.id, s.status])).toEqual([['found', 'told'], ['owns', 'told'], ['leaves', 'ahead']]);
  });

  it('takes a background person out of the scene as well, and puts them back into it', async () => {
    const { undo } = await make([{ target: 'remove-background:Old Tom', text: '' }]);
    expect((await world()).walkOns).toEqual([]);
    expect(await at<Episode>('episodes', 'e')).toMatchObject({ guests: [], activeGuestIds: [] });
    // So the writer does not bring them back.
    expect((await world()).writtenOut).toEqual([{ id: 'tom', name: 'Old Tom' }]);
    await undo();
    expect((await world()).writtenOut).toBeUndefined();
    expect((await world()).walkOns?.map((w: WalkOn) => w.id)).toEqual(['tom']);
    expect(await at<Episode>('episodes', 'e')).toMatchObject({ guests: [{ id: 'tom' }], activeGuestIds: ['tom'] });
  });

  it('gives a new thing to somebody the same change adds, and a new face a place it adds', async () => {
    const { proposal, skipped } = await make([
      { target: 'new-character', name: 'Ilse Marr', text: 'A smuggler.' }, { target: 'new-place', name: 'Net Loft', text: 'Nets.' },
      { target: 'thing:brass key', field: 'where', text: 'Ilse Marr' }, { target: 'new-background', name: 'Pell', role: 'runner', text: 'Quick.', inside: 'Net Loft' }
    ]);
    expect(proposal.dropped).toEqual([]);
    expect(skipped).toEqual([]);
    const ilse = (await tables.characters.toArray()).find((c) => c.name === 'Ilse Marr')!;
    const loft = (await tables.locations.toArray()).find((l) => l.name === 'Net Loft')!;
    expect(await has(ilse.id)).toEqual(['brass key']);
    expect((await world()).walkOns?.find((w) => w.name === 'Pell')?.placeId).toBe(loft.id);
  });

  it('leaves it where it is when that somebody was not added', async () => {
    const p = await read([{ target: 'new-character', name: 'Ilse Marr', text: 'A smuggler.' }, { target: 'thing:brass key', field: 'where', text: 'Ilse Marr' }]);
    const { edit, skipped } = await applyWorldEdit({ worldId: 'w', proposal: p, selected: new Set(p.changes.filter((c) => c.kind === 'thing').map((c) => c.id)) });
    expect(skipped).toEqual(['brass key · where it is (nobody and nowhere by that name)']);
    expect(edit.summary).toEqual([]);
    expect(await has('ada')).toContain('brass key');
  });

  it('skips what somebody has changed since it was proposed', async () => {
    const proposal = await read(all);
    const w = await world();
    await tables.worlds.update('w', { lore: w.lore!.map((e) => (e.id === 'guild' ? { ...e, text: 'My own words.' } : e)) });
    const { skipped } = await applyWorldEdit({ worldId: 'w', proposal, selected: new Set(proposal.changes.map((c) => c.id)) });
    expect(skipped).toEqual(['Lorebook · Harbour Guild (changed since the suggestion)']);
    expect((await lore('Tide Office'))?.text).toBe('My own words.');
  });
});

describe('sending the season another way', () => {
  const ask = [{ target: 'plan', text: 'It should be about the missing heir.' }];
  const day = (id: string, title: string) => ({ id, worldId: 'w', seasonId: 's', title, storyDay: 3 }) as never;

  it('has it planned again with what was asked, and undo brings back the plan and its dates', async () => {
    await tables.calendarEvents.add(day('old', 'The auction'));
    const before = await everything();
    const notes: Array<string | undefined> = [];
    model.plan = async (note) => {
      notes.push(note);
      await tables.seasons.update('s', { title: 'The Heir', storyline: { question: 'Who is the heir?', ending: '', lines: [{ id: 'n', kind: 'main', title: 'The heir', about: '', steps: [step('n1', 'A letter comes.')] }] } });
      await tables.calendarEvents.delete('old');
      await tables.calendarEvents.add(day('new', 'The reading of the will'));
      await tables.episodes.update('e', { currents: { beats: ['A letter'] } });
    };
    const { proposal, undo, summary } = await make(ask);
    expect(proposal.changes[0]).toMatchObject({ kind: 'replan', after: 'It should be about the missing heir.' });
    expect(notes).toEqual(['It should be about the missing heir.']);
    expect(summary).toEqual(['The season’s plan']);
    expect((await plan()).question).toBe('Who is the heir?');
    await undo();
    expect(await everything()).toEqual(before);
  });

  it('keeps the wish for the next chapter when no plan comes back', async () => {
    model.plan = async () => { throw new Error('model error'); };
    const { undo } = await make(ask);
    expect(await plan()).toMatchObject({ question: 'Who forged the tide book?', off: 'It should be about the missing heir.' });
    await undo();
    expect((await plan()).off).toBeUndefined();
  });

  it('is not offered where the author plays without a plan', async () => {
    await tables.seasons.update('s', { storyline: null });
    expect(partRules(await loadWorldSnapshot('w')).targets).not.toContain('plan');
    expect((await read(ask)).changes).toEqual([]);
  });
});
