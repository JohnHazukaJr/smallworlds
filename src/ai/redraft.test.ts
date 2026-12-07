import { describe, expect, it, vi } from 'vitest';

vi.mock('../store/settings', () => ({ useSettings: { getState: () => ({}) } }));

import { stampDrafted, tieIsDrafted, withCharacterMarks, withPlaceMarks } from '../provenance';
import { emptyCharacter, emptyLocation } from '../worldOps';
import { draftNoteLine, notesWithAnswers } from './engine';
import { BIBLE_SECTIONS, composeBible } from './worldBible';
import { aiMadeCharacter, aiMadePlace, blankDraftedCharacter, blankDraftedPlace, draftedBibleSections, redraftSummary, undoPlan, withoutAuthorEdits } from './redraft';
import type { Character } from '../types';
import { characterTexts, worldTexts } from '../provenance';

describe('what a redraft may replace', () => {
  it('blanks only the fields the AI wrote, and never the name', () => {
    const drafted = { ...emptyCharacter('w', { name: 'Ada' }), ...withCharacterMarks(undefined, { name: 'Ada', fears: 'Audits.', traits: 'Exact.' }) };
    // The author then rewrites her traits.
    const edited = { ...drafted, traits: 'Exact, and tired of it.' };
    const { blank, fields } = blankDraftedCharacter(edited);
    expect(fields).toEqual(['fears']);
    expect(blank.fears).toBe('');
    expect(blank.traits).toBe('Exact, and tired of it.');
    expect(blank.name).toBe('Ada');
  });

  it('blanks a drafted list field as an empty list', () => {
    const c = { ...emptyCharacter('w', { name: 'Ben' }), ...withCharacterMarks(undefined, { name: 'Ben', anchors: ['Never lies.'] }) };
    const { blank } = blankDraftedCharacter(c);
    expect(blank.anchors).toEqual([]);
  });

  it('places keep their name; drafted fields are blanked', () => {
    const l = { ...emptyLocation('w', { name: 'The long room' }), ...withPlaceMarks(undefined, { name: 'The long room', atmosphere: 'Ink.' }) };
    const { blank, fields } = blankDraftedPlace(l);
    expect(fields).toEqual(['atmosphere']);
    expect(blank.name).toBe('The long room');
  });

  it('a person or place counts as AI-made only with nothing of the author on it', () => {
    const made = { ...emptyCharacter('w', { name: 'Cal' }), ...withCharacterMarks(undefined, { name: 'Cal', role: 'clerk' }) };
    expect(aiMadeCharacter(made)).toBe(true);
    expect(aiMadeCharacter({ ...made, role: 'head clerk' })).toBe(false);
    expect(aiMadeCharacter({ ...made, portrait: 'data:image/png;base64,x' })).toBe(false);
    expect(aiMadeCharacter({ ...made, isPlayer: true })).toBe(false);
    const place = { ...emptyLocation('w', { name: 'Quay' }), ...withPlaceMarks(undefined, { name: 'Quay' }) };
    expect(aiMadePlace(place)).toBe(true);
    expect(aiMadePlace({ ...place, summary: 'Where I grew up.' })).toBe(false);
  });

  it('a field the author edits while the new draft is written stays the author\'s', () => {
    const c = { ...emptyCharacter('w', { name: 'Ada' }), ...withCharacterMarks(undefined, { name: 'Ada', fears: 'Audits.', traits: 'Exact.' }) };
    const meanwhile = { ...c, traits: 'Exact; typed by me.' };
    const keep = withoutAuthorEdits<Character>({ fears: 'Floods.', traits: 'Loose.', hue: 40 }, meanwhile.aiDraft, characterTexts(meanwhile));
    expect(keep).toEqual({ fears: 'Floods.', hue: 40 });
  });

  it('finds the bible sections still as the AI wrote them', () => {
    const [a, b] = BIBLE_SECTIONS;
    const bible = composeBible({ preamble: 'My notes.', sections: [
      { key: a.key, title: a.title, body: 'Drafted text.' },
      { key: b.key, title: b.title, body: 'Mine.' }
    ] });
    const aiDraft = stampDrafted(undefined, { [`bible:${a.key}`]: 'Drafted text.' });
    expect(draftedBibleSections({ bible, aiDraft })).toEqual([a.key]);
    expect(Object.keys(worldTexts({ title: '', line: '', bible, ai: { narratorRules: [] } as never }))).toContain(`bible:${a.key}`);
  });
});

describe('ties', () => {
  it('a tie the AI drew is replaceable until the author edits it or play scores it', () => {
    const base = emptyCharacter('w', { name: 'Ada' });
    const tie = { targetId: 'b', kind: 'rival', note: 'Old debt.' };
    const c = { ...base, ...withCharacterMarks(base, { relationships: [tie] }) };
    expect(tieIsDrafted(c, tie)).toBe(true);
    expect(tieIsDrafted(c, { ...tie, note: 'Old debt, now paid.' })).toBe(false);
    expect(tieIsDrafted(c, { ...tie, track: true })).toBe(false);
  });
});

describe('undo', () => {
  it('puts back changed and removed rows, removes made ones, leaves the rest', () => {
    const before = [{ id: 'a', updatedAt: 1 }, { id: 'b', updatedAt: 1 }, { id: 'c', updatedAt: 1 }];
    const now = [{ id: 'a', updatedAt: 1 }, { id: 'b', updatedAt: 5 }, { id: 'd', updatedAt: 5 }];
    const plan = undoPlan(before, now);
    expect(plan.restore.map((r) => r.id)).toEqual(['b', 'c']);
    expect(plan.remove.map((r) => r.id)).toEqual(['d']);
  });
});

describe('the steering note', () => {
  it('reaches the prompt when given, and adds nothing when empty', () => {
    expect(draftNoteLine('darker')).toContain('"darker"');
    expect(draftNoteLine('  ')).toBe('');
    expect(draftNoteLine(undefined)).toBe('');
  });
});

describe('the author\'s answers stay with the notes', () => {
  it('keeps the answers under the notes, once', () => {
    const a = 'Q: Who are you? A: A registrar hiding under a false name.';
    const kept = notesWithAnswers('A port where debts are public.', a);
    expect(kept).toContain('A port where debts are public.');
    expect(kept).toContain(a);
    expect(notesWithAnswers(kept, a)).toBe(kept);
    expect(notesWithAnswers('Notes.', '  ')).toBe('Notes.');
  });
});

describe('whole-world redraft summary', () => {
  it('says what was redrafted, what was left as written, and what did not finish', () => {
    const line = redraftSummary({ redrafted: ['bible', 'opening'], untouched: ['rules'], missed: ['its look'] });
    expect(line).toContain('Redrafted the world bible, the opening.');
    expect(line).toContain('Left as you wrote it: narrator rules.');
    expect(line).toContain('Did not finish: its look');
  });
});
