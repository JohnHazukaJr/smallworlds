/**
 * Checks a built world before the person sees it, then repairs what it can.
 *
 * auditWorld is plain code: missing bible sections, filler, clashing names, people tied to
 * nobody, empty places, links to people who are gone, people the world never touches.
 * reviewWorld asks the model for what code cannot see: contradictions, generic text, hooks
 * that go nowhere. Repairs only ever rewrite text the AI wrote; the author's words stand.
 */

import { LORE_TEXT_MAX, loreLines, loreNamed, untouchedLore } from '../lore';
import type { Character, Location, Season, World } from '../types';
import { aiMayRewrite, characterTexts, placeTexts, stampAiWrite, seasonTexts, worldTexts, type DraftMarks } from '../provenance';
import { BIBLE_SECTIONS, bibleFor, fillerIn, missingSections, parseBible, sectionBody, withSection, type BibleSectionKey } from './worldBible';
import { untouchedWalkOn, walkOnTag, WALK_ON_MAX } from '../walkOns';
import { clip } from '../words';
import { formatStoryDateLong, startIsPicked, worldCalendar } from '../worldOps';
import { creationBrief } from './creationBrief';
import { showsShortName } from './nameMatch';
import { utilityCall } from './utilityCall';
import { rowList } from './modelShape';

export type WorldIssueKind =
  | 'missing-section' | 'filler' | 'duplicate-name' | 'isolated' | 'dangling-link' | 'empty-place' | 'unrooted';

export interface WorldIssue {
  kind: WorldIssueKind;
  /** "bible:laws", "premise", "line", "character:<id>", "place:<id>", "background:<id>". */
  target: string;
  /** Plain words, for the model and for the person. */
  detail: string;
}

export interface WorldAuditInput {
  bible: string;
  premise: string;
  characters: Character[];
  locations: Location[];
}

const COMMON_CAPS = new Set([
  'the', 'and', 'but', 'when', 'what', 'where', 'who', 'they', 'their', 'there', 'this', 'that', 'every', 'each', 'some',
  'most', 'many', 'none', 'nobody', 'everyone', 'once', 'after', 'before', 'since', 'while', 'even', 'only', 'still',
  'here', 'it', 'its', 'a', 'an', 'in', 'on', 'at', 'of', 'to', 'for', 'with', 'no', 'not', 'if', 'as', 'by', 'from',
  'people', 'nothing', 'anyone', 'one', 'two', 'three', 'you', 'your', 'we', 'our', 'he', 'she', 'his', 'her'
]);

/** Capitalized names the bible uses mid-sentence: factions, places, institutions. */
export function worldNames(bible: string): string[] {
  const out = new Set<string>();
  for (const sentence of bible.split(/(?<=[.!?])\s+|\n+/)) {
    const words = sentence.replace(/^#+\s*/, '').split(/\s+/);
    for (let i = 1; i < words.length; i++) {
      const w = words[i].replace(/^[^\p{L}]+|[^\p{L}']+$/gu, '').replace(/'s$/, '');
      if (w.length >= 4 && /^\p{Lu}/u.test(w) && !COMMON_CAPS.has(w.toLowerCase())) out.add(w);
    }
  }
  return [...out];
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
}

function surname(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? parts[parts.length - 1].toLowerCase() : '';
}

export function auditWorld(input: WorldAuditInput): WorldIssue[] {
  const issues: WorldIssue[] = [];
  const titleOf = (key: BibleSectionKey) => BIBLE_SECTIONS.find((d) => d.key === key)!.title;
  for (const key of missingSections(input.bible)) {
    issues.push({ kind: 'missing-section', target: `bible:${key}`, detail: `The bible has no "${titleOf(key)}" section.` });
  }
  for (const section of parseBible(input.bible).sections) {
    const hits = fillerIn(section.body);
    if (section.key && hits.length) {
      issues.push({ kind: 'filler', target: `bible:${section.key}`, detail: `"${section.title}" uses filler: ${hits.join(', ')}.` });
    }
  }
  const premiseFiller = fillerIn(input.premise);
  if (premiseFiller.length) issues.push({ kind: 'filler', target: 'premise', detail: `The premise uses filler: ${premiseFiller.join(', ')}.` });

  const npcs = input.characters.filter((c) => !c.isPlayer && c.name.trim());
  const ids = new Set(input.characters.map((c) => c.id));
  const firsts = new Map<string, Character[]>();
  const lasts = new Map<string, Character[]>();
  for (const c of npcs) {
    const f = firstName(c.name);
    const l = surname(c.name);
    if (f) firsts.set(f, [...(firsts.get(f) ?? []), c]);
    if (l) lasts.set(l, [...(lasts.get(l) ?? []), c]);
  }
  for (const group of [...firsts.values()].filter((g) => g.length > 1)) {
    for (const c of group.slice(1)) {
      issues.push({ kind: 'duplicate-name', target: `character:${c.id}`, detail: `${c.name} shares a first name with ${group[0].name}.` });
    }
  }
  for (const group of [...lasts.values()].filter((g) => g.length > 1)) {
    // A shared surname is fine for family. Flag it only when neither names the other as kin.
    const kin = group.some((c) => c.relationships.some((r) => /family|sibling|parent|child|cousin|spouse|wife|husband|kin/i.test(r.kind) && group.some((o) => o.id === r.targetId)));
    if (!kin) {
      for (const c of group.slice(1)) {
        issues.push({ kind: 'duplicate-name', target: `character:${c.id}`, detail: `${c.name} shares a surname with ${group[0].name} but they are not family.` });
      }
    }
  }

  // Ties count both ways: a link from someone else to this person ties them too.
  const tieCount = new Map<string, Set<string>>();
  const tie = (a: string, b: string) => {
    if (!tieCount.has(a)) tieCount.set(a, new Set());
    tieCount.get(a)!.add(b);
  };
  for (const c of input.characters) {
    for (const r of c.relationships) {
      if (!ids.has(r.targetId)) {
        issues.push({ kind: 'dangling-link', target: `character:${c.id}`, detail: `${c.name} has a link to someone no longer in the world.` });
        continue;
      }
      tie(c.id, r.targetId);
      tie(r.targetId, c.id);
    }
  }
  const want = Math.min(2, input.characters.filter((c) => c.name.trim()).length - 1);
  for (const c of npcs) {
    if ((tieCount.get(c.id)?.size ?? 0) < want) {
      issues.push({ kind: 'isolated', target: `character:${c.id}`, detail: `${c.name} is tied to fewer than ${want} people.` });
    }
  }

  for (const l of input.locations.filter((x) => x.name.trim())) {
    if (!(l.residentIds?.length) && !l.inhabitants.trim()) {
      issues.push({ kind: 'empty-place', target: `place:${l.id}`, detail: `${l.name} has nobody in it.` });
    }
  }

  const names = [
    ...worldNames(input.bible),
    ...input.locations.map((l) => l.name.trim()),
    ...input.characters.map((c) => c.name.trim().split(/\s+/)[0])
  ].filter((n) => n.length >= 3).map((n) => n.toLowerCase());
  const firstNames = input.characters.map((c) => c.name.trim().split(/\s+/)[0]);
  for (const c of npcs) {
    const own = new Set(c.name.toLowerCase().split(/\s+/));
    const text = [c.role, c.summary, c.backstory, c.desires, c.secrets, c.state?.goal ?? ''].join(' ');
    if (!text.trim()) continue;
    const lower = text.toLowerCase();
    const rooted = names.some((n) => !own.has(n) && lower.includes(n)) ||
      firstNames.some((n) => !own.has(n.toLowerCase()) && showsShortName(text, n));
    if (!rooted) {
      issues.push({ kind: 'unrooted', target: `character:${c.id}`, detail: `${c.name}'s sheet names nothing in the world: no place, group, or person.` });
    }
  }
  return issues;
}

/** Fields a repair may rewrite. Names, ages, and pronouns are left to the person. */
const REPAIR_CHARACTER_FIELDS = ['role', 'summary', 'backstory', 'desires', 'secrets', 'traits', 'fears', 'flaws', 'speechStyle', 'mannerisms'] as const;
const REPAIR_PLACE_FIELDS = ['summary', 'atmosphere', 'inhabitants', 'hidden', 'currentState'] as const;

export interface WorldRepair {
  target: string;
  field: string;
  problem: string;
  text: string;
}

export interface WorldRepairPlan {
  repairs: WorldRepair[];
  /** Problems the review found that a repair may not touch (the author's text). */
  flagged: string[];
}

/**
 * The model's read of the whole world: contradictions, generic text, loose hooks, and what
 * the audit found, each with replacement text. Only fields the AI wrote are offered for repair.
 */
export async function reviewWorld(opts: {
  world: World;
  season: Season;
  characters: Character[];
  locations: Location[];
  issues: WorldIssue[];
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<WorldRepairPlan> {
  const { world, season, characters, locations, issues } = opts;
  const byId = new Map(characters.map((c) => [c.id, c]));
  const placeById = new Map(locations.map((l) => [l.id, l]));
  const named = (target: string) => {
    const [kind, id] = target.split(':');
    if (kind === 'character') return `character:${byId.get(id)?.name ?? id}`;
    if (kind === 'place') return `place:${placeById.get(id)?.name ?? id}`;
    return target;
  };
  const drafted = (marks: DraftMarks | undefined, texts: Record<string, string>, fields: readonly string[]) =>
    fields.filter((f) => aiMayRewrite(marks, f, texts[f] ?? ''));
  const cast = characters.filter((c) => c.name.trim()).map((c) => {
    const t = characterTexts(c);
    return {
      name: c.name, isPlayer: !!c.isPlayer, role: c.role,
      summary: c.summary.slice(0, 420), backstory: c.backstory.slice(0, 360), desires: c.desires.slice(0, 200),
      secrets: c.secrets.slice(0, 200), age: c.age, speechStyle: c.speechStyle.slice(0, 160), says: c.exampleLines.filter(Boolean).slice(0, 2),
      ties: c.relationships.map((r) => `${byId.get(r.targetId)?.name ?? '?'} (${r.kind})`).join(', '),
      // Who the player is was approved on their card. The rest of their sheet is the AI's.
      rewritable: drafted(c.aiDraft, t, REPAIR_CHARACTER_FIELDS).filter((f) => !c.isPlayer || (f !== 'role' && f !== 'summary'))
    };
  });
  const places = locations.filter((l) => l.name.trim()).map((l) => ({
    name: l.name, summary: l.summary.slice(0, 360), inhabitants: l.inhabitants.slice(0, 160),
    rewritable: drafted(l.aiDraft, placeTexts(l), REPAIR_PLACE_FIELDS)
  }));
  const worldMarks = worldTexts(world);
  const bibleRewritable = BIBLE_SECTIONS.filter((d) => aiMayRewrite(world.aiDraft, `bible:${d.key}`, worldMarks[`bible:${d.key}`] ?? '')).map((d) => `bible:${d.key}`);
  const premiseRewritable = aiMayRewrite(season.aiDraft, 'premise', season.premise);
  const lineRewritable = !!world.line.trim() && aiMayRewrite(world.aiDraft, 'line', world.line);
  const lore = (world.lore ?? []).filter((e) => e.text.trim());
  const others = (world.walkOns ?? []).filter((w) => w.brief.trim() && untouchedWalkOn(w));
  const cal = worldCalendar(world);
  /** A big world has more to get wrong. */
  const most = lore.length > 0 ? 14 : 8;

  const raw = await utilityCall<{ problems?: unknown }>({
    world,
    system:
      'You review a newly built story world before anyone plays it, and repair it. Call return_json with this shape: ' +
      `{"problems":[{"target":"line|bible:<section key>|premise|character:<exact name>|place:<exact name>${lore.length > 0 ? '|lore:<exact name>' : ''}${others.length > 0 ? '|background:<exact name>' : ''}","field":"<field to rewrite for a character or place, else empty>",` +
      '"problem":"<what is wrong, one line>","text":"<the complete replacement text for that field>"}]}\n' +
      'Look for, first: anything that drops, renames, or changes a person, place, or detail the author\'s notes or answers give, or that does not fit their era and tone. Then: contradictions between parts, above all about the day it opens on, the protagonist\'s past, and who has met whom by then; two people who sound alike; anyone who does not talk or act their age; ' +
      'overblown or poetic text; a dialect, secret, or tragedy nobody asked for; and the listed audit issues.\n' +
      `Rules: at most ${most} problems, worst first. Only targets and fields listed as rewritable. When one mistake is repeated in several places, mend every one. A replacement keeps every concrete fact that is not the problem, ` +
      'fits everything else, and is about as long as the original. Report nothing when the world is sound.\n\n' + creationBrief(world),
    user:
      `World: ${world.title} — ${world.line}\nBible:\n${bibleFor(world.bible, 'review', 6000)}\n\n` +
      `${startIsPicked(cal) ? `It opens on ${formatStoryDateLong(cal, cal.currentDay)}. ` : ''}Premise: ${season.premise || '(none)'}\n\n` +
      `People:\n${JSON.stringify(cast, null, 1)}\n\nPlaces:\n${JSON.stringify(places, null, 1)}\n\n` +
      (lore.length > 0 ? `Lorebook, what everyone there knows (all of it rewritable${lore.some((e) => !untouchedLore(e)) ? `, except ${lore.filter((e) => !untouchedLore(e)).map((e) => e.name).join(', ')}` : ''}):\n${loreLines(lore, 9000, 500).map((l) => `- ${l}`).join('\n')}\n\n` : '') +
      (others.length > 0 ? `Background people (all rewritable):\n${others.map((w) => `- ${walkOnTag(w)}: ${w.brief}`).join('\n')}\n\n` : '') +
      `Logline rewritable: ${lineRewritable ? 'yes' : 'no'}\nRewritable bible sections: ${bibleRewritable.join(', ') || '(none)'}\nPremise rewritable: ${premiseRewritable ? 'yes' : 'no'}\n\n` +
      `Audit issues:\n${issues.map((i) => `- [${named(i.target)}] ${i.detail}`).join('\n') || '(none)'}`,
    maxTokens: most > 8 ? 4400 : 2600,
    signal: opts.signal,
    timeoutMs: opts.timeoutMs ?? 120_000,
    job: 'utility',
    create: 'write'
  });

  const repairs: WorldRepair[] = [];
  const flagged: string[] = [];
  const nameKey = (n: string) => n.trim().toLowerCase();
  for (const row of rowList<Record<string, unknown>>(raw?.problems, 'problem').slice(0, most)) {
    const target = typeof row.target === 'string' ? row.target.trim() : '';
    const field = typeof row.field === 'string' ? row.field.trim() : '';
    const problem = typeof row.problem === 'string' ? row.problem.trim() : '';
    const text = typeof row.text === 'string' ? row.text.trim() : '';
    if (!target || !problem) continue;
    const [kind, ...rest] = target.split(':');
    const ref = rest.join(':').trim();
    let resolved: WorldRepair | null = null;
    if (kind === 'bible') {
      const key = BIBLE_SECTIONS.find((d) => d.key === ref)?.key;
      if (key && bibleRewritable.includes(`bible:${key}`)) resolved = { target: `bible:${key}`, field: '', problem, text };
    } else if (kind === 'premise') {
      if (premiseRewritable) resolved = { target: 'premise', field: '', problem, text };
    } else if (kind === 'line') {
      if (lineRewritable) resolved = { target: 'line', field: '', problem, text };
    } else if (kind === 'background') {
      const w = others.find((x) => nameKey(x.name) === nameKey(ref));
      if (w) resolved = { target: `background:${w.id}`, field: '', problem, text };
    } else if (kind === 'character') {
      const c = characters.find((x) => nameKey(x.name) === nameKey(ref));
      const entry = cast.find((x) => nameKey(x.name) === nameKey(ref));
      if (c && entry?.rewritable.includes(field)) resolved = { target: `character:${c.id}`, field, problem, text };
    } else if (kind === 'place') {
      const l = locations.find((x) => nameKey(x.name) === nameKey(ref));
      const entry = places.find((x) => nameKey(x.name) === nameKey(ref));
      if (l && entry?.rewritable.includes(field)) resolved = { target: `place:${l.id}`, field, problem, text };
    } else if (kind === 'lore') {
      const e = loreNamed(lore, ref);
      if (e && untouchedLore(e)) resolved = { target: `lore:${e.id}`, field: '', problem, text };
    }
    if (resolved && resolved.text) repairs.push(resolved);
    else flagged.push(`${ref || target}: ${problem}`);
  }
  return { repairs, flagged };
}

/** Patches for each row a repair plan touches, with draft marks stamped. Pure: the caller saves. */
export function repairPatches(
  plan: WorldRepairPlan,
  rows: { world: World; season: Season; characters: Character[]; locations: Location[] }
): {
  world?: Partial<World>;
  season?: Partial<Season>;
  characters: Array<{ id: string; patch: Partial<Character> }>;
  locations: Array<{ id: string; patch: Partial<Location> }>;
} {
  let bible = rows.world.bible;
  let premise = rows.season.premise;
  let lore = rows.world.lore;
  let line = rows.world.line;
  let walkOns = rows.world.walkOns;
  const charPatches = new Map<string, Partial<Character>>();
  const placePatches = new Map<string, Partial<Location>>();
  for (const r of plan.repairs) {
    const [kind, id] = r.target.split(':');
    if (kind === 'bible') {
      if (sectionBody(bible, id as BibleSectionKey) !== r.text) bible = withSection(bible, id as BibleSectionKey, r.text);
    } else if (kind === 'premise') {
      premise = r.text;
    } else if (kind === 'line') {
      line = r.text;
    } else if (kind === 'background') {
      walkOns = walkOns?.map((w) => (w.id === id ? { ...w, brief: clip(r.text, WALK_ON_MAX.brief) } : w));
    } else if (kind === 'lore') {
      lore = lore?.map((e) => (e.id === id ? { ...e, text: clip(r.text, LORE_TEXT_MAX) } : e));
    } else if (kind === 'character') {
      charPatches.set(id, { ...(charPatches.get(id) ?? {}), [r.field]: r.text });
    } else if (kind === 'place') {
      placePatches.set(id, { ...(placePatches.get(id) ?? {}), [r.field]: r.text });
    }
  }
  const out: ReturnType<typeof repairPatches> = { characters: [], locations: [] };
  if (bible !== rows.world.bible || line !== rows.world.line) {
    const next = { ...rows.world, bible, line };
    out.world = { bible, line, aiDraft: stampAiWrite(rows.world.aiDraft, worldTexts(rows.world), worldTexts(next)) };
  }
  if (lore !== rows.world.lore) out.world = { ...out.world, lore };
  if (walkOns !== rows.world.walkOns) out.world = { ...out.world, walkOns };
  if (premise !== rows.season.premise) {
    out.season = { premise, aiDraft: stampAiWrite(rows.season.aiDraft, seasonTexts(rows.season), seasonTexts({ premise })) };
  }
  for (const [id, patch] of charPatches) {
    const c = rows.characters.find((x) => x.id === id);
    if (!c) continue;
    out.characters.push({ id, patch: { ...patch, aiDraft: stampAiWrite(c.aiDraft, characterTexts(c), characterTexts({ ...c, ...patch })) } });
  }
  for (const [id, patch] of placePatches) {
    const l = rows.locations.find((x) => x.id === id);
    if (!l) continue;
    out.locations.push({ id, patch: { ...patch, aiDraft: stampAiWrite(l.aiDraft, placeTexts(l), placeTexts({ ...l, ...patch })) } });
  }
  return out;
}
