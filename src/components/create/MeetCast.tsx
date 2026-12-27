import { useEffect, useRef, useState } from 'react';
import { repitch, repitchCast, type WorldPlan } from '../../ai/engine';
import { aroundNames, tieToYou, withoutPerson, type WorldCreation } from '../../castDraft';
import { formatUserError } from '../../errors';
import { db } from '../../db';
import type { World } from '../../types';
import { ErrorNote, Toggle } from '../../ui/bits';
import { Badge, Button, Card, Spin, TextInput } from '../../ui/kit';
import { refreshCards, saveCreation } from '../../worldCreation';
import { deleteCharacter } from '../../worldOps';
import { FromWorldButton } from '../FromWorld';

type Target = number | 'you' | 'new' | 'all';

/** One line to say what to change, sent with Enter or the button. */
function AskLine({ label, placeholder, cta, busy, onAsk }: {
  label: string; placeholder: string; cta: string; busy: boolean; onAsk: (text: string) => void;
}) {
  const [text, setText] = useState('');
  const send = () => {
    const t = text.trim();
    if (t && !busy) onAsk(t);
  };
  return (
    <div className="flex flex-wrap gap-2">
      <TextInput
        className="flex-1 min-w-48"
        aria-label={label}
        placeholder={placeholder}
        value={text}
        disabled={busy}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
      />
      <Button disabled={busy || !text.trim()} onClick={send}>{cta}</Button>
    </div>
  );
}

/**
 * Meet the cast: a short card for you and each person, before anyone is written in full. Each
 * can be kept, swapped, or changed by saying so. Every change is saved on the world.
 */
export function MeetCast({ world, creation, disabled, onBusy }: {
  world: World;
  creation: WorldCreation & { plan: WorldPlan };
  /** The page itself is working: the cards wait. */
  disabled: boolean;
  /** A card is being written: the page holds its other buttons. */
  onBusy: (busy: boolean) => void;
}) {
  const { plan } = creation;
  const [working, setWorking] = useState<Target | null>(null);
  const [asking, setAsking] = useState<Target | null>(null);
  const [error, setError] = useState('');
  const [before, setBefore] = useState<WorldCreation | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  const busy = disabled || working !== null;

  const save = (next: WorldCreation) => {
    setBefore(creation);
    return saveCreation(world.id, next);
  };

  const run = async (target: Target, job: (signal: AbortSignal) => Promise<WorldCreation>) => {
    const c = new AbortController();
    ctrl.current = c;
    setWorking(target);
    onBusy(true);
    setError('');
    try {
      const next = await job(c.signal);
      if (c.signal.aborted) return;
      await save(next);
      setAsking(null);
    } catch (e) {
      if (!c.signal.aborted) setError(formatUserError(e));
    } finally {
      ctrl.current = null;
      setWorking(null);
      onBusy(false);
    }
  };

  const swap = (index: number) => void run(index, async (signal) => ({
    ...creation,
    plan: await repitch(world, creation, { kind: 'swap', index }, { signal }),
    passedOn: [...(creation.passedOn ?? []), plan.characters[index].name]
  }));
  const change = (index: number, ask: string) => void run(index, async (signal) => ({
    ...creation, plan: await repitch(world, creation, { kind: 'change', index, ask }, { signal })
  }));
  const changeYou = (ask: string) => void run('you', async (signal) => ({
    ...creation, plan: await repitch(world, creation, { kind: 'you', ask }, { signal })
  }));
  const add = (ask: string) => void run('new', async (signal) => ({
    ...creation, plan: await repitch(world, creation, { kind: 'add', ask }, { signal })
  }));
  const newPeople = () => void run('all', async (signal) => ({
    ...creation,
    plan: await repitchCast(world, creation, { signal }),
    passedOn: [...(creation.passedOn ?? []), ...plan.characters.filter((c) => !c.kept).map((c) => c.name)]
  }));

  const edit = (next: WorldPlan) => void save({ ...creation, plan: next }).catch((e) => setError(formatUserError(e)));
  /** The cards follow who is in the world already. An undo from before that would bring back a card without its person. */
  const cameOrWent = async () => {
    setBefore(null);
    await refreshCards(world.id);
  };
  const leaveOut = async (name: string) => {
    const people = await db.characters.where('worldId').equals(world.id).toArray();
    const person = people.find((c) => !c.isPlayer && c.name.trim() === name);
    if (person) await deleteCharacter(world.id, person.id);
    await cameOrWent();
  };
  const keep = (index: number) => edit({ ...plan, characters: plan.characters.map((c, i) => (i === index ? { ...c, kept: !c.kept } : c)) });

  const you = plan.you;
  const unkept = plan.characters.filter((c) => !c.kept).length;
  const others = aroundNames(plan);

  return (
    <div className="flex flex-col gap-4">
      {you && (
        <Card className="flex flex-col gap-3 p-4 border-accent" aria-label="You">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-lg font-semibold text-fg">{you.name || 'You'}</span>
            <span className="text-sm text-fg-muted">{[you.name ? 'you' : '', you.age, you.role].filter(Boolean).join(' · ')}</span>
          </div>
          {you.description && <p className="m-0 text-base text-fg">{you.description}</p>}
          {asking === 'you'
            ? <AskLine label="What to change about you" placeholder="I’m 24, my name is Jo, and I’m new in town" cta="Change" busy={busy} onAsk={changeYou} />
            : <div><Button size="sm" disabled={busy} onClick={() => setAsking('you')}>Change something</Button></div>}
          {working === 'you' && <Working />}
        </Card>
      )}

      {plan.characters.map((c, i) => {
        const tie = tieToYou(plan, c);
        return (
          <Card key={c.name} className="flex flex-col gap-3 p-4" aria-label={c.name}>
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="text-lg font-semibold text-fg">{c.name}</span>
              <span className="text-sm text-fg-muted">{[c.age, c.role].filter(Boolean).join(' · ')}</span>
              {c.here && <Badge>Comes along as they are</Badge>}
            </div>
            <p className="m-0 text-base text-fg">{c.description}</p>
            {c.line && <p className="m-0 font-read text-base italic text-fg">“{c.line}”</p>}
            {tie && <p className="m-0 text-sm text-fg-muted">You and them: {tie}</p>}
            {c.here ? (
              <div>
                <Button size="sm" variant="quiet" disabled={busy} onClick={() => void leaveOut(c.name).catch((e) => setError(formatUserError(e)))}>Leave out</Button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" aria-pressed={!!c.kept} variant={c.kept ? 'primary' : 'secondary'} disabled={busy} onClick={() => keep(i)}>
                  {c.kept ? 'Kept' : 'Keep'}
                </Button>
                <Button size="sm" disabled={busy} onClick={() => swap(i)}>Swap</Button>
                <Button size="sm" disabled={busy} aria-expanded={asking === i} onClick={() => setAsking(asking === i ? null : i)}>Change something</Button>
                <Button size="sm" variant="quiet" disabled={busy} onClick={() => edit(withoutPerson(plan, i))}>Remove</Button>
              </div>
            )}
            {asking === i && (
              <AskLine label={`What to change about ${c.name}`} placeholder="Make her funnier. She’s my ex." cta="Change" busy={busy} onAsk={(t) => change(i, t)} />
            )}
            {working === i && <Working />}
          </Card>
        );
      })}

      <Card className="flex flex-col gap-3 p-4">
        <span className="text-sm font-medium text-fg">Add someone</span>
        <AskLine key={plan.characters.length} label="Who to add" placeholder="My little brother, 15, always broke" cta="Add" busy={busy} onAsk={add} />
        <div className="empty:hidden"><FromWorldButton small quiet into={world.id} disabled={busy} onDone={cameOrWent} /></div>
        {working === 'new' && <Working />}
      </Card>

      {others.length > 0 && (
        <p className="m-0 text-sm text-fg-muted">Also in it, as background people: {others.join(', ')}.</p>
      )}
      {plan.locations.length > 0 && (
        <p className="m-0 text-sm text-fg-muted">Where it happens: {plan.locations.map((l) => l.name).filter(Boolean).join(', ')}.</p>
      )}
      <Card className="flex items-start gap-3 p-4">
        <Toggle on={!!plan.big} disabled={busy} onClick={() => edit({ ...plan, big: !plan.big })} label="A big world" />
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-medium text-fg">A big world</span>
          <span className="text-sm text-fg-muted">
            {plan.big
              ? 'Made to live in for a long time: a dozen places, a crowd of background people, a lorebook of what everyone there knows, and the things that matter.'
              : 'These people and their everyday places, with a few faces around them. Turn it on for a long story in a world of its own.'}
          </span>
        </div>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        {unkept > 0 && (
          <Button variant="quiet" size="sm" disabled={busy} onClick={newPeople}>
            {unkept === plan.characters.length ? 'Show me different people' : 'Swap everyone I haven’t kept'}
          </Button>
        )}
        {before && !busy && (
          <Button variant="quiet" size="sm" onClick={() => { void saveCreation(world.id, before); setBefore(null); }}>Undo the last change</Button>
        )}
        {working !== null && <Button variant="quiet" size="sm" onClick={() => ctrl.current?.abort()}>Stop</Button>}
        {working === 'all' && <Working />}
      </div>
      {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
    </div>
  );
}

function Working() {
  return <span role="status" className="flex items-center gap-2 text-sm text-fg-muted"><Spin className="text-accent" />Writing…</span>;
}
