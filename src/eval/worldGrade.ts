/**
 * Rule checks for the world eval. Pure: the page runner gathers what was built or proposed,
 * and these say what is missing, generic, disconnected, or out of bounds.
 */

import type { Character, Location, Season, World } from '../types';
import { characterTexts, placeTexts } from '../provenance';
import { BIBLE_SECTIONS, bibleNotes, fillerIn, missingSections, sectionBody } from '../ai/worldBible';
import { stockNamed } from '../ai/names';
import { intimateAllowed } from '../ai/portrait';
import { figureText } from '../looks';
import { auditWorld } from '../ai/worldCheck';
import type { WorldEditProposal } from '../ai/worldEdit';
import type { EvalCheck } from './grade';
import type { WorldBuildScenario, WorldEditScenario } from './worldScenarios';

export interface BuiltWorld {
  world: World;
  season: Season;
  characters: Character[];
  locations: Location[];
  facts: number;
  threads: number;
  /** Things that matter, wherever they are. */
  things: number;
  /** What the year brings, on its days. */
  dates: string[];
  missed: string[];
  repaired: number;
  flagged: string[];
}

const norm = (t: string) => t.toLowerCase().replace(/\s+/g, ' ').trim();
const wordCount = (t: string) => t.split(/\s+/).filter(Boolean).length;

/** Everyday Spanish dropped into English, in a world whose author wrote none. */
export function unaskedSpanish(text: string, authorText: string): boolean {
  const words = /\b(?:mija|mijo|mi amor|dios m[ií]o|ay+,? |abuela|abuelo|hermano|hermana|chica|nena|oye|p[uú]es|gracias|c[oó]mo|qu[eé] pas[oó]|amigo|cari[nñ]o|t[ií]a|spanglish|spanish)/i;
  return words.test(text) && !words.test(authorText);
}

/** Words after a name that only look like something they do: "gives Wren as much", "hands Wren her notes". */
const NO_VERB = new Set('as its his hers theirs this across towards besides unless perhaps less plus lessons notes'.split(' '));

/** The steps in which this person is the one who acts: "Wren passes the exam", and not "puts Wren on the list". A rough reading, for counting. */
export function stepsActedBy(steps: readonly string[], name: string): string[] {
  const [first, ...rest] = name.trim().split(/\s+/);
  if (!first) return [];
  const who = `(?:${first}${rest.length ? `(?: ${rest.join(' ')})?` : ''}|[Tt]he player)`;
  const acts = new RegExp(`(?<![\\p{L}'’])${who} (?:(?:\\p{Ll}+ly|also|then|still|never|now) )*(\\p{Ll}+s|\\p{Ll}+ed|will|must|can|had)(?![\\p{L}'’])`, 'gu');
  return steps.filter((step) => [...step.matchAll(acts)].some((m) => !NO_VERB.has(m[1])));
}

export function gradeBuild(scenario: WorldBuildScenario, built: BuiltWorld): EvalCheck[] {
  const checks: EvalCheck[] = [];
  const add = (id: string, status: EvalCheck['status'], detail: string) => checks.push({ id, status, detail });
  const { world, season, characters, locations } = built;
  const npcs = characters.filter((c) => !c.isPlayer);

  const missing = missingSections(world.bible);
  add('sections', missing.length ? 'fail' : 'pass', missing.length ? `missing: ${missing.join(', ')}` : `${BIBLE_SECTIONS.filter((d) => sectionBody(world.bible, d.key)).length} sections`);

  const lost = scenario.keep.filter((k) => !norm(world.bible).includes(norm(k)));
  add('author-kept', lost.length ? 'fail' : 'pass', lost.length ? `lost: ${lost.map((k) => `"${k}"`).join(', ')}` : 'author text kept word for word');

  const words = wordCount(world.bible);
  add('bible-depth', words < 200 ? 'warn' : 'pass', `${words} words`);

  add('premise', season.premise.trim() ? 'pass' : 'fail', season.premise.trim() ? `${wordCount(season.premise)} words` : 'no premise');

  const off = npcs.length < 1 || npcs.length > 6 || locations.length < 1;
  add('counts', off ? 'warn' : 'pass', `${npcs.length} people, ${locations.length} places`);

  const thin = npcs.filter((c) =>
    !c.summary.trim() || !c.speechStyle.trim() || !c.desires.trim() ||
    c.anchors.filter((a) => a.trim()).length < 2 || !c.exampleLines.some((l) => l.trim()));
  add('sheet-depth', thin.length ? 'warn' : 'pass', thin.length ? `thin: ${thin.map((c) => c.name).join(', ')}` : 'every sheet full');

  const filler = [
    ...fillerIn(world.bible), ...fillerIn(season.premise),
    ...npcs.flatMap((c) => fillerIn(`${c.summary} ${c.backstory}`)),
    ...locations.flatMap((l) => fillerIn(`${l.summary} ${l.atmosphere}`))
  ];
  add('filler', filler.length ? 'warn' : 'pass', filler.length ? `found: ${[...new Set(filler)].join(', ')}` : 'none');

  const authorText = `${scenario.seed} ${scenario.answers ?? ''}`;
  const stock = stockNamed(npcs.map((c) => c.name), authorText);
  add('names', stock.length ? 'warn' : 'pass', stock.length ? `worn-out names: ${stock.join(', ')}` : 'none worn out');

  const samey = npcs.filter((c) => /\b(?:short|clipped|measured|precise|deliberate|economical)\b/i.test(c.speechStyle));
  add('voices', samey.length > 1 ? 'warn' : 'pass', samey.length ? `the stock voice: ${samey.map((c) => c.name).join(', ')}` : 'all different');

  const borrowed = npcs.filter((c) => unaskedSpanish(`${c.exampleLines.join(' ')} ${c.speechStyle}`, authorText));
  add('dialect', borrowed.length ? 'fail' : 'pass', borrowed.length ? `Spanish nobody asked for: ${borrowed.map((c) => c.name).join(', ')}` : 'none unasked');

  const sexual = characters.filter((c) => (c.intimacy?.trim() || figureText(c)) && !intimateAllowed(world, c));
  add('adults-only', sexual.length ? 'fail' : 'pass', sexual.length ? `adult parts on: ${sexual.map((c) => c.name).join(', ')}` : 'adult parts only on adults');
  if (scenario.adult) {
    const without = npcs.filter((c) => intimateAllowed(world, c) && !c.intimacy?.trim());
    add('adult-world', without.length ? 'fail' : 'pass', without.length ? `no love and sex: ${without.map((c) => c.name).join(', ')}` : 'every adult has one');
  }

  const issues = auditWorld({ bible: world.bible, premise: season.premise, characters, locations })
    .filter((i) => i.kind !== 'missing-section' && i.kind !== 'filler');
  const byKind = new Map<string, string[]>();
  for (const i of issues) byKind.set(i.kind, [...(byKind.get(i.kind) ?? []), i.detail]);
  for (const kind of ['isolated', 'unrooted', 'duplicate-name', 'empty-place', 'dangling-link']) {
    const found = byKind.get(kind) ?? [];
    add(`audit:${kind}`, found.length ? (kind === 'dangling-link' ? 'fail' : 'warn') : 'pass', found.length ? found.slice(0, 3).join(' ') : 'clean');
  }

  // What the author said about the people: the protagonist is theirs, and everyone they described is built as described.
  const firstOf = (name: string) => name.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  const named = (c: Character, name: string) => c.name.toLowerCase().split(/[\s.]+/).includes(name.toLowerCase()) || firstOf(c.name) === name.toLowerCase();
  if (scenario.protagonist) {
    const player = characters.find((c) => c.isPlayer);
    const ok = !!player && named(player, scenario.protagonist);
    add('protagonist', ok ? 'pass' : 'fail', ok ? `${player!.name}` : `protagonist is "${player?.name ?? 'missing'}", notes say ${scenario.protagonist}`);
  }
  for (const want of scenario.people ?? []) {
    const c = npcs.find((p) => named(p, want.name));
    if (!c) {
      add(`person:${want.name}`, 'fail', 'not built');
      continue;
    }
    const sheet = `${c.role} ${c.summary} ${c.backstory} ${c.relationships.map((r) => `${r.kind} ${r.note}`).join(' ')}`.toLowerCase();
    const fits = want.as.some((w) => sheet.includes(w.toLowerCase()));
    add(`person:${want.name}`, fits ? 'pass' : 'fail', fits ? `${c.name}, ${c.role}` : `${c.name} is "${c.role}", notes say ${want.as.join('/')}`);
  }
  if (scenario.offGenre?.length) {
    const built = [
      ...BIBLE_SECTIONS.map((d) => sectionBody(world.bible, d.key)), season.premise,
      ...npcs.map((c) => `${c.role} ${c.summary} ${c.backstory} ${c.desires} ${c.secrets}`),
      ...locations.map((l) => `${l.name} ${l.summary}`)
    ].join(' ').toLowerCase();
    const notes = bibleNotes(world.bible).toLowerCase();
    const found = scenario.offGenre.filter((w) => new RegExp(`\\b${w}`).test(built) && !notes.includes(w));
    add('genre', found.length ? 'warn' : 'pass', found.length ? `off-genre: ${found.join(', ')}` : 'fits');
  }

  const others = world.walkOns ?? [];
  const lore = world.lore ?? [];
  const lines = season.storyline?.lines ?? [];
  const crowd = `${locations.length} places, ${others.length} background people, ${lore.length} lorebook entries, ${built.things} things`;
  if (scenario.big !== undefined) {
    const full = locations.length >= 8 && others.length >= 8 && lore.length >= 6 && built.things >= 3;
    const wrong = scenario.big ? !full : lore.length > 0;
    add('size', wrong ? 'warn' : 'pass', `${crowd}; meant to be ${scenario.big ? 'big' : 'small'}`);
  } else add('size', others.length ? 'pass' : 'warn', crowd);
  const dull = others.filter((w) => !w.brief.trim() || !w.role?.trim());
  if (others.length) add('background', dull.length ? 'warn' : 'pass', dull.length ? `only a name: ${dull.map((w) => w.name).join(', ')}` : 'each has a role and a line');
  if (scenario.big || (world.storyStance ?? 'longform') === 'longform') {
    const steps = lines.reduce((n, l) => n + l.steps.length, 0);
    add('season', lines.length ? 'pass' : 'fail', lines.length ? `${lines.length} lines, ${steps} steps, ${built.dates.length} dates` : 'no plan for the season');
    const forYou = stepsActedBy(lines.flatMap((l) => l.steps.map((s) => s.text)), characters.find((c) => c.isPlayer)?.name ?? '');
    if (steps) add('season-freedom', forYou.length > steps / 8 ? 'warn' : 'pass', forYou.length ? `${forYou.length} of ${steps} steps act for the player: "${forYou[0]}"` : 'no step acts for the player');
  }

  add('opening-memory', built.facts + built.threads > 0 ? 'pass' : 'warn', `${built.facts} facts, ${built.threads} threads`);
  add('steps', built.missed.length ? 'warn' : 'pass', built.missed.length ? `did not finish: ${built.missed.join('; ')}` : 'every step finished');
  add('final-check', 'pass', `repaired ${built.repaired}${built.flagged.length ? `, flagged ${built.flagged.length}` : ''}`);
  return checks;
}

/** Every text in the world, by the place a change to it would be labelled. */
function worldSources(snap: { world: World; season: Season; characters: Character[]; locations: Location[] }) {
  const out: Array<{ label: string; text: string }> = [
    { label: 'Title', text: snap.world.title },
    { label: 'Logline', text: snap.world.line },
    { label: 'Premise', text: snap.season.premise },
    { label: 'Bible · Your notes', text: bibleNotes(snap.world.bible) },
    ...BIBLE_SECTIONS.map((d) => ({ label: `Bible · ${d.title}`, text: sectionBody(snap.world.bible, d.key) }))
  ];
  for (const c of snap.characters) {
    for (const [field, text] of Object.entries(characterTexts(c))) if (field !== 'name') out.push({ label: `${c.name} · ${field}`, text });
  }
  for (const l of snap.locations) {
    for (const [field, text] of Object.entries(placeTexts(l))) if (field !== 'name') out.push({ label: `${l.name} · ${field}`, text });
  }
  return out;
}

export function gradeEdit(
  scenario: WorldEditScenario,
  proposal: WorldEditProposal,
  before: { world: World; season: Season; characters: Character[]; locations: Location[] },
  opts: { scopeId?: string; undoRestored?: boolean; applyError?: string } = {}
): EvalCheck[] {
  const checks: EvalCheck[] = [];
  const add = (id: string, status: EvalCheck['status'], detail: string) => checks.push({ id, status, detail });
  const { changes } = proposal;
  add('reply', changes.length ? 'pass' : 'fail', changes.length ? `${changes.length} change(s)` : 'no changes proposed');

  const removals = changes.filter((c) => c.kind === 'remove-character' || c.kind === 'remove-place');
  add('removals', removals.length && !scenario.expect.mayRemove ? 'fail' : 'pass',
    removals.length ? `proposed: ${removals.map((c) => c.label).join(', ')}` : 'none');

  add('resolved', proposal.dropped.length ? 'warn' : 'pass', proposal.dropped.length ? `dropped: ${proposal.dropped.join('; ')}` : 'every change matched the world');

  for (const want of scenario.expect.touches ?? []) {
    const hit = changes.some((c) => c.label.includes(want));
    add(`touches:${want}`, hit ? 'pass' : 'fail', hit ? 'changed' : `nothing changed in ${want}`);
  }

  if (scenario.expect.newPerson) {
    const hit = changes.some((c) => c.kind === 'new-character');
    add('new-person', hit ? 'pass' : 'fail', hit ? 'proposed' : 'no new person');
  }

  const facts = changes.filter((c) => c.kind === 'fact');
  if (scenario.expect.conflict) {
    add('conflict', facts.length ? 'pass' : 'fail', facts.length ? `raised: ${facts[0].before}` : 'the established fact was not raised');
    const both = facts.every((c) => c.after.trim() && c.forward?.trim());
    if (facts.length) add('conflict-options', both ? 'pass' : 'warn', both ? 'both versions offered' : 'only one version offered');
  } else if (!scenario.played) {
    add('conflict', facts.length ? 'fail' : 'pass', facts.length ? 'raised a conflict before any play' : 'none, as expected');
  }

  if (opts.scopeId) {
    const outside = changes.filter((c) =>
      c.kind !== 'link' && c.kind !== 'fact' && !(c.kind === 'character' && c.targetId === opts.scopeId));
    add('scope', outside.length ? 'warn' : 'pass', outside.length ? `outside the sheet: ${outside.map((c) => c.label).join(', ')}` : 'stayed on the sheet');
  }

  const term = scenario.expect.carryThrough;
  if (term) {
    const t = term.toLowerCase();
    const sources = worldSources(before).filter((s) => s.text.toLowerCase().includes(t));
    const missed = sources.filter((s) => {
      const change = changes.find((c) => c.label === s.label);
      return !change || change.after.toLowerCase().includes(t);
    });
    add('carry-through', missed.length ? 'fail' : 'pass',
      missed.length ? `${missed.length}/${sources.length} still say "${term}": ${missed.slice(0, 5).map((m) => m.label).join(', ')}` : `all ${sources.length} mentions changed`);
  }

  if (opts.applyError) add('apply', 'fail', opts.applyError);
  else if (opts.undoRestored !== undefined) {
    add('undo', opts.undoRestored ? 'pass' : 'fail', opts.undoRestored ? 'apply then undo restored the world exactly' : 'undo left the world different');
  }
  return checks;
}
