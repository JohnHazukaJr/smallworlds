import type { PlannedLink, PlannedPerson, WorldPlan } from './ai/engine';
import type { StoryStance } from './types';

/**
 * A world still being made: the short cards for you and the cast, before any full sheet is
 * written. Kept on the world row, so closing the tab loses nothing.
 */
export interface WorldCreation {
  /** 'cast': the cards are being looked over. 'review': the full world is written, or written by hand. */
  step: 'cast' | 'review';
  /** Missing until the cast is planned, and in a world written by hand. */
  plan?: WorldPlan;
  /** Names of the people swapped out, so they do not come back. */
  passedOn?: string[];
}

/** The protagonist's name in a plan's links, whatever they are called. */
export const YOU = 'you';

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The one word the planner picks for how the story feels, as the app's own setting. */
export function stanceFromFeel(feel: unknown): StoryStance {
  const f = typeof feel === 'string' ? feel.trim().toLowerCase() : '';
  if (f.startsWith('person')) return 'intimate';
  if (f.startsWith('place')) return 'wander';
  return 'longform';
}

/** Take a person out of the plan, with their ties and their name on the places. */
export function withoutPerson(plan: WorldPlan, index: number): WorldPlan {
  const gone = plan.characters[index];
  if (!gone) return plan;
  return {
    ...plan,
    characters: plan.characters.filter((_, i) => i !== index),
    locations: plan.locations.map((l) => ({ ...l, people: l.people.filter((p) => !same(p, gone.name)) })),
    links: plan.links.filter((l) => !same(l.from, gone.name) && !same(l.to, gone.name))
  };
}

/** Put a new or changed person in the plan. Their ties replace the old ones; no ties back means the old ones stay. */
export function withPerson(plan: WorldPlan, index: number | null, person: PlannedPerson, links: PlannedLink[]): WorldPlan {
  const old = index === null ? undefined : plan.characters[index];
  const rename = (name: string) => (old && same(name, old.name) ? person.name : name);
  const characters = old
    ? plan.characters.map((c, i) => (i === index ? person : c))
    : [...plan.characters, person];
  const touches = (l: PlannedLink) => same(l.from, person.name) || same(l.to, person.name);
  const renamed = plan.links.map((l) => ({ ...l, from: rename(l.from), to: rename(l.to) }));
  const names = [YOU, ...characters.map((c) => c.name)];
  const fresh = links.filter((l) => touches(l) && !same(l.from, l.to) && names.some((n) => same(n, l.from)) && names.some((n) => same(n, l.to)));
  return {
    ...plan,
    characters,
    locations: plan.locations.map((l) => ({
      ...l,
      people: [...new Set([...l.people.map(rename), ...(same(l.name, person.place) ? [person.name] : [])])]
    })),
    links: fresh.length > 0 ? [...renamed.filter((l) => !touches(l)), ...fresh] : renamed
  };
}

/** Everyone the author marked to keep, with new people in place of the rest. */
export function withNewPeople(plan: WorldPlan, fresh: Pick<WorldPlan, 'characters' | 'links'>): WorldPlan {
  let next = plan;
  for (let i = plan.characters.length - 1; i >= 0; i -= 1) {
    if (!plan.characters[i].kept) next = withoutPerson(next, i);
  }
  for (const person of fresh.characters) next = withPerson(next, null, person, []);
  const names = [YOU, ...next.characters.map((c) => c.name)];
  const known = (n: string) => names.some((x) => same(x, n));
  return { ...next, links: [...next.links, ...fresh.links.filter((l) => known(l.from) && known(l.to))] };
}

/** How a person and the protagonist stand, for their card. */
export function tieToYou(plan: WorldPlan, person: PlannedPerson): string {
  const link = plan.links.find((l) => same(l.from, person.name) && same(l.to, YOU))
    ?? plan.links.find((l) => same(l.from, YOU) && same(l.to, person.name));
  return link ? link.note.trim() || link.kind : '';
}

/** The approved plan as the build reads it: the protagonist under their own name in the ties. */
export function planToBuild(plan: WorldPlan): WorldPlan {
  const name = plan.you?.name.trim() || YOU;
  const own = (n: string) => (same(n, YOU) ? name : n);
  return { ...plan, links: plan.links.map((l) => ({ ...l, from: own(l.from), to: own(l.to) })) };
}

/** What is left of an approved plan once some of it is built. */
export function planLeft(plan: WorldPlan, built: { people: string[]; places: string[] }): WorldPlan {
  const has = (list: string[], name: string) => list.some((n) => same(n, name));
  const opening = plan.locations[plan.openingLocationIndex]?.name ?? '';
  const locations = plan.locations.filter((l) => !has(built.places, l.name));
  return {
    ...plan,
    characters: plan.characters.filter((c) => !has(built.people, c.name)),
    locations,
    openingLocationIndex: Math.max(0, locations.findIndex((l) => same(l.name, opening)))
  };
}
