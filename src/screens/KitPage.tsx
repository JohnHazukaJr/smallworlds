import { useState } from 'react';
import {
  AIAssistButton, Badge, Button, Card, ChevronRightIcon, CloseIcon, confirmDialog, EmptyState, FormField, IconButton,
  JournalIcon, LoadingView, Menu, PageHeader, PlusIcon, Section, Select, Skeleton, Tabs, TextArea, TextInput, toast, TrashIcon
} from '../ui/kit';
import { useApp } from '../store/app';
import { Cover, deriveLook, Ornament, PAIRINGS, ThemeScope } from '../ui/worldLook';

const SAMPLES = [
  { id: 'saltmere', hue: 205, title: 'Saltmere', line: 'A fog harbour where every debt is written down.', bible: 'A harbour town of ledgers, guilds, the tide, and a public market. A forged entry is a hanging offence.', storyStance: 'longform' as const },
  { id: 'throne', hue: 32, title: 'The Empty Throne', line: 'The crown is in the river.', bible: 'A kingdom without a king. The throne is empty, the crown lost, and a prophecy names the realm\'s next sword.', storyStance: 'longform' as const },
  { id: 'kepler', hue: 250, title: 'Kepler Drift', line: 'The station is falling, slowly.', bible: 'A mining station in orbit around a gas giant. The reactor is failing and the colony ship is late. Space and stars.', storyStance: 'longform' as const },
  { id: 'hollow', hue: 300, title: 'Hollow House', line: 'Something in the walls remembers you.', bible: 'A haunted manor on the moor. A curse on the family crypt, candle smoke, mourning clothes, dread and ghost stories.', storyStance: 'longform' as const },
  { id: 'rainline', hue: 220, title: 'Rainline', line: 'Every case starts with a body.', bible: 'A detective in a corrupt city. A murder, the police on the take, jazz clubs, blackmail, and rain.', storyStance: 'longform' as const },
  { id: 'crumb', hue: 40, title: 'The Night Oven', line: 'The debts come due at dawn.', bible: 'Two siblings run their late mother\'s bakery in a small town. Love, friendship, and a cozy cottage garden.', storyStance: 'intimate' as const },
  { id: 'marrow', hue: 120, title: 'The Spoken Valley', line: 'A promise here cannot be broken.', bible: 'A valley of villages and a mill on the river. Folk oaths, the market, a merchant guild, and the old parish.', storyStance: 'longform' as const },
  { id: 'lofts', hue: 15, title: 'Third Floor', line: 'Everyone in the building has a key.', bible: 'An apartment building in the city. A cafe downstairs, the subway, office jobs, a band rehearsing upstairs.', storyStance: 'wander' as const }
];

/**
 * Every kit component on one page, for building and reviewing the design system.
 * Development builds only: open the app at #kit. The smoke test screenshots it in light and dark.
 */
export default function KitPage() {
  const appearance = useApp((s) => s.display.appearance);
  const setDisplay = useApp((s) => s.setDisplay);
  const [tab, setTab] = useState<'one' | 'two' | 'three'>('one');

  return (
    <div className="min-h-full bg-canvas text-fg font-ui">
      <div className="max-w-4xl mx-auto px-6 py-12 flex flex-col gap-12">
        <PageHeader
          title="Component kit"
          description="Every shared piece of the interface, drawn from the tokens."
          actions={
            <Select aria-label="Theme" value={appearance} onChange={(e) => setDisplay({ appearance: e.target.value as typeof appearance })} className="w-36">
              <option value="light">Light</option>
              <option value="dark">Dark</option>
              <option value="system">System</option>
            </Select>
          }
        />

        <Section title="Type" description="Six sizes and a display size. Nothing in between.">
          <div className="flex flex-col gap-2">
            <p className="m-0 font-display text-display">Display, for covers</p>
            <p className="m-0 font-display text-2xl">Page titles</p>
            <p className="m-0 text-xl">Section titles</p>
            <p className="m-0 text-lg">Lead text</p>
            <p className="m-0 text-base">Body text</p>
            <p className="m-0 text-sm text-fg-muted">Interface text and help</p>
            <p className="m-0 text-xs text-fg-faint">Fine print</p>
            <p className="m-0 font-read text-lg max-w-prose">
              The long room keeps its own weather. Lamp-smoke gathers along the beams and stays there, and the tide
              comes up through the floor rather than the windows.
            </p>
          </div>
        </Section>

        <Section title="Buttons" actions={<Menu items={[
          { label: 'Edit world', onSelect: () => toast('Edit world') },
          { label: 'Journal', icon: <JournalIcon size={16} />, onSelect: () => toast('Journal') },
          { label: 'Delete', danger: true, separated: true, icon: <TrashIcon size={16} />, onSelect: () => toast('Deleted', { action: { label: 'Undo', onClick: () => toast('Restored') } }) }
        ]} />}>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary">Begin a world</Button>
            <Button>Import</Button>
            <Button variant="quiet">Cancel</Button>
            <Button variant="danger" icon={<TrashIcon size={16} />}>Delete</Button>
            <Button variant="primary" loading>Saving</Button>
            <Button size="sm" icon={<PlusIcon size={16} />}>Add a person</Button>
            <Button size="lg" variant="primary">Open the first chapter</Button>
            <IconButton label="Close"><CloseIcon /></IconButton>
            <IconButton label="Next" size="sm"><ChevronRightIcon /></IconButton>
          </div>
          <AIAssistButton label="Draft this for me" workingLabel="Writing a first draft…" run={(signal) => new Promise((res, rej) => {
            const t = window.setTimeout(res, 1500);
            signal.addEventListener('abort', () => { window.clearTimeout(t); rej(new DOMException('Stopped', 'AbortError')); });
          })} />
        </Section>

        <Section title="Fields">
          <div className="grid gap-6 sm:grid-cols-2">
            <FormField label="Name" help="What people here call them.">
              {({ id, describedBy }) => <TextInput id={id} aria-describedby={describedBy} placeholder="Ada Vey" />}
            </FormField>
            <FormField label="Role" error="Give them a role.">
              {({ id, describedBy, invalid }) => <TextInput id={id} aria-describedby={describedBy} aria-invalid={invalid} />}
            </FormField>
            <FormField label="Who they are" className="sm:col-span-2">
              {({ id }) => <TextArea id={id} reading defaultValue="Runs the Registry with total precision. Trusts paper more than people." />}
            </FormField>
          </div>
        </Section>

        <Section title="Tabs and badges">
          <Tabs label="Example" value={tab} onChange={setTab} tabs={[{ id: 'one', label: 'Persona' }, { id: 'two', label: 'Voice' }, { id: 'three', label: 'Secrets' }]} />
          <div className="flex flex-wrap gap-2">
            <Badge>In this chapter</Badge><Badge tone="accent">Lead</Badge><Badge tone="success">Saved</Badge>
            <Badge tone="warn">Needs a look</Badge><Badge tone="danger">Failed</Badge>
          </div>
        </Section>

        <Section title="Cards, empty and loading">
          <div className="grid gap-4 sm:grid-cols-3">
            <Card className="p-4" interactive>A card you can open.</Card>
            <Card className="p-4 flex flex-col gap-2"><Skeleton className="w-2/3" /><Skeleton /><Skeleton className="w-1/2" /></Card>
            <Card><LoadingView label="Opening the world" /></Card>
          </div>
          <Card><EmptyState title="No worlds yet" body="A world is a place, its people, and a story that remembers them." action={<Button variant="primary">Begin a world</Button>} /></Card>
        </Section>

        <Section title="Worlds" description="Each world's cover and page, derived from a few lines about it.">
          <div className="grid gap-6 grid-cols-2 sm:grid-cols-4">
            {SAMPLES.map((w) => (
              <div key={w.id} className="flex flex-col gap-2">
                <Cover look={deriveLook(w)} title={w.title} line={w.line} />
                <span className="text-xs text-fg-muted">{PAIRINGS[deriveLook(w).type].label} · {deriveLook(w).palette.ground}</span>
              </div>
            ))}
          </div>
          <ThemeScope look={deriveLook(SAMPLES[1])} className="world-page rounded-lg border border-line p-8">
            <div className="world-ornament mb-4"><Ornament kind={deriveLook(SAMPLES[1]).ornament} /></div>
            <h3 className="world-display text-center text-2xl m-0 mb-6">The Empty Throne</h3>
            <p className={`world-read text-lg m-0 world-dropcap-${deriveLook(SAMPLES[1]).dropCap}`}>
              The crown has been in the river for nine days, and the river has not given it back. Brother Aled says
              the water is deciding. The chancellor says the water is a thief. You stand on the bridge between them
              with the king's ring in your pocket, and nobody has asked you yet.
            </p>
            <div className="mt-6 flex gap-3"><Button variant="primary">Continue</Button><Button>Journal</Button></div>
          </ThemeScope>
        </Section>

        <Section title="Dialogs">
          <div className="flex flex-wrap gap-3">
            <Button onClick={async () => toast((await confirmDialog({ title: 'End this chapter?', body: 'The story so far is summarised and the next chapter begins.', confirmLabel: 'End chapter' })) ? 'Ended' : 'Kept going')}>Confirm</Button>
            <Button variant="danger" onClick={async () => toast((await confirmDialog({ title: 'Delete Saltmere?', body: 'Its people, places, and every chapter go with it. This cannot be undone.', confirmLabel: 'Delete world', tone: 'danger', requireText: 'Saltmere' })) ? 'Deleted' : 'Kept')}>Permanent delete</Button>
          </div>
        </Section>
      </div>
    </div>
  );
}
