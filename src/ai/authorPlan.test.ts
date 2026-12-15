import { describe, expect, it } from 'vitest';
import { sizeOf, splitAuthorReply } from './authorPlan';

const full = [
  '<plan>',
  'Brannoc: knows Rowan saw the ledger; wants out; makes a joke and leaves.',
  'Ada: watches him go.',
  'Size: moves',
  '</plan>',
  '<scene>',
  '@narration',
  'The door bangs.',
  '</scene>'
].join('\n');

describe('splitAuthorReply', () => {
  it('keeps the plan out of the scene and reads its size', () => {
    const r = splitAuthorReply(full);
    expect(r.scene).toBe('@narration\nThe door bangs.');
    expect(r.plan).toContain('Brannoc: knows Rowan saw the ledger');
    expect(r.plan).not.toContain('<');
    expect(r.size).toBe('moves');
  });

  it('shows nothing while the plan is still being written', () => {
    expect(splitAuthorReply('<plan>\nBrannoc: wants out', true).scene).toBe('');
    expect(splitAuthorReply('  <pl', true).scene).toBe('');
    expect(splitAuthorReply('<', true).scene).toBe('');
  });

  it('holds back a tag cut off mid-stream', () => {
    const r = splitAuthorReply('<plan>x</plan>\n<sce', true);
    expect(r.scene).toBe('');
    const r2 = splitAuthorReply('<plan>x</plan>\n<scene>\n@narration\nRain.\n</sc', true);
    expect(r2.scene).toBe('@narration\nRain.');
  });

  it('treats everything as the scene when the model skips the plan', () => {
    expect(splitAuthorReply('@narration\nRain on the glass.').scene).toBe('@narration\nRain on the glass.');
    expect(splitAuthorReply('<scene>@narration\nRain.</scene>').scene).toBe('@narration\nRain.');
  });

  it('works without a scene tag after the plan', () => {
    expect(splitAuthorReply('<plan>Size: small</plan>\n@narration\nRain.').scene).toBe('@narration\nRain.');
  });

  it('a plan that never closes yields no scene, not the plan as prose', () => {
    expect(splitAuthorReply('<plan>Brannoc wants out. Size: big').scene).toBe('');
  });

  it('an unclosed plan still ends where the scene opens', () => {
    const r = splitAuthorReply('<plan>Brannoc wants out.\nSize: big\n<scene>\n@narration\nHe goes.</scene>');
    expect(r.scene).toBe('@narration\nHe goes.');
    expect(r.size).toBe('big');
  });
});

describe('sizeOf', () => {
  it('reads the size line however it is marked up', () => {
    expect(sizeOf('Size: big')).toBe('big');
    expect(sizeOf('**Size:** small')).toBe('small');
    expect(sizeOf('nothing here')).toBeUndefined();
  });
});
