import { describe, expect, it } from 'vitest';
import {
  bandForWidth,
  bookStageOpen,
  composerBeside,
  editorsStacked,
  measureViewport,
  phoneChrome,
  sheetsFromBottom,
  shortStoryChrome,
  tabBarInset,
  tuckSceneHudOnScroll
} from './viewport';

describe('bandForWidth', () => {
  it('marks iPhone and Fold cover as compact', () => {
    expect(bandForWidth(320)).toBe('compact');
    expect(bandForWidth(375)).toBe('compact');
    expect(bandForWidth(390)).toBe('compact');
    expect(bandForWidth(430)).toBe('compact');
    expect(bandForWidth(360)).toBe('compact');
    expect(bandForWidth(599)).toBe('compact');
  });

  it('marks Fold inner as regular', () => {
    expect(bandForWidth(600)).toBe('regular');
    expect(bandForWidth(645)).toBe('regular');
    expect(bandForWidth(752)).toBe('regular');
    expect(bandForWidth(816)).toBe('regular');
    expect(bandForWidth(959)).toBe('regular');
  });

  it('marks desktop as wide', () => {
    expect(bandForWidth(960)).toBe('wide');
    expect(bandForWidth(1280)).toBe('wide');
  });
});

describe('chrome helpers', () => {
  it('uses tabs on compact and regular, rail only on wide', () => {
    expect(phoneChrome('compact')).toBe(true);
    expect(phoneChrome('regular')).toBe(true);
    expect(phoneChrome('wide')).toBe(false);
  });

  it('stacks editors only on compact', () => {
    expect(editorsStacked('compact')).toBe(true);
    expect(editorsStacked('regular')).toBe(false);
    expect(editorsStacked('wide')).toBe(false);
  });

  it('opens a book on the Fold inner screen and keeps other devices scrolling', () => {
    expect(bookStageOpen(bandForWidth(390), false)).toBe(false);
    expect(bookStageOpen(bandForWidth(752), false)).toBe(true);
    expect(bookStageOpen(bandForWidth(884), false)).toBe(true);
    expect(bookStageOpen(bandForWidth(1280), false)).toBe(false);
    expect(bookStageOpen(bandForWidth(752), true)).toBe(false);
    expect(bookStageOpen(bandForWidth(884), true)).toBe(false);
    expect(bookStageOpen(bandForWidth(752), false, 616)).toBe(false);
    expect(bookStageOpen(bandForWidth(884), false, 715)).toBe(true);
  });

  it('docks sheets to the bottom only on compact', () => {
    expect(sheetsFromBottom('compact')).toBe(true);
    expect(sheetsFromBottom('regular')).toBe(false);
  });

  it('uses a More sheet on compact or short Fold landscape', () => {
    expect(shortStoryChrome('compact', 844)).toBe(true);
    expect(shortStoryChrome('regular', 616)).toBe(true);
    expect(shortStoryChrome('regular', 715)).toBe(false);
    expect(shortStoryChrome('wide', 800)).toBe(false);
  });

  it('does not tuck the story bar while a scroll is pinned', () => {
    expect(tuckSceneHudOnScroll(true)).toBe(false);
    expect(tuckSceneHudOnScroll(false)).toBe(true);
  });

  it('reserves tab-bar + safe area when the bar is showing', () => {
    expect(tabBarInset(true)).toContain('58px');
    expect(tabBarInset(false)).toBe('0px');
  });
});

describe('measureViewport', () => {
  it('reports keyboard cover from visualViewport', () => {
    const closed = measureViewport({ innerWidth: 390, innerHeight: 844, visualViewport: { height: 844, offsetTop: 0 } });
    expect(closed.keyboardOpen).toBe(false);
    const open = measureViewport({ innerWidth: 390, innerHeight: 844, visualViewport: { height: 500, offsetTop: 0 } });
    expect(open.keyboardOpen).toBe(true);
    expect(open.keyboardOffset).toBe(344);
  });
});

describe('composerBeside', () => {
  it('puts the composer beside the story on a short, wide screen', () => {
    expect(composerBeside(900, 616, false)).toBe(true); // open Fold on its side
    expect(composerBeside(844, 390, false)).toBe(true); // phone on its side
    expect(composerBeside(960, 640, true)).toBe(true); // 734 beside the rail
  });

  it('keeps it under the story when the screen is tall or too narrow', () => {
    expect(composerBeside(884, 880, false)).toBe(false); // open Fold upright
    expect(composerBeside(980, 780, true)).toBe(false);
    expect(composerBeside(700, 500, false)).toBe(false);
    expect(composerBeside(900, 560, true)).toBe(false); // 674 beside the rail
  });
});
