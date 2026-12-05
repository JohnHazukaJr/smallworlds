import { describe, expect, it } from 'vitest';
import { sanitizeLook } from './worldLook';
import { deriveLook } from '../ui/worldLook/derive';

const fallback = deriveLook({ id: 'w', hue: 200, title: 'Saltmere', line: '', bible: 'A harbour of ledgers.', storyStance: 'longform' });

describe('sanitizeLook', () => {
  it('keeps every valid choice and marks it as the AI\'s', () => {
    const look = sanitizeLook({
      type: 'Noir', ground: 'night', hue: 412, accentHue: '35', chroma: 'rich', texture: 'grain',
      ornament: 'diamond', dropCap: 'boxed', layout: 'emblem', motif: 'moon'
    }, fallback);
    expect(look).toMatchObject({
      type: 'noir', palette: { ground: 'night', hue: 52, accentHue: 35, chroma: 'rich' }, texture: 'grain',
      ornament: 'diamond', dropCap: 'boxed', cover: { layout: 'emblem', motif: 'moon' }, source: 'ai'
    });
  });

  it('falls back field by field on anything unknown', () => {
    const look = sanitizeLook({ type: 'comic-sans', ground: 7, hue: 'blue', texture: 'velvet' }, fallback);
    expect(look.type).toBe(fallback.type);
    expect(look.palette.ground).toBe(fallback.palette.ground);
    expect(look.palette.hue).toBe(fallback.palette.hue);
    expect(look.texture).toBe(fallback.texture);
    expect(sanitizeLook(null, fallback).cover).toEqual(fallback.cover);
  });
});
