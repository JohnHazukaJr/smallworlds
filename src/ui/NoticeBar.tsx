import type { ReactNode } from 'react';
import { Button, cx } from './kit';

/** One line that says what is up, with the one thing to do about it. `boxed` stands by itself on a page. */
export function NoticeBar({ children, action, onAction, boxed = false }: { children: ReactNode; action: string; onAction: () => void; boxed?: boolean }) {
  return (
    <div role="status" className={cx('flex flex-wrap items-center gap-3 border-line bg-surface px-4 py-2 text-sm text-fg', boxed ? 'rounded-md border' : 'border-b')}>
      <span>{children}</span>
      <Button size="sm" onClick={onAction}>{action}</Button>
    </div>
  );
}
