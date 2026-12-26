import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { RedraftButton } from '../ui/kit/RedraftButton';
import { WorldRedraftPanel } from './WorldRedraftPanel';
import { redraftBible, redraftOpening, redraftRules } from '../ai/redraft';
import { fleshOutNarratorRules, fleshOutPremise, fleshOutWorldLore, lorePatch } from '../ai/engine';
import { listText, premiseMarks, rulesMarks } from '../provenance';
import {
  preferBucketsForEpisodes, selectSceneFacts, selectSceneThreads
} from '../ai/prompts';
import { db, safeWrite } from '../db';
import { formatUserError } from '../errors';
import { ModelPicker } from '../screens/Settings';
import { useApp } from '../store/app';
import { episodeSceneDay } from '../storyClock';
import type {
  Character, ContinuityFact, Episode, Location, OpenThread, Season, StoryStance, World, WorldAISettings
} from '../types';
import { TrackedScoreSection, WorldBondPaceChips } from './BondScores';
import { StoryDateFields } from './StoryDateFields';
import { GameRulesSection } from './GameRulesSection';
import { Lorebook } from './Lorebook';
import { SeasonPlan } from './SeasonPlan';
import { hasWritingModel } from '../ai/models';
import { WorldChangeBox } from './WorldChangeBox';
import { WorldLookEditor } from './WorldLookEditor';
import { AppearanceFields } from './AppearanceFields';
import { placeTree, setScenePlace } from '../places';
import { Bar, Chip, ErrorNote, Field, Mono, Sheet, Spinner, Toggle } from '../ui/bits';
import { characterAvatarStyle } from '../ui/avatar';
import { avatarStyle } from '../ui/theme';
import {
  calendarPatch, emptyCharacter, withoutShapeTag,
  formatEpisodeDateRange, formatStoryDate, formatStoryDateShort, PLOT_TARGET_CAP,
  STORY_STANCES, storyStanceOf, worldCalendar
} from '../worldOps';

type Tab = 'context' | 'look' | 'lore' | 'plot' | 'instructions' | 'settings' | 'cast' | 'locations';

const MONO_INPUT = { fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)' } as const;

/**
 * Live world editing without leaving the story. Every field writes straight to the
 * database on blur; prompts are rebuilt from the database each turn, so changes
 * take effect on the very next AI response.
 */
export function WorldEditorSheet({ open, onClose, narrow, world, season, episode, characters, locations }: {
  open: boolean;
  onClose: () => void;
  narrow: boolean;
  world: World;
  season: Season;
  episode: Episode;
  characters: Character[];
  locations: Location[];
}) {
  const go = useApp((s) => s.go);
  const goCast = useApp((s) => s.goCast);
  const goLocations = useApp((s) => s.goLocations);
  const [tab, setTab] = useState<Tab>('context');
  const [charId, setCharId] = useState<string | null>(null);
  const selected = characters.find((c) => c.id === charId) ?? null;

  const [aiVersion, setAiVersion] = useState(0);
  const [flesh, setFlesh] = useState<{ busy: 'lore' | 'plot' | 'rules' | null; error: string; errorFor: 'lore' | 'plot' | 'rules' | null }>(
    { busy: null, error: '', errorFor: null }
  );
  const [undoLore, setUndoLore] = useState<Pick<World, 'title' | 'line' | 'bible' | 'aiDraft' | 'calendar'> | null>(null);
  const [undoPlot, setUndoPlot] = useState<Pick<Season, 'premise' | 'aiDraft'> | null>(null);
  const [undoRules, setUndoRules] = useState<{ rules: string[]; aiDraft: World['aiDraft'] } | null>(null);
  const [saveError, setSaveError] = useState('');

  const onSaveFail = (msg: string) => setSaveError(msg);
  const worldWrites = useRef(Promise.resolve());
  const charWrites = useRef(Promise.resolve());
  const enqueue = (queue: { current: Promise<void> }, task: () => Promise<unknown>) => {
    queue.current = queue.current.then(task, task).then(() => undefined);
  };
  const patchWorld = (p: Partial<World>) =>
    void safeWrite(() => db.worlds.update(world.id, { ...p, updatedAt: Date.now() }), onSaveFail);
  const patchAI = (p: Partial<WorldAISettings>) => {
    enqueue(worldWrites, () => safeWrite(async () => {
      const row = await db.worlds.get(world.id);
      if (!row) return;
      await db.worlds.update(world.id, { ai: { ...row.ai, ...p }, updatedAt: Date.now() });
    }, onSaveFail));
  };
  const patchStance = (stance: StoryStance) => {
    enqueue(worldWrites, () => safeWrite(async () => {
      const row = await db.worlds.get(world.id);
      if (!row) return;
      await db.worlds.update(world.id, {
        storyStance: stance,
        ai: withoutShapeTag(row.ai),
        updatedAt: Date.now()
      });
    }, onSaveFail));
  };
  const patchSeason = (p: Partial<Season>) =>
    void safeWrite(() => db.seasons.update(season.id, { ...p, updatedAt: Date.now() }), onSaveFail);
  const patchEpisode = (p: Partial<Episode>) =>
    void safeWrite(() => db.episodes.update(episode.id, { ...p, updatedAt: Date.now() }), onSaveFail);
  const patchChar = (id: string, p: Partial<Character>) => {
    enqueue(charWrites, () => safeWrite(async () => {
      const row = await db.characters.get(id);
      if (!row) return;
      const next: Partial<Character> = { ...p, updatedAt: Date.now() };
      if (p.state) next.state = { ...row.state, ...p.state };
      await db.characters.update(id, next);
    }, onSaveFail));
  };
  const runFlesh = async (kind: 'lore' | 'plot' | 'rules', task: () => Promise<void>) => {
    setFlesh({ busy: kind, error: '', errorFor: null });
    try {
      await task();
      setAiVersion((v) => v + 1);
      setFlesh({ busy: null, error: '', errorFor: null });
    } catch (e) {
      setFlesh({ busy: null, error: formatUserError(e), errorFor: kind });
    }
  };

  const handleFleshLore = () => void runFlesh('lore', async () => {
    const result = await fleshOutWorldLore(world);
    setUndoLore({ title: world.title, line: world.line, bible: world.bible, aiDraft: world.aiDraft, calendar: world.calendar });
    patchWorld(lorePatch(world, result));
  });
  const handleFleshPlot = () => void runFlesh('plot', async () => {
    const premise = await fleshOutPremise(world, season);
    setUndoPlot({ premise: season.premise, aiDraft: season.aiDraft });
    patchSeason({ premise, aiDraft: premiseMarks(season, premise) });
  });
  const handleFleshRules = () => void runFlesh('rules', async () => {
    const narratorRules = await fleshOutNarratorRules(world);
    setUndoRules({ rules: world.ai.narratorRules, aiDraft: world.aiDraft });
    patchAI({ narratorRules });
    patchWorld({ aiDraft: rulesMarks(world, narratorRules) });
  });

  // A redraft writes straight to the rows; the fields here remount from the props once those
  // show what it wrote (a remount sooner would put the old text back on screen).
  const [remountWhen, setRemountWhen] = useState<{ bible: string; premise: string; rules: string } | null>(null);
  useEffect(() => {
    if (!remountWhen) return;
    if (world.bible === remountWhen.bible && season.premise === remountWhen.premise && listText(world.ai.narratorRules) === remountWhen.rules) {
      setRemountWhen(null);
      setAiVersion((v) => v + 1);
    }
  }, [remountWhen, world.bible, season.premise, world.ai.narratorRules]);
  /** Save the field being typed in, so a redraft starts from it. */
  const saveTyping = async () => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    await worldWrites.current;
  };
  const remountFromRows = async () => {
    const [w, se] = await Promise.all([db.worlds.get(world.id), db.seasons.get(season.id)]);
    if (w && se) setRemountWhen({ bible: w.bible, premise: se.premise, rules: listText(w.ai.narratorRules) });
  };

  const undoLoreFn = () => { if (undoLore) { patchWorld(undoLore); setAiVersion((v) => v + 1); } setUndoLore(null); };
  const undoPlotFn = () => { if (undoPlot !== null) { patchSeason(undoPlot); setAiVersion((v) => v + 1); } setUndoPlot(null); };
  const undoRulesFn = () => {
    if (undoRules) { patchAI({ narratorRules: undoRules.rules }); patchWorld({ aiDraft: undoRules.aiDraft }); setAiVersion((v) => v + 1); }
    setUndoRules(null);
  };
  const monoPx = 'var(--text-xs)';

  return (
    <Sheet open={open} onClose={onClose} narrow={narrow} width={520}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <div className="serif" style={{ fontWeight: 300, fontSize: 'var(--text-xl)', color: 'var(--ink-heading)' }}>Edit the world</div>
          <Mono style={{ fontSize: monoPx }}>changes apply from the next turn</Mono>
        </div>
        <button className="btn-ghost" style={{ width: narrow ? 44 : 30, height: narrow ? 44 : 30, padding: 0, flexShrink: 0, fontSize: narrow ? 'var(--text-lg)' : undefined }} onClick={onClose}>×</button>
      </div>

      <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
        {(['context', 'look', 'lore', 'plot', 'instructions', 'settings', 'cast', 'locations'] as const).map((t) => (
          <Chip key={t} active={tab === t} onClick={() => setTab(t)}>
            {t === 'context' ? 'Context' : t === 'locations' ? 'Places' : t[0].toUpperCase() + t.slice(1)}
          </Chip>
        ))}
      </div>

      {saveError && <ErrorNote error={saveError} onDismiss={() => setSaveError('')} />}

      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 16, paddingRight: 2 }}>
        {tab === 'context' && <WorldChangeBox worldId={world.id} onApplied={() => setAiVersion((v) => v + 1)} />}
        {tab === 'context' && <WorldRedraftPanel worldId={world.id} before={saveTyping} after={remountFromRows} />}
        {tab === 'look' && <WorldLookEditor world={world} onSaveError={onSaveFail} />}
        <TrackedScoreSection
          characters={characters}
          castIds={episode.castIds}
          onPatch={patchChar}
        />
        {tab === 'context' && (
          <ContextPreview
            world={world} season={season} episode={episode}
            characters={characters} locations={locations}
            onEditLore={() => setTab('lore')}
            onEditPlot={() => setTab('plot')}
            monoPx={monoPx}
          />
        )}

        {tab === 'lore' && (
          <>
            <Field label="Title">
              <input key={world.id + '-title-' + aiVersion} defaultValue={world.title}
                onBlur={(e) => patchWorld({ title: e.target.value.trim() || world.title })} />
            </Field>
            <Field label="Logline" note="the one-line pitch">
              <input key={world.id + '-line-' + aiVersion} defaultValue={world.line}
                onBlur={(e) => patchWorld({ line: e.target.value })} />
            </Field>
            <Field label="World notes" note="The setting and how the world works. Every scene reads these.">
              <textarea key={world.id + '-bible-' + aiVersion} rows={14} defaultValue={world.bible}
                onBlur={(e) => patchWorld({ bible: e.target.value })}
                style={{ fontSize: 'var(--text-sm)', lineHeight: 1.65 }} />
            </Field>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <button className="btn-ghost" style={{ fontSize: 'var(--text-xs)', padding: '6px 12px' }}
                  disabled={flesh.busy === 'lore'} onClick={handleFleshLore}>
                  {flesh.busy === 'lore' ? 'Writing…' : 'Draft it for me'}
                </button>
                {undoLore && <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} onClick={undoLoreFn}>undo</button>}
                <RedraftButton worldId={world.id} what="the world notes" disabled={flesh.busy === 'lore'}
                  before={saveTyping} after={remountFromRows} run={(opts) => redraftBible(world.id, opts)} />
              </div>
              {flesh.busy === 'lore' && <Spinner label="Writing the world’s notes…" />}
              {flesh.errorFor === 'lore' && (
                <ErrorNote error={flesh.error} onDismiss={() => setFlesh({ busy: null, error: '', errorFor: null })} />
              )}
            </div>
            <Field label="Lorebook" note="looked up when it comes up">
              <Lorebook world={world} hasAI={hasWritingModel(world)} />
            </Field>
          </>
        )}

        {tab === 'plot' && (
          <>
            <Field label="Opening" note="the situation this story opens on">
              <textarea key={season.id + '-premise-' + aiVersion} rows={5} defaultValue={season.premise}
                onBlur={(e) => patchSeason({ premise: e.target.value })}
                style={{ fontSize: 'var(--text-sm)', lineHeight: 1.65 }} />
            </Field>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <button className="btn-ghost" style={{ fontSize: 'var(--text-xs)', padding: '6px 12px' }}
                  disabled={flesh.busy === 'plot'} onClick={handleFleshPlot}>
                  {flesh.busy === 'plot' ? 'Writing…' : 'Draft it for me'}
                </button>
                {undoPlot !== null && <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} onClick={undoPlotFn}>undo</button>}
                <RedraftButton worldId={world.id} what="the opening" disabled={flesh.busy === 'plot'}
                  before={saveTyping} after={remountFromRows} run={(opts) => redraftOpening(world.id, season.id, opts)} />
              </div>
              {flesh.busy === 'plot' && <Spinner label="Writing the opening…" />}
              {flesh.errorFor === 'plot' && (
                <ErrorNote error={flesh.error} onDismiss={() => setFlesh({ busy: null, error: '', errorFor: null })} />
              )}
            </div>
            <Field label={`Season ${season.number}`} note="what it asks, what has happened, and where it is heading">
              <SeasonPlan world={world} season={season} chapter={episode} hasAI={hasWritingModel(world)} />
            </Field>
            <Field label="Calendar" note="follows the story">
              {(() => {
                const cal = worldCalendar(world);
                const patchCal = (p: Parameters<typeof calendarPatch>[1]) =>
                  patchWorld({ calendar: calendarPatch(world, p) });
                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <StoryDateFields world={world} episode={episode} />
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--text-xs)', opacity: 0.75 }}>
                      Days to advance when you end a chapter
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                        {[0, 1, 2, 7, 14].map((n) => (
                          <Chip key={n} active={cal.episodeAdvanceDays === n} onClick={() => patchCal({ episodeAdvanceDays: n })}>
                            {n === 0 ? 'same day' : `+${n}`}
                          </Chip>
                        ))}
                        <input
                          type="number"
                          min={0}
                          max={365}
                          value={cal.episodeAdvanceDays}
                          onChange={(e) => patchCal({
                            episodeAdvanceDays: Math.max(0, Math.min(365, Number(e.target.value) || 0))
                          })}
                          style={{ width: 64, ...MONO_INPUT }}
                          title="Custom advance days"
                        />
                      </div>
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--text-xs)', opacity: 0.75 }}>
                      Weekday of story day 1
                      <select
                        value={cal.dayOneWeekday}
                        onChange={(e) => patchCal({ dayOneWeekday: Number(e.target.value) })}
                        style={{ fontSize: 'var(--text-sm)', padding: '8px 10px' }}
                      >
                        {cal.weekdays.map((name, i) => (
                          <option key={name + i} value={i}>{name}</option>
                        ))}
                      </select>
                    </label>
                    <div style={{ display: 'grid', gridTemplateColumns: narrow ? '1fr' : '1.4fr 0.9fr', gap: 8 }}>
                      <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--text-xs)', opacity: 0.75 }}>
                        Month of day 1
                        <select
                          value={cal.dayOneMonth}
                          onChange={(e) => patchCal({ dayOneMonth: Number(e.target.value) })}
                          style={{ fontSize: 'var(--text-sm)', padding: '8px 10px' }}
                        >
                          {cal.months.map((name, i) => (
                            <option key={name + i} value={i}>{name}</option>
                          ))}
                        </select>
                      </label>
                      <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--text-xs)', opacity: 0.75 }}>
                        Date of day 1
                        <input
                          type="number"
                          min={1}
                          max={cal.monthLengths[cal.dayOneMonth] ?? 30}
                          value={cal.dayOneDate}
                          onChange={(e) => patchCal({ dayOneDate: Math.max(1, Number(e.target.value) || 1) })}
                          style={{ ...MONO_INPUT, width: '100%' }}
                        />
                      </label>
                    </div>
                    <input
                      key={world.id + '-weekdays'}
                      defaultValue={cal.weekdays.join(', ')}
                      onBlur={(e) => {
                        const weekdays = e.target.value.split(',').map((s) => s.trim()).filter(Boolean);
                        if (weekdays.length) {
                          patchCal({
                            weekdays,
                            dayOneWeekday: Math.min(cal.dayOneWeekday, weekdays.length - 1)
                          });
                        }
                      }}
                      placeholder="Weekday names, comma-separated"
                    />
                    <input
                      key={world.id + '-months'}
                      defaultValue={cal.months.join(', ')}
                      onBlur={(e) => {
                        const months = e.target.value.split(',').map((s) => s.trim()).filter(Boolean);
                        if (!months.length) return;
                        const monthLengths = months.map((_, i) => cal.monthLengths[i] ?? 30);
                        patchCal({
                          months,
                          monthLengths,
                          dayOneMonth: Math.min(cal.dayOneMonth, months.length - 1)
                        });
                      }}
                      placeholder="Month names, comma-separated"
                    />
                    <input
                      key={world.id + '-month-lengths'}
                      defaultValue={cal.monthLengths.join(', ')}
                      onBlur={(e) => {
                        const monthLengths = e.target.value
                          .split(',')
                          .map((s) => Math.max(1, Math.min(90, Number(s.trim()) || 30)));
                        if (!monthLengths.length) return;
                        while (monthLengths.length < cal.months.length) monthLengths.push(30);
                        patchCal({ monthLengths: monthLengths.slice(0, cal.months.length) });
                      }}
                      placeholder="Days per month, comma-separated"
                    />
                    <textarea key={world.id + '-cal-system'} rows={2} defaultValue={cal.system}
                      onBlur={(e) => patchCal({ system: e.target.value })}
                      placeholder="Optional — era name, feast days. Narrator follows this verbatim." />
                  </div>
                );
              })()}
            </Field>
            <Field label="Heading" note="optional">
              <input key={`${season.id}-title-${season.title}`} defaultValue={season.title}
                onBlur={(e) => patchSeason({ title: e.target.value })} />
            </Field>
            <Field label={`Chapter ${episode.number} title`} note="optional">
              <input key={episode.id + '-title'} defaultValue={episode.title}
                onBlur={(e) => patchEpisode({ title: e.target.value })} />
            </Field>
            <Field label="Where in the place" note="optional detail, e.g. the back room — the place itself is set on the Places tab">
              <input key={episode.id + '-placenote'} defaultValue={episode.placeNote ?? ''}
                onBlur={(e) => patchEpisode({ placeNote: e.target.value })} />
            </Field>
            {season.bible && (
              <Field label="Previously" note="carried into this story">
                <textarea key={season.id + '-recap'} rows={6} defaultValue={season.bible.recap}
                  onBlur={(e) => patchSeason({ bible: { ...season.bible!, recap: e.target.value } })}
                  style={{ fontSize: 'var(--text-sm)', lineHeight: 1.6 }} />
              </Field>
            )}
          </>
        )}

        {tab === 'instructions' && (
          <>
            <Field label="Story shape" note="how this world wants to play">
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {STORY_STANCES.map((s) => (
                  <Chip
                    key={s.id}
                    active={storyStanceOf(world) === s.id}
                    onClick={() => patchStance(s.id)}
                  >
                    {s.label}
                  </Chip>
                ))}
              </div>
            </Field>
            <Field label="World instructions" note="verbatim in narrator, character, and guest prompts">
              <textarea key={world.id + '-custom-' + storyStanceOf(world)} rows={6} defaultValue={world.ai.customInstructions}
                onBlur={(e) => patchAI({ customInstructions: e.target.value })}
                placeholder="Themes to circle, imagery to reuse, what the story is really about…" />
            </Field>
            <Field label="Narrator hard rules" note="one per line — never broken">
              <textarea key={world.id + '-rules-' + aiVersion} rows={4} defaultValue={world.ai.narratorRules.join('\n')}
                onBlur={(e) => patchAI({ narratorRules: e.target.value.split('\n').filter((l) => l.trim()) })}
                placeholder={'Never skip time without asking.\nNever kill a named character without the player in the chapter.'} />
            </Field>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <button className="btn-ghost" style={{ fontSize: 'var(--text-xs)', padding: '6px 12px' }}
                  disabled={flesh.busy === 'rules'} onClick={handleFleshRules}>
                  {flesh.busy === 'rules' ? 'Writing…' : 'Draft it for me'}
                </button>
                {undoRules && <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} onClick={undoRulesFn}>undo</button>}
                <RedraftButton worldId={world.id} what="the narrator rules" disabled={flesh.busy === 'rules'}
                  before={saveTyping} after={remountFromRows} run={(opts) => redraftRules(world.id, opts)} />
              </div>
              {flesh.busy === 'rules' && <Spinner label="Writing the rules…" />}
              {flesh.errorFor === 'rules' && (
                <ErrorNote error={flesh.error} onDismiss={() => setFlesh({ busy: null, error: '', errorFor: null })} />
              )}
            </div>
            <Field label="Content boundaries" note="lines that are never crossed">
              <textarea key={world.id + '-content'} rows={3} defaultValue={world.ai.contentNotes}
                onBlur={(e) => patchAI({ contentNotes: e.target.value })} />
            </Field>
          </>
        )}

        {tab === 'settings' && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))', gap: 12 }}>
              <Field label="Point of view">
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {(['second', 'first', 'third'] as const).map((pov) => (
                    <Chip key={pov} active={world.ai.pov === pov} onClick={() => patchAI({ pov })}>{pov}</Chip>
                  ))}
                </div>
              </Field>
              <Field label="Tense">
                <div style={{ display: 'flex', gap: 6 }}>
                  {(['present', 'past'] as const).map((tense) => (
                    <Chip key={tense} active={world.ai.tense === tense} onClick={() => patchAI({ tense })}>{tense}</Chip>
                  ))}
                </div>
              </Field>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <Toggle on={world.ai.mature} onClick={() => patchAI({ mature: !world.ai.mature })} />
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>
                {world.ai.mature ? 'Adult world — unrestricted' : 'General audience writing'}
              </div>
            </div>

            <MiniSlider
              label="Prose detail"
              value={world.ai.proseDensity}
              onChange={(v) => patchAI({ proseDensity: v })}
              valueLabel={world.ai.proseDensity < 34 ? 'restrained' : world.ai.proseDensity < 67 ? 'balanced' : 'ornamental'}
            />
            <MiniSlider
              label="Pacing"
              value={world.ai.pacing}
              onChange={(v) => patchAI({ pacing: v })}
              valueLabel={world.ai.pacing < 34 ? 'slow-burn' : world.ai.pacing < 67 ? 'measured' : 'propulsive'}
            />
            <WorldBondPaceChips value={world.ai.bondPace} onChange={(bondPace) => patchAI({ bondPace })} />
            <Field label="Living memory" note="How often moods, scores, memories, and next-move ideas update. Each update is one utility-model call.">
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <Chip active={(world.ai.liveUpdates ?? 'turn') === 'turn'} onClick={() => patchAI({ liveUpdates: 'turn' })}>Every turn</Chip>
                <Chip active={world.ai.liveUpdates === 'few'} onClick={() => patchAI({ liveUpdates: 'few' })}>Every few turns</Chip>
              </div>
            </Field>
            <Field label="Life off-screen" note="When a chapter ends, up to four people who were elsewhere act on what they want, and may hear what happened. One utility-model call per chapter.">
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <Chip active={world.ai.offscreenLife !== false} onClick={() => patchAI({ offscreenLife: true })}>On</Chip>
                <Chip active={world.ai.offscreenLife === false} onClick={() => patchAI({ offscreenLife: false })}>Off</Chip>
              </div>
            </Field>
            <Field label="Chapter outline" note="When a chapter opens, the AI outlines where it is heading, from the season’s plan on the Plot tab: a few beats the world and its people play out. Going along or pressing Continue plays the next beat; steering anywhere else bends the outline to follow you. One call to the writing model per chapter.">
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <Chip active={world.ai.chapterCurrents !== false} onClick={() => patchAI({ chapterCurrents: true })}>On</Chip>
                <Chip active={world.ai.chapterCurrents === false} onClick={() => patchAI({ chapterCurrents: false })}>Off</Chip>
              </div>
            </Field>
            <GameRulesSection
              world={world}
              player={characters.find((c) => c.isPlayer)}
              onSaveFail={onSaveFail}
            />

            <div style={{ borderTop: '1px solid var(--rule)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <Field label="Prose model for this world" note="unset = global default">
                <ModelPicker
                  value={world.proseModel}
                  onChange={(m) => patchWorld({ proseModel: m })}
                />
                {world.proseModel && (
                  <button className="btn-quiet" style={{ alignSelf: 'flex-start', fontSize: 'var(--text-xs)' }}
                    onClick={() => patchWorld({ proseModel: null })}>use global default</button>
                )}
              </Field>
              <Field label="Helper model for this world" note="Leave unset to use the default">
                <ModelPicker
                  value={world.utilityModel}
                  onChange={(m) => patchWorld({ utilityModel: m })}
                />
                {world.utilityModel && (
                  <button className="btn-quiet" style={{ alignSelf: 'flex-start', fontSize: 'var(--text-xs)' }}
                    onClick={() => patchWorld({ utilityModel: null })}>use global default</button>
                )}
              </Field>
              <Field label="Image model for this world" note="unset = global default">
                <ModelPicker
                  value={world.imageModel ?? null}
                  onChange={(m) => patchWorld({ imageModel: m })}
                  kind="image"
                />
                {world.imageModel && (
                  <button className="btn-quiet" style={{ alignSelf: 'flex-start', fontSize: 'var(--text-xs)' }}
                    onClick={() => patchWorld({ imageModel: null })}>use global default</button>
                )}
              </Field>
            </div>

            <button className="btn-quiet" style={{ alignSelf: 'flex-start', fontSize: 'var(--text-xs)' }}
              onClick={() => { onClose(); go('settings'); }}>
              providers, keys & app settings → Settings
            </button>
          </>
        )}

        {tab === 'cast' && !selected && (
          <>
            <Mono style={{ fontSize: monoPx }}>pick a character to edit</Mono>
            {characters.map((c) => (
              <div key={c.id} onClick={() => setCharId(c.id)} className="hover-bright" style={{
                display: 'flex', gap: 11, alignItems: 'center', padding: '10px 12px', borderRadius: 13,
                cursor: 'pointer', border: '1px solid var(--rule)', background: 'transparent'
              }}>
                <div style={characterAvatarStyle(c, 34)} />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>
                    {c.name || 'unnamed'}{c.isPlayer ? ' · player' : ''}
                  </div>
                  <div style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', opacity: 0.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {c.role || 'no role set'}
                  </div>
                </div>
              </div>
            ))}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Chip onClick={() => {
                const c = emptyCharacter(world.id, { name: 'New character' });
                void db.characters.add(c).then(() => setCharId(c.id));
              }}>+ new character</Chip>
              <Chip onClick={() => { onClose(); goCast(); }}>full editor → Cast</Chip>
            </div>
          </>
        )}

        {tab === 'cast' && selected && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
              <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)', padding: '4px 6px' }} onClick={() => setCharId(null)}>← cast</button>
              <div style={characterAvatarStyle(selected, 30)} />
              <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)', flex: 1 }}>
                {selected.name || 'unnamed'}{selected.isPlayer ? ' · player' : ''}
              </div>
              <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} onClick={() => { onClose(); goCast(selected.id); }}>full editor</button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 12 }}>
              <Field label="Name">
                <input key={selected.id + '-name'} defaultValue={selected.name}
                  onBlur={(e) => patchChar(selected.id, { name: e.target.value })} />
              </Field>
              <Field label="Role">
                <input key={selected.id + '-role'} defaultValue={selected.role}
                  onBlur={(e) => patchChar(selected.id, { role: e.target.value })} />
              </Field>
            </div>
            <Field label="Who they are" note="summary when in this chapter">
              <textarea key={selected.id + '-summary'} rows={4} defaultValue={selected.summary}
                onBlur={(e) => patchChar(selected.id, { summary: e.target.value })} />
            </Field>
            <AppearanceFields
              key={selected.id + '-looks'}
              appearance={selected.appearance}
              looks={selected.looks}
              age={selected.age}
              role={selected.role}
              mature={!!world.ai.mature}
              onCommit={(next) => patchChar(selected.id, next)}
            />
            <Field label="Mannerisms" note="recurring physical habits and tics">
              <textarea key={selected.id + '-mannerisms'} rows={2} defaultValue={selected.mannerisms ?? ''}
                onBlur={(e) => patchChar(selected.id, { mannerisms: e.target.value })} />
            </Field>
            <Field label="Backstory" note="revealed only in earned fragments">
              <textarea key={selected.id + '-backstory'} rows={3} defaultValue={selected.backstory ?? ''}
                onBlur={(e) => patchChar(selected.id, { backstory: e.target.value })} />
            </Field>
            <Field label="Voice" note="how they talk">
              <textarea key={selected.id + '-voice'} rows={2} defaultValue={selected.speechStyle}
                onBlur={(e) => patchChar(selected.id, { speechStyle: e.target.value })} />
            </Field>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 12 }}>
              <Field label="Desires">
                <textarea key={selected.id + '-desires'} rows={2} defaultValue={selected.desires}
                  onBlur={(e) => patchChar(selected.id, { desires: e.target.value })} />
              </Field>
              <Field label="Fears">
                <textarea key={selected.id + '-fears'} rows={2} defaultValue={selected.fears}
                  onBlur={(e) => patchChar(selected.id, { fears: e.target.value })} />
              </Field>
            </div>
            <Field label="Secrets" note="acted on, never announced">
              <textarea key={selected.id + '-secrets'} rows={2} defaultValue={selected.secrets}
                onBlur={(e) => patchChar(selected.id, { secrets: e.target.value })} />
            </Field>
            <Field label="Must not know yet" note="the AI never lets them learn this">
              <textarea key={selected.id + '-mnk'} rows={2} defaultValue={selected.mustNotKnow}
                onBlur={(e) => patchChar(selected.id, { mustNotKnow: e.target.value })} />
            </Field>
            <Field label="Behaviour anchors" note="one per line — when in this chapter">
              <textarea key={selected.id + '-anchors'} rows={3} defaultValue={selected.anchors.join('\n')}
                onBlur={(e) => patchChar(selected.id, { anchors: e.target.value.split('\n').filter((l) => l.trim()) })} />
            </Field>
            <Field label="AI directives for this character" note="verbatim when in this chapter">
              <textarea key={selected.id + '-ci'} rows={3} defaultValue={selected.customInstructions}
                onBlur={(e) => patchChar(selected.id, { customInstructions: e.target.value })} />
            </Field>
            <Mono style={{ fontSize: monoPx }}>current state — right now in the story</Mono>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 12 }}>
              {([['goal', 'Goal'], ['emotion', 'Emotion'], ['location', 'Location'], ['condition', 'Condition']] as const).map(([k, label]) => (
                <Field key={k} label={label}>
                  <input key={selected.id + '-st-' + k} defaultValue={selected.state[k]} style={MONO_INPUT}
                    onBlur={(e) => patchChar(selected.id, { state: { ...selected.state, [k]: e.target.value } })} />
                </Field>
              ))}
            </div>
          </>
        )}

        {tab === 'locations' && (
          <>
            <Mono style={{ fontSize: monoPx }}>places in this world · the story is in the marked one</Mono>
            {placeTree(locations).map(({ place: l, depth }) => {
              const here = episode.locationId === l.id;
              return (
                <div key={l.id} style={{
                  display: 'flex', gap: 11, alignItems: 'center', padding: '9px 12px', borderRadius: 13,
                  marginLeft: depth * 16,
                  border: `1px solid ${here ? 'var(--accent-strong)' : 'var(--rule)'}`, background: 'transparent'
                }}>
                  <div style={l.portrait
                    ? { width: 32, height: 32, borderRadius: '50%', flexShrink: 0, backgroundImage: `url(${l.portrait})`, backgroundSize: 'cover', backgroundPosition: 'center', border: '1px solid var(--rule)' }
                    : avatarStyle(l.hue, 32)} />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>
                      {l.name || 'Unnamed place'}{here ? ' · the story is here' : ''}
                    </div>
                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {clipPreview(l.summary || l.atmosphere || 'No description yet', 90)}
                    </div>
                  </div>
                  {!here && (
                    <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} onClick={() => { void setScenePlace(episode.id, l.id); }}>Go here</button>
                  )}
                  <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} onClick={() => { onClose(); goLocations(l.id); }}>edit</button>
                </div>
              );
            })}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Chip onClick={() => { onClose(); goLocations(); }}>Open Places to add or edit</Chip>
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}

function clipPreview(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  return `${t.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function ContextSection({ title, children, note }: { title: string; children: ReactNode; note?: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <Mono style={{ fontSize: 'var(--text-xs)', opacity: 0.55 }}>{title}</Mono>
        {note && <span style={{ fontSize: 'var(--text-xs)', opacity: 0.45 }}>{note}</span>}
      </div>
      <div style={{
        border: '1px solid var(--rule)', borderRadius: 12,
        padding: '12px 14px', background: 'var(--page)',
        display: 'flex', flexDirection: 'column', gap: 8,
        fontSize: 'var(--text-sm)', lineHeight: 1.55, color: 'var(--paper)'
      }}>
        {children}
      </div>
    </div>
  );
}

/** Soft mirror of director-plan context (plus a clipped world bible the narrator also sees). */
function ContextPreview({
  world, season, episode, characters, locations, onEditLore, onEditPlot, monoPx
}: {
  world: World;
  season: Season;
  episode: Episode;
  characters: Character[];
  locations: Location[];
  onEditLore: () => void;
  onEditPlot: () => void;
  monoPx: string;
}) {
  const continuity = useLiveQuery(
    () => db.continuity.where('seasonId').equals(season.id).toArray(),
    [season.id]
  ) ?? [];
  const threads = useLiveQuery(
    () => db.threads.where('seasonId').equals(season.id).filter((t) => t.status === 'open').toArray(),
    [season.id]
  ) ?? [];
  const priorEps = useLiveQuery(
    async () => {
      const all = await db.episodes.where('seasonId').equals(season.id).toArray();
      return all
        .filter((e) => e.number < episode.number && e.status === 'ended' && !!e.wrap?.recap?.trim())
        .sort((a, b) => a.number - b.number)
        .slice(-3);
    },
    [season.id, episode.number]
  ) ?? [];

  const cal = worldCalendar(world);
  const sceneDay = episodeSceneDay(episode, cal);
  const dateLine = formatEpisodeDateRange(cal, episode.storyDay, episode.storyDayEnd);
  const currentLoc = episode.locationId
    ? locations.find((l) => l.id === episode.locationId)
    : locations.find((l) => {
      const epLoc = episode.location.trim().toLowerCase();
      if (!epLoc || !l.name.trim()) return false;
      const n = l.name.toLowerCase();
      return epLoc.includes(n) || n.includes(epLoc);
    });
  const locName = episode.location.trim() || currentLoc?.name || '—';
  const inScene = characters.filter((c) => episode.castIds.includes(c.id) && !c.isPlayer);
  const player = characters.find((c) => c.isPlayer);
  const offScene = characters.filter((c) => !episode.castIds.includes(c.id) && !c.isPlayer);
  const guests = (episode.guests ?? []).filter((g) => {
    const active = episode.activeGuestIds;
    if (active === undefined) return true;
    return active.includes(g.id);
  });
  const prefer = preferBucketsForEpisodes(priorEps, episode);
  const facts = selectSceneFacts(continuity, prefer);
  const openThreads = selectSceneThreads(threads, prefer);
  // Walls for every NPC: someone may walk in this turn.
  const walls = characters.filter((c) => !c.isPlayer && c.mustNotKnow?.trim());
  const bible = season.bible;
  const carried = (bible?.carriedBeats ?? [])
    .filter((b) => b.disposition === 'raise' || b.disposition === 'keep')
    .slice(0, 4);
  const worldClip = clipPreview(world.bible || world.line || '', 320);
  const running = episode.runningSummary?.trim();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--ink-muted)' }}>
        What the next turn uses: the place, who is here, the opening, and what came before. The world text is below.
      </div>

      <ContextSection title="now" note="chapter · date · place · who is here">
        <div style={{ fontFamily: 'var(--font-ui)', fontSize: monoPx }}>
          Chapter {episode.number}
          {episode.title ? ` — ${episode.title}` : ''}
        </div>
        <div>Today: {formatStoryDateShort(cal, sceneDay)}</div>
        {cal.currentDay !== sceneDay && (
          <div style={{ opacity: 0.7 }}>World clock: {formatStoryDate(cal, cal.currentDay)}</div>
        )}
        <div style={{ opacity: 0.7 }}>Chapter date: {dateLine}</div>
        {episode.dateNote?.trim() && (
          <div style={{ opacity: 0.7 }}>Date note: {episode.dateNote.trim()}</div>
        )}
        <div style={{ opacity: 0.7 }}>Location: {locName}</div>
        {currentLoc && currentLoc.rules.length > 0 && (
          <div style={{ opacity: 0.7 }}>
            HARD RULES ({currentLoc.rules.length}): {currentLoc.rules[0]}
            {currentLoc.rules.length > 1 ? '…' : ''}
          </div>
        )}
        {player && (
          <div style={{ opacity: 0.7 }}>Player: {player.name || 'unnamed'}</div>
        )}
        <div style={{ opacity: 0.7 }}>
          In this chapter:{' '}
          {inScene.length
            ? inScene.map((c) => `${c.name || 'unnamed'}${c.role ? ` (${c.role})` : ''}`).join(', ')
            : '(no NPCs)'}
        </div>
        <div style={{ opacity: 0.7 }}>
          Not here:{' '}
          {offScene.length
            ? offScene.map((c) => c.name || 'unnamed').join(', ')
            : '(none)'}
        </div>
        {guests.length > 0 && (
          <div style={{ opacity: 0.7 }}>
            Walk-ons:{' '}
            {guests.map((g) => `${g.name}${g.brief ? ` — ${clipPreview(g.brief, 80)}` : ''}`).join('; ')}
          </div>
        )}
      </ContextSection>

      <ContextSection title="opening" note="where the story starts">
        <div style={{ whiteSpace: 'pre-wrap' }}>
          {season.premise?.trim() || '(unwritten)'}
        </div>
        <button type="button" className="btn-quiet" style={{ fontSize: 'var(--text-xs)', alignSelf: 'flex-start' }} onClick={onEditPlot}>
          Edit in Plot
        </button>
      </ContextSection>

      {(() => {
        const pending = (episode.plotTargets ?? []).filter((t) => t.status === 'pending' && t.text.trim());
        const epTargets = pending.filter((t) => t.source !== 'outline');
        const inMotion = pending.filter((t) => t.source === 'outline');
        const seaTargets = (season.plotTargets ?? []).filter((t) => t.status === 'pending' && t.text.trim());
        if (epTargets.length === 0 && seaTargets.length === 0 && inMotion.length === 0) return null;
        return (
          <ContextSection title="plot targets" note="work toward when natural">
            {epTargets.length > 0 && (
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {epTargets.slice(0, PLOT_TARGET_CAP).map((t) => (
                  <li key={t.id}>{t.text}</li>
                ))}
              </ul>
            )}
            {inMotion.length > 0 && (
              <>
                <div style={{ opacity: 0.55, fontSize: 'var(--text-xs)' }}>In motion (AI currents; pressures, not a script)</div>
                <ul style={{ margin: 0, paddingLeft: 18, opacity: 0.85 }}>
                  {inMotion.map((t) => (
                    <li key={t.id}>
                      {t.text}
                      {t.note ? <span style={{ opacity: 0.7 }}> · lately {t.note}</span> : null}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {seaTargets.length > 0 && (
              <>
                <div style={{ opacity: 0.55, fontSize: 'var(--text-xs)' }}>Still open</div>
                <ul style={{ margin: 0, paddingLeft: 18, opacity: 0.85 }}>
                  {seaTargets.slice(0, PLOT_TARGET_CAP).map((t) => (
                    <li key={t.id}>{t.text}</li>
                  ))}
                </ul>
              </>
            )}
          </ContextSection>
        );
      })()}

      {priorEps.length > 0 && (
        <ContextSection title="previously" note="the last few chapters">
          {[...priorEps].reverse().map((ep, idx) => (
            <div key={ep.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ fontFamily: 'var(--font-ui)', fontSize: monoPx, opacity: 0.65 }}>
                Chapter {ep.number}{ep.title ? ` — ${ep.title}` : ''}{idx === 0 ? ' · the one before' : ''}
              </div>
              <div style={{ whiteSpace: 'pre-wrap' }}>
                {clipPreview(ep.wrap?.recap ?? '', idx === 0 ? 520 : 220)}
              </div>
              {(ep.wrap?.beats?.length ?? 0) > 0 && (
                <ul style={{ margin: 0, paddingLeft: 18, opacity: 0.75 }}>
                  {(ep.wrap!.beats ?? []).slice(0, idx === 0 ? 6 : 2).map((b, i) => (
                    <li key={i}>
                      {clipPreview(b.text, 200)}
                      {b.consequence ? ` → ${clipPreview(b.consequence, 120)}` : ''}
                    </li>
                  ))}
                </ul>
              )}
              {idx === 0 && (ep.wrap?.guestEffects?.length ?? 0) > 0 && (
                <ul style={{ margin: 0, paddingLeft: 18, opacity: 0.65 }}>
                  {(ep.wrap!.guestEffects ?? []).slice(0, 4).map((g, i) => (
                    <li key={`g${i}`}>{clipPreview(g, 180)}</li>
                  ))}
                </ul>
              )}
              {idx === 0 && (ep.wrap?.offscreen?.length ?? 0) > 0 && (
                <>
                  <div style={{ fontFamily: 'var(--font-ui)', fontSize: monoPx, opacity: 0.65, marginTop: 4 }}>
                    meanwhile, elsewhere
                  </div>
                  <ul style={{ margin: 0, paddingLeft: 18, opacity: 0.75 }}>
                    {(ep.wrap!.offscreen ?? []).map((o) => (
                      <li key={o.characterId}>
                        <strong style={{ fontWeight: 500 }}>{o.name}</strong>: {clipPreview(o.did, 200)}
                        {o.heard ? <span style={{ opacity: 0.8 }}> · heard {clipPreview(o.heard, 160)}</span> : null}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          ))}
        </ContextSection>
      )}

      {running && (
        <ContextSection title="earlier in this chapter" note="what has already happened">
          <div style={{ whiteSpace: 'pre-wrap' }}>{clipPreview(running, 400)}</div>
        </ContextSection>
      )}

      <ContextSection title="continuity" note={`${facts.length} of ${continuity.length} included`}>
        {facts.length === 0 ? (
          <div style={{ opacity: 0.5 }}>(none yet)</div>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {facts.map((f: ContinuityFact) => (
              <li key={f.id}>{f.text}</li>
            ))}
          </ul>
        )}
      </ContextSection>

      <ContextSection title="open threads" note={`${openThreads.length} of ${threads.length} included`}>
        {openThreads.length === 0 ? (
          <div style={{ opacity: 0.5 }}>(none)</div>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {openThreads.map((t: OpenThread) => (
              <li key={t.id}>
                {t.text}
                <span style={{ opacity: 0.45 }}> · {t.openedLabel}</span>
              </li>
            ))}
          </ul>
        )}
      </ContextSection>

      {walls.length > 0 && (
        <ContextSection title="knowledge walls" note="must not know yet">
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {walls.map((c) => (
              <li key={c.id}>
                <strong style={{ fontWeight: 600 }}>{c.name || 'unnamed'}:</strong> {c.mustNotKnow}
              </li>
            ))}
          </ul>
        </ContextSection>
      )}

      {(bible?.recap?.trim() || carried.length > 0) && (
        <ContextSection title="carried note" note="brought into this story">
          {bible?.recap?.trim() && (
            <div style={{ whiteSpace: 'pre-wrap' }}>{clipPreview(bible.recap, 320)}</div>
          )}
          {carried.length > 0 && (
            <ul style={{ margin: 0, paddingLeft: 18, opacity: 0.8 }}>
              {carried.map((b, i) => (
                <li key={i}>
                  [{b.disposition.toUpperCase()}] {clipPreview(b.text, 160)}
                </li>
              ))}
            </ul>
          )}
        </ContextSection>
      )}

      <ContextSection title="world bible" note="narrator system · clipped">
        <div style={{ whiteSpace: 'pre-wrap' }}>{worldClip || '(empty)'}</div>
        <button type="button" className="btn-quiet" style={{ fontSize: 'var(--text-xs)', alignSelf: 'flex-start' }} onClick={onEditLore}>
          Edit in Lore
        </button>
      </ContextSection>
    </div>
  );
}

function MiniSlider({ label, value, onChange, valueLabel }: {
  label: string; value: number; onChange: (v: number) => void; valueLabel: string;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>{label}</div>
        <div style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', color: 'var(--color-accent)' }}>{valueLabel}</div>
      </div>
      <Bar pct={value} />
      <input
        type="range" min={0} max={100} value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ padding: 0, height: 4 }}
      />
    </div>
  );
}
