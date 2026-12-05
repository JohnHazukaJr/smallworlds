import { describe, expect, it } from 'vitest';
import { aiMayRewrite, fingerprint, originOf, stampAiWrite, stampAuthorWrite, stampDrafted } from './provenance';

describe('fingerprint', () => {
  it('ignores whitespace and tells real edits apart', () => {
    expect(fingerprint('A  port\n where')).toBe(fingerprint('A port where'));
    expect(fingerprint('A port where')).not.toBe(fingerprint('A port, where'));
  });
});

describe('originOf', () => {
  it('reads empty, drafted, and author text', () => {
    const marks = stampDrafted(undefined, { summary: 'Keeps the books.' });
    expect(originOf(marks, 'summary', '')).toBe('empty');
    expect(originOf(marks, 'summary', 'Keeps the books.')).toBe('drafted');
    expect(originOf(marks, 'summary', 'Keeps the books, badly.')).toBe('author');
    expect(originOf(undefined, 'summary', 'Written by hand.')).toBe('author');
    expect(aiMayRewrite(marks, 'summary', 'Keeps the books.')).toBe(true);
  });
});

describe('stampAiWrite', () => {
  it('claims fields that were empty or the AI\'s, never the author\'s', () => {
    const marks = stampDrafted(undefined, { secrets: 'Owes the Guild.' });
    const before = { summary: 'Mine.', secrets: 'Owes the Guild.', fears: '' };
    const after = { summary: 'Mine, and more.', secrets: 'Owes the Guild twice over.', fears: 'Deep water.' };
    const next = stampAiWrite(marks, before, after);
    expect(originOf(next, 'summary', after.summary)).toBe('author');
    expect(originOf(next, 'secrets', after.secrets)).toBe('drafted');
    expect(originOf(next, 'fears', after.fears)).toBe('drafted');
  });

  it('keeps marks for fields this write did not cover', () => {
    const marks = stampDrafted(undefined, { backstory: 'Born at sea.' });
    const next = stampAiWrite(marks, { fears: '' }, { fears: 'Fire.' });
    expect(originOf(next, 'backstory', 'Born at sea.')).toBe('drafted');
  });
});

describe('stampAuthorWrite', () => {
  it('hands approved fields to the author', () => {
    const marks = stampDrafted(undefined, { summary: 'A.', fears: 'B.' });
    const next = stampAuthorWrite(marks, ['summary']);
    expect(originOf(next, 'summary', 'A.')).toBe('author');
    expect(originOf(next, 'fears', 'B.')).toBe('drafted');
  });
});
