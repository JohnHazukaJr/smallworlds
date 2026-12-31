import { ChoiceGroup, confirmDialog } from '../ui/kit';
import { useLiveQuery } from 'dexie-react-hooks';
import { useId, useRef, useState } from 'react';
import { testConnection } from '../ai/client';
import { OPENROUTER_VIDEO_CHOICES, VENICE_VIDEO_MODEL, videoRouteFor } from '../ai/video';
import {
  BACKUP_IMAGE_MODEL, BYOK_PRESETS, EXTRA_IMAGE_MODEL, declinesMaturePictures, IMAGE_PRESETS, hostedBaseUrl, isHostedProvider, listModels, type ModelRole, presetFor, suggestedModelsFor, VENICE_ADULT_EDIT_MODEL, VENICE_ADULT_GENERATE_MODEL,
  type ModelCatalogKind, type ProviderPreset
} from '../ai/providers';
import { COST_BEAT, COST_IMAGE, COST_UTILITY, HOSTED_IMAGE_MODEL, HOSTED_PROSE_MODEL, HOSTED_UTILITY_MODEL } from '../billing/plans';
import { PassphraseDialog } from '../components/PassphraseDialog';
import { deleteCloudAccount } from '../cloud/account';
import { useAuth } from '../cloud/authStore';
import { isCloudConfigured } from '../cloud/supabase';
import { db, safeWrite, uid, wipeAllData } from '../db';
import { formatUserError } from '../errors';
import { clearProblems, diagnosticsReport, readProblems, type ProblemEntry } from '../diagnostics';
import { downloadJson } from '../ui/download';
import { useVault } from '../security/vault';
import { useApp } from '../store/app';
import { useSettings } from '../store/settings';
import { LegalLinks } from './Legal';
import type { ModelRef, ProviderConfig, StoryStance, World, WorldAISettings } from '../types';
import { Bar, Chip, ErrorNote, Field, Mono, Toggle, phoneChrome, useViewport } from '../ui/bits';
import { STORY_STANCES, storyStanceOf, withoutShapeTag } from '../worldOps';

export function Settings() {
  const { band } = useViewport();
  const phone = phoneChrome(band);
  const compact = band === 'compact';
  const narrow = phone;
  const s = useSettings();
  const { currentWorldId, go } = useApp();
  const world = useLiveQuery(
    async () => {
      if (!currentWorldId) return null;
      return (await db.worlds.get(currentWorldId)) ?? null;
    },
    [currentWorldId]
  );
  const [addOpen, setAddOpen] = useState(() => !s.providers.some((p) => !isHostedProvider(p)));
  const appearance = useApp((st) => st.display.appearance);
  const setDisplay = useApp((st) => st.setDisplay);

  return (
    <div className="fade-in" style={{
      paddingTop: narrow ? 'calc(26px + env(safe-area-inset-top))' : 42,
      paddingRight: narrow ? 18 : 46,
      paddingBottom: narrow ? 24 : 70,
      paddingLeft: narrow ? 18 : 46,
      maxWidth: 960
    }}>
      <div style={{ marginBottom: 30, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <h1 className="serif" style={{ fontWeight: 300, fontSize: compact ? 'var(--text-2xl)' : phone ? 'var(--text-2xl)' : 'var(--text-display)', margin: 0, color: 'var(--ink-heading)' }}>Settings</h1>
        </div>
        <button className="btn-ghost" style={{ fontSize: 'var(--text-xs)', marginTop: 8 }} onClick={() => go('profile')}>
          Profile &amp; backups
        </button>
      </div>

      <div className="mb-10 flex flex-col gap-3">
        <div className="text-sm font-medium text-fg">Theme</div>
        <ChoiceGroup
          label="Theme"
          value={appearance}
          onChange={(v) => setDisplay({ appearance: v })}
          options={[{ id: 'system', label: 'Match my device' }, { id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }]}
        />
        <p className="m-0 text-xs text-fg-muted">Each world keeps its own colors in either theme; a world set at night stays dark.</p>
      </div>

      {/* providers — your own key first; hosted is optional and lives below */}
      <Section
        title="Your AI providers"
        note="keys live in this device's storage, sent only to the endpoint you name"
      >
        <div style={{ fontSize: 'var(--text-sm)', lineHeight: 1.6, color: 'var(--ink-muted)', maxWidth: '68ch', marginBottom: 4 }}>
          Start here with your own key — no Small Worlds account, subscription, or credits needed. Any OpenAI-compatible
          endpoint, Anthropic, or Gemini — and any model ID, including ones released after this app was built. OpenRouter
          is the easiest start: one key, hundreds of models to compare.
        </div>
        {s.providers.map((p) => (
          <ProviderCard key={p.id} config={p} />
        ))}
        {!addOpen ? (
          <div><Chip onClick={() => setAddOpen(true)}>+ add a provider</Chip></div>
        ) : (
          <AddProvider onDone={() => setAddOpen(false)} />
        )}
      </Section>

      <HostedSection />

      {/* default models */}
      <Section title="Models" note="Each world can choose its own in Edit world.">
        <div style={{ display: 'grid', gridTemplateColumns: band === 'wide' ? '1fr 1fr 1fr' : '1fr', gap: 14 }}>
          <div className="craft-row" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>Writing model</div>
            <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--ink-muted)' }}>
              Writes the story. Kimi K3.1 Pro, GLM 5.3, Grok 4.7, and GPT-6.2 Sol are rated best for roleplay; GLM 5.3 costs least. Very small models tend to repeat you and lose the thread.
            </div>
            <ModelPicker value={s.proseModel} onChange={s.setProseModel} />
          </div>
          <div className="craft-row" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>Helper model</div>
            <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--ink-muted)' }}>
              Keeps the story's memory and drafts people, places, and changes. It needs to be reliable more than eloquent: Claude Haiku 5.5, or DeepSeek V4.1 Flash to save money. Without one, the writing model does this too.
            </div>
            <ModelPicker value={s.utilityModel} onChange={s.setUtilityModel} role="utility" />
          </div>
          <div className="craft-row" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>Picture model</div>
            <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--ink-muted)' }}>
              Portraits and scenes. GLM Image on Z.ai, or an image model on OpenRouter. Writing models can't draw.
            </div>
            <ModelPicker value={s.imageModel ?? null} onChange={s.setImageModel} kind="image" />
            <ImagePresets />
            <BackupPictureModel />
            <ExtraPictureModel />
            <div className="flex flex-col gap-2 pt-2">
              <div className="text-sm font-semibold text-fg">Picture big moments</div>
              <div className="text-xs text-fg-muted">
                When someone arrives or the scene turns, a chapter can make a picture on its own. Each one uses the picture model. Pictures you make by hand don't count.
              </div>
              <ChoiceGroup
                label="Picture big moments"
                size="sm"
                value={String(s.momentPictures ?? 0) as '0' | '1' | '2' | '3'}
                onChange={(id) => s.setMomentPictures(Number(id))}
                options={[
                  { id: '0', label: 'Off' },
                  { id: '1', label: '1 per chapter' },
                  { id: '2', label: '2' },
                  { id: '3', label: '3' }
                ]}
              />
            </div>
          </div>
        </div>
        <div style={{ marginTop: 14, maxWidth: 440, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>Context window</div>
          <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--ink-muted)' }}>
            Auto reads the model name. Set this when a local or oddly named model is smaller or larger than that guess, so the chapter the writer can see matches the model.
          </div>
          <select
            aria-label="Context window"
            value={s.contextWindowTokens ?? ''}
            onChange={(e) => s.setContextWindowTokens(e.target.value ? Number(e.target.value) : null)}
            style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)' }}
          >
            <option value="">Auto</option>
            <option value="8192">8k</option>
            <option value="16384">16k</option>
            <option value="32768">32k</option>
            <option value="65536">64k</option>
            <option value="131072">128k</option>
            <option value="200000">200k</option>
            <option value="1048576">1M</option>
          </select>
        </div>
        <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--ink-muted)', marginTop: 10 }}>
          Z.ai in the browser may fail CORS — use OpenRouter’s <span className="mono">z-ai/glm-5.3</span> or sign in
          so the cloud relay can reach Z.ai. Custom still covers BigModel China
          (<span className="mono">open.bigmodel.cn/api/paas/v4</span>).
        </div>
      </Section>

      <AdultPictures />

      <LivingAvatars />

      <BetaFeatures />

      {/* world AI settings */}
      {world && <WorldSettings world={world} />}

      {/* content defaults */}
      <Section title="Content defaults">
        <div className="craft-row" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
              <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>Mature content on new worlds</div>
              <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--ink-muted)' }}>
                Unlocks graphic violence, sex, and darker themes for new worlds. Whether the model complies also
                depends on the provider you point it at. Per-world override in each world's settings.
              </div>
            </div>
            <Toggle on={s.matureDefault} onClick={() => s.setMatureDefault(!s.matureDefault)} />
          </div>
        </div>
      </Section>

      <SecuritySection />
      <DiagnosticsSection />
      <div style={{ marginTop: 28 }}><LegalLinks /></div>
    </div>
  );
}

function AdultPictures() {
  const s = useSettings();
  const [key, setKey] = useState('');
  const venicePreset = BYOK_PRESETS.find((p) => p.id === 'venice');
  const venice = s.providers.find((p) => presetFor(p)?.id === 'venice');
  const armed = !!venice
    && s.matureImageModel?.providerId === venice.id
    && s.matureImageModel.model === VENICE_ADULT_EDIT_MODEL;

  const save = () => {
    const trimmed = key.trim();
    if (!trimmed || !venicePreset) return;
    if (venice) {
      s.updateProvider(venice.id, { apiKey: trimmed });
      s.setMatureImageModel({ providerId: venice.id, model: VENICE_ADULT_EDIT_MODEL });
    } else {
      s.addProvider({
        id: uid(),
        kind: 'openai',
        label: venicePreset.label,
        baseUrl: venicePreset.baseUrl,
        apiKey: trimmed
      });
    }
    setKey('');
  };

  return (
    <Section title="Adult pictures" note="optional">
      <div className="craft-row" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--ink-muted)' }}>
          With a Venice key, explicit pictures and portraits of adult characters go through Venice instead of the
          backup picture model. A portrait made here keeps that face; otherwise it draws from the character's description.
          Anyone who reads as under 18 is never sent. Everything else keeps using the image model above.
          {venicePreset?.keyUrl && (
            <> Get a key at <a href={venicePreset.keyUrl} target="_blank" rel="noreferrer">{venicePreset.keyUrl.replace('https://', '')}</a>.</>
          )}
        </div>
        {armed && (
          <div style={{ fontSize: 'var(--text-sm)', color: 'var(--paper)' }}>
            Adult pictures use <span className="mono">{VENICE_ADULT_EDIT_MODEL}</span> to keep a face
            and <span className="mono">{VENICE_ADULT_GENERATE_MODEL}</span> to draw from a description.
          </div>
        )}
        <Field label="Venice API key" note={venice ? 'replaces the saved key' : 'required'}>
          <input
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder="venice-…"
            autoComplete="off"
            style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)' }}
          />
        </Field>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button className="btn-primary" onClick={save} disabled={!key.trim()}>
            {venice ? 'Save key' : 'Save Venice key'}
          </button>
          {venice && !armed && (
            <button
              className="btn-ghost"
              onClick={() => s.setMatureImageModel({ providerId: venice.id, model: VENICE_ADULT_EDIT_MODEL })}
            >Use for adult pictures</button>
          )}
          {armed && (
            <button className="btn-quiet" onClick={() => s.setMatureImageModel(null)}>Stop adult pictures</button>
          )}
        </div>
      </div>
    </Section>
  );
}

/** One tap sets the picture model (and, for Mature, Venice for mature pictures). */
function ImagePresets() {
  const s = useSettings();
  const openrouter = s.providers.find((p) => presetFor(p)?.id === 'openrouter');
  const venice = s.providers.find((p) => presetFor(p)?.id === 'venice');
  if (!openrouter) return null;
  const veniceOn = !!venice && s.matureImageModel?.providerId === venice.id;
  const current = IMAGE_PRESETS.find((p) =>
    s.imageModel?.providerId === openrouter.id && s.imageModel.model === p.model && (!venice || !!p.adult === veniceOn));
  return (
    <div className="flex flex-col gap-2 pt-1">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Picture presets">
        {IMAGE_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={current?.id === p.id ? 'btn-primary' : 'btn-ghost'}
            aria-pressed={current?.id === p.id}
            title={p.note}
            onClick={() => {
              s.setImageModel({ providerId: openrouter.id, model: p.model });
              if (venice) s.setMatureImageModel(p.adult ? { providerId: venice.id, model: VENICE_ADULT_EDIT_MODEL } : null);
            }}
          >{p.label}</button>
        ))}
      </div>
      <div className="text-xs text-fg-muted">{current ? current.note : 'Quick setups on OpenRouter.'}</div>
    </div>
  );
}

/** The model that stands in when the picture model declines. */
function BackupPictureModel() {
  const s = useSettings();
  const openrouter = s.providers.find((p) => presetFor(p)?.id === 'openrouter');
  if (!openrouter) return null;
  const choices = suggestedModelsFor(presetFor(openrouter), 'image').filter((m) => !declinesMaturePictures(m));
  const picked = s.backupImageModel;
  const value = picked === 'off' ? 'off' : picked ? picked.model : '';
  return (
    <Field label="Backup picture model" note="used when the picture model declines">
      <select
        value={value}
        onChange={(e) => {
          const model = e.target.value;
          s.setBackupImageModel(model === 'off' ? 'off' : model ? { providerId: openrouter.id, model } : null);
        }}
      >
        <option value="">Automatic ({BACKUP_IMAGE_MODEL})</option>
        {choices.map((m) => <option key={m} value={m}>{m}</option>)}
        {value && value !== 'off' && !choices.includes(value) && <option value={value}>{value}</option>}
        <option value="off">Off</option>
      </select>
    </Field>
  );
}

/** Tried after the backup for adult pictures, before a tamer one is asked for. */
function ExtraPictureModel() {
  const s = useSettings();
  const openrouter = s.providers.find((p) => presetFor(p)?.id === 'openrouter');
  if (!openrouter) return null;
  const choices = suggestedModelsFor(presetFor(openrouter), 'image').filter((m) => !declinesMaturePictures(m));
  const picked = s.extraImageModel;
  const value = picked === 'off' ? 'off' : picked ? picked.model : '';
  return (
    <Field label="Also try for adult pictures" note="after the backup, before a tamer picture is made">
      <select
        value={value}
        onChange={(e) => {
          const model = e.target.value;
          s.setExtraImageModel(model === 'off' ? 'off' : model ? { providerId: openrouter.id, model } : null);
        }}
      >
        <option value="">Automatic ({EXTRA_IMAGE_MODEL})</option>
        {choices.map((m) => <option key={m} value={m}>{m}</option>)}
        {value && value !== 'off' && !choices.includes(value) && <option value={value}>{value}</option>}
        <option value="off">Off</option>
      </select>
    </Field>
  );
}

function BetaFeatures() {
  const s = useSettings();
  return (
    <Section title="Beta" note="early features, off until you turn them on">
      <div className="craft-row flex flex-col gap-3 p-4">
        <p className="m-0 text-xs leading-relaxed text-fg-muted">
          Messages: write to the people your character knows, on a phone (or a letter, or whatever fits the world),
          from the Story header. They answer in their own voice, know the story so far, and can send photos, made when
          you open them. What you say and agree to by text carries into the story: plans, promises and fights are
          remembered, and people bring them up. A text written in the story lands in the chat too. People in the same
          scene as you talk to you there instead. Tap a name in a chat for sexting and their photos. Chats stay on this
          device.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Toggle on={s.messagesBeta === true} onClick={() => s.setMessagesBeta(s.messagesBeta !== true)} label="Messages (beta)" />
          <span className="text-sm">Messages (beta)</span>
        </div>
        {s.messagesBeta === true && (
          <div className="flex flex-wrap items-center gap-3">
            <Toggle on={s.messagesFirst !== false} onClick={() => s.setMessagesFirst(s.messagesFirst === false)} label="Let people text first" />
            <span className="text-sm">Let people text first</span>
            <span className="text-xs text-fg-muted">When they would: sooner the closer you are, and the longer you have not been in touch. It comes as a notification. Each one uses the writing model.</span>
          </div>
        )}
      </div>
      <div className="craft-row flex flex-col gap-3 p-4">
        <p className="m-0 text-xs leading-relaxed text-fg-muted">
          Play: a fourth story layout, beside Write, Read and Stage. You stand in the place with the people who are
          there, and the story underneath stays the same. It is drawn from pictures your image model makes once, after
          you have seen the price. They stay on this device and go into world files you download. In worlds with mature
          content on, a scene between adults that turns intimate is shown as a picture, which has its own switch in
          Play’s pictures.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Toggle on={s.playBeta === true} onClick={() => s.setPlayBeta(s.playBeta !== true)} label="Play (beta)" />
          <span className="text-sm">Play (beta)</span>
        </div>
      </div>
    </Section>
  );
}

function LivingAvatars() {
  const s = useSettings();
  const choices = s.providers.flatMap((p) => {
    const route = videoRouteFor(p);
    if (route === 'openrouter') return OPENROUTER_VIDEO_CHOICES.map((c) => ({ p, model: c.id, note: c.note }));
    if (route === 'venice') return [{ p, model: VENICE_VIDEO_MODEL, note: 'Venice' }];
    return [];
  });
  const value = s.videoModel ? `${s.videoModel.providerId}::${s.videoModel.model}` : '';
  return (
    <Section title="Living avatars" note="optional">
      <div className="craft-row flex flex-col gap-3 p-4">
        <p className="m-0 text-xs leading-relaxed text-fg-muted">
          A character's portrait can become a short looping clip that plays in place of the still on the Stage and
          in the cast. Make one from the character's photos. Clips need an OpenRouter or Venice key, stay on this
          device, and go into world files you download. Clips of adult characters go through
          Venice when its key is set. With reduced motion on, the still shows.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Toggle on={s.livingAvatars !== false} onClick={() => s.setLivingAvatars(s.livingAvatars === false)} label="Play living avatars" />
          <span className="text-sm">Play living avatars</span>
        </div>
        {choices.length > 0 ? (
          <Field label="Video model">
            <select
              value={value}
              onChange={(e) => {
                const [providerId, ...rest] = e.target.value.split('::');
                s.setVideoModel(providerId ? { providerId, model: rest.join('::') } : null);
              }}
            >
              <option value="">Automatic (Seedance 2.5 on OpenRouter, else Venice)</option>
              {choices.map(({ p, model, note }) => (
                <option key={`${p.id}::${model}`} value={`${p.id}::${model}`}>{p.label} · {model} ({note})</option>
              ))}
            </select>
          </Field>
        ) : (
          <p className="m-0 text-xs text-fg-muted">Add an OpenRouter or Venice key above to make clips.</p>
        )}
      </div>
    </Section>
  );
}

function HostedSection() {
  const s = useSettings();
  const user = useAuth((a) => a.user);
  const go = useApp((a) => a.go);
  if (!isCloudConfigured()) return null;
  const hosted = s.providers.find(isHostedProvider);
  const proseProvider = s.proseModel
    ? s.providers.find((p) => p.id === s.proseModel?.providerId)
    : undefined;
  const byokWriting = !!proseProvider && !isHostedProvider(proseProvider);
  const hostedWritingWithByok = !!proseProvider && isHostedProvider(proseProvider)
    && s.providers.some((p) => !isHostedProvider(p));

  const enable = () => {
    if (hosted) return;
    const base = hostedBaseUrl();
    if (!base) return;
    const id = uid();
    s.addProvider({ id, kind: 'openai', label: 'Small Worlds', baseUrl: base, apiKey: '' });
    const after = useSettings.getState();
    if (after.utilityModel?.providerId === id && after.utilityModel.model === HOSTED_PROSE_MODEL) {
      s.setUtilityModel({ providerId: id, model: HOSTED_UTILITY_MODEL });
    }
    if (!after.imageModel) s.setImageModel({ providerId: id, model: HOSTED_IMAGE_MODEL });
  };

  return (
    <Section title="Small Worlds hosted" note="billed in credits — your own keys stay free">
      <div style={{ fontSize: 'var(--text-sm)', lineHeight: 1.6, color: 'var(--ink-muted)', maxWidth: '68ch' }}>
        Prose costs {COST_BEAT} credits, short utility calls cost {COST_UTILITY}, images cost {COST_IMAGE}.
        Sign in to spend credits. The model key stays on the server.
      </div>
      {byokWriting ? (
        <div style={{ fontSize: 'var(--text-sm)', lineHeight: 1.55, color: 'var(--paper)' }}>
          Your own key is in use — {proseProvider?.label} writes the story. Hosted is off for writing, so no
          Small Worlds credits or subscription are needed.
        </div>
      ) : hostedWritingWithByok ? (
        <div style={{ fontSize: 'var(--text-sm)', lineHeight: 1.55, color: 'var(--paper)' }}>
          Your writing model still points at Small Worlds hosted, which uses credits. To use your own key instead,
          pick your provider under Default models below.
        </div>
      ) : !user ? (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ fontSize: 'var(--text-sm)', color: 'var(--paper)' }}>Sign in on Profile to use hosted models.</div>
          <button className="btn-ghost" onClick={() => go('profile')}>Open Profile</button>
        </div>
      ) : hosted ? (
        <div style={{ fontSize: 'var(--text-sm)', color: 'var(--paper)' }}>
          Hosted provider is on. Pick <span className="mono">{HOSTED_PROSE_MODEL}</span>,{' '}
          <span className="mono">{HOSTED_UTILITY_MODEL}</span>, or <span className="mono">{HOSTED_IMAGE_MODEL}</span> in
          the model lists below. Balance and checkout live on Profile.
        </div>
      ) : (
        <div><button className="btn-primary" onClick={enable}>Use Small Worlds hosted</button></div>
      )}
    </Section>
  );
}

// ---------- security ----------

/** The local problem log: what failed, for a bug report. Never sent anywhere by the app. */
function DiagnosticsSection() {
  const [entries, setEntries] = useState<ProblemEntry[]>(readProblems);
  const total = entries.reduce((n, e) => n + e.count, 0);
  const recent = [...entries].reverse().slice(0, 5);
  const exportLog = () => {
    const s = useSettings.getState();
    const stamp = new Date().toISOString().slice(0, 10);
    downloadJson(diagnosticsReport({
      providers: s.providers,
      proseModel: s.proseModel,
      utilityModel: s.utilityModel,
      imageModel: s.imageModel
    }), `small-worlds-diagnostics-${stamp}.json`);
  };
  return (
    <Section title="Diagnostics" note="kept on this device — no story text, no keys">
      <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--ink-muted)' }}>
        {total === 0
          ? 'No problems recorded.'
          : `${total} problem${total === 1 ? '' : 's'} recorded. Export the log to attach it to a bug report.`}
      </div>
      {recent.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {recent.map((e) => (
            <Mono key={`${e.at}-${e.code}`} style={{ fontSize: 'var(--text-xs)', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
              {new Date(e.lastAt ?? e.at).toLocaleString()} · {e.code}{e.context ? ` · ${e.context}` : ''}{e.count > 1 ? ` ×${e.count}` : ''} — {e.message}
            </Mono>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn-ghost" style={{ fontSize: 'var(--text-xs)' }} onClick={exportLog}>Export log</button>
        <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} disabled={total === 0}
          onClick={() => { clearProblems(); setEntries([]); }}>Clear</button>
      </div>
    </Section>
  );
}

function SecuritySection() {
  const vault = useVault();
  const signedIn = !!useAuth((a) => a.user);
  const vaultPersistError = useSettings((s) => s.vaultPersistError);
  const clearVaultPersistError = useSettings((s) => s.clearVaultPersistError);
  const [dialog, setDialog] = useState<'none' | 'enable' | 'change-old' | 'change-new'>('none');
  const [oldPass, setOldPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const [sectionError, setSectionError] = useState('');
  const [vaultCorruptDismissed, setVaultCorruptDismissed] = useState(false);

  const close = () => { setDialog('none'); setDialogError(''); setOldPass(''); };

  return (
    <Section title="Security" note="everything stays on this device — this controls how it's protected here">
      {(sectionError || vaultPersistError) && (
        <ErrorNote
          error={sectionError || vaultPersistError}
          onDismiss={() => { setSectionError(''); clearVaultPersistError(); }}
        />
      )}
      {vault.corrupt && !vaultCorruptDismissed && (
        <ErrorNote
          error="Vault unreadable — restore a backup from Profile, or reset the vault. Resetting deletes the story key, so sealed worlds on this device stay unreadable until that backup is restored."
          onDismiss={() => setVaultCorruptDismissed(true)}
        />
      )}
      <div className="craft-row" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>
              App lock &amp; key encryption
              {vault.enabled && (
                <span style={{
                  fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', letterSpacing: '0.01em',
                  marginLeft: 10, padding: '3px 8px', borderRadius: 6, border: '1px solid var(--rule)',
                  color: vault.corrupt ? 'var(--color-danger)' : 'var(--color-success)'
                }}>{vault.corrupt ? 'corrupt' : 'on'}</span>
              )}
            </div>
            <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--ink-muted)' }}>
              Set a passphrase to lock the app and encrypt your stories and keys on this device.
              The passphrase is never stored and cannot be recovered. If you forget it, sealed worlds on this device
              stay unreadable until you restore a backup — export one from Profile first. With the lock off, story
              text is stored in plaintext again.
            </div>
          </div>
          {!vault.enabled ? (
            <button className="btn-primary" onClick={() => setDialog('enable')}>Set a passphrase</button>
          ) : (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {!vault.corrupt && (
                <button className="btn-ghost" onClick={() => {
                  void vault.lock().catch((e) => setSectionError(formatUserError(e)));
                }}>Lock now</button>
              )}
              {!vault.corrupt && (
                <button className="btn-ghost" onClick={() => setDialog('change-old')}>Change passphrase</button>
              )}
              <button className="btn-quiet" onClick={async () => {
                const ok = await confirmDialog(vault.corrupt
                  ? { title: 'Reset the lock?', body: 'Its saved keys are wiped. Locked worlds on this device stay unreadable until you restore a backup.', confirmLabel: 'Reset', tone: 'danger' }
                  : { title: 'Remove the passphrase?', body: 'Your worlds and keys will be stored on this device without encryption again.', confirmLabel: 'Remove it' });
                if (!ok) return;
                void (vault.corrupt ? Promise.resolve(vault.reset()) : vault.disable())
                  .catch((e) => setSectionError(formatUserError(e)));
              }}>{vault.corrupt ? 'Reset vault' : 'Remove'}</button>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap', borderTop: '1px solid var(--rule)', paddingTop: 16 }}>
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--color-danger)' }}>Erase everything</div>
            <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--ink-muted)' }}>
              Deletes all worlds, characters, settings and keys from this device. A cloud account, if you have one,
              is left in place. Export a backup first — this cannot be undone.
            </div>
          </div>
          <button className="btn-quiet" style={{ color: 'var(--color-danger)', borderColor: 'var(--color-danger)' }} onClick={async () => {
            const ok = await confirmDialog({
              title: 'Erase everything on this device?',
              body: 'Every world, character, setting, and key on this device is deleted. A cloud account, if you have one, keeps its copies. This cannot be undone.',
              confirmLabel: 'Erase this device', tone: 'danger', requireText: 'ERASE'
            });
            if (!ok) return;
            void wipeAllData().catch((e) => setSectionError(formatUserError(e)));
          }}>Erase this device</button>
        </div>
        {signedIn && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap', borderTop: '1px solid var(--rule)', paddingTop: 16 }}>
            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
              <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--color-danger)' }}>Delete cloud account</div>
              <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--ink-muted)' }}>
                Deletes the signed-in account, synced stories, encrypted secrets, and credits, then erases this device.
              </div>
            </div>
            <button className="btn-quiet" style={{ color: 'var(--color-danger)', borderColor: 'var(--color-danger)' }} onClick={async () => {
              const ok = await confirmDialog({
                title: 'Delete your cloud account?',
                body: 'Your synced stories, saved keys, and credits are removed, and this device is erased. Export a backup first if you want to keep your stories. This cannot be undone.',
                confirmLabel: 'Delete account', tone: 'danger', requireText: 'DELETE'
              });
              if (!ok) return;
              void deleteCloudAccount().catch((e) => setSectionError(formatUserError(e)));
            }}>Delete account</button>
          </div>
        )}
      </div>

      <PassphraseDialog
        open={dialog === 'enable'}
        title="Set a passphrase"
        description="Locks the app and encrypts your stories and keys on this device. Use at least 12 characters. A forgotten passphrase cannot be recovered."
        mode="set"
        submitLabel="Encrypt & lock in"
        busy={busy}
        error={dialogError}
        onCancel={close}
        onSubmit={(pass) => {
          setBusy(true);
          setDialogError('');
          void vault.enable(pass)
            .then(close)
            .catch((e) => setDialogError(formatUserError(e)))
            .finally(() => setBusy(false));
        }}
      />
      <PassphraseDialog
        open={dialog === 'change-old'}
        title="Change passphrase"
        description="First, confirm your current passphrase."
        mode="enter"
        submitLabel="Continue"
        busy={busy}
        error={dialogError}
        onCancel={close}
        onSubmit={(pass) => {
          setBusy(true);
          setDialogError('');
          void vault.unlock(pass).then((ok) => {
            if (!ok) {
              setDialogError('Current passphrase was wrong.');
              return;
            }
            setOldPass(pass);
            setDialog('change-new');
          }).catch((e) => setDialogError(formatUserError(e)))
            .finally(() => setBusy(false));
        }}
      />
      <PassphraseDialog
        open={dialog === 'change-new'}
        title="New passphrase"
        description="Keys and the story key are re-wrapped with the new passphrase. Worlds stay sealed and are not rewritten. Use at least 12 characters."
        mode="set"
        submitLabel="Change passphrase"
        busy={busy}
        error={dialogError}
        onCancel={close}
        onSubmit={(pass) => {
          setBusy(true);
          setDialogError('');
          void vault.changePassphrase(oldPass, pass).then((ok) => {
            if (ok) close();
            else { setDialogError('Current passphrase was wrong.'); setDialog('change-old'); }
          }).catch((e) => setDialogError(formatUserError(e)))
            .finally(() => setBusy(false));
        }}
      />
    </Section>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 13, marginBottom: 34 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 'var(--text-base)', fontWeight: 600, color: 'var(--ink-heading)' }}>{title}</div>
        {note && <div style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>{note}</div>}
      </div>
      {children}
    </div>
  );
}

// ---------- provider management ----------

function AddProvider({ onDone }: { onDone: () => void }) {
  const s = useSettings();
  const [preset, setPreset] = useState<ProviderPreset>(BYOK_PRESETS[0]);
  const [key, setKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(BYOK_PRESETS[0].baseUrl);

  const pick = (p: ProviderPreset) => { setPreset(p); setBaseUrl(p.baseUrl); };
  const add = () => {
    s.addProvider({ id: uid(), kind: preset.kind, label: preset.label, baseUrl, apiKey: key.trim() });
    onDone();
  };

  return (
    <div className="craft-row" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>Add a provider</div>
        <button className="btn-quiet" onClick={onDone}>cancel</button>
      </div>
      <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
        {BYOK_PRESETS.map((p) => (
          <Chip key={p.id} active={preset.id === p.id} onClick={() => pick(p)}>{p.label}</Chip>
        ))}
      </div>
      <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--ink-muted)' }}>
        {preset.note}
        {preset.keyUrl && (
          <> Get a key at <a href={preset.keyUrl} target="_blank" rel="noreferrer">{preset.keyUrl.replace('https://', '')}</a>.</>
        )}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 230px), 1fr))', gap: 12 }}>
        <Field label="Base URL">
          <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 'var(--text-xs)' }} />
        </Field>
        <Field label="API key" note={preset.id === 'ollama' || preset.id === 'custom' ? 'optional for local servers' : 'required'}>
          <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-…" style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 'var(--text-xs)' }} />
        </Field>
      </div>
      <div>
        <button
          className="btn-primary"
          onClick={add}
          disabled={!baseUrl.trim() || (preset.id !== 'ollama' && preset.id !== 'custom' && !key.trim())}
        >Save provider</button>
      </div>
    </div>
  );
}

function ProviderCard({ config }: { config: ProviderConfig }) {
  const s = useSettings();
  const preset = presetFor(config);
  const [testState, setTestState] = useState<'idle' | 'busy' | 'ok' | 'fail'>('idle');
  const [testMsg, setTestMsg] = useState('');
  const [testModel, setTestModel] = useState(preset?.suggestedModels[0] ?? '');
  const [editKey, setEditKey] = useState(false);

  const runTest = async () => {
    if (!testModel.trim()) { setTestMsg('Enter a model ID to test with.'); setTestState('fail'); return; }
    setTestState('busy');
    setTestMsg('');
    try {
      const r = await testConnection(config, testModel.trim());
      setTestState('ok');
      setTestMsg(`last check: ${r.ms}ms · streaming OK`);
    } catch (e) {
      setTestState('fail');
      setTestMsg(formatUserError(e));
    }
  };

  return (
    <div className="craft-row" style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>{config.label}</div>
        <div style={{
          fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', letterSpacing: '0.01em',
          borderRadius: 6, padding: '3px 8px', border: '1px solid var(--rule)',
          color: testState === 'ok' ? 'var(--color-success)' : testState === 'fail' ? 'var(--color-danger)' : 'var(--color-accent)'
        }}>
          {testState === 'ok' ? 'connected' : testState === 'fail' ? 'failed' : testState === 'busy' ? 'testing…' : 'not verified'}
        </div>
        <div style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', marginLeft: 'auto', wordBreak: 'break-all' }}>
          {config.baseUrl}
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: 12 }}>
        <Field label={isHostedProvider(config) ? 'Billing' : 'API key'}>
          {isHostedProvider(config) ? (
            <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.5, color: 'var(--paper)', padding: '8px 0' }}>
              No API key. Calls are billed to your Small Worlds credits.
            </div>
          ) : editKey ? (
            <input
              type="password" defaultValue={config.apiKey} autoFocus
              onBlur={(e) => { s.updateProvider(config.id, { apiKey: e.target.value.trim() }); setEditKey(false); }}
              style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 'var(--text-xs)' }}
            />
          ) : (
            <div
              onClick={() => setEditKey(true)}
              style={{
                border: '1px solid var(--rule)', borderRadius: 11, padding: '11px 13px',
                background: 'transparent', fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)',
                color: 'var(--paper)', cursor: 'pointer'
              }}
            >
              {config.apiKey ? `${config.apiKey.slice(0, 5)}•••• ${config.apiKey.slice(-4)}` : 'no key — click to add'}
            </div>
          )}
        </Field>
        <Field label="Test with model">
          <input
            value={testModel} onChange={(e) => setTestModel(e.target.value)}
            placeholder="model id" style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 'var(--text-xs)' }}
          />
        </Field>
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn-ghost" disabled={testState === 'busy'} onClick={() => void runTest()}>
          {testState === 'busy' ? 'Testing…' : 'Test connection'}
        </button>
        <button className="btn-quiet" onClick={async () => {
          if (await confirmDialog({ title: `Remove ${config.label}?`, body: 'Worlds that use one of its models will need another.', confirmLabel: 'Remove', tone: 'danger' })) s.removeProvider(config.id);
        }}>Remove</button>
        {testState !== 'fail' && (
          <div style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', marginLeft: 'auto', maxWidth: '100%', wordBreak: 'break-word' }}>
            {testMsg || 'run a test before writing a chapter'}
          </div>
        )}
      </div>
      {testState === 'fail' && testMsg && (
        <ErrorNote error={testMsg} onDismiss={() => { setTestState('idle'); setTestMsg(''); }} />
      )}
    </div>
  );
}

// ---------- model picker ----------

export function ModelPicker({
  value, onChange, kind = 'text', role = 'prose'
}: {
  value: ModelRef | null;
  onChange: (m: ModelRef | null) => void;
  kind?: ModelCatalogKind;
  /** Which picks lead the list: writing models, or helper models. */
  role?: ModelRole;
}) {
  const providers = useSettings((st) => st.providers);
  const [catalog, setCatalog] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState('');
  const listId = useId();

  const provider = providers.find((p) => p.id === value?.providerId) ?? providers[0];
  const preset = provider ? presetFor(provider) : undefined;
  const suggestions = [...new Set([...suggestedModelsFor(preset, kind, role), ...catalog])];

  if (providers.length === 0) {
    return <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>Add a provider above first.</div>;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <select
        value={provider?.id ?? ''}
        onChange={(e) => {
          const p = providers.find((x) => x.id === e.target.value);
          if (p) {
            const ps = presetFor(p);
            const next = suggestedModelsFor(ps, kind, role)[0] ?? '';
            onChange({ providerId: p.id, model: value?.providerId === p.id ? value.model : next });
            setCatalog([]);
            setListError('');
          }
        }}
      >
        {providers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          list={listId}
          value={value?.providerId === provider?.id ? value?.model ?? '' : ''}
          placeholder="model id — type anything"
          onChange={(e) => provider && onChange({ providerId: provider.id, model: e.target.value })}
          style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', flex: 1 }}
        />
        <button
          className="btn-ghost" style={{ fontSize: 'var(--text-xs)', padding: '7px 10px', whiteSpace: 'nowrap' }}
          disabled={loading || !provider}
          onClick={async () => {
            if (!provider) return;
            setLoading(true);
            setListError('');
            try {
              const { models, error } = await listModels(provider, kind);
              setCatalog(models);
              if (error) setListError(error);
              else if (models.length === 0) setListError('Provider returned no models.');
            } finally {
              setLoading(false);
            }
          }}
        >
          {loading ? '…' : catalog.length > 0 ? `${catalog.length} live` : 'fetch list'}
        </button>
      </div>
      {listError && (
        <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.4, color: 'var(--color-danger)' }}>{listError}</div>
      )}
      <datalist id={listId}>
        {suggestions.map((m) => <option key={m} value={m} />)}
      </datalist>
    </div>
  );
}

// ---------- world-level AI settings ----------

function WorldSettings({ world }: { world: World }) {
  const [saveError, setSaveError] = useState('');
  const aiWrites = useRef(Promise.resolve());
  const enqueueAI = (task: () => Promise<unknown>) => {
    aiWrites.current = aiWrites.current.then(task, task).then(() => undefined);
  };
  const patchWorld = (p: Partial<World>) =>
    void safeWrite(() => db.worlds.update(world.id, { ...p, updatedAt: Date.now() }), setSaveError);
  const patchAI = (p: Partial<WorldAISettings>) => {
    enqueueAI(() => safeWrite(async () => {
      const row = await db.worlds.get(world.id);
      if (!row) return;
      await db.worlds.update(world.id, { ai: { ...row.ai, ...p }, updatedAt: Date.now() });
    }, setSaveError));
  };
  const patchStance = (stance: StoryStance) => {
    enqueueAI(() => safeWrite(async () => {
      const row = await db.worlds.get(world.id);
      if (!row) return;
      await db.worlds.update(world.id, {
        storyStance: stance,
        ai: withoutShapeTag(row.ai),
        updatedAt: Date.now()
      });
    }, setSaveError));
  };

  return (
    <Section title={`This world — ${world.title}`} note="instructions the narrator follows in this world only">
      {saveError && <ErrorNote error={saveError} onDismiss={() => setSaveError('')} />}
      <div className="craft-row" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 20 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: 14 }}>
          <Field label="Point of view">
            <div style={{ display: 'flex', gap: 6 }}>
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
          <Field label="Mature content">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Toggle on={world.ai.mature} onClick={() => patchAI({ mature: !world.ai.mature })} />
              <span style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>
                {world.ai.mature ? 'adult world · unrestricted' : 'general audience writing'}
              </span>
            </div>
          </Field>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: 13 }}>
          <SliderCard
            label="Prose detail"
            value={world.ai.proseDensity}
            onChange={(v) => patchAI({ proseDensity: v })}
            note={world.ai.proseDensity < 34 ? 'Concrete over ornamental. Few adverbs.' : world.ai.proseDensity < 67 ? 'Balanced. Texture where it earns its place.' : 'Rich and atmospheric. Imagery leans in.'}
            valueLabel={world.ai.proseDensity < 34 ? 'restrained' : world.ai.proseDensity < 67 ? 'balanced' : 'ornamental'}
          />
          <SliderCard
            label="Pacing"
            value={world.ai.pacing}
            onChange={(v) => patchAI({ pacing: v })}
            note={world.ai.pacing < 34 ? 'Linger. Tension accumulates slowly.' : world.ai.pacing < 67 ? 'Scenes develop naturally.' : 'Propulsive. Cut the connective tissue.'}
            valueLabel={world.ai.pacing < 34 ? 'slow-burn' : world.ai.pacing < 67 ? 'measured' : 'propulsive'}
          />
        </div>

        <Field label="Narrator hard rules" note="one per line — the narrator never breaks these">
          <textarea
            rows={3}
            defaultValue={world.ai.narratorRules.join('\n')}
            key={world.id + '-rules'}
            onBlur={(e) => patchAI({ narratorRules: e.target.value.split('\n').filter((l) => l.trim()) })}
            placeholder={'Never skip time without asking.\nNever kill a named character without the player in the chapter.'}
          />
        </Field>
        <Field label="Content boundaries" note="free text, e.g. lines that are never crossed">
          <textarea
            rows={2}
            defaultValue={world.ai.contentNotes}
            key={world.id + '-content'}
            onBlur={(e) => patchAI({ contentNotes: e.target.value })}
          />
        </Field>
        <Field label="Story shape" note="how this world wants to play">
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {STORY_STANCES.map((row) => (
              <Chip
                key={row.id}
                active={storyStanceOf(world) === row.id}
                onClick={() => patchStance(row.id)}
              >
                {row.label}
              </Chip>
            ))}
          </div>
        </Field>
        <Field label="World instructions" note="Followed word for word in every scene.">
          <textarea
            rows={4}
            defaultValue={world.ai.customInstructions}
            key={world.id + '-custom-' + storyStanceOf(world)}
            onBlur={(e) => patchAI({ customInstructions: e.target.value })}
            placeholder="Anything else the narrator should hold: themes to circle, imagery to reuse, what the story is really about…"
          />
        </Field>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: 14, borderTop: '1px solid var(--rule)', paddingTop: 16 }}>
          <Field label="Writing model for this world" note="Leave unset to use the default">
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
              role="utility"
            />
            {world.utilityModel && (
              <button className="btn-quiet" style={{ alignSelf: 'flex-start', fontSize: 'var(--text-xs)' }}
                onClick={() => patchWorld({ utilityModel: null })}>use global default</button>
            )}
          </Field>
          <Field label="Image model override" note="unset = global default">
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
      </div>

      <WorldBibleEditor world={world} onError={setSaveError} />
    </Section>
  );
}

function SliderCard({ label, value, onChange, note, valueLabel }: {
  label: string; value: number; onChange: (v: number) => void; note: string; valueLabel: string;
}) {
  return (
    <div className="craft-row" style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 12 }}>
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
      <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.5, color: 'var(--ink-muted)' }}>{note}</div>
    </div>
  );
}

function WorldBibleEditor({ world, onError }: { world: World; onError: (msg: string) => void }) {
  return (
    <div className="craft-row" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Field label="World bible" note="setting, rules — packed into narrator, character, and guest prompts">
        <textarea
          rows={6}
          className="serif"
          key={world.id + '-bible'}
          defaultValue={world.bible}
          onBlur={(e) => void safeWrite(
            () => db.worlds.update(world.id, { bible: e.target.value, updatedAt: Date.now() }),
            onError
          )}
          style={{ fontSize: 'var(--text-base)', lineHeight: 1.7 }}
        />
      </Field>
      <Field label="Logline" note="the one-line pitch on the world card">
        <input
          key={world.id + '-line'}
          defaultValue={world.line}
          onBlur={(e) => void safeWrite(
            () => db.worlds.update(world.id, { line: e.target.value, updatedAt: Date.now() }),
            onError
          )}
        />
      </Field>
    </div>
  );
}
