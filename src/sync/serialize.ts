/**
 * Canonical device bundle: every world graph + app settings + optional vault ciphertext.
 * Used for encrypted file backup and as the shape mirrored into cloud sync.
 */

import {
  db,
  exportWorld,
  importWorlds,
  unsealStoryTables,
  type BackupExport,
  type EncryptedExport,
  type WorldExport
} from '../db';
import { decryptString, deriveKey, encryptString, randomSalt } from '../security/crypto';
import { getStoryKey, setStorySealSuspended } from '../security/storyKey';
import { SEALED_IMPORT_MESSAGE, isSealedRecord } from '../security/storySeal';
import type { VaultData } from '../security/vault';
import { useVault } from '../security/vault';
import { settingsSnapshot, useSettings } from '../store/settings';
import type { AppSettings } from '../types';

export const DEVICE_FORMAT = 'small-worlds-device' as const;
export const DEVICE_VERSION = 1 as const;

export interface DeviceExport {
  format: typeof DEVICE_FORMAT;
  version: typeof DEVICE_VERSION;
  exportedAt: number;
  worlds: WorldExport[];
  settings: AppSettings;
  /** On-disk vault blob; when present, settings.providers.apiKey should be blank. */
  vault: VaultData | null;
}

export function isDeviceExport(data: unknown): data is DeviceExport {
  return !!data && typeof data === 'object' && (data as DeviceExport).format === DEVICE_FORMAT;
}

export function isBackupExport(data: unknown): data is BackupExport {
  return !!data && typeof data === 'object' && (data as BackupExport).format === 'small-worlds-backup';
}

/** True when the bundle carries provider secrets (plaintext keys or a vault). */
export function deviceHasSecrets(data: DeviceExport): boolean {
  if (data.vault) return true;
  return data.settings.providers.some((p) => !!p.apiKey?.trim());
}

export async function exportDevice(): Promise<DeviceExport> {
  // Flush vault ciphertext before snapshot so the backup is current.
  const vault = useVault.getState();
  if (vault.enabled && !vault.locked) {
    await vault.persistKeys();
  }
  const worlds = await db.worlds.toArray();
  const graphs = await Promise.all(worlds.map((w) => exportWorld(w.id)));
  const settings = settingsSnapshot();
  const vaultBlob = vault.exportVaultBlob();
  // When vault is on, never embed plaintext keys in the clear portion.
  const safeSettings: AppSettings = vaultBlob
    ? {
        ...settings,
        providers: settings.providers.map((p) => ({ ...p, apiKey: '' }))
      }
    : settings;
  return {
    format: DEVICE_FORMAT,
    version: DEVICE_VERSION,
    exportedAt: Date.now(),
    worlds: graphs,
    settings: safeSettings,
    vault: vaultBlob
  };
}

/** True when two vault blobs wrap the same story key (a backup of this same vault). */
export function sameStoryKey(a: VaultData | null, b: VaultData): boolean {
  return !!a?.story && a.salt === b.salt && JSON.stringify(a.story) === JSON.stringify(b.story);
}

export const UNLOCK_BEFORE_RESTORE = 'Unlock the app first, then restore the backup.';

export async function importDevice(data: DeviceExport): Promise<string[]> {
  if (!isDeviceExport(data)) throw new Error('Not a Small Worlds device backup.');
  if (data.version !== DEVICE_VERSION) {
    throw new Error(`Unsupported device backup version (${data.version}).`);
  }
  const vault = useVault.getState();
  // While locked, this device's sealed rows cannot be opened, so swapping or dropping the
  // vault would strand them.
  if (vault.enabled && vault.locked && !vault.corrupt) throw new Error(UNLOCK_BEFORE_RESTORE);

  const sealed = data.worlds.some((w) => isSealedRecord(w.world));
  if (sealed && !data.vault && !getStoryKey()) throw new Error(SEALED_IMPORT_MESSAGE);

  const ids: string[] = [];
  if (data.vault) {
    // The backup's vault replaces this one. Rows sealed with this device's key would be
    // unreadable under it, so open them first (not needed when both wrap the same key).
    if (vault.enabled && !vault.corrupt && !sameStoryKey(vault.exportVaultBlob(), data.vault)) {
      await unsealStoryTables();
    }
    // The file's rows land byte-for-byte, sealed with the backup's key.
    setStorySealSuspended(true);
    try {
      ids.push(...await importWorlds(data.worlds));
    } finally {
      setStorySealSuspended(false);
    }
  } else {
    ids.push(...await importWorlds(data.worlds));
  }

  // Settings: restore provider shells + model picks. Keys come from vault or plaintext.
  useSettings.getState().hydrateFromBackup({
    providers: data.settings.providers.map((p) => ({ ...p })),
    proseModel: data.settings.proseModel,
    utilityModel: data.settings.utilityModel,
    imageModel: data.settings.imageModel ?? null,
    matureImageModel: data.settings.matureImageModel ?? null,
    matureDefault: data.settings.matureDefault,
    defaultVisibility: data.settings.defaultVisibility,
    contextWindowTokens: data.settings.contextWindowTokens ?? null
  });

  if (data.vault) {
    // Leaves the app locked; unlocking with the backup's passphrase seals any plaintext rows.
    useVault.getState().importVaultBlob(data.vault);
  } else if (vault.enabled) {
    // A backup without a vault: turn this one off the proper way, which opens every sealed
    // row (the ones just imported included) before the key is dropped.
    await useVault.getState().disable();
  }
  return ids;
}

export async function encryptDeviceExport(data: DeviceExport, passphrase: string): Promise<EncryptedExport> {
  const salt = randomSalt();
  const key = await deriveKey(passphrase, salt);
  const { iv, ct } = await encryptString(key, JSON.stringify(data));
  return { format: 'small-worlds-encrypted', version: 1, salt, iv, ct };
}

export async function decryptDeviceExport(
  payload: EncryptedExport,
  passphrase: string
): Promise<DeviceExport | WorldExport | BackupExport> {
  const key = await deriveKey(passphrase, payload.salt);
  try {
    return JSON.parse(await decryptString(key, { iv: payload.iv, ct: payload.ct }));
  } catch {
    throw new Error('Wrong passphrase (or the file is corrupted).');
  }
}
