/**
 * The site can stand behind a sign-in of its host's own (Cloudflare Access). The copy kept for
 * offline goes on opening after that runs out, while everything fetched from the site is refused.
 */

/** Never answered from the offline copy, so the host gets to ask for the sign-in here. */
export const SIGN_IN_PATH = '/api/signin';

/** Whether the host wants a sign-in before it hands out anything more. */
export async function signInExpired(): Promise<boolean> {
  try {
    const res = await fetch(SIGN_IN_PATH, { redirect: 'manual', cache: 'no-store' });
    return res.type === 'opaqueredirect';
  } catch {
    return false;
  }
}

/** Signed in, the host sends you back to that address, which is the app's start page. */
export function leaveSignInPath(): void {
  if (window.location.pathname === SIGN_IN_PATH) window.history.replaceState(null, '', `/${window.location.search}${window.location.hash}`);
}
