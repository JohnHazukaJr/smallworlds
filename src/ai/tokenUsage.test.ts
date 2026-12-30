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

  it('caps Kimi K3.1 on OpenRouter at $10/M output, and nothing else', () => {
    const kimi = (baseUrl: string, model: string) => buildOpenAIChatBody({ ...req(baseUrl), model });
    expect(kimi('https://openrouter.ai/api/v1', 'moonshotai/kimi-k3.1-pro').provider).toEqual({ max_price: { completion: 10 } });
    expect(kimi('https://openrouter.ai/api/v1', '~moonshotai/kimi-pro-latest').provider).toEqual({ max_price: { completion: 10 } });
    expect(kimi('https://openrouter.ai/api/v1', 'z-ai/glm-5.3').provider).toBeUndefined();
    expect(kimi('https://openrouter.ai/api/v1', 'anthropic/claude-opus-5.5').provider).toBeUndefined();
    expect(kimi('https://api.moonshot.ai/v1', 'kimi-k3.1-pro').provider).toBeUndefined();
  });
});

describe('prompt cache marks for Claude', () => {
  const scene = (model: string): StreamRequest => ({
    provider: { id: 'p', kind: 'openai', label: 'P', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k' },
    model,
    system: 'rules',
    messages: [
      { role: 'user', content: 'earlier move' },
      { role: 'assistant', content: 'earlier reply' },
      { role: 'user', content: 'the room now, and this turn' }
    ],
    maxTokens: 100
  });

  it('marks the system prompt and the end of the transcript, not the changing last message', () => {
    const messages = buildOpenAIChatBody(scene('anthropic/claude-haiku-5.5')).messages as Array<{ content: unknown }>;
    expect(messages[0].content).toEqual([{ type: 'text', text: 'rules', cache_control: { type: 'ephemeral' } }]);
    expect(messages[2].content).toEqual([{ type: 'text', text: 'earlier reply', cache_control: { type: 'ephemeral' } }]);
    expect(messages[3].content).toBe('the room now, and this turn');
    expect(messages[1].content).toBe('earlier move');
  });

  it('leaves other models\' messages as plain text', () => {
    const messages = buildOpenAIChatBody(scene('z-ai/glm-5.3')).messages as Array<{ content: unknown }>;
    expect(messages.every((m) => typeof m.content === 'string')).toBe(true);
  });
});

describe('Claude on Anthropic\'s own API', () => {
  it('turns thinking off the way each family allows', async () => {
    const { anthropicThinkingOff } = await import('./client');
    expect(anthropicThinkingOff('claude-haiku-5-5')).toEqual({ thinking: { type: 'disabled' } });
    expect(anthropicThinkingOff('claude-sonnet-5')).toEqual({ thinking: { type: 'disabled' } });
    expect(anthropicThinkingOff('claude-sonnet-5-5')).toEqual({ thinking: { type: 'between_tools' } });
    for (const always of ['claude-opus-5-5', 'claude-opus-5-6', 'claude-sonnet-5-6']) expect(anthropicThinkingOff(always)).toEqual({ output_config: { effort: 'low' } });
    expect(anthropicThinkingOff('claude-sonnet-5-20260401')).toEqual({ thinking: { type: 'disabled' } });
    expect(anthropicThinkingOff('claude-haiku-4-5')).toEqual({});
  });

  it('sends no temperature to models that reject it', async () => {
    const { omitsSamplingParams } = await import('./modelProfile');
    for (const m of ['claude-haiku-5-5', 'anthropic/claude-haiku-5.5', 'claude-sonnet-5-5', 'claude-sonnet-5']) expect(omitsSamplingParams(m), m).toBe(true);
    expect(omitsSamplingParams('claude-haiku-4-5')).toBe(false);
  });
});
