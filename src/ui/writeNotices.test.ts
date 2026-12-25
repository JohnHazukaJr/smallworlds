import { describe, expect, it } from 'vitest';
import {
  abortWriteNotice,
  NOTICE_ADD_MODEL,
  noticeNavAction
} from './writeNotices';

describe('abortWriteNotice', () => {
  it('says the line was not applied when nothing landed', () => {
    expect(abortWriteNotice(0)).toMatch(/Stopped before any reply.*was not applied/);
  });

  it('says what was written stays when a reply landed', () => {
    expect(abortWriteNotice(2)).toBe('Stopped. What was written stays.');
  });
});

describe('noticeNavAction', () => {
  it('is null for stop copy', () => {
    expect(noticeNavAction(abortWriteNotice(0))).toBeNull();
    expect(noticeNavAction('Fix the checklist above, or press Write anyway.')).toBeNull();
  });

  it('routes Settings only for that notice', () => {
    expect(noticeNavAction(NOTICE_ADD_MODEL)).toEqual({ label: 'Settings', screen: 'settings' });
  });
});
