/** Refuse imports before JSON.parse. */
export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

export function importTooLarge(file: File): boolean {
  return file.size > MAX_IMPORT_BYTES;
}

export const IMPORT_TOO_LARGE = 'That file is over 50 MB. Imports are limited to 50 MB.';
