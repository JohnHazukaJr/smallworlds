import { describe, expect, it } from 'vitest';
import { buildOpenAIChatBody, openAIUsage, type StreamRequest } from './client';

const req = (baseUrl: string): StreamRequest => ({
  provider: { id: 'p', kind: 'openai', label: 'P', baseUrl, apiKey: 'k' },
  model: 'z-ai/glm-5.3',
  system: 's',
  messages: [{ role: 'user', content: 'u' }],
  maxTokens: 100
});

describe('token usage', () => {
  it('reads cache hits the way OpenRouter, OpenAI, and DeepSeek report them', () => {
    expect(openAIUsage({ prompt_tokens: 1000, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 800 } }))
      .toEqual({ input: 1000, output: 50, cachedInput: 800 });
    expect(openAIUsage({ prompt_tokens: 1000, completion_tokens: 50, prompt_cache_hit_tokens: 600 }))
      .toEqual({ input: 1000, output: 50, cachedInput: 600 });
    expect(openAIUsage({ prompt_tokens: 10 })).toEqual({ input: 10, output: 0, cachedInput: 0 });
    expect(openAIUsage(null)).toBeUndefined();
  });

  it('asks for usage only where the field is known to be accepted', () => {
    expect(buildOpenAIChatBody(req('https://openrouter.ai/api/v1')).usage).toEqual({ include: true });
    expect(buildOpenAIChatBody(req('https://api.openai.com/v1')).stream_options).toEqual({ include_usage: true });
    const other = buildOpenAIChatBody(req('https://api.z.ai/api/paas/v4'));
    expect(other.usage).toBeUndefined();
    expect(other.stream_options).toBeUndefined();
  });
});
