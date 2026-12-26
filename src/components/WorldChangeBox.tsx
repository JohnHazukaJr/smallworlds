import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import {
  applyWorldEdit, proposeWorldEdit, undoWorldEdit,
  type WorldChange, type WorldEditProposal, type WorldEditScope
} from '../ai/worldEdit';
import { db } from '../db';
import { formatUserError } from '../errors';
import { resolveModel, useSettings } from '../store/settings';
import { ErrorNote, Spinner } from '../ui/bits';
import { Button } from '../ui/kit';

/** Tag for whose text a change replaces. */
function originTag(c: WorldChange): string | null {
  if (c.kind.startsWith('new-')) return 'new';
  if (c.kind.startsWith('remove-')) return 'removes';
  if (c.origin === 'play') return 'happened in play';
  if (c.origin === 'author') return 'your text';
  return null;
}

/** What a removal takes with it. */
function removal(c: WorldChange): string | null {
  switch (c.kind) {
    case 'remove-character':
    case 'remove-place': return `Deletes ${c.name} and every link to them. Undo brings them back.`;
    case 'remove-background': return `${c.name} no longer turns up. Undo brings them back.`;
    case 'remove-lore': return `The story no longer looks up ${c.name}. Undo brings it back.`;
    case 'remove-thing': return `Nobody has ${c.name} any more. Undo brings it back.`;
    default: return null;
  }
}

/** A change in brief. What is still to come in the season stays out of sight until the author asks to see it. */
function inBrief(c: WorldChange): string {
  if (c.kind === 'plan') return `Rewords ${c.parts?.length === 1 ? 'one line' : `${c.parts?.length} lines`} of what is still to come.`;
  if (c.kind === 'replan') return `What is ahead is planned again when you apply this: ${c.after}`;
  return c.before && c.after.length > 220 ? `${c.after.slice(0, 220)}…` : c.after;
}

const muted = { fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--ink-muted)' } as const;

function ChangeRow(props: {
  change: WorldChange;
  checked: boolean;
  onToggle: () => void;
  factChoice: 'retcon' | 'forward';
  onFactChoice: (v: 'retcon' | 'forward') => void;
}) {
  const { change: c, checked, onToggle, factChoice, onFactChoice } = props;
  const [open, setOpen] = useState(false);
  const tag = originTag(c);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 0', borderTop: '1px solid var(--line, rgba(127,127,127,0.18))' }}>
      <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
        <input type="checkbox" checked={checked} onChange={onToggle} style={{ marginTop: 3, width: 'auto' }} />
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
          <span style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>
            {c.label}
            {tag && <span style={{ marginLeft: 8, fontSize: 'var(--text-xs)', fontWeight: 500, color: 'var(--ink-muted)' }}>{tag}</span>}
          </span>
          {c.why && <span style={muted}>{c.why}</span>}
        </span>
      </label>
      {c.kind === 'fact' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingLeft: 26 }}>
          <div style={muted}>What happened: {c.before}</div>
          <label style={{ display: 'flex', gap: 8, fontSize: 'var(--text-xs)', lineHeight: 1.5 }}>
            <input type="radio" checked={factChoice === 'retcon'} onChange={() => onFactChoice('retcon')} style={{ width: 'auto' }} />
            <span><b>Rewrite history:</b> {c.after}</span>
          </label>
          {c.forward && (
            <label style={{ display: 'flex', gap: 8, fontSize: 'var(--text-xs)', lineHeight: 1.5 }}>
              <input type="radio" checked={factChoice === 'forward'} onChange={() => onFactChoice('forward')} style={{ width: 'auto' }} />
              <span><b>Change from now on:</b> {c.forward}</span>
            </label>
          )}
        </div>
      ) : removal(c) ? (
        <div style={{ ...muted, paddingLeft: 26 }}>{removal(c)}</div>
      ) : (
        <div style={{ paddingLeft: 26, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {open && c.before && <div style={{ ...muted, textDecoration: 'line-through', whiteSpace: 'pre-wrap' }}>{c.before}</div>}
          <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{open ? c.after : inBrief(c)}</div>
          {c.before && (
            <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)', alignSelf: 'flex-start', padding: 0 }} onClick={() => setOpen(!open)}>
              {c.kind === 'plan' ? (open ? 'hide it' : 'show it (may spoil)') : open ? 'hide before' : 'show before and after'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * "Suggest a change": describe a change in plain words, review what the AI proposes,
 * apply the ticked changes at once, and undo them at once.
 */
export function WorldChangeBox(props: {
  worldId: string;
  scope?: WorldEditScope;
  /** "Suggest a change to Ada". */
  title?: string;
  placeholder?: string;
  /** After an apply or undo: a screen holding its own copy of a sheet reloads it. */
  onApplied?: () => void;
  /** Propose this at once, instead of asking what to change. */
  quick?: { busy: string; run: (signal: AbortSignal) => Promise<WorldEditProposal> };
}) {
  const { worldId, scope, title = 'Suggest a change', placeholder, onApplied, quick } = props;
  const proseModel = useSettings((s) => s.proseModel);
  const utilityModel = useSettings((s) => s.utilityModel);
  const hasAI = !!resolveModel(utilityModel ?? proseModel);
  const [request, setRequest] = useState('');
  const [followUp, setFollowUp] = useState('');
  const [proposal, setProposal] = useState<WorldEditProposal | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [facts, setFacts] = useState<Record<string, 'retcon' | 'forward'>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const history = useLiveQuery(
    async () => (await db.worldEdits.where('worldId').equals(worldId).toArray()).sort((a, b) => b.createdAt - a.createdAt).slice(0, 6),
    [worldId]
  ) ?? [];
  const undoable = history.find((h) => !h.undoneAt);

  const run = async (label: string, job: (signal: AbortSignal) => Promise<void>) => {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(label);
    setError('');
    setNotice('');
    try {
      await job(ctrl.signal);
    } catch (e) {
      if (!ctrl.signal.aborted) setError(formatUserError(e));
    } finally {
      abortRef.current = null;
      setBusy(null);
    }
  };

  const show = (next: WorldEditProposal) => {
    setProposal(next);
    setSelected(new Set(next.changes.filter((c) => c.ticked).map((c) => c.id)));
    setFacts(Object.fromEntries(next.changes.filter((c) => c.kind === 'fact').map((c) => [c.id, c.forward ? 'forward' : 'retcon'])));
  };

  const suggest = () => void run('Reading the world and drafting changes…', async (signal) => {
    const next = await proposeWorldEdit({ worldId, request: request.trim(), scope, signal });
    show(next);
    if (next.changes.length === 0) setNotice(next.reply || 'No changes came back. Try saying it another way.');
  });

  const propose = () => quick && void run(quick.busy, async (signal) => {
    const next = await quick.run(signal);
    show(next);
    setNotice(next.reply);
  });
  const asked = useRef(false);
  useEffect(() => {
    if (!quick || asked.current) return;
    asked.current = true;
    propose();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const refine = () => void run('Revising…', async (signal) => {
    if (!proposal) return;
    const next = await proposeWorldEdit({ worldId, request: followUp.trim(), scope, previous: proposal, signal });
    show(next);
    setFollowUp('');
  });

  const apply = () => void run('Applying…', async (signal) => {
    if (!proposal) return;
    const result = await applyWorldEdit({
      worldId, proposal, selected, choice: { facts }, signal,
      onProgress: (label) => setBusy(label)
    });
    setProposal(null);
    setRequest('');
    onApplied?.();
    const n = result.edit.summary.length;
    setNotice(
      `Applied ${n} ${n === 1 ? 'change' : 'changes'}.` +
      (result.skipped.length ? ` Skipped: ${result.skipped.join('; ')}.` : '')
    );
  });

  const undo = (id: string) => void run('Undoing…', async () => {
    await undoWorldEdit(id);
    onApplied?.();
    setNotice('Undone.');
  });

  if (!hasAI && !quick) return null;

  return (
    <div className="craft-row" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>{title}</div>
      {quick && !proposal && !busy && <Button size="sm" className="self-start" onClick={propose}>Look again</Button>}
      {!proposal && !quick && (
        <>
          <textarea
            rows={2}
            value={request}
            onChange={(e) => setRequest(e.target.value)}
            placeholder={placeholder ?? 'e.g. Magic should cost the caster a memory. Or: add a rival smuggler who wants the ledger.'}
            style={{ fontSize: 'var(--text-sm)', lineHeight: 1.55 }}
          />
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button className="btn-ghost" style={{ fontSize: 'var(--text-xs)', padding: '7px 14px' }} disabled={!!busy || !request.trim()} onClick={suggest}>
              Suggest changes
            </button>
          </div>
        </>
      )}
      {busy && (
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <Spinner label={busy} />
          <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} onClick={() => abortRef.current?.abort()}>Cancel</button>
        </div>
      )}
      {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
      {notice && <div style={muted}>{notice}</div>}

      {proposal && proposal.changes.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {proposal.reply && <div style={{ fontSize: 'var(--text-sm)', lineHeight: 1.6 }}>{proposal.reply}</div>}
          {proposal.changes.map((c) => (
            <ChangeRow
              key={c.id}
              change={c}
              checked={selected.has(c.id)}
              onToggle={() => {
                const next = new Set(selected);
                if (next.has(c.id)) next.delete(c.id);
                else next.add(c.id);
                setSelected(next);
              }}
              factChoice={facts[c.id] ?? 'retcon'}
              onFactChoice={(v) => setFacts({ ...facts, [c.id]: v })}
            />
          ))}
          {proposal.dropped.length > 0 && (
            <div style={muted}>These could not be used: {proposal.dropped.join('; ')}</div>
          )}
          {!quick && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
              <input
                value={followUp}
                onChange={(e) => setFollowUp(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && followUp.trim() && !busy) refine(); }}
                placeholder="Refine it: less grim, keep Ada out of it…"
                style={{ flex: 1, minWidth: 0 }}
              />
              <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} disabled={!!busy || !followUp.trim()} onClick={refine}>Revise</button>
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn-ghost" style={{ fontSize: 'var(--text-xs)', padding: '7px 14px' }} disabled={!!busy || selected.size === 0} onClick={apply}>
              Apply {selected.size} {selected.size === 1 ? 'change' : 'changes'}
            </button>
            <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} disabled={!!busy} onClick={() => setProposal(null)}>Discard</button>
          </div>
        </div>
      )}

      {history.length > 0 && !proposal && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
          <div style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--ink-muted)' }}>Recent changes</div>
          {history.map((h) => (
            <div key={h.id} style={{ display: 'flex', gap: 8, alignItems: 'baseline', ...muted, opacity: h.undoneAt ? 0.55 : 1 }}>
              <span style={{ flex: 1, minWidth: 0 }}>
                {h.request}{h.undoneAt ? ' (undone)' : ` · ${h.summary.length} ${h.summary.length === 1 ? 'change' : 'changes'}`}
              </span>
              {undoable?.id === h.id && (
                <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} disabled={!!busy} onClick={() => undo(h.id)}>undo</button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
