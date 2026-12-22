import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { isHostedProvider, presetFor, VENICE_ADULT_EDIT_MODEL } from '../ai/providers';
import { formatUserError, logAppError } from '../errors';
import type { AppSettings, ModelRef, PlayOptions, ProviderConfig } from '../types';

// Checked via localStorage directly to avoid a circular import with security/vault.ts.
const vaultEnabled = () => !!localStorage.getItem('small-worlds-vault');

/** After any provider change, re-encrypt keys into the vault (no-op when the vault is off). */
async function syncVault() {
  const { useVault } = await import('../security/vault');
  await useVault.getState().persistKeys();
}

async function syncVaultSafe(set: (partial: Partial<SettingsStore>) => void) {
  try {
    await syncVault();
    set({ vaultPersistError: '' });
  } catch (e) {
    logAppError(e, 'vault persist');
    set({ vaultPersistError: formatUserError(e) });
  }
}

interface SettingsStore extends AppSettings {
  /** Surfaced when encrypting keys into the vault fails after a provider change. */
  vaultPersistError: string;
  clearVaultPersistError: () => void;
  addProvider: (p: ProviderConfig) => void;
  updateProvider: (id: string, patch: Partial<ProviderConfig>) => void;
  removeProvider: (id: string) => void;
  setProseModel: (m: ModelRef | null) => void;
  setUtilityModel: (m: ModelRef | null) => void;
  setImageModel: (m: ModelRef | null) => void;
  setMatureImageModel: (m: ModelRef | null) => void;
  setMatureDefault: (v: boolean) => void;
  setDefaultVisibility: (v: AppSettings['defaultVisibility']) => void;
  setContextWindowTokens: (n: number | null) => void;
  setMomentPictures: (n: number) => void;
  setBackupImageModel: (m: ModelRef | 'off' | null) => void;
  setExtraImageModel: (m: ModelRef | 'off' | null) => void;
  setVideoModel: (m: ModelRef | null) => void;
  setLivingAvatars: (on: boolean) => void;
  setMessagesBeta: (on: boolean) => void;
  setMessagesFirst: (on: boolean) => void;
  setPlayBeta: (on: boolean) => void;
  setPlayOptions: (patch: PlayOptions) => void;
  /** Replace settings from a device restore (does not touch vault ciphertext). */
  hydrateFromBackup: (s: AppSettings) => void;
}

export const useSettings = create<SettingsStore>()(
  persist(
    (set) => ({
      providers: [],
      proseModel: null,
      utilityModel: null,
      imageModel: null,
      matureImageModel: null,
      backupImageModel: null,
      extraImageModel: null,
      matureDefault: true,
      defaultVisibility: 'private',
      contextWindowTokens: null,
      momentPictures: 0,
      videoModel: null,
      livingAvatars: true,
      messagesBeta: false,
      messagesFirst: true,
      playBeta: false,
      playOptions: {},
      vaultPersistError: '',
      clearVaultPersistError: () => set({ vaultPersistError: '' }),
      addProvider: (p) => {
        const suggested = presetFor(p)?.suggestedModels.find((m) => m.trim()) ?? '';
        const ref: ModelRef | null = suggested ? { providerId: p.id, model: suggested } : null;
        const helper = presetFor(p)?.suggestedUtilityModels?.find((m) => m.trim());
        const helperRef: ModelRef | null = helper ? { providerId: p.id, model: helper } : ref;
        const newIsHosted = isHostedProvider(p);
        set((s) => {
          const byId = new Map(s.providers.map((x) => [x.id, x]));
          // A BYOK provider claims a slot that is empty or still pointing at
          // hosted. It never steals a slot from another BYOK pick, and hosted
          // never steals a slot from BYOK.
          const claim = (slot: ModelRef | null, pick: ModelRef | null = ref): ModelRef | null => {
            if (!pick || !slot) return slot ?? pick;
            const current = byId.get(slot.providerId);
            if (!newIsHosted && current && isHostedProvider(current)) return pick;
            return slot;
          };
          const adult = presetFor(p)?.id === 'venice'
            ? { providerId: p.id, model: VENICE_ADULT_EDIT_MODEL }
            : null;
          return {
            providers: [...s.providers, p],
            proseModel: claim(s.proseModel),
            utilityModel: claim(s.utilityModel, helperRef),
            matureImageModel: s.matureImageModel ?? adult
          };
        });
        void syncVaultSafe(set);
      },
      updateProvider: (id, patch) => {
        set((s) => ({ providers: s.providers.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
        void syncVaultSafe(set);
      },
      removeProvider: (id) => {
        set((s) => ({
          providers: s.providers.filter((p) => p.id !== id),
          proseModel: s.proseModel?.providerId === id ? null : s.proseModel,
          utilityModel: s.utilityModel?.providerId === id ? null : s.utilityModel,
          imageModel: s.imageModel?.providerId === id ? null : s.imageModel,
          matureImageModel: s.matureImageModel?.providerId === id ? null : s.matureImageModel,
          backupImageModel: s.backupImageModel !== 'off' && s.backupImageModel?.providerId === id ? null : s.backupImageModel,
          extraImageModel: s.extraImageModel !== 'off' && s.extraImageModel?.providerId === id ? null : s.extraImageModel,
          videoModel: s.videoModel?.providerId === id ? null : s.videoModel
        }));
        void syncVaultSafe(set);
      },
      setProseModel: (proseModel) => set({ proseModel }),
      setUtilityModel: (utilityModel) => set({ utilityModel }),
      setImageModel: (imageModel) => set({ imageModel }),
      setMatureImageModel: (matureImageModel) => set({ matureImageModel }),
      setBackupImageModel: (backupImageModel) => set({ backupImageModel }),
      setExtraImageModel: (extraImageModel) => set({ extraImageModel }),
      setMatureDefault: (matureDefault) => set({ matureDefault }),
      setDefaultVisibility: (defaultVisibility) => set({ defaultVisibility }),
      setContextWindowTokens: (n) => set({
        contextWindowTokens: n != null && n >= 2048 && n <= 2_000_000 ? Math.round(n) : null
      }),
      setMomentPictures: (n) => set({ momentPictures: n > 0 ? Math.min(3, Math.round(n)) : 0 }),
      setVideoModel: (videoModel) => set({ videoModel }),
      setLivingAvatars: (livingAvatars) => set({ livingAvatars }),
      setMessagesBeta: (messagesBeta) => set({ messagesBeta }),
      setMessagesFirst: (messagesFirst) => set({ messagesFirst }),
      setPlayBeta: (playBeta) => set({ playBeta }),
      setPlayOptions: (patch) => set((s) => ({ playOptions: { ...s.playOptions, ...patch } })),
      hydrateFromBackup: (s) => set({
        providers: s.providers,
        proseModel: s.proseModel,
        utilityModel: s.utilityModel,
        imageModel: s.imageModel ?? null,
        matureImageModel: s.matureImageModel ?? null,
        backupImageModel: s.backupImageModel ?? null,
        extraImageModel: s.extraImageModel ?? null,
        matureDefault: s.matureDefault,
        defaultVisibility: s.defaultVisibility,
        contextWindowTokens: s.contextWindowTokens ?? null,
        momentPictures: s.momentPictures ?? 0,
        videoModel: s.videoModel ?? null,
        livingAvatars: s.livingAvatars ?? true,
        messagesBeta: s.messagesBeta ?? false,
        messagesFirst: s.messagesFirst ?? true,
        playBeta: s.playBeta ?? false,
        playOptions: s.playOptions ?? {}
      })
    }),
    {
      name: 'small-worlds-settings',
      // When the vault is enabled, API keys never touch disk in plaintext —
      // only the encrypted copy in the vault does.
      partialize: (s) => ({
        providers: vaultEnabled() ? s.providers.map((p) => ({ ...p, apiKey: '' })) : s.providers,
        proseModel: s.proseModel,
        utilityModel: s.utilityModel,
        imageModel: s.imageModel,
        matureImageModel: s.matureImageModel ?? null,
        backupImageModel: s.backupImageModel ?? null,
        extraImageModel: s.extraImageModel ?? null,
        matureDefault: s.matureDefault,
        defaultVisibility: s.defaultVisibility,
        contextWindowTokens: s.contextWindowTokens ?? null,
        momentPictures: s.momentPictures ?? 0,
        videoModel: s.videoModel ?? null,
        livingAvatars: s.livingAvatars ?? true,
        messagesBeta: s.messagesBeta ?? false,
        messagesFirst: s.messagesFirst ?? true,
        playBeta: s.playBeta ?? false,
        playOptions: s.playOptions ?? {}
        // vaultPersistError is session-only — not persisted
      })
    }
  )
);

/** Resolve a ModelRef to its provider config, or null if unset/missing. */
export function resolveModel(ref: ModelRef | null): { provider: ProviderConfig; model: string } | null {
  if (!ref) return null;
  const provider = useSettings.getState().providers.find((p) => p.id === ref.providerId);
  if (!provider) return null;
  return { provider, model: ref.model };
}

/** Snapshot of settings suitable for device backup (keys included when unlocked / no vault). */
export function settingsSnapshot(): AppSettings {
  const s = useSettings.getState();
  return {
    providers: s.providers.map((p) => ({ ...p })),
    proseModel: s.proseModel,
    utilityModel: s.utilityModel,
    imageModel: s.imageModel ?? null,
    matureImageModel: s.matureImageModel ?? null,
    backupImageModel: s.backupImageModel ?? null,
    extraImageModel: s.extraImageModel ?? null,
    matureDefault: s.matureDefault,
    defaultVisibility: s.defaultVisibility,
    contextWindowTokens: s.contextWindowTokens ?? null,
    videoModel: s.videoModel ?? null,
    livingAvatars: s.livingAvatars ?? true,
    messagesBeta: s.messagesBeta ?? false,
    messagesFirst: s.messagesFirst ?? true,
    playBeta: s.playBeta ?? false,
    playOptions: s.playOptions ?? {}
  };
}
