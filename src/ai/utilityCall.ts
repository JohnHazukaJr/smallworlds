import type { ProviderConfig, World } from '../types';
import { sceneNamesMinor } from './ageRead';
import { AIError, isDeclined, streamChat, type ChatJob, type ToolSpec } from './client';
import { modelProfile, paddedMaxTokens, thinkingOnForJob } from './modelProfile';
import { hasWritingModel, proseModelFor, utilityModelFor } from './models';
import { textLooksSexual } from './portrait';
import { isHostedProvider } from './providers';
import { readJson } from './readJson';

export type { ToolSpec };

/** A parse failure that carries the start of the reply, so a log shows what the model sent. */
function unreadable(message: string, raw: string): AIError {
  const err = new AIError(message);
  err.raw = raw.trim().slice(0, 300) || '(empty)';
  return err;
}

const NO_JSON = 'The model did not return JSON.';
const CUT_OFF = 'The model returned malformed JSON: it was cut off before the end.';

/** The answer ran out of room. `partial` is everything it finished first. */
class CutOffError extends AIError {
  constructor(raw: string, readonly partial: unknown) {
    super(CUT_OFF);
    this.raw = raw.trim().slice(0, 300);
  }
}

export function extractJson<T>(raw: string): T {
  const read = readJson(raw);
  if (!read) throw unreadable(NO_JSON, raw);
  if (!read.complete) throw new CutOffError(raw, read.value);
  return read.value as T;
}

export function parseToolArguments<T>(raw: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return extractJson<T>(raw);
  }
}

const DEFAULT_UTILITY_TIMEOUT_MS = 60_000;

/**
 * Prompts were written for a return_json tool that is not always sent.
 * Without it, ask for plain JSON so the model does not try to call a tool.
 */
export function jsonInstruction(system: string, toolName?: string): string {
  if (toolName === 'return_json') return system;
  return system.replace(/Call return_json with/g, 'Reply with only a JSON object, with');
}

/** A slow model that is still sending gets this many times the silence limit in total. */
export const UTILITY_HARD_CAP_FACTOR = 2.5;

/**
 * Aborts after `silenceMs` with nothing from the provider, or `silenceMs * UTILITY_HARD_CAP_FACTOR`
 * in total. A model that is still writing is not cut off at the silence limit and retried
 * from nothing; that wasted every token and made slow models fail every time.
 */
export function withStallSignal(outer: AbortSignal | undefined, silenceMs: number): {
  signal: AbortSignal; activity: () => void; cancel: () => void;
} {
  const ctrl = new AbortController();
  const onOuter = () => ctrl.abort();
  outer?.addEventListener('abort', onOuter);
  const abort = () => ctrl.abort();
  let idle = setTimeout(abort, silenceMs);
  const hard = setTimeout(abort, Math.round(silenceMs * UTILITY_HARD_CAP_FACTOR));
  return {
    signal: ctrl.signal,
    activity: () => {
      if (ctrl.signal.aborted) return;
      clearTimeout(idle);
      idle = setTimeout(abort, silenceMs);
    },
    cancel: () => {
      clearTimeout(idle);
      clearTimeout(hard);
      outer?.removeEventListener('abort', onOuter);
    }
  };
}

/** True when parsed JSON is null/empty-object/empty-array — not a usable utility payload. */
export function jsonValueIsEmpty(value: unknown): boolean {
  if (value == null) return true;
  if (typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.length === 0;
  return Object.keys(value as Record<string, unknown>).length === 0;
}

function toolHasProperties(tool: ToolSpec | undefined): boolean {
  if (!tool) return false;
  const props = tool.parameters?.properties;
  return !!props && typeof props === 'object' && Object.keys(props as object).length > 0;
}

/**
 * Worth one more try. An empty reply from the hosted service is not: each attempt is billed,
 * and the client already refuses to pay twice for nothing (client.ts retryEmpty).
 */
export function isRetryableUtilityFail(e: unknown, hosted = false): boolean {
  if ((e as Error)?.name === 'AbortError') return false;
  if (e instanceof AIError && e.status != null) return false;
  const msg = (e instanceof Error ? e.message : String(e)).toLowerCase();
  if (hosted && (isDeclined(e) || msg.includes('empty response') || msg.includes('empty reply'))) return false;
  return (
    isDeclined(e) ||
    msg.includes('did not return json') ||
    msg.includes('malformed json') ||
    msg.includes('empty response') ||
    msg.includes('empty reply')
  );
}

function parseUtilityResult<T>(
  result: { text: string; toolCalls?: Array<{ name: string; arguments: string }> },
  tool?: ToolSpec
): T {
  if (tool && result.toolCalls?.length) {
    const match = result.toolCalls.find((c) => c.name === tool.name) ?? result.toolCalls[0];
    const args = (match.arguments ?? '').trim();
    if (args) {
      try {
        const parsed = parseToolArguments<T>(args);
        if (!jsonValueIsEmpty(parsed)) return parsed;
      } catch {
        // Empty or invalid tool args — try the text body.
      }
    }
  }
  try {
    return extractJson<T>(result.text);
  } catch (e) {
    const args = result.toolCalls?.map((c) => `${c.name}(${c.arguments ?? ''})`).join(' ');
    if (e instanceof AIError && args && !result.text.trim()) e.raw = `tool call: ${args}`.slice(0, 300);
    throw e;
  }
}

export async function utilityCall<T>(opts: {
  world: World | null;
  system: string;
  user: string;
  maxTokens?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  job?: Exclude<ChatJob, 'prose' | 'test'>;
  tool?: ToolSpec;
  /**
   * Building a world: nothing works until this lands. It gets more room, keeps what a cut-off
   * answer finished, and asks a second model when the first can't give a usable one.
   * 'write' is text people read, so the writing model goes first; 'assist' starts on the helper.
   */
  create?: 'write' | 'assist';
}): Promise<T> {
  const job = opts.job ?? 'utility';
  const { first, second } = modelsFor(opts.world, opts.create);
  const { provider, model } = first;
  const hosted = isHostedProvider(provider);
  const structuredTool = toolHasProperties(opts.tool) ? opts.tool : undefined;
  // The limit is a ceiling, not a target. The hosted service prices a call by it, so there it stays.
  const base = opts.maxTokens ?? 3000;
  const room = opts.create && !hosted ? Math.max(base * 2, 1500) : base;
  const maxTokens = paddedMaxTokens(model, room, thinkingOnForJob(model, job));
  // Each attempt gets the full limit; a retry does not inherit what the first one used up.
  const timeoutMs = opts.timeoutMs ?? (job === 'wrap' ? 90_000 : DEFAULT_UTILITY_TIMEOUT_MS);
  const canTool = !!(structuredTool && modelProfile(model).supportsTools && provider.kind === 'openai');
  const bumpTokens = Math.max(maxTokens + 2000, Math.floor(maxTokens * 1.5));

  const run = async (
    useTool: boolean, tokens: number, who: ModelPick = first, again = false
  ): Promise<T> => {
    const { signal: timed, activity, cancel } = withStallSignal(opts.signal, timeoutMs);
    try {
      const result = await streamChat({
        onActivity: activity,
        provider: who.provider,
        model: who.model,
        system: jsonInstruction(opts.system, useTool ? structuredTool?.name : undefined),
        messages: [{ role: 'user', content: again ? `${opts.user}${AGAIN}` : opts.user }],
        maxTokens: tokens,
        temperature: opts.create === 'write' ? 0.85 : 0.4,
        signal: timed,
        job,
        jsonMode: !useTool && modelProfile(who.model).supportsJsonObject,
        tools: useTool && structuredTool ? [structuredTool] : undefined,
        toolChoice: useTool && structuredTool ? { name: structuredTool.name } : undefined
      });
      const parsed = parseUtilityResult<T>(result, useTool ? structuredTool : undefined);
      if (jsonValueIsEmpty(parsed)) {
        throw new AIError('The model returned an empty reply. Try again or pick a different model in Settings.');
      }
      return parsed;
    } catch (e) {
      if ((e as Error).name === 'AbortError' && !opts.signal?.aborted) {
        throw new AIError(`Utility model timed out after ${timeoutMs / 1000}s.`);
      }
      throw e;
    } finally {
      cancel();
    }
  };

  let failed: unknown;
  try {
    return await run(canTool, maxTokens);
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    if (!isRetryableUtilityFail(e, hosted)) throw e;
    failed = e;
  }
  const declined = saidNoJson(failed) || isDeclined(failed);
  // Sexual text with a minor in it is never taken to a second model, however the first one failed.
  const maySecond = !!second && !(textLooksSexual(opts.user) && sceneNamesMinor(opts.user));
  // Words instead of an answer usually means the model won't: asking it again is a wasted call.
  if (!(declined && maySecond)) {
    try {
      return await run(false, bumpTokens, first, true);
    } catch (e) {
      const kept = opts.create ? partialOf<T>(e) ?? partialOf<T>(failed) : null;
      if (kept) return kept;
      if (!maySecond || (e as Error).name === 'AbortError' || !isRetryableUtilityFail(e, hosted)) throw e;
    }
  }
  try {
    return await run(false, paddedMaxTokens(second!.model, room), second!, true);
  } catch (e) {
    const kept = partialOf<T>(e);
    if (kept) return kept;
    throw e;
  }
}

const AGAIN = '\n\nReply with the JSON object only, nothing before or after it. Escape quotes and line breaks inside text.';

function saidNoJson(e: unknown): boolean {
  return e instanceof AIError && e.message === NO_JSON;
}

/** What a cut-off answer finished, when that is anything. */
function partialOf<T>(e: unknown): T | null {
  return e instanceof CutOffError && !jsonValueIsEmpty(e.partial) ? e.partial as T : null;
}

interface ModelPick { provider: ProviderConfig; model: string }

/**
 * Who does this task, and who is asked when they can't. The hosted service prices the writing
 * model four times the helper, so there the helper writes and nobody else is asked.
 */
function modelsFor(world: World | null, create?: 'write' | 'assist'): { first: ModelPick; second: ModelPick | null } {
  const helper = utilityModelFor(world);
  if (!create || !hasWritingModel(world)) return { first: helper, second: null };
  const writer = proseModelFor(world);
  if (isHostedProvider(writer.provider)) return { first: helper, second: null };
  const same = writer.provider.id === helper.provider.id && writer.model === helper.model;
  const spare = (m: ModelPick) => (same || isHostedProvider(m.provider) ? null : m);
  if (create === 'write') return { first: writer, second: spare(helper) };
  return { first: helper, second: isHostedProvider(helper.provider) ? null : spare(writer) };
}

/** A note that has to say for itself whether it will still matter. Asked for "durable" notes alone, a small model files everything. */
function lasting(properties: Record<string, unknown>): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      ...properties,
      later: { type: 'string', enum: ['yes', 'no'], description: 'Would a chapter weeks from now go wrong if nobody remembered this?' }
    },
    required: [...Object.keys(properties), 'later']
  };
}

/** Every key the after-turn passes may return. The keeper and the archivist each take a part. */
export const LIVE_MEMORY_TOOL: ToolSpec = {
  name: 'update_live_memory',
  description: 'Update live cast state, the room ledger, and file new durable canon from recent play.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      updates: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            goal: { type: 'string' },
            emotion: { type: 'string' },
            location: { type: 'string' },
            condition: { type: 'string' },
            wearing: { type: 'string' }
          }
        }
      },
      scene: { type: 'array', items: { type: 'string' } },
      ties: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            from: { type: 'string' },
            to: { type: 'string' },
            kind: { type: 'string' },
            note: { type: 'string' }
          }
        }
      },
      facts: { type: 'array', items: lasting({ fact: { type: 'string' } }) },
      threads: { type: 'array', items: lasting({ thread: { type: 'string' } }) },
      place: {
        type: ['object', 'null'],
        properties: {
          name: { type: 'string' },
          currentState: { type: 'string' },
          atmosphere: { type: 'string' }
        }
      },
      movedTo: {
        type: ['object', 'null'],
        description: 'Where the scene is at the end of the newest beats: the same place when it has not moved.',
        properties: {
          place: { type: 'string', description: 'Exact name of a saved place from the list' },
          newPlace: { type: 'string', description: 'Short name of a place not on the list' },
          inside: { type: 'string', description: 'What it is in: the home or building of a room, or the saved place around a new one' }
        }
      },
      people: {
        type: 'array',
        description: 'Where each listed person is at the end of the newest beats.',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            now: { type: 'string', enum: ['here', 'phone', 'away'] }
          }
        }
      },
      knowledge: { type: 'array', items: lasting({ name: { type: 'string' }, nowKnows: { type: 'string' } }) },
      suggestions: { type: 'array', items: { type: 'string' } },
      currents: {
        type: 'array',
        description: 'Only listed Currents the newest beats touched. Omit untouched ones.',
        items: {
          type: 'object',
          properties: {
            n: { type: 'integer' },
            status: { type: 'string', enum: ['stirred', 'bent', 'resolved', 'faded'] },
            note: { type: 'string' },
            now: { type: 'string' }
          }
        }
      },
      things: {
        type: 'array',
        description: 'Things that changed hands or place in the newest beats, and new ones that will matter.',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            where: { type: 'string', description: 'Who has it now, by name; or the place it was left, by name, and the spot; or "gone"' },
            note: { type: 'string', description: 'What it is or does, or what became of it' },
            qty: { type: 'integer', description: 'Only for things that are counted: how many they have now' }
          }
        }
      },
      memories: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            text: { type: 'string' },
            feeling: { type: 'string' },
            salience: { type: 'integer' }
          }
        }
      },
      bonds: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            shift: { type: 'integer' },
            reason: { type: 'string' }
          }
        }
      },
      goals: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            index: { type: 'integer' },
            text: { type: 'string' },
            shift: { type: 'integer' },
            reason: { type: 'string' }
          }
        }
      }
    }
  }
};

function pickTool(name: string, description: string, keys: string[], extra: Record<string, unknown> = {}): ToolSpec {
  const all = LIVE_MEMORY_TOOL.parameters.properties as Record<string, unknown>;
  const properties: Record<string, unknown> = { ...extra };
  for (const k of keys) properties[k] = all[k];
  return { name, description, parameters: { type: 'object', additionalProperties: false, properties } };
}

/** After every reply: the scene as it now stands. Small and focused, so the next reply reads it right. */
export const KEEPER_TOOL: ToolSpec = pickTool(
  'keep_scene',
  'Update who feels and wants what, the room, where the scene is, what time it is, who is there, who has what, the outline, directions, and next-move ideas.',
  ['people', 'updates', 'scene', 'movedTo', 'things', 'suggestions', 'currents'],
  {
    time: { type: 'string', description: 'The story\'s clock at the end of the newest beats, 24-hour HH:MM.' },
    daysLater: { type: 'integer', description: 'How many days after the date in Now that is. 0 on the same date.' },
    numbers: {
      type: 'array',
      description: 'Exact names of in-scene cast who swapped phone numbers or contact details with the player in the newest beats.',
      items: { type: 'string' }
    },
    directionsDone: {
      type: 'array',
      description: 'Numbers of listed Directions in force that have fully played out.',
      items: { type: 'integer' }
    },
    chapterDone: { type: 'boolean', description: 'Only when asked for: the newest beats close the scene that ends this chapter.' }
  }
);

/** The keeper's form when someone new has just turned up: the row for them also says who they are. */
export function withNewFaces(tool: ToolSpec): ToolSpec {
  const properties = tool.parameters.properties as Record<string, { items?: { properties?: Record<string, unknown> } }>;
  const people = properties.people;
  const described = {
    ...people,
    items: {
      ...people.items,
      properties: {
        ...people.items?.properties,
        who: { type: 'string', description: 'Only for a name under New: what they are, and the one thing you notice about them.' },
        age: { type: 'string', description: 'Only for a name under New: their age, or about how old.' }
      }
    }
  };
  return { ...tool, parameters: { ...tool.parameters, properties: { ...properties, people: described } } };
}

/** The form with the fields this pass always wants. A small model leaves a field out now and then unless it is required. */
export function withRequired(tool: ToolSpec, required: string[]): ToolSpec {
  return { ...tool, parameters: { ...tool.parameters, required } };
}

/** Now and then: what happened, filed for good. Facts, threads, what people know and remember, and how bonds moved. */
export const ARCHIVIST_TOOL: ToolSpec = pickTool(
  'file_canon',
  'File durable facts, open threads, the place\'s lasting condition, what people learned and will remember, shifted ties, and tracked bond and goal shifts.',
  ['ties', 'facts', 'threads', 'place', 'knowledge', 'memories', 'bonds', 'goals'],
  {
    threadsDone: {
      type: 'array',
      description: 'Numbers of listed Open threads the story has settled on the page.',
      items: { type: 'integer' }
    },
    threadsRepeated: {
      type: 'array',
      description: 'Numbers of listed Open threads that restate an earlier listed thread.',
      items: { type: 'integer' }
    }
  }
);
