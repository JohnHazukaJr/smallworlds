import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildOpenAIChatBody, forgetMandatoryReasoning, streamChat, type StreamRequest } from './client';
import { classifyError } from '../errors';

const request = (over: Partial<StreamRequest> = {}): StreamRequest => ({
  provider: { id: 'or', kind: 'openai', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k' },
  model: 'moonshotai/kimi-k3.1-pro', system: 's', messages: [{ role: 'user', content: 'u' }], maxTokens: 600, job: 'prose', ...over
});
const answer = (text: string) => new Response(
  `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`,
  { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
);
const refusal = () => new Response(
  JSON.stringify({ error: { message: 'Reasoning is mandatory for this endpoint and cannot be disabled.' } }),
  { status: 400, headers: { 'Content-Type': 'application/json' } }
);

afterEach(() => {
  vi.unstubAllGlobals();
  forgetMandatoryReasoning();
});

describe('a model that thinks aloud when told not to think', () => {
  it('thinks as little as it can, with room for it, everywhere but in the story', () => {
    const asked = (over: Partial<StreamRequest>) => {
      const { reasoning, max_tokens } = buildOpenAIChatBody(request(over));
      return { reasoning, max_tokens };
    };
    const quiet = { reasoning: { effort: 'minimal' }, max_tokens: 1600 };
    expect(asked({ aside: true })).toEqual(quiet);
    expect(asked({ job: 'utility' })).toEqual(quiet);
    expect(asked({ job: 'wrap' })).toEqual(quiet);
    expect(asked({ job: 'wrap', model: '~moonshotai/kimi-pro-latest' })).toEqual(quiet);
    expect(asked({})).toEqual({ reasoning: { enabled: false }, max_tokens: 600 });
    // Another model's texts are asked for as before.
    expect(asked({ aside: true, model: 'deepseek/deepseek-v4.1-flash' })).toEqual({ reasoning: { enabled: false }, max_tokens: 600 });
  });

  it('never shows its markers, or the draft in front of them', async () => {
    const reads = async (text: string) => {
      vi.stubGlobal('fetch', vi.fn(async () => answer(text)));
      return (await streamChat(request({ aside: true }))).text;
    };
    expect(await reads('User asks where. Say pike lake.<|close|>think<|sep|>pike lake. bring a coat')).toBe('pike lake. bring a coat');
    expect(await reads('on my way<|close|>response<|sep|>')).toBe('on my way');
    expect(await reads('a <3 b |> c')).toBe('a <3 b |> c');
  });
});

describe('a model that must think', () => {
  it('Sonnet 5.6 is asked to think as little as it can from the first request, with room for it', () => {
    const { reasoning, max_tokens } = buildOpenAIChatBody(request({ model: 'anthropic/claude-sonnet-5.6' }));
    expect({ reasoning, max_tokens }).toEqual({ reasoning: { effort: 'minimal' }, max_tokens: 1600 });
    expect(buildOpenAIChatBody(request({ model: 'anthropic/claude-haiku-5.5' })).reasoning).toEqual({ enabled: false });
  });

  it('is asked again by every request it refused, however many were under way', async () => {
    const sent: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const { reasoning } = JSON.parse(String(init.body)) as { reasoning: { enabled?: boolean } };
      sent.push(reasoning);
      return reasoning.enabled === false ? refusal() : answer('ok');
    }));
    const both = await Promise.all([1, 2].map(() => streamChat(request({ model: 'some/thinker' }))));
    expect(both.map((r) => r.text)).toEqual(['ok', 'ok']);
    expect(sent).toEqual([{ enabled: false }, { enabled: false }, { effort: 'minimal' }, { effort: 'minimal' }]);
    // From then on it is known.
    await streamChat(request({ model: 'some/thinker' }));
    expect(sent[4]).toEqual({ effort: 'minimal' });
  });
});

describe('a model that will not write something', () => {
  it('is not asked the same again, and the player is told so', async () => {
    const declined = () => new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content: '' }, finish_reason: 'content_filter' }] })}\n\ndata: [DONE]\n\n`,
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );
    const asked = vi.fn(async () => declined());
    vi.stubGlobal('fetch', asked);
    const e = await streamChat(request()).catch((x: unknown) => x);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(classifyError(e).userMessage).toMatch(/declined to write this/);
  });
});
