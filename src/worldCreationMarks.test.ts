import { describe, expect, it, vi } from 'vitest';

vi.mock('./store/settings', () => ({ useSettings: { getState: () => ({}) } }));

import { aiMayRewrite, characterTexts, originOf, placeTexts, premiseMarks, rulesMarks, withCharacterMarks, withPlaceMarks } from './provenance';
import { DEFAULT_AI, emptyCharacter, emptyLocation } from './worldOps';
import { isAutoLogline, loglineFrom } from './ai/worldBible';
import { lorePatch } from './ai/engine';
import type { World } from './types';

const world = (over: Partial<World> = {}): World => ({
  id: 'w', title: 'Harbour', line: 'A port of public debts.', bible: '', hue: 0, visibility: 'private',
  ai: { ...DEFAULT_AI, narratorRules: [] }, proseModel: null, utilityModel: null, imageModel: null, activeSeasonId: null,
  calendar: { currentDay: 1, system: '', weekdays: undefined, dayOneWeekday: 0, episodeAdvanceDays: 1 },
  createdAt: 0, updatedAt: 0, ...over
});

describe('marking what the AI drafted', () => {
  it('a fill keeps typed fields the author\'s and marks what the AI added', () => {
    const typed = emptyCharacter('w', { name: 'Ada', summary: 'The registrar.' });
    const out = withCharacterMarks(typed, { name: 'Ada', summary: 'The registrar.', fears: 'Being audited.' });
    const after = { ...typed, ...out };
    expect(originOf(out.aiDraft, 'fears', after.fears)).toBe('drafted');
    expect(originOf(out.aiDraft, 'summary', after.summary)).toBe('author');
  });

  it('a brand-new draft is all the AI\'s', () => {
    const out = withCharacterMarks(undefined, { name: 'Ben', role: 'clerk' });
    expect(aiMayRewrite(out.aiDraft, 'role', 'clerk')).toBe(true);
    expect(Object.keys(out.aiDraft ?? {})).toEqual(Object.keys(characterTexts(out)).filter((k) => characterTexts(out)[k]));
  });

  it('places are marked the same way', () => {
    const typed = emptyLocation('w', { name: 'The long room' });
    const out = withPlaceMarks(typed, { atmosphere: 'Ink and wet wool.' });
    expect(originOf(out.aiDraft, 'atmosphere', 'Ink and wet wool.')).toBe('drafted');
    expect(originOf(out.aiDraft, 'name', 'The long room')).toBe('author');
    expect(Object.keys(placeTexts(out))).toContain('atmosphere');
  });

  it('the opening and the narrator rules are marked as drafted', () => {
    expect(originOf(premiseMarks({ premise: '' }, 'The ledger opens.'), 'premise', 'The ledger opens.')).toBe('drafted');
    const marks = rulesMarks(world(), ['Never skip time.']);
    expect(originOf(marks, 'rules', 'Never skip time.')).toBe('drafted');
  });
});

describe('the logline', () => {
  it('is the first sentence of prose, never a heading', () => {
    expect(loglineFrom('## Setting\nA port where debts are public. More here.')).toBe('A port where debts are public.');
  });

  it('a cut-from-text line may be replaced; a drafted one is kept', () => {
    const bible = '## Setting\nA port where debts are public. More here.';
    expect(isAutoLogline('', bible)).toBe(true);
    expect(isAutoLogline(bible.slice(0, 140), bible)).toBe(true);
    expect(isAutoLogline('A false name in a city that reads every ledger.', bible)).toBe(false);
  });
});

describe('saving a lore draft', () => {
  it('names the calendar only when the world has none', () => {
    const lore = { title: 'Harbour', line: 'x', bible: 'b', calendarSystem: 'harbor reckoning', aiDraft: {} };
    expect(lorePatch(world(), lore).calendar?.system).toBe('harbor reckoning');
    const named = world({ calendar: { currentDay: 4, system: 'tides', weekdays: undefined, dayOneWeekday: 0, episodeAdvanceDays: 1 } });
    expect(lorePatch(named, lore).calendar).toBeUndefined();
  });
});
