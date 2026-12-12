import type { TurnBeat } from '../types';

/**
 * Planning text a model wrote into the story: a label like "**Turn size:** short moment…",
 * a markdown heading, or the names of the instructions themselves. Nobody in the world says
 * these, so they come out in code rather than by another prompt rule.
 *
 * A bold speaker label ("**Rosa:**") is how some models write dialogue, so a label counts only
 * when it reads like a note: a capitalised word and lower-case words after it ("Turn size",
 * "Scene note"), or one of a few planning words on its own.
 */
export const META_LABEL =
  /\*\*\s*(?:[A-Z][a-z]+(?:\s+[a-z][a-z'-]*)+|Note|Notes|OOC|Beat|Pacing|Planning|Direction|Intent|Plan|Summary|Turn)\s*:\s*\*\*|\*\*\s*(?:[A-Z][a-z]+(?:\s+[a-z][a-z'-]*)+|Note|Notes|OOC|Beat|Pacing|Planning|Direction|Intent|Plan|Summary|Turn)\s*\*\*\s*:/;

const HEADING = /^\s*#{1,6}\s/;
const PLANNING = /\b(?:turn size|plot targets?|world bible|narrator rules?|story shape|tone and texture)\b|[[(]\s*ooc\b/i;

function sentences(line: string): string[] {
  return line.match(/[^.!?]+[.!?]*["”’)*]*\s*/g) ?? [line];
}

/** The text without planning labels, headings, and sentences naming the instructions; empty when that was all of it. */
export function withoutMeta(text: string): string {
  const lines = text.split('\n').flatMap((line) => {
    if (HEADING.test(line)) return [];
    let out = line;
    const label = META_LABEL.exec(out);
    if (label) out = out.slice(0, label.index).trimEnd();
    if (PLANNING.test(out)) out = sentences(out).filter((s) => !PLANNING.test(s)).join('').trimEnd();
    // A line that was all planning goes; a blank line the text had stays.
    return out.trim() || !line.trim() ? [out] : [];
  });
  const scrubbed = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return scrubbed === text.trim() ? text : scrubbed;
}

/** The text without planning labels, headings, and sentences naming the instructions. The original when nothing would be left. */
export function scrubMeta(text: string): string {
  return withoutMeta(text) || text;
}

/** The beats without planning text, or null when there was none. Beats left empty go. */
export function scrubBeats(beats: TurnBeat[]): TurnBeat[] | null {
  let changed = false;
  const out: TurnBeat[] = [];
  for (const b of beats) {
    const text = withoutMeta(b.text);
    if (text === b.text) {
      out.push(b);
      continue;
    }
    changed = true;
    if (text) out.push({ ...b, text });
  }
  return changed && out.length > 0 ? out : null;
}
