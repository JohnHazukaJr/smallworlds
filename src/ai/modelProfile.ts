/**
 * One place for “what this model can do” — windows, thinking, JSON, tools, token field.
 * Used by the chat client, context budget, and Settings hints.
 */

export type ChatJob = 'prose' | 'utility' | 'wrap' | 'test';

export interface ModelProfile {
  windowTokens: number;
  /** Can produce a hidden reasoning channel (GLM-5, o-series, R1, …). */
  reasoningCapable: boolean;
  /** Accepts `thinking: { type: enabled|disabled }` (GLM-5.x). */
  supportsThinkingToggle: boolean;
  /** Accepts `response_format: { type: 'json_object' }`. */
  supportsJsonObject: boolean;
  /** Accepts OpenAI-style `tools` / `tool_choice`. */
  supportsTools: boolean;
  /** GPT-5-class: use `max_completion_tokens` instead of `max_tokens`. */
  usesMaxCompletionTokens: boolean;
  /** Claude Sonnet 5 / Opus 4.7+ — omit temperature. */
  omitsSampling: boolean;
  isGlm: boolean;
  isGlm5: boolean;
}

const DEFAULT_WINDOW = 32_768;

function slug(model: string): string {
  return model.toLowerCase();
}

/** Explicit k/m suffixes in the model id, when present. */
export function windowFromSuffix(model: string): number | null {
  const m = slug(model);
  const hit = m.match(/(?:^|[^a-z0-9])(\d+)\s*([km])(?:-context)?(?:$|[^a-z0-9])/);
  if (!hit) {
    const named = m.match(/[-_/](\d+)k(?:[-_/]|$)/);
    if (named) {
      const n = Number(named[1]);
      if (n >= 4 && n <= 1024) return n * 1024;
    }
    return null;
  }
  const n = Number(hit[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  return hit[2] === 'm' ? n * 1_000_000 : n * 1024;
}

export function isGlmFamily(model: string): boolean {
  const m = slug(model);
  return (
    m.includes('glm-') ||
    m.includes('glm_') ||
    /(?:^|[-_/])glm(?:[-_.]|$)/.test(m) ||
    m.includes('z-ai/glm') ||
    m.includes('zhipu/glm')
  );
}

export function isGlm5(model: string): boolean {
  const m = slug(model);
  return /\bglm[-_.]?5/.test(m) || m.includes('glm-5') || m.includes('glm_5');
}

export function omitsSamplingParams(model: string): boolean {
  const m = slug(model);
  if (!m.includes('claude')) return false;
  if (/sonnet[-_.]?5\b/.test(m) || /sonnet[-_.]?5\./.test(m)) return true;
  // Haiku 5.x rejects non-default sampling values with a 400.
  if (/haiku[-_.]?5\b/.test(m) || /haiku[-_.]?5\./.test(m)) return true;
  if (/opus[-_.]?4[-_.]?([7-9]|\d{2,})\b/.test(m)) return true;
  if (/opus[-_.]?([5-9])\b/.test(m)) return true;
  return false;
}

function isHostedSlug(model: string): boolean {
  return slug(model).startsWith('small-worlds/');
}

function inferWindow(model: string): number {
  const fromSuffix = windowFromSuffix(model);
  if (fromSuffix) return fromSuffix;

  const m = slug(model);
  if (isHostedSlug(model)) return 128_000;
  if (m.includes('gemini')) return 1_048_576;
  if (isGlm5(model) || /\bglm[-_.]?5(?:\.\d)?/.test(m)) return 1_048_576;
  if (m.includes('claude')) return 200_000;
  // Both run 128k or more. Without these they fell to the 32k floor and kept half the transcript.
  if (m.includes('deepseek')) return 128_000;
  if (m.includes('kimi') || m.includes('moonshot')) return 128_000;
  if (/\bgpt-6/.test(m) || m.includes('gpt6')) return 1_048_576;
  if (/\bgpt-5/.test(m) || m.includes('gpt5')) return 400_000;
  if (m.includes('gpt-4.1') || m.includes('gpt-4-1')) return 1_048_576;
  if (m.includes('gpt-4o')) return 128_000;
  if (m.includes('llama-3.1') || m.includes('llama-3-1') || m.includes('llama3.1')) return 128_000;
  if (m.includes('llama-4') || m.includes('llama4')) return 128_000;
  if (
    m.includes('qwen') ||
    m.includes('command-r') ||
    m.includes('grok') ||
    m.includes('mixtral') ||
    m.includes('mistral-large')
  ) {
    return 128_000;
  }
  if (
    m.includes('gemma-2') || m.includes('gemma2') ||
    m.includes('phi-3') || m.includes('phi-4') || m.includes('phi3') || m.includes('phi4')
  ) {
    return 128_000;
  }
  if (m.includes('llama-3.2') || m.includes('llama-3.3') || m.includes('llama3.2') || m.includes('llama3.3')) {
    return 128_000;
  }
  if (m.includes('mistral-7') || m.includes('gemma-2b') || m.includes('phi-2')) return 8_192;
  if (/(?:^|[^a-z0-9])llama[-_]?3(?:[^.\d]|$)/.test(m)) return 8_192;
  if (/ollama|lmstudio|lm-studio|\.gguf/.test(m)) return 8_192;
  const ctx = m.match(/(?:context|ctx|window)[-_:]?(\d{4,7})/);
  if (ctx) {
    const n = Number(ctx[1]);
    if (n >= 2048 && n <= 2_000_000) return n;
  }
  return DEFAULT_WINDOW;
}

function reasoningCapable(model: string): boolean {
  const m = slug(model);
  return (
    m.includes('reasoner') ||
    m.includes('thinking') ||
    /(?:^|[-_/])r1(?:$|[-_/])/.test(m) ||
    /(?:^|[-_/])o1(?:$|[-_/])/.test(m) ||
    /(?:^|[-_/])o3(?:$|[-_/])/.test(m) ||
    m.includes('think') ||
    isGlm5(model)
  );
}

export function modelProfile(model: string): ModelProfile {
  const m = slug(model);
  const glm = isGlmFamily(model);
  const glm5 = isGlm5(model);
  // GPT-5 and later: max_completion_tokens, default sampling only.
  const gpt5 = /\bgpt-[5-9]/.test(m) || /gpt[5-9]/.test(m);
  const oSeries = /(?:^|[-_/])o1(?:$|[-_/])/.test(m) || /(?:^|[-_/])o3(?:$|[-_/])/.test(m);
  return {
    windowTokens: inferWindow(model),
    reasoningCapable: reasoningCapable(model),
    supportsThinkingToggle: glm5,
    supportsJsonObject: glm || gpt5 || m.includes('gpt-4o') || m.includes('gpt-4.1') || m.includes('deepseek') || isHostedSlug(model),
    supportsTools: glm || gpt5 || m.includes('gpt-4') || m.includes('deepseek') || m.includes('claude') || isHostedSlug(model),
    usesMaxCompletionTokens: gpt5 || oSeries,
    // GPT-5 and o-series reject a non-default temperature.
    omitsSampling: omitsSamplingParams(model) || gpt5 || oSeries,
    isGlm: glm,
    isGlm5: glm5
  };
}

/** Thinking on only for wrap/season/compact. Prose, director, live canon, tests stay off. */
export function thinkingOnForJob(model: string, job: ChatJob): boolean {
  const p = modelProfile(model);
  if (!p.supportsThinkingToggle) return false;
  return job === 'wrap';
}

/** Extra output reserve only when this call will actually think. */
export function shouldReserveReasoningTokens(model: string, thinkingOn: boolean): boolean {
  return thinkingOn && modelProfile(model).reasoningCapable;
}

/**
 * Models that spend completion tokens on hidden reasoning even when we send
 * thinking: disabled (o-series, R1, “reasoner” slugs — no toggle).
 */
export function alwaysReasons(model: string): boolean {
  const p = modelProfile(model);
  return p.reasoningCapable && !p.supportsThinkingToggle;
}

/**
 * Headroom so hidden reasoning cannot eat the whole visible-line budget.
 * max_tokens is a ceiling — models still stop at EOS, so this does not force long replies.
 */
export const REASONING_COMPLETION_PAD = 2048;

/** Completion budget for a call: visible-line base plus reasoning headroom when needed. */
export function paddedMaxTokens(model: string, base: number, thinkingOn = false): number {
  const n = Math.max(0, base);
  const p = modelProfile(model);
  if (p.reasoningCapable || p.usesMaxCompletionTokens || thinkingOn) {
    return n + REASONING_COMPLETION_PAD;
  }
  return n;
}

/** Story speak/narration never turns thinking on; still pad models that always reason, and GLM-5. */
export function proseCompletionTokens(model: string, base: number): number {
  return paddedMaxTokens(model, base, thinkingOnForJob(model, 'prose'));
}
