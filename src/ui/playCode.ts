let coming: Promise<typeof import('./PlayView')> | null = null;

/**
 * Play's own piece of the code. It is read as the app opens, when Play is switched on: once a new
 * version takes over behind an open page, the files of the page's own version are gone.
 */
export function loadPlay(): Promise<typeof import('./PlayView')> {
  if (!coming) {
    coming = import('./PlayView');
    coming.catch(() => { coming = null; });
  }
  return coming;
}
