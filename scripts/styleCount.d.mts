export interface StyleCounts { inline: number; colors: number; fontSize: number; arbitrary: number }
export const COLOR_ALLOWED: string[];
export const ARBITRARY_ALLOWED: string[];
export function isBudgeted(path: string): boolean;
export function countStyle(path: string, text: string): StyleCounts;
