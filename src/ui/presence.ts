/**
 * Who is on the Stage and who is speaking. Pure, so the Stage view stays thin.
 */

/** Who came and who went between two lists of people present. */
export function presenceChange(prev: readonly string[], next: readonly string[]): { arrived: string[]; left: string[] } {
  const before = new Set(prev);
  const after = new Set(next);
  return {
    arrived: next.filter((id) => !before.has(id)),
    left: prev.filter((id) => !after.has(id))
  };
}

/**
 * The index of the first entry of the latest reply: everything after the player's last line.
 * When the player's line is the last thing on the page, that line itself is shown.
 */
export function latestReplyStart(roles: readonly string[]): number {
  let lastUser = -1;
  roles.forEach((role, i) => { if (role === 'user') lastUser = i; });
  if (lastUser === -1) return roles.length > 0 ? Math.max(0, roles.length - 1) : 0;
  return lastUser === roles.length - 1 ? lastUser : lastUser + 1;
}

/**
 * Where to start reading when the reply changes: a reply that grew (Continue) opens at its
 * first new line; a new reply opens at its first line. Like a book, never at the end.
 */
export function replyStartIndex(before: readonly string[], after: readonly string[]): number {
  const grew = before.length > 0 && after.length > before.length && before.every((k, i) => after[i] === k);
  return grew ? before.length : 0;
}

/** Who stands on the Stage: everyone, or in spotlight only the speaker (everyone until someone speaks). */
export function onStage<T extends { id: string }>(shown: T[], speaking: string | undefined, spotlight: boolean): T[] {
  if (!spotlight || !speaking) return shown;
  const one = shown.filter((p) => p.id === speaking);
  return one.length ? one : shown;
}

/** The person speaking at a line, or the last one who spoke before it. */
export function speakerAt(lines: ReadonlyArray<{ speakerId?: string }>, index: number): string | undefined {
  for (let i = Math.min(index, lines.length - 1); i >= 0; i--) {
    const id = lines[i]?.speakerId;
    if (id) return id;
  }
  return undefined;
}

/** The next line to show, or null when the reply has been read to its end. */
export function stepLine(index: number, total: number): number | null {
  return index + 1 < total ? index + 1 : null;
}

/** An identity for the latest reply, so stepping restarts when a new one arrives. */
export function replyKey(keys: readonly string[]): string {
  return keys.length === 0 ? '' : `${keys[0]}…${keys.length}`;
}

/**
 * The people on the Stage, in a steady order: the order they joined the scene.
 * Leavers stay in their slot while they fade out.
 */
export function stageOrder(present: readonly string[], leaving: readonly string[], previous: readonly string[]): string[] {
  const keep = new Set([...present, ...leaving]);
  const ordered = previous.filter((id) => keep.has(id));
  for (const id of present) if (!ordered.includes(id)) ordered.push(id);
  return ordered;
}
