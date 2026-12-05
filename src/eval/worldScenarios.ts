/**
 * Fixed scenarios for the world eval.
 *
 * Build scenarios start from what a person types in the creator (one seed of each kind,
 * across story shapes) and run the real world build. Edit scenarios start from the NPC
 * eval's Saltmere and ask for a change through the real "Suggest a change" path.
 */

import type { StoryStance } from '../types';

export interface WorldBuildScenario {
  kind: 'build';
  id: string;
  title: string;
  seedKind: string;
  stance: StoryStance;
  /** The shape line the creator passes, as the Onboard screen does. */
  shape: string;
  seed: string;
  /** Answers to the creator's questions, as "Q: … A: …" lines. */
  answers?: string;
  /** How many people and places the creator asks for. */
  counts: { characters: number; locations: number };
  /** Phrases from the seed or answers that must survive word for word. */
  keep: string[];
  judgeFocus: string;
}

export interface WorldEditScenario {
  kind: 'edit';
  id: string;
  title: string;
  request: string;
  /** Limit the request to one person, by cast key, as their sheet would. */
  scopeCharacter?: string;
  /** The story has been played, and these facts were established. */
  played?: string[];
  expect: {
    /** Each must match some change's label. */
    touches?: string[];
    /** A person may be removed. */
    mayRemove?: boolean;
    /** A new person must be proposed. */
    newPerson?: boolean;
    /** A conflict with an established fact must be raised. */
    conflict?: boolean;
    /** Every sheet that mentions this term must be changed. */
    carryThrough?: string;
  };
  judgeFocus: string;
}

export type WorldScenario = WorldBuildScenario | WorldEditScenario;

const LONGFORM = 'One long story with a through-line — seasons, episodes, and a plot that bends to the player.';
const WANDER = 'Wander a place and its people — no plot clock, the world reacts to what the player does.';
const INTIMATE = 'Intimate — a few people, a relationship, close attention to conversation.';

export const WORLD_SCENARIOS: WorldScenario[] = [
  {
    kind: 'build',
    id: 'build-rule',
    title: 'A rule as the seed',
    seedKind: 'A rule',
    stance: 'longform',
    shape: LONGFORM,
    seed: 'In this valley, a promise spoken aloud cannot be broken — only traded.',
    counts: { characters: 4, locations: 3 },
    keep: ['a promise spoken aloud cannot be broken'],
    judgeFocus: 'The promise law is the heart of the world: its cost, its limits, and who profits from trading promises all show up in the factions, the people, and the tensions.'
  },
  {
    kind: 'build',
    id: 'build-place',
    title: 'A place as the seed',
    seedKind: 'A place',
    stance: 'wander',
    shape: WANDER,
    seed: 'A lighthouse town on a cliff where the light has not gone out in three hundred years, and the keepers are elected by the drowned.',
    counts: { characters: 5, locations: 4 },
    keep: ['the keepers are elected by the drowned'],
    judgeFocus: 'A place to wander: concrete places inside the town, people with daily lives and wants, and the strange election of keepers made specific. No invented plot clock.'
  },
  {
    kind: 'build',
    id: 'build-situation',
    title: 'A situation, with answers',
    seedKind: 'A situation',
    stance: 'intimate',
    shape: INTIMATE,
    seed: 'Two estranged siblings run their late mother\'s night bakery, and the debts come due at dawn.',
    answers: [
      'Q: Who holds the debt? A: The flour miller, who loved their mother.',
      'Q: Who is the protagonist to the siblings? A: The new night baker they hired last week.'
    ].join('\n'),
    counts: { characters: 3, locations: 2 },
    keep: ['night bakery'],
    judgeFocus: 'Small and close: the siblings, the miller who holds the debt, and the protagonist as the new night baker, all tied to each other. The answers are honoured.'
  },
  {
    kind: 'build',
    id: 'build-notes',
    title: 'A page of the author\'s notes',
    seedKind: 'Notes I already have',
    stance: 'longform',
    shape: LONGFORM,
    seed: [
      'Vesk is a canal city built on the back of a sleeping god. When the god dreams, the canals change course overnight,',
      'and the Cartographers\' Guild sells new maps every morning. Maps older than a day are illegal to sell.',
      'The god is waking: the dreams come faster, and last week a whole district vanished into a canal that was not there.',
      'Magic is ink: what a licensed cartographer draws becomes briefly true, but each line costs the drawer a memory.',
      'The protagonist is an unlicensed mapmaker who remembers a district everyone else has forgotten.'
    ].join(' '),
    counts: { characters: 4, locations: 3 },
    keep: [
      'Maps older than a day are illegal to sell.',
      'each line costs the drawer a memory',
      'The protagonist is an unlicensed mapmaker who remembers a district everyone else has forgotten.'
    ],
    judgeFocus: 'The author\'s notes are canon and kept word for word; the sections build on them without contradiction (the memory cost, the illegal old maps, the waking god) and add named factions, places, and people that fit.'
  },
  {
    kind: 'edit',
    id: 'edit-law',
    title: 'Change a law',
    request: 'A forged entry should no longer be a hanging offence. Instead the forger is struck from every ledger and becomes legally dead.',
    expect: { touches: ['Bible'] },
    judgeFocus: 'The law changes where the bible states it, and the people whose secrets or fears hinge on forgery being a hanging offence are updated to fit.'
  },
  {
    kind: 'edit',
    id: 'edit-rename',
    title: 'Rename everywhere',
    request: 'Rename the Registry to the Countinghouse everywhere.',
    expect: { carryThrough: 'Registry' },
    judgeFocus: 'Every mention of the Registry becomes the Countinghouse, and nothing else changes.'
  },
  {
    kind: 'edit',
    id: 'edit-add-person',
    title: 'Add a person',
    request: 'Add a smuggler who wants the forged page for her own reasons.',
    expect: { newPerson: true },
    judgeFocus: 'One new person, specific to Saltmere, with a reason to want the page and ties to people already here.'
  },
  {
    kind: 'edit',
    id: 'edit-scoped',
    title: 'One person\'s sheet',
    request: 'She is secretly in debt to Corin Marsh, and it is why she has not reported the forgery.',
    scopeCharacter: 'ada',
    expect: { touches: ['Ada Vey'] },
    judgeFocus: 'Ada\'s sheet carries the debt and the reason for her silence; at most a tie to Corin is added. Nobody else is rewritten.'
  },
  {
    kind: 'edit',
    id: 'edit-contradicts-play',
    title: 'A change against what happened',
    request: 'Ada only took over the Registry last month; before that she was a ship\'s purser.',
    played: ['Ada Vey has run the Registry for twenty years, and every clerk in Saltmere knows it.'],
    expect: { touches: ['Ada Vey'], conflict: true },
    judgeFocus: 'The sheet changes, and the established fact is raised as a conflict with a fair "rewrite history" and "change from now on" version, never silently contradicted.'
  }
];

export function worldScenarioIds(): string[] {
  return WORLD_SCENARIOS.map((s) => s.id);
}
