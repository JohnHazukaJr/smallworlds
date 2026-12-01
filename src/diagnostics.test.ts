import './test/storagePolyfill';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearProblems, diagnosticsReport, problemCount, readProblems, recordProblem } from './diagnostics';
import { logAppError } from './errors';
import { AIError } from './ai/client';

describe('diagnostics log', () => {
  beforeEach(() => clearProblems());

  it('records a problem, and folds a quick repeat into a count', () => {
    recordProblem({ code: 'parse', context: 'live memory', message: 'The model did not return JSON.' }, 1000);
    recordProblem({ code: 'parse', context: 'live memory', message: 'The model did not return JSON.' }, 5000);
    recordProblem({ code: 'parse', context: 'live memory', message: 'The model did not return JSON.' }, 200_000);
    const log = readProblems();
    expect(log).toHaveLength(2);
    expect(log[0]).toMatchObject({ count: 2, at: 1000, lastAt: 5000 });
    expect(problemCount()).toBe(3);
  });

  it('keeps the last 200 entries only', () => {
    for (let i = 0; i < 230; i++) recordProblem({ code: 'network', message: `m${i}` }, i * 100_000);
    const log = readProblems();
    expect(log).toHaveLength(200);
    expect(log[0].message).toBe('m30');
  });

  it('never stores what the model sent, which can quote the story', () => {
    const e = new AIError('The model did not return JSON.');
    e.raw = 'Ada whispers the secret: the ledger is under the floor.';
    logAppError(e, 'live memory');
    expect(JSON.stringify(readProblems())).not.toContain('ledger is under the floor');
    expect(readProblems()[0]).toMatchObject({ context: 'live memory' });
  });

  it('exports models and provider kinds, never keys', () => {
    recordProblem({ code: 'network', message: 'Failed to fetch' });
    const report = diagnosticsReport({
      providers: [{ id: 'or', kind: 'openai', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'sk-or-secret' } as never],
      proseModel: { providerId: 'or', model: 'z-ai/glm-5.3' },
      utilityModel: { providerId: 'or', model: 'deepseek/deepseek-v4.1-flash' },
      imageModel: null
    });
    const text = JSON.stringify(report);
    expect(text).not.toContain('sk-or-secret');
    expect(report.models).toEqual({
      prose: { model: 'z-ai/glm-5.3', provider: 'openai', host: 'openrouter.ai' },
      utility: { model: 'deepseek/deepseek-v4.1-flash', provider: 'openai', host: 'openrouter.ai' },
      image: null
    });
    expect((report.problems as unknown[]).length).toBe(1);
  });
});
