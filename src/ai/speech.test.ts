import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatUserError } from '../errors';
import { VOICE_MODELS } from '../play/voices';
import type { ProviderConfig } from '../types';
import { speechFor, voiceProvider } from './speech';

const router: ProviderConfig = { id: 'r', kind: 'openai', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1/', apiKey: 'k' };
const [gemini, eleven] = VOICE_MODELS;
const line = { said: 'You came back.', direction: 'Quietly.' };

afterEach(() => vi.unstubAllGlobals());
const answer = (res: () => Response) => {
  const fetching = vi.fn(async (_url: string, _init: RequestInit) => res());
  vi.stubGlobal('fetch', fetching);
  return fetching;
};
const wrong = (res: () => Response) => {
  answer(res);
  return speechFor(router, { ...line, model: gemini, voice: 'Kore' }).then(() => 'nothing went wrong', formatUserError);
};

describe('having a line said', () => {
  it('goes through the player’s own OpenRouter account', () => {
    const other: ProviderConfig = { ...router, id: 'z', baseUrl: 'https://api.z.ai/v4' };
    expect(voiceProvider([other, router])).toBe(router);
    expect(voiceProvider([other, { ...router, apiKey: '' }])).toBeNull();
  });

  it('sends the words, and directions only to a model that takes them', async () => {
    const fetching = answer(() => new Response(new Uint8Array([1, 2, 3])));
    expect((await speechFor(router, { ...line, model: gemini, voice: 'Kore' })).byteLength).toBe(3);
    await speechFor(router, { ...line, model: eleven, voice: 'alice' });
    const sent = fetching.mock.calls.map(([url, init]) => [url, JSON.parse(String(init.body))]);
    expect(sent).toEqual([
      ['https://openrouter.ai/api/v1/audio/speech', { model: gemini.id, input: 'You came back.', voice: 'Kore', response_format: 'wav', instructions: 'Quietly.' }],
      ['https://openrouter.ai/api/v1/audio/speech', { model: eleven.id, input: 'You came back.', voice: 'alice', response_format: 'mp3' }]
    ]);
  });

  it('says plainly what went wrong', async () => {
    const refused = (status: number, message: string) => () => Response.json({ error: { message } }, { status });
    expect(await wrong(refused(403, 'Your input was flagged by moderation')))
      .toBe('Gemini declined this line (Your input was flagged by moderation). Another voice model may accept it: pick one under Voices and sound.');
    expect(await wrong(refused(404, 'No endpoints found matching your data policy'))).toContain('pick another voice model under Voices and sound');
    expect(await wrong(refused(402, 'Insufficient credits'))).toContain('OpenRouter asked for payment (402)');
    expect(await wrong(refused(500, 'Upstream broke'))).toBe('Gemini could not say this line (500): Upstream broke.');
    expect(await wrong(() => new Response(null))).toBe('Gemini could not say this line: nothing came back.');
  });
});
