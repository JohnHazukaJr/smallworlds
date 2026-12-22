import '../test/storagePolyfill';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { settingsSnapshot, useSettings } from '../store/settings';
import { DEVICE_FORMAT, DEVICE_VERSION, importDevice, type DeviceExport } from './serialize';

// Only the settings are of interest here, and there is no database in these tests.
vi.mock('../db', async (real) => ({ ...await real<typeof import('../db')>(), importWorlds: async () => [] }));

const backupOf = (settings: DeviceExport['settings']): DeviceExport => (
  JSON.parse(JSON.stringify({ format: DEVICE_FORMAT, version: DEVICE_VERSION, exportedAt: 1, worlds: [], settings, vault: null }))
);
const fresh = settingsSnapshot();

describe('restoring a device backup', () => {
  afterEach(() => { useSettings.getState().hydrateFromBackup(fresh); });

  it('brings back every setting that was in it', async () => {
    const model = { providerId: 'p1', model: 'some/model' };
    useSettings.setState({
      providers: [{ id: 'p1', kind: 'openai', label: 'One', baseUrl: 'https://example.com/v1', apiKey: 'k' }],
      proseModel: model, utilityModel: model, imageModel: model, matureImageModel: model, backupImageModel: 'off', extraImageModel: model,
      matureDefault: !fresh.matureDefault, contextWindowTokens: 64_000, momentPictures: 2, videoModel: model, livingAvatars: false,
      messagesBeta: true, messagesFirst: false, playBeta: true, playOptions: { walks: false }
    });
    const saved = settingsSnapshot();
    // Every one differs from a new device's, so none can come back only by luck.
    for (const [key, value] of Object.entries(saved)) {
      if (key !== 'defaultVisibility') expect(value, key).not.toEqual(fresh[key as keyof typeof fresh]);
    }
    useSettings.getState().hydrateFromBackup(fresh);
    await importDevice(backupOf(saved));
    expect(settingsSnapshot()).toEqual(saved);
  });
});
