import type { ProviderConfig } from '../types';
import {
  modelProfile,
  thinkingOnForJob,
  type ChatJob
} from './modelProfile';
import { isHostedProvider } from './providers';
import { isZaiProvider, providerFetch } from './providerFetch';

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export type { ChatJob };

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface StreamRequest {
  provider: ProviderConfig;
  model: string;
  system: string;
  messages: ChatMessage[];
  maxTokens: number;
  temperature?: number;
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
  /** Any bytes from the provider, including reasoning and tool arguments. Lets callers time out on silence, not length. */
  onActivity?: () => void;
  job?: ChatJob;
  thinking?: boolean;
  /** Prose that is not the story itself, such as a text message. */
  aside?: boolean;
  jsonMode?: boolean;
  tools?: ToolSpec[];
  toolChoice?: 'auto' | { name: string };
  /**
   * Prose only. Silence between tokens before a read stalls, in milliseconds.
   * Omit for the default. 0 turns the idle limit off.
   */
  idleMs?: number;
  /**
   * Prose only. Silence allowed before the first byte.
   * Omit for the default. When idleMs is set and this is not, tests use idleMs for both windows.
   */
  firstTokenMs?: number;
}

/** Full streamed text plus whether the provider stopped for length. */
export interface StreamResult {
  text: string;
  truncated: boolean;
  finishReason?: string;
  toolCalls?: Array<{ name: string; arguments: string }>;
  sawReasoning?: boolean;
  /** The read went silent. Text already on the page is kept; this was not a length stop. */
  stalled?: boolean;
  /** Token counts, when the provider reported them. */
  usage?: TokenUsage;
}

/** What one request cost in tokens. `cachedInput` is the part of `input` served from the provider's prompt cache. */
export interface TokenUsage {
  input: number;
  output: number;
  cachedInput: number;
}

export interface UsageEvent extends TokenUsage {
  job: ChatJob;
  model: string;
  providerId: string;
}

const usageListeners = new Set<(e: UsageEvent) => void>();

/** Hear the token count of every finished request: for a cost meter, diagnostics, or the eval. */
export function onTokenUsage(listener: (e: UsageEvent) => void): () => void {
  usageListeners.add(listener);
  return () => { usageListeners.delete(listener); };
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/** OpenAI-style usage. OpenAI and OpenRouter report cache hits in prompt_tokens_details; DeepSeek's own API as prompt_cache_hit_tokens. */
export function openAIUsage(u: unknown): TokenUsage | undefined {
  if (!u || typeof u !== 'object') return undefined;
  const r = u as Record<string, unknown>;
  const details = (r.prompt_tokens_details ?? {}) as Record<string, unknown>;
  return {
    input: num(r.prompt_tokens),
    output: num(r.completion_tokens),
    cachedInput: num(details.cached_tokens) || num(r.prompt_cache_hit_tokens)
  };
}

export interface AIErrorProviderTag {
  label?: string;
  hosted?: boolean;
}

export class AIError extends Error {
  /** Provider that produced this failure, when known. */
  providerLabel?: string;
  /** True when the failure came from Small Worlds hosted, not a BYOK provider. */
  hostedProvider?: boolean;
  /** Start of what the model actually sent, for a reply that could not be parsed. Logged in dev only. */
  raw?: string;
  /** The provider's own error code and details, joined. Read by code, never shown. */
  code?: string;
  /** The message is already written for the player: show it as it is. */
  userFacing?: boolean;

  constructor(message: string, public status?: number, provider?: AIErrorProviderTag) {
    super(message);
    this.name = 'AIError';
    if (provider) {
      this.providerLabel = provider.label;
      this.hostedProvider = provider.hosted;
    }
  }
}

/** Tag a provider failure so error copy can tell hosted from BYOK. */
export function providerTagFor(provider: ProviderConfig): AIErrorProviderTag {
  return { label: provider.label, hosted: isHostedProvider(provider) };
}

export function isContextOverflowError(e: unknown): boolean {
  if (e instanceof AIError && e.status === 413) return true;
  // Empty replies sometimes mention length; they are not a context-window error.
  if (isEmptyModelResponse(e)) return false;
  const msg = (e instanceof Error ? e.message : String(e)).toLowerCase();
  if (msg.includes('413')) return true;
  if (msg.includes('context_length_exceeded')) return true;
  if (msg.includes('context length')) return true;
  if (msg.includes('maximum context')) return true;
  if (msg.includes('prompt is too long')) return true;
  if (msg.includes('too many tokens')) return true;
  if (msg.includes('token limit')) return true;
  if (msg.includes('max prompt')) return true;
  if (
    msg.includes('input tokens') &&
    (msg.includes('exceed') || msg.includes('limit') || msg.includes('over') ||
      msg.includes('too many') || msg.includes('too long') || msg.includes('maximum'))
  ) {
    return true;
  }
  if (msg.includes('too long') && (msg.includes('context') || msg.includes('prompt'))) {
    return true;
  }
  if (msg.includes('too much context')) return true;
  if (msg.includes('context window')) return true;
  if (msg.includes('context size')) return true;
  return false;
}

export function isEmptyModelResponse(e: unknown): boolean {
  const msg = (e instanceof Error ? e.message : String(e)).toLowerCase();
  return msg.includes('empty response') || msg.includes('empty reply');
}

export function isPromptPackRetryError(e: unknown): boolean {
  return isContextOverflowError(e);
}

function throwEmptyResponse(finishReason: string): never {
  const reason = finishReason ? ` (stop: ${finishReason})` : '';
  throw new AIError(
    `The model returned an empty reply${reason}. Try again or pick a different model in Settings.`
  );
}

export function modelOmitsSamplingParams(model: string): boolean {
  return modelProfile(model).omitsSampling;
}

function withTemperature<T extends Record<string, unknown>>(
  body: T,
  model: string,
  temperature: number | undefined
): T {
  if (modelOmitsSamplingParams(model)) return body;
  return { ...body, temperature: temperature ?? 0.9 };
}

const PROMPT_CACHE_CONTROL = { type: 'ephemeral' as const };
const PROMPT_CACHE_BETA = 'prompt-caching-2024-07-31';

function isOpenRouter(provider: ProviderConfig): boolean {
  return provider.baseUrl.includes('openrouter.ai');
}

/**
 * Models OpenRouter will not run with reasoning off ("Reasoning is mandatory for this
 * endpoint"). They get the lowest effort instead, which in testing meant no reasoning
 * tokens at all. Seeded with families known to refuse; others are learned on first refusal.
 */
const mandatoryReasoning = new Set<string>();
const MANDATORY_REASONING = /(?:^|\/)~?(?:glm-5|gemini-|claude-sonnet-(?:5\.[6-9]|latest))/i;

/**
 * Told not to think, Kimi K3.1 does it in the answer: asked how someone texts, it sent notes to itself
 * 5 times in 8, and a text now and then held its own draft. At the lowest effort it keeps that to
 * itself, for a few seconds more. Story replies hardly ever do it, and stay as they are.
 */
const THINKS_ALOUD = /(?:^|\/)~?(?:kimi-k3\.1|kimi-pro-latest)/i;
/**
 * Room for what is thought at the lowest effort. It grows with the task: planning a world, Kimi thought
 * for three quarters of the limit one time in three, and its answer was cut off.
 */
const quietThoughts = (maxTokens: number) => Math.max(1000, Math.round(maxTokens * 0.8));

export function openRouterReasoningOff(model: string, story = false): Record<string, unknown> {
  return mandatoryReasoning.has(model) || MANDATORY_REASONING.test(model) || (!story && THINKS_ALOUD.test(model))
    ? { effort: 'minimal' }
    : { enabled: false };
}

/** Kimi's own markers around its thinking, where a host lets them through. The answer is what follows it. */
function withoutMarkers(text: string): string {
  if (!text.includes('<|')) return text;
  const answer = text.split(/<\|close\|>\s*think\w*\s*<\|sep\|>/i).pop()!;
  return answer.replace(/<\|(?:open|close)\|>\s*\w*\s*<\|sep\|>|<\|\w+\|>/g, '');
}

/** For tests. */
export function forgetMandatoryReasoning(): void {
  mandatoryReasoning.clear();
}

/**
 * OpenRouter price ceilings ($ per million tokens) for models whose list price is within
 * budget but whose pricier hosts are not: Kimi K3.1 Pro lists at $8.10 output, yet some
 * endpoints charge $11.50–$23. With a ceiling OpenRouter routes only to hosts under it.
 */
const OPENROUTER_PRICE_CAPS: Array<{ match: RegExp; maxPrice: { completion: number } }> = [
  { match: /(?:^|\/)~?(?:kimi-k3\.1|kimi-pro-latest)/i, maxPrice: { completion: 10 } }
];

export function openRouterMaxPrice(model: string): { completion: number } | null {
  return OPENROUTER_PRICE_CAPS.find((c) => c.match.test(model))?.maxPrice ?? null;
}

function isClaudeModel(model: string): boolean {
  const m = model.toLowerCase();
  return m.includes('claude') || m.includes('anthropic/');
}

export function supportsAnthropicPromptCache(provider: ProviderConfig, model: string): boolean {
  if (provider.kind === 'anthropic') return true;
  return provider.kind === 'openai' && isOpenRouter(provider) && isClaudeModel(model);
}

function cachedSystemBlock(text: string) {
  return { type: 'text' as const, text, cache_control: PROMPT_CACHE_CONTROL };
}

/**
 * Thinking off on Anthropic's own API, for Claude models that think unless told not to.
 * Unasked thinking slows every call and spends the reply's token budget, which can leave a
 * short reply empty. Each family turns it off differently:
 * - Sonnet 5.5 rejects `disabled`; `between_tools` is its off switch.
 * - Sonnet from 5.6, Opus from 5.5 and Fable cannot turn it off; low effort keeps it short.
 * - Haiku 5.x, Sonnet 5, and Opus 5 accept `disabled` at their default effort.
 * Older models think only when asked, and get nothing. Exported for tests.
 */
export function anthropicThinkingOff(model: string): Record<string, unknown> {
  const m = model.toLowerCase();
  if (/sonnet[-_.]?5[-_.]5/.test(m)) return { thinking: { type: 'between_tools' } };
  if (/(?:sonnet|opus)[-_.]?5[-_.](?:[5-9]|\d\d)(?!\d)|fable|mythos/.test(m)) return { output_config: { effort: 'low' } };
  if (/haiku[-_.]?5|sonnet[-_.]?5|opus[-_.]?5/.test(m)) return { thinking: { type: 'disabled' } };
  return {};
}

/**
 * Claude caches only up to the last marked block. The scene prompt keeps the transcript a stable
 * prefix and puts what changes (the live room and this turn's cue) in the last message, so a
 * second marker on the message before it lets the whole transcript be read from cache. Other
 * providers cache prefixes on their own and get the messages unchanged. Exported for tests.
 */
export function withTranscriptCacheMark(messages: ChatMessage[]): Array<ChatMessage | { role: ChatMessage['role']; content: Array<ReturnType<typeof cachedSystemBlock>> }> {
  if (messages.length < 2) return messages;
  const at = messages.length - 2;
  return messages.map((m, i) => (i === at && m.content.trim() ? { role: m.role, content: [cachedSystemBlock(m.content)] } : m));
}

function isLengthStop(reason: string | undefined | null): boolean {
  if (!reason) return false;
  const r = reason.toUpperCase().replace(/[\s-]+/g, '_');
  return r === 'LENGTH'
    || r === 'MAX_TOKENS'
    || r === 'MAX_TOKEN'
    || r === 'MAXTOKENS'
    || r === 'MAX_OUTPUT_TOKENS'
    || r === 'MAX_LENGTH'
    || r === 'MODEL_LENGTH';
}

/**
 * Pull complete SSE `data:` payloads out of a read buffer.
 * When `flush` is set, the last line is included even if the provider
 * closed the socket without a trailing newline — that chunk is the end of the reply.
 */
export function drainSSEBuffer(buffer: string, flush: boolean): { events: string[]; rest: string } {
  const lines = buffer.replace(/\r/g, '').split('\n');
  const complete = flush ? lines : lines.slice(0, -1);
  const rest = flush ? '' : (lines[lines.length - 1] ?? '');
  const events: string[] = [];
  for (const line of complete) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const data = trimmed.slice(5).trim();
    if (data && data !== '[DONE]') events.push(data);
  }
  return { events, rest };
}

function isRetryableStatus(status: number | undefined): boolean {
  return status === 429 || status === 502 || status === 503;
}

/** Silence allowed before the first byte of a prose stream. */
export const PROSE_FIRST_TOKEN_MS = 90_000;

/** Silence allowed between tokens once a prose stream has started. */
export const PROSE_IDLE_MS = 45_000;

/** A prose stream sent nothing for the idle window. Not a user Stop. */
export class StreamStallError extends Error {
  readonly name = 'StreamStallError';
  constructor() {
    super('The model went quiet.');
  }
}

export function isStreamStall(e: unknown): boolean {
  return e instanceof StreamStallError || (e as Error)?.name === 'StreamStallError';
}

/** Timeout, stall, or HTTP 504. These already waited; do not send them again. */
export function isTimeoutFailure(e: unknown): boolean {
  if (isStreamStall(e)) return true;
  const status = e instanceof AIError ? e.status : undefined;
  if (status === 504) return true;
  const msg = (e instanceof Error ? e.message : String(e)).toLowerCase();
  return msg.includes('timed out') || msg.includes('timeout');
}

function proseJob(req: Pick<StreamRequest, 'job' | 'idleMs'>): boolean {
  return (req.job ?? 'prose') === 'prose' && req.idleMs !== 0;
}

/** How long to wait for the first byte. Utility, wrap, and tests wait without a limit. */
export function proseFirstTokenMs(
  req: Pick<StreamRequest, 'job' | 'idleMs' | 'firstTokenMs'>
): number | undefined {
  if (!proseJob(req)) return undefined;
  if (req.firstTokenMs === 0) return undefined;
  if (req.firstTokenMs != null) return req.firstTokenMs;
  if (req.idleMs != null) return req.idleMs;
  return PROSE_FIRST_TOKEN_MS;
}

/** Idle limit between tokens, or none for utility, wrap, and tests. */
export function proseIdleMs(req: Pick<StreamRequest, 'job' | 'idleMs'>): number | undefined {
  if (!proseJob(req)) return undefined;
  return req.idleMs ?? PROSE_IDLE_MS;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function retryDelayMs(res: Response | null): number {
  const raw = res?.headers?.get('Retry-After');
  if (raw) {
    const sec = Number(raw);
    if (Number.isFinite(sec) && sec >= 0) return Math.min(Math.max(sec * 1000, 200), 10_000);
  }
  return 800;
}

export function resolveThinking(req: Pick<StreamRequest, 'model' | 'job' | 'thinking'>): boolean {
  if (req.thinking !== undefined) return req.thinking;
  return thinkingOnForJob(req.model, req.job ?? 'prose');
}

/** Build the OpenAI-compatible chat body (exported for tests). */
export function buildOpenAIChatBody(req: StreamRequest): Record<string, unknown> {
  const profile = modelProfile(req.model);
  const thinking = resolveThinking(req);
  const cacheSystem = supportsAnthropicPromptCache(req.provider, req.model);
  const systemMessage = cacheSystem
    ? { role: 'system' as const, content: [cachedSystemBlock(req.system)] }
    : { role: 'system' as const, content: req.system };

  const body: Record<string, unknown> = {
    model: req.model,
    stream: true,
    messages: [systemMessage, ...(cacheSystem ? withTranscriptCacheMark(req.messages) : req.messages)]
  };
  const off = !thinking && isOpenRouter(req.provider) ? openRouterReasoningOff(req.model, (req.job ?? 'prose') === 'prose' && !req.aside) : null;
  // Whoever asks leaves this room already for the models known to reason.
  const maxTokens = req.maxTokens + (off?.effort && !profile.reasoningCapable ? quietThoughts(req.maxTokens) : 0);
  if (profile.usesMaxCompletionTokens) body.max_completion_tokens = maxTokens;
  else body.max_tokens = maxTokens;
  // Token counts, cache hits included, in the last chunk. Only where the field is known to be
  // accepted: an unknown body field is a 400 on some OpenAI-compatible hosts.
  if (isOpenRouter(req.provider)) body.usage = { include: true };
  else if (req.provider.baseUrl.includes('api.openai.com')) body.stream_options = { include_usage: true };

  if (isOpenRouter(req.provider)) {
    // OpenRouter ignores Z.ai's `thinking` field. Without this, hybrid models (GLM, Qwen,
    // Gemini Flash) reasoned on every call: a character draft on GLM 5.3 Flash took ~65s
    // instead of ~8s, and often spent its whole budget thinking and returned nothing.
    if (off) body.reasoning = off;
    else if (profile.supportsThinkingToggle) body.reasoning = { effort: 'high' };
    const maxPrice = openRouterMaxPrice(req.model);
    if (maxPrice) body.provider = { max_price: maxPrice };
  } else if (profile.supportsThinkingToggle) {
    body.thinking = { type: thinking ? 'enabled' : 'disabled' };
    if (thinking) body.reasoning_effort = 'high';
  }
  if (req.jsonMode && profile.supportsJsonObject && !req.tools?.length) {
    body.response_format = { type: 'json_object' };
  }
  if (req.tools?.length) {
    body.tools = req.tools.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters }
    }));
    if (req.toolChoice && req.toolChoice !== 'auto') {
      body.tool_choice = { type: 'function', function: { name: req.toolChoice.name } };
    } else if (req.toolChoice === 'auto') {
      body.tool_choice = 'auto';
    }
  }
  return withTemperature(body, req.model, req.temperature);
}

function openaiHeaders(provider: ProviderConfig): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
  if (isOpenRouter(provider)) {
    headers['HTTP-Referer'] = 'https://smallworlds.local';
    headers['X-Title'] = 'Small Worlds AI';
  }
  if (isZaiProvider(provider)) {
    headers['Accept-Language'] = 'en-US,en';
  }
  return headers;
}

async function streamChatOnce(req: StreamRequest): Promise<StreamResult> {
  const result = await (req.provider.kind === 'anthropic'
    ? streamAnthropic(req)
    : req.provider.kind === 'gemini'
      ? streamGemini(req)
      : streamOpenAI(req));
  if (result.usage && usageListeners.size > 0) {
    const event: UsageEvent = { ...result.usage, job: req.job ?? 'prose', model: req.model, providerId: req.provider.id };
    for (const listener of usageListeners) {
      try { listener(event); } catch { /* a listener must never break a reply */ }
    }
  }
  return result;
}

const DECLINED = 'The model declined to write this. Put it another way, or pick another model in Settings.';

/** The model, or its host, would not write this. Asking it the same again is a wasted call. */
export function isDeclined(e: unknown): boolean {
  return e instanceof AIError && e.message === DECLINED;
}

function throwIfDeclined(r: StreamResult): void {
  if (!resultEmpty(r) || !/^(?:refusal|content_filter)$/i.test(r.finishReason ?? '')) return;
  const err = new AIError(DECLINED);
  err.userFacing = true;
  throw err;
}

function resultEmpty(r: StreamResult): boolean {
  return !r.text.trim() && !(r.toolCalls && r.toolCalls.length > 0);
}

/** Grow the completion ceiling when a stream came back empty or length-stopped. */
export function bumpMaxTokens(req: StreamRequest): StreamRequest {
  return {
    ...req,
    maxTokens: Math.max(req.maxTokens + 2000, Math.floor(req.maxTokens * 1.5))
  };
}

function emptyStopHint(r: StreamResult): string {
  if (r.truncated) return 'length';
  if (r.sawReasoning) return 'reasoning';
  return r.finishReason ?? '';
}

/**
 * Stream a chat completion from any configured provider.
 * One automatic retry on 429 / 502 / 503 / network failure.
 * Timeouts, stalls, and HTTP 504 are not sent again.
 * A prose stall with no visible text retries once with thinking off.
 * Empty replies retry once with a larger completion budget (all jobs).
 * Empty thinking streams also retry with thinking off for prose/test.
 */
export async function streamChat(req: StreamRequest): Promise<StreamResult> {
  const run = (next: StreamRequest) => streamChatOnce(next);
  const job = req.job ?? 'prose';

  const retryEmpty = async (first: StreamResult): Promise<StreamResult> => {
    if (!resultEmpty(first)) return first;
    throwIfDeclined(first);
    if (req.signal?.aborted) throwEmptyResponse(emptyStopHint(first));
    // Each hosted attempt is billed. One empty reply is reported, not paid for again.
    if (isHostedProvider(req.provider)) throwEmptyResponse(emptyStopHint(first));

    let attempt = req;
    if (resolveThinking(req) && (job === 'prose' || job === 'test')) {
      attempt = { ...req, thinking: false };
      const off = await run(attempt);
      if (!resultEmpty(off)) return off;
      first = {
        ...off,
        truncated: first.truncated || off.truncated,
        sawReasoning: first.sawReasoning || off.sawReasoning,
        finishReason: off.finishReason || first.finishReason
      };
    }

    const second = await run(bumpMaxTokens(attempt));
    if (!resultEmpty(second)) return second;
    throwEmptyResponse(emptyStopHint({
      ...second,
      truncated: first.truncated || second.truncated,
      sawReasoning: first.sawReasoning || second.sawReasoning,
      finishReason: second.finishReason || first.finishReason
    }));
  };

  try {
    const first = await run(req);
    return await retryEmpty(first);
  } catch (e) {
    if (req.signal?.aborted) throw e;
    if ((e as Error)?.name === 'AbortError') throw e;

    if (isStreamStall(e)) {
      const second = await run({ ...req, thinking: false });
      if (resultEmpty(second)) throw e;
      return second;
    }

    if (isTimeoutFailure(e)) throw e;

    const status = e instanceof AIError ? e.status : undefined;
    const network =
      e instanceof TypeError ||
      (e instanceof Error && /failed to fetch|network/i.test(e.message));
    if (!isRetryableStatus(status) && !network) throw e;

    const fromHeader = (e as AIError & { retryAfterMs?: number }).retryAfterMs;
    await sleep(fromHeader ?? 800, req.signal);
    return retryEmpty(await run(req));
  }
}

function proseReadOpts(req: StreamRequest): { signal?: AbortSignal; idleMs?: number; firstIdleMs?: number } {
  return {
    signal: req.signal,
    idleMs: proseIdleMs(req),
    firstIdleMs: proseFirstTokenMs(req)
  };
}

/** A stream that already produced words is the reply. Abort still propagates. */
function partialStream(e: unknown, full: string, extra: Partial<StreamResult> = {}): StreamResult {
  if ((e as Error)?.name === 'AbortError') throw e;
  if (!full.trim()) throw e;
  // The provider said the reply failed (overloaded, cut off). Report it, do not file half a reply as done.
  if (e instanceof AIError && (e as AIError & { providerError?: boolean }).providerError) throw e;
  return { text: full, truncated: true, stalled: true, ...extra };
}

/**
 * One body read. With an idle limit, silence rejects as a stall.
 * Any chunk — including a reasoning-only keepalive — completes the read and
 * the next read starts a fresh window. User Stop stays an abort.
 */
function readNextChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal: AbortSignal | undefined,
  idleMs: number | undefined
): Promise<ReadableStreamReadResult<Uint8Array>> {
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  if (!idleMs) return reader.read();

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn();
    };
    timer = setTimeout(() => {
      stop(() => {
        reader.cancel().catch(() => undefined);
        if (signal?.aborted) reject(new DOMException('Aborted', 'AbortError'));
        else reject(new StreamStallError());
      });
    }, idleMs);
    const onAbort = () => {
      stop(() => {
        reader.cancel().catch(() => undefined);
        reject(new DOMException('Aborted', 'AbortError'));
      });
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    reader.read().then(
      (result) => stop(() => resolve(result)),
      (err) => stop(() => {
        if (signal?.aborted) reject(new DOMException('Aborted', 'AbortError'));
        else reject(err);
      })
    );
  });
}

async function readSSE(
  res: Response,
  onEvent: (data: string) => void,
  opts?: { signal?: AbortSignal; idleMs?: number; firstIdleMs?: number }
): Promise<void> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let sawByte = false;
  for (;;) {
    const idle = sawByte ? opts?.idleMs : (opts?.firstIdleMs ?? opts?.idleMs);
    const { done, value } = await readNextChunk(reader, opts?.signal, idle);
    sawByte = true;
    if (done) {
      buffer += decoder.decode(value);
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const drained = drainSSEBuffer(buffer, false);
    buffer = drained.rest;
    for (const data of drained.events) onEvent(data);
  }
  for (const data of drainSSEBuffer(buffer, true).events) onEvent(data);
}

async function throwHttpError(res: Response, provider?: ProviderConfig): Promise<never> {
  let detail = '';
  try {
    const body = await res.json();
    detail = body?.error?.message ?? body?.message ?? JSON.stringify(body);
  } catch {
    try { detail = await res.text(); } catch { /* ignore */ }
  }
  const err = new AIError(
    `${res.status} ${res.statusText}${detail ? ` — ${detail}` : ''}`,
    res.status,
    provider ? providerTagFor(provider) : undefined
  );
  if (isRetryableStatus(res.status)) {
    (err as AIError & { retryAfterMs?: number }).retryAfterMs = retryDelayMs(res);
  }
  throw err;
}

function contentPiece(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw)) return raw.map((part) => contentPiece(part)).join('');
  if (raw && typeof raw === 'object') {
    const part = raw as { text?: unknown; content?: unknown };
    if (typeof part.text === 'string') return part.text;
    if (typeof part.content === 'string') return part.content;
  }
  return '';
}

/** First present text field. An empty string is present and does not fall through. */
function firstPresentText(...parts: unknown[]): string {
  for (const part of parts) {
    if (part == null) continue;
    return contentPiece(part);
  }
  return '';
}

async function streamOpenAI(req: StreamRequest): Promise<StreamResult> {
  const url = `${req.provider.baseUrl.replace(/\/$/, '')}/chat/completions`;
  const body = buildOpenAIChatBody(req);
  const res = await providerFetch(url, {
    method: 'POST',
    headers: openaiHeaders(req.provider),
    signal: req.signal,
    body: JSON.stringify(body)
  });
  if (!res.ok && res.status === 400 && (body.reasoning as { enabled?: boolean } | undefined)?.enabled === false) {
    const detail = await res.clone().text().catch(() => '');
    // Another request may have found out meanwhile; this one still has to be sent again.
    if (/reasoning is mandatory/i.test(detail)) {
      mandatoryReasoning.add(req.model);
      return streamOpenAI(req);
    }
  }
  if (!res.ok) await throwHttpError(res, req.provider);
  let full = '';
  let truncated = false;
  let finishReason = '';
  let sawReasoning = false;
  let usage: TokenUsage | undefined;
  const toolBuf: Record<number, { name: string; arguments: string }> = {};
  try {
  await readSSE(res, (data) => {
    req.onActivity?.();
    try {
      const json = JSON.parse(data);
      if (json.usage) usage = openAIUsage(json.usage) ?? usage;
      const choice = json.choices?.[0];
      const delta = choice?.delta;
      const piece = firstPresentText(delta?.content, delta?.text, choice?.text, choice?.message?.content);
      if (delta?.reasoning || delta?.reasoning_content || choice?.message?.reasoning_content) {
        sawReasoning = true;
      }
      if (piece) {
        full += piece;
        req.onDelta?.(piece);
      }
      const calls = delta?.tool_calls as Array<{
        index?: number;
        function?: { name?: string; arguments?: string };
      }> | undefined;
      if (Array.isArray(calls)) {
        for (const c of calls) {
          const i = c.index ?? 0;
          if (!toolBuf[i]) toolBuf[i] = { name: '', arguments: '' };
          if (c.function?.name) toolBuf[i].name += c.function.name;
          if (c.function?.arguments) toolBuf[i].arguments += c.function.arguments;
        }
      }
      const reason: string | undefined = choice?.finish_reason;
      if (reason) finishReason = reason;
      if (isLengthStop(reason)) truncated = true;
    } catch { /* keep-alive or malformed chunk */ }
  }, proseReadOpts(req));
  } catch (e) {
    const toolCalls = Object.values(toolBuf).filter((t) => t.name || t.arguments);
    return partialStream(e, withoutMarkers(full), {
      finishReason,
      sawReasoning,
      ...(toolCalls.length ? { toolCalls } : {}),
      ...(usage ? { usage } : {})
    });
  }
  full = withoutMarkers(full);
  const toolCalls = Object.values(toolBuf).filter((t) => t.name || t.arguments);
  if (!full.trim() && toolCalls.length === 0) {
    return { text: '', truncated, finishReason, sawReasoning, ...(usage ? { usage } : {}) };
  }
  return {
    text: full,
    truncated,
    finishReason,
    sawReasoning,
    ...(toolCalls.length ? { toolCalls } : {}),
    ...(usage ? { usage } : {})
  };
}

async function streamAnthropic(req: StreamRequest): Promise<StreamResult> {
  const cacheSystem = supportsAnthropicPromptCache(req.provider, req.model);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-api-key': req.provider.apiKey,
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true'
  };
  if (cacheSystem) headers['anthropic-beta'] = PROMPT_CACHE_BETA;
  const off = anthropicThinkingOff(req.model);
  const res = await providerFetch(`${req.provider.baseUrl.replace(/\/$/, '')}/messages`, {
    method: 'POST',
    signal: req.signal,
    headers,
    body: JSON.stringify(withTemperature({
      model: req.model,
      stream: true,
      max_tokens: req.maxTokens + (off.output_config ? quietThoughts(req.maxTokens) : 0),
      system: cacheSystem ? [cachedSystemBlock(req.system)] : req.system,
      messages: cacheSystem ? withTranscriptCacheMark(req.messages) : req.messages,
      ...off
    }, req.model, req.temperature))
  });
  if (!res.ok) await throwHttpError(res, req.provider);
  let full = '';
  let truncated = false;
  let finishReason = '';
  let usage: TokenUsage | undefined;
  try {
  await readSSE(res, (data) => {
    req.onActivity?.();
    try {
      const json = JSON.parse(data);
      if (json.type === 'message_start' && json.message?.usage) {
        const u = json.message.usage;
        // Anthropic counts cache reads and writes apart from input_tokens.
        const cached = num(u.cache_read_input_tokens);
        usage = { input: num(u.input_tokens) + cached + num(u.cache_creation_input_tokens), output: num(u.output_tokens), cachedInput: cached };
      }
      if (json.type === 'message_delta' && json.usage && usage) usage = { ...usage, output: num(json.usage.output_tokens) || usage.output };
      if (json.type === 'content_block_delta' && json.delta?.type === 'text_delta') {
        full += json.delta.text;
        req.onDelta?.(json.delta.text);
      }
      if (json.type === 'message_delta') {
        const reason: string | undefined = json.delta?.stop_reason ?? json.stop_reason;
        if (reason) finishReason = reason;
        if (isLengthStop(reason)) truncated = true;
      }
      if (json.type === 'error') {
        const err = new AIError(json.error?.message ?? 'Provider error', undefined, providerTagFor(req.provider));
        (err as AIError & { providerError?: boolean }).providerError = true;
        throw err;
      }
    } catch (e) {
      if (e instanceof AIError) throw e;
    }
  }, proseReadOpts(req));
  } catch (e) {
    return partialStream(e, full, { finishReason, ...(usage ? { usage } : {}) });
  }
  if (!full.trim()) return { text: '', truncated, finishReason, ...(usage ? { usage } : {}) };
  return { text: full, truncated, finishReason, ...(usage ? { usage } : {}) };
}

async function streamGemini(req: StreamRequest): Promise<StreamResult> {
  // The key goes in a header, not the URL, so it stays out of logs and history.
  const url = `${req.provider.baseUrl.replace(/\/$/, '')}/models/${encodeURIComponent(req.model)}:streamGenerateContent?alt=sse`;
  const res = await providerFetch(url, {
    method: 'POST',
    signal: req.signal,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': req.provider.apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: req.system }] },
      contents: req.messages.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }]
      })),
      generationConfig: withTemperature({
        maxOutputTokens: req.maxTokens
      }, req.model, req.temperature)
    })
  });
  if (!res.ok) await throwHttpError(res, req.provider);
  let full = '';
  let truncated = false;
  let finishReason = '';
  let sawThought = false;
  let usage: TokenUsage | undefined;
  try {
  await readSSE(res, (data) => {
    req.onActivity?.();
    try {
      const json = JSON.parse(data);
      const parts: Array<{ text?: string; thought?: boolean }> =
        json.candidates?.[0]?.content?.parts ?? [];
      const text = parts
        .filter((p) => {
          if (p.thought) {
            sawThought = true;
            return false;
          }
          return true;
        })
        .map((p) => p.text ?? '')
        .join('');
      if (text) {
        full += text;
        req.onDelta?.(text);
      }
      const reason: string | undefined = json.candidates?.[0]?.finishReason;
      if (reason) finishReason = reason;
      if (isLengthStop(reason)) truncated = true;
      const meta = json.usageMetadata;
      if (meta) usage = { input: num(meta.promptTokenCount), output: num(meta.candidatesTokenCount), cachedInput: num(meta.cachedContentTokenCount) };
    } catch { /* ignore malformed chunk */ }
  }, proseReadOpts(req));
  } catch (e) {
    return partialStream(e, full, { finishReason, sawReasoning: sawThought, ...(usage ? { usage } : {}) });
  }
  if (!full.trim()) return { text: '', truncated, finishReason, sawReasoning: sawThought, ...(usage ? { usage } : {}) };
  return { text: full, truncated, finishReason, sawReasoning: sawThought, ...(usage ? { usage } : {}) };
}

export async function testConnection(provider: ProviderConfig, model: string): Promise<{ ok: true; ms: number }> {
  const started = performance.now();
  await streamChat({
    provider,
    model,
    system: 'You are a connection test. Reply with the single word: ok',
    messages: [{ role: 'user', content: 'ping' }],
    maxTokens: 32,
    temperature: 0,
    job: 'test',
    thinking: false
  });
  return { ok: true, ms: Math.round(performance.now() - started) };
}
