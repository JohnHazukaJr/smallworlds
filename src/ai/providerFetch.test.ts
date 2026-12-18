import { afterEach, describe, expect, it, vi } from 'vitest';
import { exactProxyHost, isZaiHost } from './proxyHosts';
import { hostedFunctionRoot, hostedOp, isHostedFunctionUrl, isProviderTimeout, isZaiProvider, providerFetch } from './providerFetch';

describe('providerFetch timeout', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('names a provider that never answers, so callers can tell it from a refusal', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    const pending = providerFetch('https://example.com/v1/images', { method: 'POST' }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(150_000);
    const err = await pending;
    expect(isProviderTimeout(err)).toBe(true);
  });

  it('leaves a cancel by the person as an AbortError', async () => {
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    const stop = new AbortController();
    const pending = providerFetch('https://example.com/v1/images', { method: 'POST', signal: stop.signal }).catch((e: unknown) => e);
    stop.abort();
    const err = await pending as Error;
    expect(isProviderTimeout(err)).toBe(false);
    expect(err.name).toBe('AbortError');
  });
});

describe('hosted function urls', () => {
  const root = 'https://example.supabase.co/functions/v1/hosted-ai';

  it('detects the hosted function and strips the OpenAI suffix', () => {
    const chat = `${root}/chat/completions`;
    const image = `${root}/images/generations`;
    expect(isHostedFunctionUrl(chat)).toBe(true);
    expect(isHostedFunctionUrl('https://api.openai.com/v1/chat/completions')).toBe(false);
    expect(hostedFunctionRoot(chat)).toBe(root);
    expect(hostedFunctionRoot(image)).toBe(root);
    expect(hostedOp(image)).toBe('image');
    expect(hostedOp(chat)).toBe('chat');
  });
});

describe('proxy hosts', () => {
  it('allows only the exact relay hosts', () => {
    expect(exactProxyHost('https://api.z.ai/api/paas/v4/chat/completions')).toBe(true);
    expect(exactProxyHost('https://open.bigmodel.cn/api/paas/v4/chat/completions')).toBe(true);
    expect(exactProxyHost('https://api.venice.ai/api/v1/image/edit')).toBe(true);
    expect(isZaiHost('https://api.z.ai/api/paas/v4/chat/completions')).toBe(true);
    expect(isZaiHost('https://api.venice.ai/api/v1/image/edit')).toBe(false);
    expect(isZaiProvider({
      id: 'v', kind: 'openai', label: 'Venice',
      baseUrl: 'https://api.venice.ai/api/v1', apiKey: 'k'
    })).toBe(false);
    expect(exactProxyHost('https://evil.api.z.ai/v1/chat')).toBe(false);
    expect(exactProxyHost('https://api.z.ai.evil.com/v1/chat')).toBe(false);
    expect(exactProxyHost('https://example.com/?q=api.z.ai')).toBe(false);
  });
});
