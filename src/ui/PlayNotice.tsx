import { useEffect, useState, type ReactNode } from 'react';
import { askSite, SIGN_IN_PATH } from '../site';
import { NoticeBar } from './NoticeBar';
import { StageView, type StageProps } from './StageView';

/** The Stage in Play's place, with the reason above it. */
function InsteadOfPlay({ stage, ...notice }: { stage: StageProps; children: ReactNode; action: string; onAction: () => void }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <NoticeBar {...notice} />
      <div className="min-h-0 flex-1"><StageView {...stage} /></div>
    </div>
  );
}

const reload = () => window.location.reload();

/**
 * What there is of Play when its code can't be had: without a connection, after an update that this
 * page is older than, or once the site's own sign-in has run out. Loading the page again mends the
 * first two. It can't mend the last: the offline copy answers, and nobody is asked to sign in.
 */
export function PlayUnfetched({ stage }: { stage: StageProps }) {
  const [site, setSite] = useState<Awaited<ReturnType<typeof askSite>>>('away');
  useEffect(() => {
    let live = true;
    void askSite().then((says) => { if (live) setSite(says); });
    return () => { live = false; };
  }, []);
  if (site === 'sign-in') {
    return (
      <InsteadOfPlay stage={stage} action="Sign in" onAction={() => window.location.assign(SIGN_IN_PATH)}>
        Your sign-in to this site has expired, so Play couldn’t be downloaded. This is the Stage.
      </InsteadOfPlay>
    );
  }
  return (
    <InsteadOfPlay stage={stage} action="Reload" onAction={reload}>
      {site === 'there'
        ? 'Small Worlds was updated while this page was open. Reload to open Play. Until then this is the Stage.'
        : 'Play couldn’t be downloaded, so this is the Stage. Check your connection, then reload.'}
    </InsteadOfPlay>
  );
}

/** What there is of Play when it stopped with an error. */
export function PlayBroken({ stage, onRetry }: { stage: StageProps; onRetry: () => void }) {
  return <InsteadOfPlay stage={stage} action="Try again" onAction={onRetry}>Play stopped working, so this is the Stage.</InsteadOfPlay>;
}
