import { useEffect, useState } from 'react';
import { askSite, SIGN_IN_PATH, useSite } from '../site';
import { NoticeBar } from './NoticeBar';

/** On the shelf: a newer version to load, or a sign-in without which none can come. */
export function SiteNotice() {
  const updated = useSite((s) => s.updated);
  const [signedOut, setSignedOut] = useState(false);
  useEffect(() => {
    let live = true;
    void askSite().then((says) => { if (live) setSignedOut(says === 'sign-in'); });
    return () => { live = false; };
  }, []);
  if (updated) {
    return (
      <NoticeBar boxed action="Reload" onAction={() => window.location.reload()}>
        A newer version of Small Worlds is ready.
      </NoticeBar>
    );
  }
  if (signedOut) {
    return (
      <NoticeBar boxed action="Sign in" onAction={() => window.location.assign(SIGN_IN_PATH)}>
        Your sign-in to this site has expired. Your worlds still open, but updates can’t arrive.
      </NoticeBar>
    );
  }
  return null;
}
