import { describe, expect, it } from 'vitest';
import type { Character, Location, Season, World } from '../types';
import { emptyCharacter, emptyLocation } from '../worldOps';
import { originOf, stampDrafted, characterTexts } from '../provenance';
import { BIBLE_SECTIONS, sectionBody } from './worldBible';
import { auditWorld, repairPatches, worldNames } from './worldCheck';
import { normalizeWorldPlan, worldPlanContext } from './engine';

const fullBible = BIBLE_SECTIONS.map((d) => `## ${d.title}\nIn Saltmere the Harbour Guild and the Registry shape the ${d.key}.`).join('\n\n');

const person = (id: string, name: string, patch: Partial<Character> = {}): Character =>
  ({ ...emptyCharacter('w', { name, summary: 'Works the Long Room for the Registry.', ...patch }), id });

const place = (id: string, name: string, patch: Partial<Location> = {}): Location =>
  ({ ...emptyLocation('w', { name, inhabitants: 'clerks', ...patch }), id });

describe('auditWorld', () => {
  it('passes a connected world', () => {
    const ada = person('a', 'Ada Vey', { relationships: [{ targetId: 'b', kind: 'rival', note: '' }, { targetId: 'c', kind: 'ally', note: '' }] });
    const ben = person('b', 'Ben Hollis', { relationships: [{ targetId: 'c', kind: 'debt', note: '' }] });
    const cal = person('c', 'Cal Morrow');
    const issues = auditWorld({ bible: fullBible, premise: 'The grain ship is late.', characters: [ada, ben, cal], locations: [place('l', 'Long Room')] });
    expect(issues).toEqual([]);
  });

  it('finds missing sections, filler, clashing names, isolated people, empty places, and dangling links', () => {
    const ada = person('a', 'Ada Vey', { relationships: [{ targetId: 'gone', kind: 'ally', note: '' }] });
    const ada2 = person('b', 'Ada Morrow');
    const issues = auditWorld({
      bible: '## Setting\nAn ancient evil sleeps under Saltmere.',
      premise: '',
      characters: [ada, ada2],
      locations: [place('l', 'Cellar', { inhabitants: '' })]
    });
    const kinds = new Set(issues.map((i) => i.kind));
    for (const k of ['missing-section', 'filler', 'duplicate-name', 'isolated', 'dangling-link', 'empty-place']) expect(kinds.has(k as never)).toBe(true);
  });

  it('flags a person whose sheet names nothing in the world', () => {
    const drifter = person('d', 'Tam Reed', { summary: 'A quiet person who likes walks.', role: 'wanderer' });
    const issues = auditWorld({ bible: fullBible, premise: '', characters: [drifter], locations: [] });
    expect(issues.some((i) => i.kind === 'unrooted' && i.target === 'character:d')).toBe(true);
  });

  it('allows a shared surname between family', () => {
    const a = person('a', 'Ada Vey', { relationships: [{ targetId: 'b', kind: 'sibling', note: '' }] });
    const b = person('b', 'Mara Vey');
    const issues = auditWorld({ bible: fullBible, premise: '', characters: [a, b], locations: [] });
    expect(issues.some((i) => i.kind === 'duplicate-name')).toBe(false);
  });
});

describe('worldNames', () => {
  it('collects names used mid-sentence', () => {
    expect(worldNames('Ships come in. The Harbour Guild owns Saltmere.')).toEqual(expect.arrayContaining(['Harbour', 'Guild', 'Saltmere']));
  });
});

describe('repairPatches', () => {
  it('rewrites only what the plan names, and marks it as the AI\'s', () => {
    const world = { id: 'w', title: 'T', line: 'L', bible: fullBible, ai: { narratorRules: [] }, aiDraft: {} } as unknown as World;
    const season = { id: 's', premise: 'Old premise.', aiDraft: stampDrafted(undefined, { premise: 'Old premise.' }) } as unknown as Season;
    const ada = person('a', 'Ada Vey');
    ada.aiDraft = stampDrafted(undefined, characterTexts(ada));
    const out = repairPatches({
      repairs: [
        { target: 'bible:laws', field: '', problem: 'vague', text: 'Oaths bind.' },
        { target: 'premise', field: '', problem: 'flat', text: 'New premise.' },
        { target: 'character:a', field: 'secrets', problem: 'none', text: 'Forged the page.' }
      ],
      flagged: []
    }, { world, season, characters: [ada], locations: [] });
    expect(sectionBody(out.world!.bible!, 'laws')).toBe('Oaths bind.');
    expect(sectionBody(out.world!.bible!, 'setting')).toBe(sectionBody(fullBible, 'setting'));
    expect(out.season?.premise).toBe('New premise.');
    expect(originOf(out.season?.aiDraft, 'premise', 'New premise.')).toBe('drafted');
    expect(out.characters[0].patch.secrets).toBe('Forged the page.');
    expect(originOf(out.characters[0].patch.aiDraft, 'secrets', 'Forged the page.')).toBe('drafted');
  });

  it('mends the logline and a background person too', () => {
    const world = {
      id: 'w', title: 'T', line: 'You arrive a month late.', bible: fullBible, ai: { narratorRules: [] }, aiDraft: {},
      walkOns: [{ id: 'colm', name: 'Colm', brief: 'Took a fortnight to like you.', by: 'ai', createdAt: 1 }]
    } as unknown as World;
    const season = { id: 's', premise: '' } as unknown as Season;
    const out = repairPatches({
      repairs: [
        { target: 'line', field: '', problem: 'not late', text: 'You arrive today.' },
        { target: 'background:colm', field: '', problem: 'not met', text: 'Slow to warm to new people.' }
      ],
      flagged: []
    }, { world, season, characters: [], locations: [] });
    expect(out.world?.line).toBe('You arrive today.');
    expect(out.world?.walkOns?.[0].brief).toBe('Slow to warm to new people.');
    expect(out.world?.bible).toBe(fullBible);
  });
});

describe('normalizeWorldPlan', () => {
  it('keeps names unique, drops links to strangers, and clamps the opening place', () => {
    const plan = normalizeWorldPlan({
      characters: [
        { name: 'Ada Vey', description: 'Registrar.' },
        { name: 'ada vey', description: 'Duplicate.' },
        { name: 'Rowan', description: 'Already taken.' },
        { name: 'Ben Hollis', description: 'Crane boss.' }
      ],
      locations: [{ name: 'Long Room', description: 'Ledgers.', people: ['Ada Vey'] }],
      links: [
        { from: 'Ada Vey', to: 'Ben Hollis', kind: 'rival', note: 'The crane tax.' },
        { from: 'Ada Vey', to: 'Nobody', kind: 'ally' },
        { from: 'Ben Hollis', to: 'Rowan', kind: 'debt' },
        { from: 'Ada Vey', to: 'Ben Hollis', kind: 'again' }
      ],
      openingLocationIndex: 7
    }, { characters: 4, locations: 2 }, { people: ['Rowan'], places: [] });
    expect(plan.characters.map((c) => c.name)).toEqual(['Ada Vey', 'Ben Hollis']);
    expect(plan.links.map((l) => `${l.from}>${l.to}`)).toEqual(['Ada Vey>Ben Hollis', 'Ben Hollis>Rowan']);
    expect(plan.openingLocationIndex).toBe(0);
    expect(worldPlanContext(plan, 'The ship is late.')).toContain('Ada Vey → Ben Hollis: rival, The crane tax.');
  });
});

describe('sheet fields from any model', () => {
  it('turns lists, numbers, and missing values into the text a sheet expects', async () => {
    const { normalizeSheetFields, sheetText } = await import('./engine');
    expect(sheetText(['fire', ' debt ', ''])).toBe('fire; debt');
    expect(sheetText(46)).toBe('46');
    expect(sheetText(null)).toBe('');
    const sheet = normalizeSheetFields({ fears: ['fire', 'the sea'], age: 46, exampleLines: 'Read it again.', anchors: [['Never lies'], 7], summary: '  Keeps the books. ' });
    expect(sheet).toMatchObject({ fears: 'fire; the sea', age: '46', exampleLines: ['Read it again.'], anchors: ['Never lies', '7'], summary: 'Keeps the books.' });
  });
});
