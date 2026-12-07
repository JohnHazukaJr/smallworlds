import { describe, expect, it } from 'vitest';
import { checkStillValid, fleshSectionsToRun } from './engine';
import { BIBLE_SECTIONS } from './worldBible';

/** A bible with every section written. */
const SECTIONED = BIBLE_SECTIONS.map((d) => `## ${d.title}\nThe harbour keeps its own ${d.key}.`).join('\n\n');

const empty = {
  bible: '',
  premise: '',
  narratorRules: [] as string[],
  hasPlayer: true,
  playerSummary: '',
  playerGoal: ''
};

describe('fleshSectionsToRun', () => {
  it('asks for every blank section', () => {
    expect(fleshSectionsToRun(empty)).toEqual({
      lore: true,
      premise: true,
      rules: true,
      player: true
    });
  });

  it('skips lore, premise, rules, and you once each one is already written', () => {
    expect(fleshSectionsToRun({
      bible: SECTIONED,
      premise: 'The ledger is open on the long table.',
      narratorRules: ['Never skip time without asking.'],
      hasPlayer: true,
      playerSummary: 'You are living under a false name.',
      playerGoal: ''
    })).toEqual({
      lore: false,
      premise: false,
      rules: false,
      player: false
    });
  });

  it('still fleshes you when summary and goal are both empty', () => {
    expect(fleshSectionsToRun({
      ...empty,
      bible: SECTIONED,
      premise: 'The harbour is awake.',
      narratorRules: ['Stay in the room.']
    }).player).toBe(true);
  });

  it('treats a goal alone as enough to leave the player sheet alone', () => {
    expect(fleshSectionsToRun({
      ...empty,
      playerGoal: 'Keep the ledger quiet.'
    }).player).toBe(false);
  });

  it('ignores blank rule lines', () => {
    expect(fleshSectionsToRun({
      ...empty,
      narratorRules: ['', '   ']
    }).rules).toBe(true);
  });

  it('writes the sections a mostly written bible still lacks', () => {
    const fiveOfSeven = BIBLE_SECTIONS.slice(0, 5).map((d) => `## ${d.title}\nThe harbour keeps its own ${d.key}.`).join('\n\n');
    expect(fleshSectionsToRun({ ...empty, bible: fiveOfSeven }).lore).toBe(true);
  });

  it('fills out a long bible the author wrote without sections, around their text', () => {
    expect(fleshSectionsToRun({ ...empty, bible: 'A port where every debt is public record. '.repeat(10) }).lore).toBe(true);
  });
});

describe('checkStillValid', () => {
  it('holds while nothing changed after the check', () => {
    expect(checkStillValid(100, [{ updatedAt: 90 }, { updatedAt: 100 }, undefined])).toBe(true);
  });

  it('lapses once any row changed after it, or when there was no check', () => {
    expect(checkStillValid(100, [{ updatedAt: 90 }, { updatedAt: 101 }])).toBe(false);
    expect(checkStillValid(0, [{ updatedAt: 0 }])).toBe(false);
  });
});
