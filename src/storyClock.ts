/**
 * Story time in words. Pure.
 */

/** How long ago something was, as someone would say it. */
export function agoPhrase(days: number): string {
  const n = Math.floor(days);
  if (n <= 0) return 'earlier today';
  if (n === 1) return 'yesterday';
  if (n < 7) return `${n} days ago`;
  if (n < 14) return 'last week';
  if (n < 60) return `${Math.round(n / 7)} weeks ago`;
  if (n < 365) return `${Math.round(n / 30)} months ago`;
  const years = Math.round(n / 365);
  return years <= 1 ? 'a year ago' : `${years} years ago`;
}

/** How far off something is. */
export function aheadPhrase(days: number): string {
  const n = Math.floor(days);
  if (n <= 0) return 'today';
  return n === 1 ? 'tomorrow' : `in ${n} days`;
}
