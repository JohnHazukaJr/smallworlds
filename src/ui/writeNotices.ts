import type { Screen } from '../store/app';

export const NOTICE_ADD_MODEL = 'Add a writing model in Settings first.';

/** Copy after Stop. One reply: what landed stays, and nothing is queued behind it. */
export function abortWriteNotice(beatsCompleted: number): string {
  return beatsCompleted <= 0 ? 'Stopped before any reply — your line was not applied.' : 'Stopped. What was written stays.';
}

/** Only attach a nav chip when the notice is about that destination. */
export function noticeNavAction(notice: string): { label: string; screen: Screen } | null {
  if (notice === NOTICE_ADD_MODEL) return { label: 'Settings', screen: 'settings' };
  return null;
}
