import { useEffect, useRef } from 'react';
import type { WorldLook } from '../types';
import { Button } from '../ui/kit';
import { Cover, Ornament } from '../ui/worldLook';

/**
 * The moment a world is finished: its cover settles into place, the ornament draws on, and the
 * title arrives. A plain fade under reduced motion.
 */
export function WorldReveal({
  look, title, line, note, onContinue
}: {
  look: WorldLook;
  title: string;
  line: string;
  /** What the build found and fixed, in a sentence. */
  note?: string;
  onContinue: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    return () => { if (el?.open) el.close(); };
  }, []);

  return (
    <dialog
      ref={ref}
      className="world-reveal"
      aria-labelledby="world-reveal-title"
      onCancel={(e) => { e.preventDefault(); onContinue(); }}
    >
      <div className="world-reveal-body">
        <div className="world-reveal-cover">
          <Cover look={look} title={title} line={line} motifSize={88} />
        </div>
        <div className="world-reveal-ornament"><Ornament kind={look.ornament === 'none' ? 'rule' : look.ornament} width={140} /></div>
        <p className="world-reveal-kicker">Your world is ready</p>
        <h2 id="world-reveal-title" className="world-reveal-title">{title}</h2>
        {note && <p className="world-reveal-note">{note}</p>}
        <Button variant="primary" size="lg" autoFocus onClick={onContinue}>Look it over</Button>
      </div>
    </dialog>
  );
}
