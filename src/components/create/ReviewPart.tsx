import type { ReactNode } from 'react';
import { Card } from '../../ui/kit';

/** One part of the finished world on the last screen: closed, it says what is there; open, it can be edited. */
export function ReviewPart({ id, title, summary, open, onToggle, children }: {
  id: string;
  title: string;
  summary: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <Card id={`part-${id}`} className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="ui-control flex w-full items-baseline justify-between gap-4 rounded-lg border-0 bg-transparent p-4 text-left cursor-pointer"
      >
        <span className="flex flex-col gap-1 min-w-0">
          <span className="text-lg font-semibold text-fg">{title}</span>
          {!open && <span className="text-sm text-fg-muted line-clamp-2">{summary}</span>}
        </span>
        <span className="shrink-0 text-sm text-fg-muted">{open ? 'Close' : 'Open'}</span>
      </button>
      {open && <div className="flex flex-col gap-4 px-4 pb-4">{children}</div>}
    </Card>
  );
}
