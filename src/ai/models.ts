import { resolveModel, useSettings } from '../store/settings';
import type { ModelRef, ProviderConfig, World } from '../types';
import { AIError } from './client';
import { BACKUP_IMAGE_MODEL, EXTRA_IMAGE_MODEL, isOpenRouterHost } from './providers';

function requireModel(ref: ModelRef | null, label: string) {
  const resolved = resolveModel(ref);
  if (!resolved) {
    throw new AIError(`No ${label} model configured. Add a provider and pick a model in Settings.`);
  }
  return resolved;
}

/** Author-set context window, or null when the model id should be inferred. */
export function contextWindowFor(): number | null {
  const n = useSettings.getState().contextWindowTokens;
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  if (rounded < 2048 || rounded > 2_000_000) return null;
  return rounded;
}

export function proseModelFor(world: World | null) {
  const s = useSettings.getState();
  return requireModel(world?.proseModel ?? s.proseModel, 'writing');
}

/** True when the writing (prose) model can actually be resolved — not utility-only. */
export function hasWritingModel(world?: World | null): boolean {
  const s = useSettings.getState();
  return !!resolveModel(world?.proseModel ?? s.proseModel);
}

export function utilityModelFor(world: World | null) {
  const s = useSettings.getState();
  return requireModel(world?.utilityModel ?? s.utilityModel ?? world?.proseModel ?? s.proseModel, 'utility');
}

export function imageModelFor(world: World | null) {
  const s = useSettings.getState();
  return requireModel(
    world?.imageModel ?? s.imageModel ?? world?.proseModel ?? s.proseModel,
    'image'
  );
}

/** The image model only. Portraits do not fall back to the prose model. */
export function configuredImageModel(world: World | null) {
  const s = useSettings.getState();
  return resolveModel(world?.imageModel ?? s.imageModel ?? null);
}

/** Adult chapter pictures. Unset means every picture stays on the image model. */
export function configuredMatureImageModel() {
  const s = useSettings.getState();
  return resolveModel(s.matureImageModel ?? null);
}

/**
 * The picture model to use when the chosen one declines. Unset picks the most permissive of the
 * suggested ones on the OpenRouter key; 'off' means none. Never the model that just declined.
 */
export function configuredBackupImageModel(main: { provider: ProviderConfig; model: string }) {
  const s = useSettings.getState();
  if (s.backupImageModel === 'off') return null;
  const openrouter = s.providers.find((p) => isOpenRouterHost(p.baseUrl));
  const backup = s.backupImageModel
    ? resolveModel(s.backupImageModel)
    : openrouter ? { provider: openrouter, model: BACKUP_IMAGE_MODEL } : null;
  if (!backup || backup.provider.kind !== 'openai') return null;
  return backup.provider.id === main.provider.id && backup.model === main.model ? null : backup;
}

/**
 * The third picture model, tried for adult pictures after the backup. Unset picks
 * EXTRA_IMAGE_MODEL on the OpenRouter key; 'off' means none.
 */
export function configuredExtraImageModel(): { provider: ProviderConfig; model: string } | null {
  const s = useSettings.getState();
  if (s.extraImageModel === 'off') return null;
  const openrouter = s.providers.find((p) => isOpenRouterHost(p.baseUrl));
  const extra = s.extraImageModel
    ? resolveModel(s.extraImageModel)
    : openrouter ? { provider: openrouter, model: EXTRA_IMAGE_MODEL } : null;
  return extra && extra.provider.kind === 'openai' ? extra : null;
}

/** True when a writing or utility model can actually be resolved (provider + id). */
export function hasConfiguredModel(world?: World | null): boolean {
  const s = useSettings.getState();
  return !!resolveModel(world?.utilityModel ?? s.utilityModel ?? world?.proseModel ?? s.proseModel);
}
