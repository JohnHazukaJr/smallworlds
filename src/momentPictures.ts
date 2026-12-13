import type { ChapterIllustration } from './types';

/** Moment pictures a chapter may get by default, and at most. */
export const MOMENT_PICTURES_DEFAULT = 1;
export const MOMENT_PICTURES_MAX = 3;

export function momentCap(raw: unknown): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw) : MOMENT_PICTURES_DEFAULT;
  return Math.max(1, Math.min(MOMENT_PICTURES_MAX, n));
}

/** Pictures this chapter already got on its own. Pictures made by hand don't count. */
export function autoPictureCount(illustrations: readonly ChapterIllustration[] | undefined): number {
  return (illustrations ?? []).filter((p) => p.auto).length;
}

/** Who joined the scene during a reply. The player never counts. */
export function arrivals(before: readonly string[], after: readonly string[], playerId?: string): string[] {
  const had = new Set(before);
  return after.filter((id) => !had.has(id) && id !== playerId);
}

/**
 * Whether a reply earns a picture of its own: only when turned on, under the chapter's cap,
 * and when something happened (the turn was planned to change the scene, or someone arrived).
 */
export function momentPictureDue(opts: {
  enabled: boolean;
  hasImageModel: boolean;
  planKind: string | null;
  arrived: number;
  autoCount: number;
  cap: number;
}): boolean {
  if (!opts.enabled || !opts.hasImageModel) return false;
  if (opts.autoCount >= opts.cap) return false;
  return opts.planKind === 'happen' || opts.arrived > 0;
}

/** The text of the reply to picture: what came after the player's last line, kept short. */
export function momentPassage(turns: ReadonlyArray<{ role: string; text: string }>, maxChars = 1400): string {
  let start = 0;
  turns.forEach((t, i) => { if (t.role === 'user') start = i + 1; });
  const text = turns.slice(start).map((t) => t.text.trim()).filter(Boolean).join('\n\n');
  return text.length > maxChars ? text.slice(text.length - maxChars) : text;
}
