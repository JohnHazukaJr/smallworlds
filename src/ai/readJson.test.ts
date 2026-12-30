import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderConfig } from '../types';

const streamChat = vi.fn();
vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  streamChat: (req: unknown) => streamChat(req)
}));
const or = { id: 'or', label: 'OpenRouter', kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k' } as ProviderConfig;
let hosted = false;
vi.mock('./providers', async (original) => ({
  ...(await original<typeof import('./providers')>()),
  isHostedProvider: () => hosted
}));
vi.mock('./models', () => ({
  hasWritingModel: () => true,
  proseModelFor: () => ({ provider: or, model: 'test/writer' }),
  utilityModelFor: () => ({ provider: or, model: 'test/helper' })
}));

import { AIError } from './client';
import { readJson } from './readJson';
import { extractJson, utilityCall } from './utilityCall';

describe('readJson', () => {
  const value = (raw: string) => readJson(raw)?.value;

  it('keeps real line breaks inside text', () => {
    expect(value('{"setting":"Fog.\n\nSalt.","tone":"quiet"}')).toEqual({ setting: 'Fog.\n\nSalt.', tone: 'quiet' });
  });

  it('reads quotes the model forgot to escape', () => {
    expect(value('{"laws":"They call it "the Toll", and pay.","tone":"dry"}'))
      .toEqual({ laws: 'They call it "the Toll", and pay.', tone: 'dry' });
    expect(value('{"lines":["He said "no" and left","Fine."]}')).toEqual({ lines: ['He said "no" and left', 'Fine.'] });
  });

  it('forgives trailing commas, a missing comma, and talk around the object', () => {
    expect(value('Here is {the plan}:\n{"a":[1,2,],}\nHope {that} helps!')).toEqual({ a: [1, 2] });
    expect(value('{"a":"x"\n"b":"y"}')).toEqual({ a: 'x', b: 'y' });
  });

  it('keeps what a cut-off answer finished, and says it was cut off', () => {
    expect(readJson('{"title":"Saltmarsh","sections":{"setting":"Fog.","laws":"Every deb'))
      .toEqual({ value: { title: 'Saltmarsh', sections: { setting: 'Fog.' } }, complete: false });
    expect(readJson('{"characters":[{"name":"Ada","role":"clerk"},{"name":"Bo","ro'))
      .toEqual({ value: { characters: [{ name: 'Ada', role: 'clerk' }] }, complete: false });
  });

  it('reads valid JSON exactly as JSON.parse does', () => {
    const o = { a: 'line\n"quoted" \\ é', b: [1, -2.5, true, null], c: { d: [] } };
    expect(readJson(JSON.stringify(o, null, 2))).toEqual({ value: o, complete: true });
  });

  it('finds nothing in plain words, and never loops on rubbish', () => {
    expect(readJson('I can\'t help with that.')).toBeNull();
    for (const raw of ['{"a"', '{"a":}', '{"a":1]]]}}', '[{]', '{"a":"\\', '{"":"",:,}', '[[[[']) readJson(raw);
  });

  it('cannot reach the prototype', () => {
    const v = value('{"__proto__":{"bad":true},}') as Record<string, unknown>;
    expect(Object.getPrototypeOf(v)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).bad).toBeUndefined();
  });

  it('extractJson still refuses a cut-off answer', () => {
    expect(() => extractJson('{"a":"x","b":"y')).toThrow(/cut off/);
  });
});

describe('utilityCall when building a world', () => {
  const call = (over = {}) => utilityCall<Record<string, unknown>>({ world: null, system: 's', user: 'Plan a harbour town.', maxTokens: 2800, create: 'write', ...over });
  const replies = (...texts: string[]) => { for (const text of texts) streamChat.mockResolvedValueOnce({ text }); };
  const asked = () => streamChat.mock.calls.map(([r]) => r.model);
  beforeEach(() => { streamChat.mockReset(); hosted = false; });

  it('gets more room, but not on the hosted service, which prices by it', async () => {
    replies('{"a":1}', '{"a":1}');
    await call();
    hosted = true;
    await call();
    expect(streamChat.mock.calls.map(([r]) => r.maxTokens)).toEqual([5600, 2800]);
  });

  it('retries a cut-off answer with more room, then keeps what was finished', async () => {
    replies('{"a":"x","b":"y', '{"a":"x","b":"y","c":"z');
    expect(await call()).toEqual({ a: 'x', b: 'y' });
    expect(streamChat.mock.calls[1][0].maxTokens).toBeGreaterThan(5600);
  });

  it('has the writing model write, and the helper step in when it answers in words', async () => {
    replies('I can\'t help with that.', '{"a":1}');
    expect(await call()).toEqual({ a: 1 });
    expect(asked()).toEqual(['test/writer', 'test/helper']);
  });

  it('does not ask a model that declined again: the helper steps in', async () => {
    streamChat.mockRejectedValueOnce(new AIError('The model declined to write this. Put it another way, or pick another model in Settings.'));
    replies('{"a":1}');
    expect(await call()).toEqual({ a: 1 });
    expect(asked()).toEqual(['test/writer', 'test/helper']);
  });

  it('starts small jobs on the helper, with the writing model to step in', async () => {
    replies('I can\'t help with that.', '{"a":1}');
    await call({ create: 'assist' });
    expect(asked()).toEqual(['test/helper', 'test/writer']);
  });

  it('writes on the helper alone on the hosted service', async () => {
    hosted = true;
    replies('no', '{"a":1}');
    await call();
    expect(asked()).toEqual(['test/helper', 'test/helper']);
  });

  it('never takes sexual text with a minor in it to a second model', async () => {
    replies('I can\'t help with that.', 'I can\'t help with that.');
    await expect(call({ user: 'A nude 15 year old girl.' })).rejects.toThrow(/did not return JSON/);
    expect(asked()).toEqual(['test/writer', 'test/writer']);
  });

  it('stays on the helper outside world building', async () => {
    replies('no', 'no');
    await expect(call({ create: undefined })).rejects.toThrow(/did not return JSON/);
    expect(asked()).toEqual(['test/helper', 'test/helper']);
  });
});
