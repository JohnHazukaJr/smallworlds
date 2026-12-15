import type { ReactNode } from 'react';
import type { Character } from '../types';
import { Badge, Button, Card } from '../ui/kit';
import { glance, sectionOrigin, topMemories } from '../characterGlance';
import { EXPRESSION_LABEL, expressionsOffered } from '../expressions';
import { LivingClip } from '../ui/LivingClip';
import { characterPortraits } from '../worldOps';

/** The editor tabs a profile section opens. */
export type ProfileJump = 'persona' | 'voice' | 'psyche' | 'secrets' | 'relations' | 'memory';

const ORIGIN_LABEL = { ai: 'AI draft', yours: 'yours', mixed: 'AI + yours' } as const;

function Part({ title, origin, onEdit, children, empty }: {
  title: string;
  origin: ReturnType<typeof sectionOrigin>;
  onEdit: () => void;
  children: ReactNode;
  empty: boolean;
}) {
  return (
    <Card className="flex flex-col gap-2 p-4 min-w-0">
      <div className="flex items-center gap-2">
        <h3 className="m-0 flex-1 text-xs font-semibold text-fg-muted">{title}</h3>
        {origin && <Badge tone={origin === 'yours' ? 'neutral' : 'accent'}>{ORIGIN_LABEL[origin]}</Badge>}
        <Button variant="quiet" size="sm" onClick={onEdit}>{empty ? 'add' : 'edit'}</Button>
      </div>
      {empty
        ? <p className="m-0 text-sm text-fg-muted">—</p>
        : <div className="flex flex-col gap-1 text-sm text-fg break-words">{children}</div>}
    </Card>
  );
}

/**
 * A person at a glance: who they are, how they sound, what is going on with them, what ties them
 * to the player, and what they remember and keep. Read-only; each part opens its editor tab.
 */
export function CharacterProfile({ c, cast, onEdit, mature = false }: {
  c: Character;
  cast: Character[];
  onEdit: (tab: ProfileJump) => void;
  /** An adult world: the heated face may show. */
  mature?: boolean;
}) {
  const nameOf = (id: string) => cast.find((x) => x.id === id)?.name.trim() || '';
  const player = cast.find((x) => x.isPlayer);
  const withYou = !c.isPlayer && player ? c.relationships.find((r) => r.targetId === player.id) : undefined;
  const others = c.relationships.filter((r) => r.targetId !== player?.id && nameOf(r.targetId)).slice(0, 4);
  const example = c.exampleLines.map((l) => l.trim().replace(/^["“”]+|["“”]+$/g, '')).find(Boolean);
  const memories = topMemories(c);
  const faces = expressionsOffered(c, { mature }).flatMap((k) => (c.expressions?.[k] ? [{ key: k, url: c.expressions[k]! }] : []));
  const wants = [c.desires.trim(), c.state.goal.trim() && `Right now: ${c.state.goal.trim()}`].filter(Boolean);

  const photo = characterPortraits(c)[0];

  return (
    <div className="grid gap-3 grid-cols-1 md:grid-cols-2">
      {photo && (
        <Card className="flex items-center gap-4 p-4 min-w-0 md:col-span-2">
          <div className="relative h-32 w-24 shrink-0 overflow-hidden rounded-md border border-line">
            <img src={photo} alt={`${c.name || 'Character'}`} className="size-full object-cover object-top" />
            {c.avatarClipId && <LivingClip clipId={c.avatarClipId} />}
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <h3 className="m-0 text-xs font-semibold text-fg-muted">Living avatar</h3>
            <p className="m-0 text-sm">
              {c.avatarClipId
                ? 'This clip plays as their avatar in the story.'
                : 'Turn their portrait into a short looping clip that plays as their avatar in the story.'}
            </p>
            <div>
              <Button size="sm" variant={c.avatarClipId ? 'quiet' : 'primary'} onClick={() => onEdit('persona')}>
                {c.avatarClipId ? 'Change it' : 'Make a living avatar'}
              </Button>
            </div>
          </div>
        </Card>
      )}
      {faces.length > 0 && (
        <Card className="flex flex-col gap-2 p-4 min-w-0 md:col-span-2">
          <h3 className="m-0 text-xs font-semibold text-fg-muted">Faces</h3>
          <div role="list" aria-label="Faces" className="flex flex-wrap gap-3">
            {faces.map(({ key, url }) => (
              <figure key={key} role="listitem" className="m-0 flex flex-col items-center gap-1">
                <img src={url} alt={`${c.name || 'Character'}, ${EXPRESSION_LABEL[key].toLowerCase()}`} className="size-14 rounded-md border border-line object-cover" />
                <figcaption className="text-xs text-fg-muted">{EXPRESSION_LABEL[key]}</figcaption>
              </figure>
            ))}
          </div>
        </Card>
      )}
      <Part title="Who they are" origin={sectionOrigin(c, ['summary', 'backstory'])} onEdit={() => onEdit('persona')} empty={!c.summary.trim()}>
        <p className="m-0">{glance(c.summary, 280)}</p>
      </Part>
      <Part title="How they sound" origin={sectionOrigin(c, ['speechStyle', 'exampleLines'])} onEdit={() => onEdit('voice')} empty={!c.speechStyle.trim() && !example}>
        {c.speechStyle.trim() && <p className="m-0">{glance(c.speechStyle, 160)}</p>}
        {example && <p className="m-0 font-display italic">“{glance(example, 160)}”</p>}
      </Part>
      <Part title="Life lately" origin={sectionOrigin(c, ['lifeNow'])} onEdit={() => onEdit('psyche')} empty={!c.lifeNow?.trim()}>
        <p className="m-0">{glance(c.lifeNow, 260)}</p>
      </Part>
      <Part title="Wants" origin={sectionOrigin(c, ['desires'])} onEdit={() => onEdit('psyche')} empty={wants.length === 0}>
        {wants.map((w) => <p key={w} className="m-0">{glance(w, 180)}</p>)}
      </Part>
      {!c.isPlayer && (
        <Part title={player?.name.trim() ? `With ${player.name.trim()}` : 'With you'} origin="" onEdit={() => onEdit('relations')} empty={!withYou}>
          {withYou && (
            <>
              <p className="m-0">
                {withYou.kind || 'tie'}
                {withYou.track && typeof withYou.score === 'number' && <span className="text-fg-muted"> · bond {Math.round(withYou.score)}/100</span>}
              </p>
              {withYou.note.trim() && <p className="m-0 text-fg-muted">{glance(withYou.note, 180)}</p>}
            </>
          )}
        </Part>
      )}
      <Part title="Close to" origin="" onEdit={() => onEdit('relations')} empty={others.length === 0}>
        {others.map((r) => (
          <p key={r.targetId} className="m-0">{nameOf(r.targetId)} <span className="text-fg-muted">· {r.kind || 'tie'}</span></p>
        ))}
      </Part>
      <Part title="Remembers" origin="" onEdit={() => onEdit('memory')} empty={memories.length === 0}>
        {memories.map((m) => <p key={m} className="m-0">{glance(m, 160)}</p>)}
      </Part>
      <Part title="Keeps to themselves" origin={sectionOrigin(c, ['secrets', 'mustNotKnow'])} onEdit={() => onEdit('secrets')} empty={!c.secrets.trim() && !c.mustNotKnow.trim()}>
        {c.secrets.trim() && <p className="m-0">{glance(c.secrets, 180)}</p>}
        {c.mustNotKnow.trim() && <p className="m-0"><span className="text-fg-muted">Doesn't know yet: </span>{glance(c.mustNotKnow, 160)}</p>}
      </Part>
    </div>
  );
}
