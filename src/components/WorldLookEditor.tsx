import { useEffect } from 'react';
import type {
  World, WorldChroma, WorldCoverLayout, WorldCoverMotif, WorldDropCap, WorldGround, WorldLook, WorldOrnament, WorldTexture, WorldTypePairing
} from '../types';
import { db, safeWrite } from '../db';
import { suggestWorldLook } from '../ai/worldLook';
import { AIAssistButton, Button, ChoiceGroup, Section } from '../ui/kit';
import {
  Cover, loadPairing, lookOf, Motif, Ornament, PAIRING_IDS, PAIRINGS, TEXTURE_LABELS, ThemeScope
} from '../ui/worldLook';

const GROUNDS: Array<{ id: WorldGround; label: string }> = [
  { id: 'paper', label: 'Paper' }, { id: 'bone', label: 'Bone' }, { id: 'parchment', label: 'Parchment' },
  { id: 'ash', label: 'Ash' }, { id: 'slate', label: 'Slate' }, { id: 'night', label: 'Night' }
];
const CHROMAS: Array<{ id: WorldChroma; label: string }> = [{ id: 'muted', label: 'Muted' }, { id: 'soft', label: 'Soft' }, { id: 'rich', label: 'Rich' }];
const ORNAMENTS: WorldOrnament[] = ['rule', 'fleuron', 'asterism', 'knot', 'wave', 'stars', 'diamond', 'none'];
const DROPCAPS: Array<{ id: WorldDropCap; label: string }> = [{ id: 'none', label: 'None' }, { id: 'plain', label: 'Plain' }, { id: 'tall', label: 'Tall' }, { id: 'boxed', label: 'Boxed' }];
const LAYOUTS: Array<{ id: WorldCoverLayout; label: string }> = [
  { id: 'band', label: 'Band' }, { id: 'frame', label: 'Frame' }, { id: 'center', label: 'Center' },
  { id: 'spine', label: 'Spine' }, { id: 'emblem', label: 'Emblem' }, { id: 'field', label: 'Field' }
];
const MOTIFS: WorldCoverMotif[] = ['circle', 'arch', 'diamond', 'sun', 'moon', 'mountain', 'wave', 'tree', 'star', 'none'];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/**
 * How a world looks, and the controls to change it. Every change saves at once and shows on the
 * cover and the page sample beside it.
 */
export function WorldLookEditor({ world, onSaveError }: { world: World; onSaveError: (msg: string) => void }) {
  const look = lookOf(world);
  // Each typeface choice is shown in its own face.
  useEffect(() => { PAIRING_IDS.forEach((id) => void loadPairing(id)); }, []);

  const save = (next: WorldLook | undefined) =>
    void safeWrite(() => db.worlds.update(world.id, { look: next, updatedAt: Date.now() }), onSaveError);
  const change = (patch: Partial<WorldLook>) => save({ ...look, ...patch, source: 'user' });
  const palette = (patch: Partial<WorldLook['palette']>) => change({ palette: { ...look.palette, ...patch } });
  const cover = (patch: Partial<WorldLook['cover']>) => change({ cover: { ...look.cover, ...patch } });

  return (
    <div className="flex flex-col gap-8">
      <div className="grid gap-6 sm:grid-cols-5 items-start">
        <div className="sm:col-span-2">
          <Cover look={look} title={world.title} line={world.line} />
        </div>
        <ThemeScope look={look} className="world-page sm:col-span-3 rounded-lg border border-line p-6 flex flex-col gap-4">
          <div className="world-ornament"><Ornament kind={look.ornament} /></div>
          <h3 className="world-display text-xl text-center m-0">Chapter one</h3>
          <p className={`world-read text-base m-0 world-dropcap-${look.dropCap}`}>
            {(world.line || 'The story opens here, in the world’s own type and on its own page.')}{' '}
            Every chapter of {world.title || 'this world'} is set like this.
          </p>
        </ThemeScope>
      </div>

      <div className="flex flex-wrap items-start gap-3">
        <AIAssistButton
          label="Suggest a look"
          workingLabel="Reading the world…"
          run={async (signal) => save(await suggestWorldLook(world, signal))}
        />
        {world.look && (
          <Button variant="quiet" size="sm" onClick={() => save(undefined)}>
            Use the look made from its notes
          </Button>
        )}
      </div>

      <Section title="Typefaces" description="The title face and the reading face, chosen together.">
        <div role="radiogroup" aria-label="Typefaces" className="grid gap-2 grid-cols-2 sm:grid-cols-4">
          {PAIRING_IDS.map((id: WorldTypePairing) => {
            const p = PAIRINGS[id];
            const on = look.type === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => change({ type: id })}
                className={`ui-control flex flex-col items-start gap-1 rounded-md border p-3 text-left cursor-pointer transition-colors duration-150 ${
                  on ? 'border-accent bg-surface-2' : 'border-line bg-surface hover:border-line-strong'
                }`}
              >
                <span className="text-xl text-fg" style={{ fontFamily: p.display, letterSpacing: p.displayTracking }}>{p.label}</span>
                <span className="text-sm text-fg-muted" style={{ fontFamily: p.read }}>{p.note}</span>
              </button>
            );
          })}
        </div>
      </Section>

      <Section title="Page and color">
        <div className="flex flex-col gap-5">
          <ChoiceGroup label="Page" value={look.palette.ground} onChange={(ground) => palette({ ground })} options={GROUNDS} />
          <label className="flex flex-col gap-2 text-sm text-fg">
            <span>Color of the page and its ink</span>
            <input type="range" className="ui-hue" min={0} max={359} value={look.palette.hue} onChange={(e) => palette({ hue: Number(e.target.value) })} />
          </label>
          <label className="flex flex-col gap-2 text-sm text-fg">
            <span>Accent: ornaments, links, the cover's second color</span>
            <input type="range" className="ui-hue" min={0} max={359} value={look.palette.accentHue} onChange={(e) => palette({ accentHue: Number(e.target.value) })} />
          </label>
          <ChoiceGroup label="How strong the accent is" value={look.palette.chroma} onChange={(chroma) => palette({ chroma })} options={CHROMAS} size="sm" />
        </div>
      </Section>

      <Section title="Texture and ornament">
        <div className="flex flex-col gap-5">
          <ChoiceGroup
            label="Texture"
            value={look.texture}
            onChange={(texture) => change({ texture })}
            options={(Object.keys(TEXTURE_LABELS) as WorldTexture[]).map((id) => ({ id, label: TEXTURE_LABELS[id] }))}
            size="sm"
          />
          <ChoiceGroup
            label="Ornament"
            value={look.ornament}
            onChange={(ornament) => change({ ornament })}
            options={ORNAMENTS.map((id) => ({ id, title: cap(id), label: id === 'none' ? 'None' : <span className="text-accent"><Ornament kind={id} width={56} /></span> }))}
          />
          <ChoiceGroup label="Drop cap" value={look.dropCap} onChange={(dropCap) => change({ dropCap })} options={DROPCAPS} size="sm" />
        </div>
      </Section>

      <Section title="Cover">
        <div className="flex flex-col gap-5">
          <ChoiceGroup label="Layout" value={look.cover.layout} onChange={(layout) => cover({ layout })} options={LAYOUTS} size="sm" />
          <ChoiceGroup
            label="Emblem"
            value={look.cover.motif}
            onChange={(motif) => cover({ motif })}
            options={MOTIFS.map((id) => ({ id, title: cap(id), label: id === 'none' ? 'None' : <Motif kind={id} size={22} /> }))}
          />
        </div>
      </Section>
    </div>
  );
}
