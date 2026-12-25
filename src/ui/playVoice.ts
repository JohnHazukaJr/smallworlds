import { useEffect, useMemo, useRef, useState } from 'react';
import { isPictureDeclined } from '../ai/image';
import { speechFor, voiceProvider, type SpeechAsk } from '../ai/speech';
import { formatUserError, logAppError } from '../errors';
import { spokenIn } from '../play/pace';
import { mayBeHeard, sayAloud } from '../play/sound';
import { directionFor, sayerOf, voiceModel, voicesFor, walkOnSayer } from '../play/voices';
import { useSettings } from '../store/settings';
import type { Character, EpisodeGuest } from '../types';
import { toast } from './kit';
import type { useReading } from './playHooks';
import type { StageLine, StageProps } from './StageView';

// ---------- lines, said ----------

/** What has been said stays for as long as the page is open, so going back costs nothing. The latest this many. */
const KEPT = 60;
const kept = new Map<string, Promise<ArrayBuffer>>();
const keyOf = ({ model, voice, said }: SpeechAsk) => `${model.id}|${voice}|${said}`;

/** After this many failures in a row the voices are switched off, rather than failing at every line. */
const GIVE_UP_AFTER = 3;
let failures = 0;
const told = new Set<string>();

function trouble(e: unknown) {
  logAppError(e, 'voice');
  const why = formatUserError(e);
  // A model that won't say one line may well say the next.
  if (!isPictureDeclined(e) && ++failures >= GIVE_UP_AFTER) {
    failures = 0;
    useSettings.getState().setPlayOptions({ voices: false });
    toast(`Voices are off for now. ${why}`, { ms: 8000 });
  } else if (!told.has(why)) {
    told.add(why);
    toast(why, { ms: 6000 });
  }
}

/** Have a line said, or take it from before. If that goes wrong, the player is told, once. */
export async function voiceFor(ask: SpeechAsk): Promise<ArrayBuffer> {
  const key = keyOf(ask);
  const had = kept.get(key);
  const provider = voiceProvider(useSettings.getState().providers);
  if (!had && !provider) throw new Error('Voices need an OpenRouter key.');
  const file = had ?? speechFor(provider!, ask);
  kept.delete(key);
  kept.set(key, file);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  try {
    const said = await file;
    failures = 0;
    return said;
  } catch (e) {
    if (kept.get(key) === file) {
      kept.delete(key);
      trouble(e);
    }
    throw e;
  }
}

// ---------- who has which voice ----------

/** Everyone's voice, with the speech model picked now. */
export function useCastVoices(cast: readonly Character[], guests: readonly EpisodeGuest[] | undefined) {
  const model = voiceModel(useSettings((s) => s.playOptions?.voiceModel));
  return useMemo(() => {
    const sayers = [
      // Whoever was made first is given theirs first, so a newcomer changes nobody's.
      ...cast.filter((c) => !c.isPlayer).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)).map(sayerOf),
      ...(guests ?? []).map(walkOnSayer)
    ];
    return { model, sayers: new Map(sayers.map((s) => [s.id, s])), voices: voicesFor(sayers, model) };
  }, [cast, guests, model]);
}

// ---------- the line that is up ----------

/** A line has to stay up this long before it is asked for: leafing through a reply costs nothing. */
const SETTLE_MS = 200;

type Said = 'coming' | 'saying' | 'said' | 'silent';

/**
 * Says the line that is up, when somebody else says it, and has the next one ready. `waits` until it
 * has been said. `mouth` is whether their mouth moves, or null while nothing is said aloud: then it
 * goes by how long the line would take.
 */
export function useVoice({ stage, guests, reading, saidBy, quiet, from }: {
  stage: StageProps;
  guests: readonly EpisodeGuest[] | undefined;
  reading: ReturnType<typeof useReading>;
  saidBy: (line: StageLine) => string | undefined;
  /** Nobody is there to be heard. */
  quiet: boolean;
  /** Where somebody is heard from. */
  from: (id: string) => { side: number; phone: boolean };
}): { waits: boolean; mouth: boolean | null } {
  const on = useSettings((s) => s.playOptions?.voices === true && !!voiceProvider(s.providers)) && !quiet;
  const { model, sayers, voices } = useCastVoices(stage.cast, guests);
  const { lines, at, current, name, growing } = reading;
  const askFor = (line: StageLine | undefined): SpeechAsk | null => {
    const id = line?.kind === 'speak' && !line.yours ? saidBy(line) : undefined;
    const [who, voice] = id ? [sayers.get(id), voices.get(id)] : [];
    const said = line && who ? spokenIn(line.text) : '';
    if (!line || !who || !voice || !said) return null;
    return { model, voice: voice.id, said, direction: directionFor(who, line.text, stage.people.find((p) => p.id === id)?.mood) };
  };
  const ask = on ? askFor(current) : null;
  let ahead: SpeechAsk | null = null;
  // The last line of a reply that is still being written isn't all there yet.
  for (let i = at + 1; on && !ahead && i < lines.length - (stage.streaming ? 1 : 0); i++) ahead = askFor(lines[i]);

  const [now, setNow] = useState<{ name: string; is: Said; mouth: boolean }>({ name: '', is: 'said', mouth: false });
  const latest = useRef({ ask, ahead, from: () => ({ side: 0, phone: false }) });
  useEffect(() => { latest.current = { ask, ahead, from: () => from((current && saidBy(current)) ?? '') }; });

  const wanted = !!ask;
  useEffect(() => {
    if (!wanted || growing) return;
    const over = new AbortController();
    const set = (is: Said, mouth = false) => { if (!over.signal.aborted) setNow({ name, is, mouth }); };
    if (!mayBeHeard()) return set('silent');
    set('coming');
    const { ask: line } = latest.current;
    const speak = async () => {
      try {
        const file = await voiceFor(line!);
        if (over.signal.aborted) return;
        await sayAloud(file, { ...latest.current.from(), signal: over.signal, onMouth: (open) => set('saying', open) });
        set('said');
      } catch {
        set('silent');
      }
    };
    const timer = window.setTimeout(() => void speak(), kept.has(keyOf(line!)) ? 0 : SETTLE_MS);
    return () => {
      over.abort();
      window.clearTimeout(timer);
    };
  }, [name, wanted, growing]);

  const is = wanted ? (now.name === name ? now.is : 'coming') : null;
  const aheadKey = ahead ? keyOf(ahead) : '';
  const free = is !== 'coming';
  useEffect(() => {
    if (!aheadKey || !free || !mayBeHeard()) return;
    const timer = window.setTimeout(() => { if (latest.current.ahead) void voiceFor(latest.current.ahead).catch(() => undefined); }, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [aheadKey, free]);

  return { waits: is === 'coming' || is === 'saying', mouth: is === null || is === 'silent' ? null : is === 'saying' && now.mouth };
}
