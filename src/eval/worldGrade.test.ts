import { describe, expect, it } from 'vitest';
import type { Character, Location, Season, World } from '../types';
import { emptyCharacter, emptyLocation } from '../worldOps';
import { BIBLE_SECTIONS } from '../ai/worldBible';
import type { WorldChange, WorldEditProposal } from '../ai/worldEdit';
import { gradeBuild, gradeEdit, type BuiltWorld } from './worldGrade';
import { WORLD_SCENARIOS, type WorldBuildScenario, type WorldEditScenario } from './worldScenarios';

const status = (checks: Array<{ id: string; status: string }>, id: string) => checks.find((c) => c.id === id)?.status;

const world = (bible: string) => ({ id: 'w', title: 'Vesk', line: 'L', bible, ai: { narratorRules: [] } }) as unknown as World;
const season = { id: 's', premise: 'The god is waking.' } as unknown as Season;

describe('gradeBuild', () => {
  const scenario = WORLD_SCENARIOS.find((s) => s.id === 'build-notes') as WorldBuildScenario;

  it('fails when the author\'s words are lost or sections are missing', () => {
    const built: BuiltWorld = {
      world: world('## Setting\nA canal city.'), season, characters: [], locations: [],
      facts: 0, threads: 0, missed: [], repaired: 0, flagged: []
    };
    const checks = gradeBuild(scenario, built);
    expect(status(checks, 'sections')).toBe('fail');
    expect(status(checks, 'author-kept')).toBe('fail');
    expect(status(checks, 'counts')).toBe('warn');
  });

  it('passes the author check when every kept phrase survives', () => {
    const bible = [scenario.seed, ...BIBLE_SECTIONS.map((d) => `## ${d.title}\nVesk and its ${d.key}.`)].join('\n\n');
    const checks = gradeBuild(scenario, {
      world: world(bible), season, characters: [], locations: [], facts: 1, threads: 1, missed: [], repaired: 0, flagged: []
    });
    expect(status(checks, 'author-kept')).toBe('pass');
    expect(status(checks, 'sections')).toBe('pass');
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
