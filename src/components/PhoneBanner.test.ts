import { describe, expect, it } from 'vitest';
import type { TextMessage } from '../types';
import { bannerMessage } from './PhoneBanner';

const m = (id: string, at: number, over: Partial<TextMessage> = {}): TextMessage =>
  ({ id, worldId: 'w', characterId: 'l', from: 'them', text: 'hey', createdAt: at, ...over });

describe('the phone notification', () => {
  it('is the newest unread text that came in since the story opened, until dismissed', () => {
    const list = [m('old', 5), m('a', 20), m('b', 30), m('read', 40, { read: true }), m('mine', 50, { from: 'player' })];
    expect(bannerMessage(list, 10, new Set())?.id).toBe('b');
    expect(bannerMessage(list, 10, new Set(['b']))?.id).toBe('a');
    expect(bannerMessage(list, 10, new Set(['a', 'b']))).toBeNull();
  });

  it('is not for one that is on a page of the story', () => {
    expect(bannerMessage([m('a', 20), m('page', 30, { fromTurn: 't' })], 10, new Set())?.id).toBe('a');
  });

  it('goes with a message that is taken back', () => {
    const list = [m('a', 20), m('b', 30, { unsent: { seen: false } })];
    expect(bannerMessage(list, 10, new Set(), new Set(['b']))?.id).toBe('b');
    expect(bannerMessage(list, 10, new Set())?.id).toBe('a');
  });
});
