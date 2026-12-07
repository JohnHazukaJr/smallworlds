export type ViewportBand = 'compact' | 'regular' | 'wide';

/** iPhone / Fold cover. */
export const COMPACT_MAX = 599;
/** Fold inner / small tablet. Wide (rail) starts at 960. */
export const REGULAR_MAX = 959;
/** Hide tab labels below this width so six items fit on a cover screen. */
export const TAB_LABEL_MIN = 360;
/** Tab bar content height, not including safe-area. */
export const TAB_BAR_HEIGHT = 58;
/** Write-header extras need this much vertical room (Fold 8 inner landscape is ~616). */
export const TALL_CHROME_MIN = 700;
export const KEYBOARD_COVER_PX = 40;

export function bandForWidth(width: number): ViewportBand {
  if (width < 600) return 'compact';
  if (width < 960) return 'regular';
  return 'wide';
}

/** Bottom tabs, no 226px rail. */
export function phoneChrome(band: ViewportBand): boolean {
  return band !== 'wide';
}

/** Cast / Places / Onboard stack the list above the editor. */
export function editorsStacked(band: ViewportBand): boolean {
  return band === 'compact';
}

/** Bottom sheet instead of a right-side panel. */
export function sheetsFromBottom(band: ViewportBand): boolean {
  return band === 'compact';
}

/** Open Fold (and a small tablet) reads as a book. The keyboard, and a short Fold landscape, return to the scroll. */
export function bookStageOpen(band: ViewportBand, keyboardOpen: boolean, height = TALL_CHROME_MIN): boolean {
  return band === 'regular' && !keyboardOpen && height >= TALL_CHROME_MIN;
}

/** Direct / End episode / mood chips overflow — use a More sheet. */
export function shortStoryChrome(band: ViewportBand, height: number): boolean {
  return band === 'compact' || height < TALL_CHROME_MIN;
}

/** The desktop navigation rail. */
export const RAIL_WIDTH = 226;
/** Width the story area needs before the composer can sit beside the story. */
export const COMPOSER_BESIDE_MIN = 720;

/**
 * A short, wide story area (an open Fold on its side, a phone on its side): stacked, the story
 * and the composer each got a sliver of height while the sides sat empty. Side by side, both
 * get the full height.
 */
export function composerBeside(width: number, height: number, rail: boolean): boolean {
  const room = width - (rail ? RAIL_WIDTH : 0);
  return height < TALL_CHROME_MIN && room >= COMPOSER_BESIDE_MIN;
}

/** A programmatic pin-to-bottom is not a hand scroll, so it must not hide the story bar. */
export function tuckSceneHudOnScroll(scrollPinned: boolean): boolean {
  return !scrollPinned;
}

export function tabBarInset(visible: boolean): string {
  // --tabbar-h is set in global.css: a very short screen gets a slimmer bar.
  return visible ? `calc(var(--tabbar-h, ${TAB_BAR_HEIGHT}px) + env(safe-area-inset-bottom))` : '0px';
}

export function measureViewport(win: {
  innerWidth: number;
  innerHeight: number;
  visualViewport?: { height: number; offsetTop: number } | null;
}): {
  width: number;
  height: number;
  band: ViewportBand;
  keyboardOffset: number;
  keyboardOpen: boolean;
} {
  const width = win.innerWidth;
  const height = win.innerHeight;
  const vv = win.visualViewport;
  const covered = vv ? Math.max(0, height - vv.height - vv.offsetTop) : 0;
  const keyboardOffset = covered > KEYBOARD_COVER_PX ? covered : 0;
  return {
    width,
    height,
    band: bandForWidth(width),
    keyboardOffset,
    keyboardOpen: keyboardOffset > 0
  };
}
