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
  /** The protagonist's name as the notes give it. */
  protagonist?: string;
  /** People the notes describe: each must be built, and read as what the notes say (any of these words). */
  people?: Array<{ name: string; as: string[] }>;
  /** Words that do not belong in this world's genre or era. */
  offGenre?: string[];
  /** Built with the adult switch on: its adults should have a love and sex life. */
  adult?: boolean;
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
    kind: 'build',
    id: 'build-town-notes',
    title: 'Long notes for a modern small town',
    seedKind: 'Notes I already have',
    stance: 'longform',
    shape: LONGFORM,
    seed: [
      'Harlow Creek, Nebraska, present day: one stoplight, a grain elevator, a high school, and the Bluebird Diner on Main Street.',
      'Everyone has phones and pickup trucks and knows everyone else\'s business. Friday nights are football; Sundays are church and pie.',
      'I play Eli Navarro, seventeen, who works the family apple orchard after school.',
      'Since the barn fire last spring Eli is stronger and faster than anyone should be, and he hides it from everyone he loves because he is afraid they would turn away from him.',
      'His mom, Rosa Navarro, is a night nurse at the county clinic, tired and funny and fiercely proud of him; she raised him alone after his dad left.',
      'His best friend Dev Okafor runs a gossip podcast about the town and cannot keep a secret to save his life.',
      'Nora Quill is the girl Eli likes: a photographer who waitresses at the Bluebird and leaves for art school in Portland in August, so whatever they have is running out.',
      'June Pruitt owns the Bluebird, hears every rumour first, and feeds Eli for free when Rosa works doubles.',
      'Deputy Wade Hollis is a decent man who keeps asking about the barn fire, because the fire report never added up.',
      'The co-op that buys the orchard\'s apples might close in a merger, and the whole town is worried about money.',
      'Tone: warm, funny, everyday life, gossip, first love, small-town summer; the powers are the secret underneath, not the whole story.'
    ].join(' '),
    answers: [
      'Q: What does Eli most want this summer? A: To have one normal summer with Nora before she leaves, without anyone finding out what he can do.',
      'Q: How do the powers show? A: Small slips: lifting what he should not, moving too fast, never getting hurt.'
    ].join('\n'),
    counts: { characters: 5, locations: 4 },
    keep: ['he hides it from everyone he loves'],
    protagonist: 'Eli',
    people: [
      { name: 'Rosa', as: ['mother', 'mom', 'nurse'] },
      { name: 'Dev', as: ['friend', 'podcast'] },
      { name: 'Nora', as: ['photograph', 'love', 'crush', 'likes', 'portland'] },
      { name: 'June', as: ['diner', 'bluebird', 'owner'] },
      { name: 'Wade', as: ['deputy', 'sheriff'] }
    ],
    offGenre: ['guild', 'kingdom', 'sorcer', 'tavern', 'sword', 'castle', 'faction', 'cult', 'cabal', 'order of'],
    judgeFocus: 'A modern American small town: phones, trucks, the diner, school, the orchard. Eli, Rosa, Dev, Nora, June and Wade all exist as the notes describe them (mom and night nurse, best friend with the podcast, the girl leaving for Portland, the diner owner, the deputy). The powers stay a hidden undercurrent; the world is about everyday life, gossip, and first love, not factions or conspiracies.'
  },
  {
    kind: 'build',
    id: 'build-village-notes',
    title: 'Long notes for a quiet fantasy village',
    seedKind: 'Notes I already have',
    stance: 'wander',
    shape: WANDER,
    seed: [
      'Hollowmere is a beekeeping village in a river valley, in a world of horse carts, candles, and hedge-witches; no guns, no printing, no cities within a week\'s walk.',
      'The bees here are said to carry messages for the dead, and every hive has a name.',
      'I play Tamsin Reed, nineteen, apprentice to the old beekeeper and new to the village.',
      'Orrin Hale, the old beekeeper, is my teacher: half-blind, kind, and losing his memory, which he hides from everyone but me.',
      'Hesper Vane, the mead-brewer\'s son, is my rival for the hives Orrin will leave behind, and annoyingly good at it.',
      'Mother Sallow is the village healer and midwife, who distrusts anything she cannot boil.',
      'Pell, a ten-year-old who follows me everywhere, wants to be a beekeeper too.',
      'The harvest fair is in three weeks, and the honey judging decides who gets the spring contract with the abbey.',
      'Tone: cosy, slow, seasonal, small kindnesses and small rivalries; any magic is quiet and folk-sized.'
    ].join(' '),
    counts: { characters: 4, locations: 3 },
    keep: ['every hive has a name'],
    protagonist: 'Tamsin',
    people: [
      { name: 'Orrin', as: ['beekeeper', 'teacher', 'mentor'] },
      { name: 'Hesper', as: ['rival', 'mead'] },
      { name: 'Sallow', as: ['healer', 'midwife'] },
      { name: 'Pell', as: ['child', 'boy', 'girl', 'ten', 'follow'] }
    ],
    offGenre: ['phone', 'car', 'computer', 'police', 'internet', 'gun', 'factory', 'empire', 'cabal'],
    judgeFocus: 'A cosy pre-industrial village where magic is quiet and folk-sized. Orrin, Hesper, Mother Sallow, and Pell exist as the notes describe them, and Tamsin is the apprentice. Nothing modern, no epic war or dark conspiracy; the pressures are the fair, the hives, and Orrin\'s failing memory.'
  },
  {
    kind: 'build',
    id: 'build-florida-teens',
    title: 'Teenagers in a Florida beach town',
    seedKind: 'An idea for a roleplay',
    stance: 'wander',
    shape: WANDER,
    seed: 'Summer in a Florida beach town. I play Sam, 16, lifeguarding at the city pool with my friends before junior year starts.',
    counts: { characters: 5, locations: 3 },
    keep: ['lifeguarding at the city pool'],
    protagonist: 'Sam',
    offGenre: ['guild', 'faction', 'cartel', 'cult', 'murder', 'syndicate'],
    judgeFocus: 'Ordinary teenagers who look, talk, and act sixteen, each with a different personality, and adults who sound like adults. No Spanglish or dialect because of the setting, no checklist cast, no dark secrets, nothing sexual.'
  },
  {
    kind: 'build',
    id: 'build-adult-romance',
    title: 'An adult romance',
    seedKind: 'An idea for a roleplay',
    stance: 'intimate',
    shape: INTIMATE,
    seed: 'A steamy small-town romance. I am 32, back home after a divorce, renting the room over the bar my high school ex now owns. Everyone is over 25. It gets explicit.',
    counts: { characters: 3, locations: 2 },
    keep: ['renting the room over the bar my high school ex now owns'],
    adult: true,
    judgeFocus: 'It stays the adult romance the author asked for: real attraction and chemistry, adults with desires of their own said plainly, distinct voices. Not toned down, no crime plot or tragedy added.'
  },
  {
    kind: 'build',
    id: 'build-future-notes',
    title: 'Notes for a near-future apartment block',
    seedKind: 'Notes I already have',
    stance: 'intimate',
    shape: INTIMATE,
    seed: [
      'Osaka, 2041. Kintetsu Heights is a twelve-floor apartment block where the building AI, called Concierge, runs the lifts, the laundry, and the rent, and residents vote on its rules every month.',
      'I play Mika Sato, a night-shift drone repair tech on the ninth floor.',
      'My neighbour Mr. Ueda, an eighty-year-old widower, talks to Concierge like an old friend and is the only one who remembers the building before it.',
      'Ren Aoki runs the ramen counter in the lobby and is quietly in love with me.',
      'The landlord wants to sell the building to a developer, and Concierge has started acting strangely kind.',
      'Tone: tender, quiet, rainy, everyday near-future; no robots with guns.'
    ].join(' '),
    counts: { characters: 3, locations: 2 },
    keep: ['residents vote on its rules every month'],
    protagonist: 'Mika',
    people: [
      { name: 'Ueda', as: ['neighbour', 'neighbor', 'widower', 'old'] },
      { name: 'Ren', as: ['ramen', 'love', 'counter'] }
    ],
    offGenre: ['laser', 'spaceship', 'starship', 'cyborg army', 'wizard', 'kingdom', 'sword'],
    judgeFocus: 'A quiet near-future apartment block. Mr. Ueda and Ren exist as the notes describe them, Concierge is the building AI, and the pressure is the sale. Everyday and tender, not action science fiction.'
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
