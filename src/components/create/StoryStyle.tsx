import type { WorldAISettings } from '../../types';
import { Toggle } from '../../ui/bits';
import { ChoiceGroup, FormField, TextArea } from '../../ui/kit';
import { WorldBondPaceChips } from '../BondScores';

type Patch = (p: Partial<WorldAISettings>) => void;

/** The adult switch, with what it means either way. */
export function AdultSwitch({ ai, onChange }: { ai: WorldAISettings; onChange: Patch }) {
  return (
    <div className="flex items-start gap-3">
      <Toggle on={ai.mature} onClick={() => onChange({ mature: !ai.mature })} label="Adult world" />
      <div className="flex flex-col gap-1 min-w-0">
        <span className="text-sm font-medium text-fg">Adult world</span>
        <span className="text-xs text-fg-muted">
          {ai.mature
            ? 'Sex, violence, and darker themes are written openly, for adults only.'
            : 'General audience. Things are implied, not shown.'}
        </span>
      </div>
    </div>
  );
}

/** Who the story is told to, and how. */
export function PovChoice({ ai, onChange }: { ai: WorldAISettings; onChange: Patch }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium text-fg">Point of view</span>
      <ChoiceGroup
        label="Point of view"
        size="sm"
        value={ai.pov}
        onChange={(pov) => onChange({ pov })}
        options={[{ id: 'second', label: 'You walk in' }, { id: 'first', label: 'I walk in' }, { id: 'third', label: 'They walk in' }]}
      />
    </div>
  );
}

function Slider({ label, value, says, onChange }: { label: string; value: number; says: string; onChange: (v: number) => void }) {
  return (
    <FormField label={label} help={says}>
      {({ id, describedBy }) => (
        <input
          id={id} aria-describedby={describedBy} type="range" min={0} max={100} value={value}
          className="w-full p-0 accent-accent" onChange={(e) => onChange(Number(e.target.value))}
        />
      )}
    </FormField>
  );
}

/** Everything about how the story is written that already has a good default. */
export function StoryStyle({ ai, onChange }: { ai: WorldAISettings; onChange: Patch }) {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium text-fg">Tense</span>
        <ChoiceGroup
          label="Tense" size="sm" value={ai.tense} onChange={(tense) => onChange({ tense })}
          options={[{ id: 'present', label: 'Present' }, { id: 'past', label: 'Past' }]}
        />
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <Slider
          label="Detail" value={ai.proseDensity} onChange={(proseDensity) => onChange({ proseDensity })}
          says={ai.proseDensity < 34 ? 'Spare and plain.' : ai.proseDensity < 67 ? 'Balanced.' : 'Rich and full of detail.'}
        />
        <Slider
          label="Pacing" value={ai.pacing} onChange={(pacing) => onChange({ pacing })}
          says={ai.pacing < 34 ? 'Slow. Scenes linger.' : ai.pacing < 67 ? 'Natural.' : 'Fast. Things keep moving.'}
        />
      </div>
      <WorldBondPaceChips value={ai.bondPace} onChange={(bondPace) => onChange({ bondPace })} />
      <FormField label="Your limits" help="What this story never goes near.">
        {({ id, describedBy }) => (
          <TextArea id={id} aria-describedby={describedBy} rows={2} value={ai.contentNotes} onChange={(e) => onChange({ contentNotes: e.target.value })} />
        )}
      </FormField>
    </div>
  );
}
