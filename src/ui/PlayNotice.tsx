import { useEffect, useState, type ReactNode } from 'react';
import { SIGN_IN_PATH, signInExpired } from '../siteSignIn';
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

/** The Stage in Play's place, with the reason above it. */
function InsteadOfPlay({ stage, ...notice }: { stage: StageProps; children: ReactNode; action: string; onAction: () => void }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PlayNotice {...notice} />
      <div className="min-h-0 flex-1"><StageView {...stage} /></div>
    </div>
  );
}

/**
 * What there is of Play when its code can't be fetched: without a connection, after an update that
 * this page is older than, or once the site's own sign-in has run out. Loading the page again mends
 * the first two. It can't mend the last: the offline copy answers, and nobody is asked to sign in.
 */
export function PlayUnfetched({ stage }: { stage: StageProps }) {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    let live = true;
    void signInExpired().then((is) => { if (live) setExpired(is); });
    return () => { live = false; };
  }, []);
  return expired
    ? (
      <InsteadOfPlay stage={stage} action="Sign in" onAction={() => window.location.assign(SIGN_IN_PATH)}>
        Your sign-in to this site has expired, so Play couldn’t be downloaded. This is the Stage.
      </InsteadOfPlay>
    )
    : (
      <InsteadOfPlay stage={stage} action="Reload" onAction={() => window.location.reload()}>
        Play couldn’t be downloaded, so this is the Stage. Check your connection, then reload.
      </InsteadOfPlay>
    );
}

/** What there is of Play when it stopped with an error. */
export function PlayBroken({ stage, onRetry }: { stage: StageProps; onRetry: () => void }) {
  return <InsteadOfPlay stage={stage} action="Try again" onAction={onRetry}>Play stopped working, so this is the Stage.</InsteadOfPlay>;
}
