import type { EpisodeGuest } from '../types';

/** What is known of a background person: who they are here, what they are like, what they remember of you. */
export function WalkOnCard({ g }: { g: EpisodeGuest }) {
  const who = [g.role?.trim(), g.age?.trim()].filter(Boolean).join(', ');
  const past = g.past ?? [];
  return (
    <div className="flex flex-col gap-3 text-sm text-fg">
      {who && <p className="m-0 text-fg-muted">{who}</p>}
      <p className="m-0">{g.brief.trim() || 'Nothing is known about them yet.'}</p>
      {past.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="font-medium">Remembers</span>
          <ul className="m-0 flex flex-col gap-1 pl-5 text-fg-muted">{past.map((line) => <li key={line}>{line}</li>)}</ul>
        </div>
      )}
    </div>
  );
}
