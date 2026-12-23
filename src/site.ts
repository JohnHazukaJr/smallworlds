import { create } from 'zustand';

/**
 * How this page stands with the site it came from. The copy kept for offline opens without asking
 * the site, so a page can be older than the app without anyone noticing. It also goes on opening when
 * the sign-in the host puts in front of the site (Cloudflare Access) has run out, and nothing new
 * can come in until someone signs in again.
 */

/** Never answered from the offline copy, so the host gets to ask for the sign-in here. */
export const SIGN_IN_PATH = '/api/signin';
/** Long enough for a slow phone connection. */
const ASK_MS = 8000;

/** What the site answers: it wants a sign-in first, it is there, or it can't be reached. */
export async function askSite(): Promise<'sign-in' | 'there' | 'away'> {
  try {
    const res = await fetch(SIGN_IN_PATH, { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(ASK_MS) });
    return res.type === 'opaqueredirect' ? 'sign-in' : 'there';
  } catch {
    return 'away';
  }
}

/** Signed in, the host sends you back to that address, which is the app's start page. */
export function leaveSignInPath(): void {
  if (window.location.pathname === SIGN_IN_PATH) window.history.replaceState(null, '', `/${window.location.search}${window.location.hash}`);
}

/** The offline copy was replaced by a newer version than the one this page runs. */
export const useSite = create<{ updated: boolean }>(() => ({ updated: false }));

/** Whether the start page kept for offline now begins another version than this page did. */
export function isNewer(startPage: string, runningScript: string | null | undefined): boolean {
  return !!runningScript && /<script[^>]+src=/.test(startPage) && !startPage.includes(runningScript);
}

/** Notice when a new version takes over behind this page. */
export function watchForUpdates(): void {
  const workers = navigator.serviceWorker as ServiceWorkerContainer | undefined;
  workers?.addEventListener('controllerchange', () => {
    const running = document.querySelector('script[type="module"][src]')?.getAttribute('src');
    void fetch('/').then((res) => res.text()).then((page) => {
      if (isNewer(page, running)) useSite.setState({ updated: true });
    }, () => undefined);
  });
}
