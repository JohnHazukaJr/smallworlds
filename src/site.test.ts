import { afterEach, describe, expect, it, vi } from 'vitest';
import { askSite, isNewer } from './site';

describe('asking the site', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const answer = (res: Partial<Response> | Error) => vi.stubGlobal('fetch', vi.fn(async () => {
    if (res instanceof Error) throw res;
    return res;
  }));

  it('knows a sign-in page from the site itself, and either from no connection', async () => {
    answer({ type: 'opaqueredirect' });
    expect(await askSite()).toBe('sign-in');
    answer({ type: 'basic', ok: true });
    expect(await askSite()).toBe('there');
    answer(new TypeError('Failed to fetch'));
    expect(await askSite()).toBe('away');
  });
});

describe('a newer version behind an open page', () => {
  const start = (name: string) => `<html><head><script type="module" crossorigin src="/assets/${name}"></script></head></html>`;

  it('is one whose start page begins with another script', () => {
    expect(isNewer(start('index-new.js'), '/assets/index-old.js')).toBe(true);
    expect(isNewer(start('index-old.js'), '/assets/index-old.js')).toBe(false);
  });

  it('is not made up from something that is no start page', () => {
    expect(isNewer('Bad gateway', '/assets/index-old.js')).toBe(false);
    expect(isNewer(start('index-new.js'), null)).toBe(false);
  });
});
