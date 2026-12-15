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

  it('a size line written into the story is read and taken out', () => {
    const tail = splitAuthorReply('@narration\nThe fridge hums.\n\nSize: small');
    expect(tail.scene).toBe('@narration\nThe fridge hums.');
    expect(tail.size).toBe('small');
    const inLine = splitAuthorReply('@Ada\n*looks up* "What were you looking for?" Size: small');
    expect(inLine.scene).toBe('@Ada\n*looks up* "What were you looking for?"');
    expect(splitAuthorReply('<plan>x</plan><scene>@narration\nRain.</scene>\n**Size:** big').scene).toBe('@narration\nRain.');
  });

  it('keeps only what is inside the scene tags', () => {
    expect(splitAuthorReply('<plan>x\nSize: big</plan>\nHere it is:\n<scene>\n@narration\nRain.\n</scene>\nHope that works.').scene)
      .toBe('@narration\nRain.');
  });

  it('a finished reply whose plan never closed keeps the scene from its first tag', () => {
    const r = splitAuthorReply('<plan>Ada wants the ledger.\nSize: moves\n\n@narration\nRain.\n@Ada\n"Read it."');
    expect(r.scene).toBe('@narration\nRain.\n@Ada\n"Read it."');
    expect(r.plan).toBe('Ada wants the ledger.\nSize: moves');
    expect(splitAuthorReply('<plan>Ada wants the ledger.\n@narration\nRain.', true).scene).toBe('');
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
