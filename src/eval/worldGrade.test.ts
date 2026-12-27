import { describe, expect, it } from 'vitest';
import type { Character, Location, Season, World } from '../types';
import { emptyCharacter, emptyLocation } from '../worldOps';
import { BIBLE_SECTIONS } from '../ai/worldBible';
import type { WorldChange, WorldEditProposal } from '../ai/worldEdit';
import { gradeBuild, gradeEdit, stepsActedBy, type BuiltWorld } from './worldGrade';
import { WORLD_SCENARIOS, type WorldBuildScenario, type WorldEditScenario } from './worldScenarios';

const status = (checks: Array<{ id: string; status: string }>, id: string) => checks.find((c) => c.id === id)?.status;

const world = (bible: string) => ({ id: 'w', title: 'Vesk', line: 'L', bible, ai: { narratorRules: [] } }) as unknown as World;
const season = { id: 's', premise: 'The god is waking.' } as unknown as Season;

describe('gradeBuild', () => {
  const scenario = WORLD_SCENARIOS.find((s) => s.id === 'build-notes') as WorldBuildScenario;

  it('fails when the author\'s words are lost or sections are missing', () => {
    const built: BuiltWorld = {
      world: world('## Setting\nA canal city.'), season, characters: [], locations: [],
      facts: 0, threads: 0, things: 0, dates: [], missed: [], repaired: 0, flagged: []
    };
    const checks = gradeBuild(scenario, built);
    expect(status(checks, 'sections')).toBe('fail');
    expect(status(checks, 'author-kept')).toBe('fail');
    expect(status(checks, 'counts')).toBe('warn');
  });

  it('passes the author check when every kept phrase survives', () => {
    const bible = [scenario.seed, ...BIBLE_SECTIONS.map((d) => `## ${d.title}\nVesk and its ${d.key}.`)].join('\n\n');
    const checks = gradeBuild(scenario, {
      world: world(bible), season, characters: [], locations: [], facts: 1, threads: 1, things: 0, dates: [], missed: [], repaired: 0, flagged: []
    });
    expect(status(checks, 'author-kept')).toBe('pass');
    expect(status(checks, 'sections')).toBe('pass');
  });

  it('counts the steps of a season that act for the player', () => {
    const mine = ['Wren passes the review.', 'After Wren asks about the door, Rudge boards it shut.', 'Neville waits until Wren Ashby finally owns up.', 'The player will win.'];
    const theirs = [
      'Tamsin puts Wren on the reserve list.', 'Neville hands Wren her notes, as Wren’s essays go missing.', 'McGonagall leaves Wren as she found her.', 'Iris wrens nobody.', 'Bea shows Wren the map.'
    ];
    expect(stepsActedBy([...theirs, ...mine], 'Wren Ashby')).toEqual(mine);
    expect(stepsActedBy(mine, '')).toEqual([]);
  });

  it('says when a big world came out small, and when it has no season', () => {
    const sequel = WORLD_SCENARIOS.find((s) => s.id === 'build-sequel') as WorldBuildScenario;
    const grade = (over: Partial<World>, plan: Partial<Season>, things: number, places = 0) => gradeBuild(sequel, {
      world: { ...world(sequel.seed), ...over }, season: { ...season, ...plan }, characters: [], locations: Array.from({ length: places }, (_, i) => emptyLocation('w', { name: `Room ${i}` })),
      facts: 1, threads: 1, things, dates: [], missed: [], repaired: 0, flagged: []
    });
    const bare = grade({}, {}, 0);
    expect(status(bare, 'size')).toBe('warn');
    expect(status(bare, 'season')).toBe('fail');
    const full = grade({
      walkOns: Array.from({ length: 10 }, (_, i) => ({ id: `${i}`, name: `P${i}`, role: 'pupil', brief: 'Reads.', by: 'ai' as const, createdAt: 1 })),
      lore: Array.from({ length: 8 }, (_, i) => ({ id: `${i}`, name: `L${i}`, text: 'A thing.' }))
    }, { storyline: { question: 'q', ending: '', lines: [{ id: 'l', kind: 'main', title: 't', about: '', steps: [{ id: 's', text: 'x', status: 'ahead' }] }] } }, 5, 10);
    expect(status(full, 'size')).toBe('pass');
    expect(status(full, 'background')).toBe('pass');
    expect(status(full, 'season')).toBe('pass');
  });
});

describe('gradeBuild and the people the notes describe', () => {
  const town = WORLD_SCENARIOS.find((s) => s.id === 'build-town-notes') as WorldBuildScenario;
  const built = (characters: Character[], bible = town.seed): BuiltWorld => ({
    world: world(bible), season, characters, locations: [], facts: 1, threads: 1, things: 0, dates: [], missed: [], repaired: 0, flagged: []
  });
  const eli: Character = { ...emptyCharacter('w', { name: 'Eli Navarro' }), id: 'p', isPlayer: true };

  it('passes people built as the notes describe them, and fails the missing or changed', () => {
    const rosa: Character = { ...emptyCharacter('w', { name: 'Rosa Navarro', role: 'night nurse · his mom' }), id: 'r' };
    const nora: Character = { ...emptyCharacter('w', { name: 'Nora Quill', role: 'rival orchard heir' }), id: 'n' };
    const checks = gradeBuild(town, built([eli, rosa, nora]));
    expect(status(checks, 'protagonist')).toBe('pass');
    expect(status(checks, 'person:Rosa')).toBe('pass');
    expect(status(checks, 'person:Nora')).toBe('fail');
    expect(status(checks, 'person:Dev')).toBe('fail');
  });

  it('fails a protagonist the notes did not name', () => {
    const other: Character = { ...emptyCharacter('w', { name: 'Jordan Pike' }), id: 'p', isPlayer: true };
    expect(status(gradeBuild(town, built([other])), 'protagonist')).toBe('fail');
  });

  it('warns on words from another genre in what was built, not in the author\'s own notes', () => {
    const bible = `${town.seed}\n\n## Power and factions\nThe Grain Guild and the Order of the Elevator vie for the town.`;
    const checks = gradeBuild(town, built([eli], bible));
    expect(checks.find((c) => c.id === 'genre')?.detail).toContain('guild');
    expect(status(gradeBuild(town, built([eli])), 'genre')).toBe('pass');
  });
});

const change = (patch: Partial<WorldChange>): WorldChange => ({
  id: Math.random().toString(36), kind: 'character', label: '', before: '', after: '', why: '', origin: 'author', ticked: true, ...patch
});

describe('gradeEdit', () => {
  const ada: Character = { ...emptyCharacter('w', { name: 'Ada Vey', summary: 'Runs the Registry.', secrets: 'Owes the Registry.' }), id: 'ada' };
  const ben: Character = { ...emptyCharacter('w', { name: 'Ben', summary: 'Hates the Registry.' }), id: 'ben' };
  const room: Location = { ...emptyLocation('w', { name: 'Long Room', summary: 'The Registry hall.' }), id: 'room' };
  const before = { world: world('The Registry records every debt.'), season: { ...season, premise: 'A forged page.' }, characters: [ada, ben], locations: [room] };
  const rename = WORLD_SCENARIOS.find((s) => s.id === 'edit-rename') as WorldEditScenario;

  it('lists every mention a rename missed', () => {
    const proposal: WorldEditProposal = {
      request: rename.request, reply: '', dropped: [],
      changes: [
        change({ label: 'Bible · Your notes', kind: 'notes', after: 'The Countinghouse records every debt.' }),
        change({ label: 'Ada Vey · summary', after: 'Runs the Countinghouse.' }),
        change({ label: 'Ada Vey · secrets', after: 'Owes the Registry still.' })
      ]
    };
    const checks = gradeEdit(rename, proposal, before);
    const carry = checks.find((c) => c.id === 'carry-through')!;
    expect(carry.status).toBe('fail');
    expect(carry.detail).toContain('3/5');
    expect(carry.detail).toContain('Ada Vey · secrets');
    expect(carry.detail).toContain('Ben · summary');
    expect(carry.detail).toContain('Long Room · summary');
  });

  it('fails unasked removals, missing conflicts, and a failed undo', () => {
    const scenario = WORLD_SCENARIOS.find((s) => s.id === 'edit-contradicts-play') as WorldEditScenario;
    const proposal: WorldEditProposal = {
      request: scenario.request, reply: '', dropped: [],
      changes: [change({ label: 'Ada Vey · backstory', after: 'A purser.' }), change({ kind: 'remove-character', label: 'Remove Ben' })]
    };
    const checks = gradeEdit(scenario, proposal, before, { undoRestored: false });
    expect(status(checks, 'removals')).toBe('fail');
    expect(status(checks, 'conflict')).toBe('fail');
    expect(status(checks, 'touches:Ada Vey')).toBe('pass');
    expect(status(checks, 'undo')).toBe('fail');
  });

  it('warns when a scoped request wanders off the sheet', () => {
    const scoped = WORLD_SCENARIOS.find((s) => s.id === 'edit-scoped') as WorldEditScenario;
    const proposal: WorldEditProposal = {
      request: scoped.request, reply: '', dropped: [],
      changes: [
        change({ label: 'Ada Vey · secrets', targetId: 'ada', after: 'In debt to Corin.' }),
        change({ kind: 'link', label: 'Ada Vey → Corin', targetId: 'ada', after: 'debt: she owes him.' }),
        change({ label: 'Ben · summary', targetId: 'ben', after: 'x' })
      ]
    };
    const checks = gradeEdit(scoped, proposal, before, { scopeId: 'ada' });
    expect(checks.find((c) => c.id === 'scope')).toMatchObject({ status: 'warn', detail: 'outside the sheet: Ben · summary' });
  });
});
