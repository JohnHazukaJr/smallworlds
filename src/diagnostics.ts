/**
 * A local log of what went wrong, for a bug report. Nothing is sent anywhere: the player
 * exports it from Settings and attaches it themselves.
 *
 * Entries hold the error kind, the step that failed, and the message. Never story text: the
 * model's raw reply can quote the story, and this lives in plain localStorage beside an
 * encrypted vault. API keys never enter it; the export names models and provider kinds only.
 */

export const DIAGNOSTICS_KEY = 'small-worlds-diagnostics';
const MAX_ENTRIES = 200;
const MESSAGE_MAX = 300;
/** The same problem again within this window adds to a count instead of a new line. */
const REPEAT_MS = 60_000;

export interface ProblemEntry {
  /** First time, ms since epoch. */
  at: number;
  /** Last time, when it repeated. */
  lastAt?: number;
  count: number;
  /** Classified kind: network, parse, provider, quota… */
  code: string;
  /** The step that failed, e.g. "live memory". */
  context?: string;
  message: string;
}

function read(): ProblemEntry[] {
  try {
    const raw = localStorage.getItem(DIAGNOSTICS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as ProblemEntry[]) : [];
  } catch {
    return [];
  }
}

function write(entries: ProblemEntry[]): void {
  try {
    localStorage.setItem(DIAGNOSTICS_KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)));
  } catch { /* storage full or blocked: diagnostics are never worth an error of their own */ }
}

export function recordProblem(p: { code: string; context?: string; message: string }, now = Date.now()): void {
  const message = p.message.replace(/\s+/g, ' ').trim().slice(0, MESSAGE_MAX);
  const entries = read();
  const last = entries[entries.length - 1];
  if (last && last.code === p.code && last.context === p.context && last.message === message
    && now - (last.lastAt ?? last.at) < REPEAT_MS) {
    last.count += 1;
    last.lastAt = now;
  } else {
    entries.push({ at: now, count: 1, code: p.code, ...(p.context ? { context: p.context } : {}), message });
  }
  write(entries);
}

export function readProblems(): ProblemEntry[] {
  return read();
}

export function clearProblems(): void {
  try {
    localStorage.removeItem(DIAGNOSTICS_KEY);
  } catch { /* nothing to clear */ }
}

/** Problems since `since`, counting repeats. */
export function problemCount(since = 0): number {
  return read().filter((e) => (e.lastAt ?? e.at) >= since).reduce((n, e) => n + e.count, 0);
}

interface ModelRefLike { providerId: string; model: string }
interface ProviderLike { id: string; kind: string; label?: string; baseUrl: string }

/** What to attach to a bug report. Model names and provider kinds, never keys or story text. */
export function diagnosticsReport(settings: {
  providers: ProviderLike[];
  proseModel?: ModelRefLike | null;
  utilityModel?: ModelRefLike | null;
  imageModel?: ModelRefLike | null;
}, appVersion = ''): Record<string, unknown> {
  const describe = (ref?: ModelRefLike | null) => {
    if (!ref) return null;
    const provider = settings.providers.find((p) => p.id === ref.providerId);
    let host = '';
    try { host = provider ? new URL(provider.baseUrl).host : ''; } catch { /* custom URL */ }
    return { model: ref.model, provider: provider?.kind ?? 'unknown', host };
  };
  return {
    app: 'Small Worlds',
    ...(appVersion ? { version: appVersion } : {}),
    exportedAt: new Date().toISOString(),
    userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent,
    models: {
      prose: describe(settings.proseModel),
      utility: describe(settings.utilityModel),
      image: describe(settings.imageModel)
    },
    problems: read()
  };
}
