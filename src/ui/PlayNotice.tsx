import type { ReactNode } from 'react';
import { Button } from './kit';
import { StageView, type StageProps } from './StageView';

/** A line above the Stage while it stands in for Play: why, and how to get Play back. */
export function PlayNotice({ children, action, onAction }: { children: ReactNode; action: string; onAction: () => void }) {
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 border-b border-line bg-surface px-4 py-2 text-sm text-fg">
      <span>{children}</span>
      <Button size="sm" onClick={onAction}>{action}</Button>
    </div>
  );
}

/**
 * What there is of Play when its code can't be fetched: without a connection before Play was ever
 * opened, or after an update that this page is older than. Loading the page again mends both.
 */
export function PlayUnfetched({ stage }: { stage: StageProps }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PlayNotice action="Reload" onAction={() => window.location.reload()}>
        Play couldn’t be downloaded, so this is the Stage. Check your connection, then reload.
      </PlayNotice>
      <div className="min-h-0 flex-1"><StageView {...stage} /></div>
    </div>
  );
}
