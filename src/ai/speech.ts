import type { VoiceModel } from '../play/voices';
import type { ProviderConfig } from '../types';
import { AIError, providerTagFor } from './client';
import { pictureFailure } from './image';
import { isOpenRouterHost } from './providers';
import { baseOf, headersFor, whyRefused } from './video';

/** One line to be said aloud. */
export interface SpeechAsk {
  model: VoiceModel;
  /** The voice, as the service spells it. */
  voice: string;
  /** Only what is said, without what they do meanwhile. */
  said: string;
  /** Who is speaking and how. Only for a model that takes it. */
  direction: string;
}

/** A line nobody has said by then comes too late to be of use. */
const SPEECH_TIMEOUT_MS = 30_000;

/** The player's OpenRouter account, which every voice goes through. Null without one. */
export function voiceProvider(providers: readonly ProviderConfig[]): ProviderConfig | null {
  return providers.find((p) => isOpenRouterHost(p.baseUrl) && !!p.apiKey) ?? null;
}

/** Have a line said. Gives back the sound file. */
export async function speechFor(provider: ProviderConfig, { model, voice, said, direction }: SpeechAsk): Promise<ArrayBuffer> {
  const { id, name, format, directed } = model;
  const failed = (why: string, status?: number) => pictureFailure(new AIError(why, status, providerTagFor(provider)), name, 'voice');
  let bytes: ArrayBuffer;
  try {
    const res = await fetch(`${baseOf(provider)}/audio/speech`, {
      method: 'POST',
      headers: headersFor(provider),
      body: JSON.stringify({ model: id, input: said, voice, response_format: format, ...(directed && direction ? { instructions: direction } : {}) }),
      signal: AbortSignal.timeout(SPEECH_TIMEOUT_MS),
      redirect: 'error'
    });
    if (!res.ok) throw failed(await whyRefused(res) || 'no reason given', res.status);
    bytes = await res.arrayBuffer();
  } catch (e) {
    if (e instanceof DOMException && e.name === 'TimeoutError') throw failed('it took too long');
    throw e;
  }
  if (!bytes.byteLength) throw failed('nothing came back');
  return bytes;
}
