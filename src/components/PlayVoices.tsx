/** Play (beta): people saying their lines aloud. The sheet with the switch, the speech model, and everyone's voice. */
import { useState } from 'react';
import { voiceProvider } from '../ai/speech';
import { db } from '../db';
import { spokenIn } from '../play/pace';
import { sayAloud } from '../play/sound';
import { directionFor, VOICE_MODELS, type Voice } from '../play/voices';
import { useSettings } from '../store/settings';
import type { Character, EpisodeGuest } from '../types';
import { Sheet } from '../ui/bits';
import { Button, ChoiceGroup, IconButton, PlayIcon, Select, Spin } from '../ui/kit';
import { useCastVoices, voiceFor } from '../ui/playVoice';
import { characterPortraits } from '../worldOps';
import { Choice } from './PlayPictures';

const GROUPS: ReadonlyArray<readonly [Voice['sounds'], string]> = [['woman', 'Women'], ['man', 'Men'], ['either', 'Either']];
/** Said by whoever has no example line on their card. */
const HELLO = 'There you are. Sit down for a minute, and tell me how it went.';
const SAMPLE_MOST = 160;

/** Something of their own to try a voice with. */
const sampleOf = (c: Character): string => c.exampleLines.map(spokenIn).find((said) => said && said.length <= SAMPLE_MOST) ?? HELLO;

export function VoiceSheet({ open, onClose, narrow, people, cast, guests }: {
  open: boolean;
  onClose: () => void;
  narrow: boolean;
  /** Who is in the scene. */
  people: Character[];
  cast: Character[];
  guests: EpisodeGuest[] | undefined;
}) {
  const options = useSettings((s) => s.playOptions);
  const setOptions = useSettings((s) => s.setPlayOptions);
  const hasKey = useSettings((s) => !!voiceProvider(s.providers));
  const { model, sayers, voices } = useCastVoices(cast, guests);
  const [trying, setTrying] = useState<string | null>(null);
  if (!open) return null;

  const listen = async (c: Character) => {
    const [who, voice, said] = [sayers.get(c.id), voices.get(c.id), sampleOf(c)];
    if (!who || !voice) return;
    setTrying(c.id);
    try {
      const file = await voiceFor({ model, voice: voice.id, said, direction: directionFor(who, said) });
      setTrying(null);
      await sayAloud(file, {});
    } catch {
      setTrying(null);
    }
  };
  const pick = (c: Character, voice: string) => {
    const { [model.id]: _, ...others } = c.voices ?? {};
    void db.characters.update(c.id, { voices: voice ? { ...others, [model.id]: voice } : others, updatedAt: Date.now() });
  };
  const here = new Set(people.map((c) => c.id));
  const list = (title: string, who: Character[]) => who.length > 0 && (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="m-0 text-sm font-semibold text-fg-muted">{title}</h3>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {who.map((c) => {
          const name = c.name.trim() || 'Someone';
          const [picked, voice, photo] = [c.voices?.[model.id], voices.get(c.id), characterPortraits(c)[0]];
          const own = !!picked && picked === voice?.id;
          return (
            <li key={c.id} className="flex items-center gap-3 py-1">
              {photo
                ? <img src={photo} alt="" className="size-10 shrink-0 rounded-md bg-surface-2 object-cover object-top" />
                : <span aria-hidden="true" className="size-10 shrink-0 rounded-md bg-surface-2" />}
              <span className="min-w-0 flex-1 truncate text-sm text-fg">{name}</span>
              <span className="w-44 shrink-0">
                <Select aria-label={`${name}’s voice`} className="text-sm" value={own ? picked : ''} onChange={(e) => pick(c, e.target.value)}>
                  <option value="">{own || !voice ? 'The one that fits' : `${voice.name}, ${voice.note}`}</option>
                  {GROUPS.map(([sounds, label]) => {
                    const these = model.voices.filter((v) => v.sounds === sounds);
                    return these.length > 0 && (
                      <optgroup key={sounds} label={label}>
                        {these.map((v) => <option key={v.id} value={v.id}>{v.name}, {v.note}</option>)}
                      </optgroup>
                    );
                  })}
                </Select>
              </span>
              <IconButton size="sm" label={`Listen to ${name}`} disabled={trying !== null} onClick={() => void listen(c)}>
                {trying === c.id ? <Spin /> : <PlayIcon />}
              </IconButton>
            </li>
          );
        })}
      </ul>
    </section>
  );

  return (
    <Sheet open onClose={onClose} narrow={narrow} width={520} footer={<Button onClick={onClose}>Done</Button>}>
      <div className="flex flex-col gap-1">
        <h2 className="m-0 text-lg font-semibold text-fg">Voices</h2>
        <p className="m-0 text-sm text-fg-muted">
          People say their own words aloud, each in a voice of their own. What you say, and what is told in between, stays silent.
        </p>
      </div>
      {!hasKey ? <p role="alert" className="m-0 text-sm text-fg">Voices need an OpenRouter key. Add one in Settings.</p> : (
        <>
          <div className="flex flex-col gap-2">
            <Choice on={options?.voices === true} onChange={(on) => setOptions({ voices: on })} label="Say their lines aloud" note="Charged to your OpenRouter key. A line you go back to costs nothing more until you close the page." />
            <Choice on={options?.reads === true} onChange={(on) => setOptions({ reads: on })} label="Read on by itself" note="The next line comes once this one has been said." />
          </div>
          <div className="flex flex-col gap-2">
            <ChoiceGroup
              size="sm" label="Speech model" value={model.id}
              options={VOICE_MODELS.map((m) => ({ id: m.id, label: m.name }))} onChange={(id) => setOptions({ voiceModel: id })}
            />
            <p className="m-0 text-xs text-fg-muted">{model.note}</p>
          </div>
          {list('Here now', people.filter((c) => !c.isPlayer))}
          {list('Everywhere else', cast.filter((c) => !c.isPlayer && !here.has(c.id)))}
          <p className="m-0 text-xs text-fg-muted">Listening to a voice costs as much as one line.</p>
        </>
      )}
    </Sheet>
  );
}
