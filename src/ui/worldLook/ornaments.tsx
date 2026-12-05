import type { WorldCoverMotif, WorldOrnament } from '../../types';

/**
 * A world's ornament: the mark at a chapter opening and between scenes. Drawn in the world's
 * accent through currentColor, decorative to screen readers.
 */
export function Ornament({ kind, width = 120, className }: { kind: WorldOrnament; width?: number; className?: string }) {
  if (kind === 'none') return null;
  const h = 24;
  const common = { width, height: (h * width) / 120, viewBox: '0 0 120 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' as const, 'aria-hidden': true, className };
  switch (kind) {
    case 'rule':
      return <svg {...common}><path d="M20 12h80" /><path d="M56 12h8" strokeWidth={2.4} /></svg>;
    case 'fleuron':
      return (
        <svg {...common}>
          <path d="M14 12h30M76 12h30" />
          <path d="M60 4c-6 4-6 12 0 16 6-4 6-12 0-16z" />
          <path d="M60 12c-5-3-10-3-13 0 3 3 8 3 13 0zM60 12c5-3 10-3 13 0-3 3-8 3-13 0z" />
        </svg>
      );
    case 'asterism':
      return (
        <svg {...common} fill="currentColor" stroke="none">
          {[[60, 7], [53, 17], [67, 17]].map(([x, y]) => (
            <path key={`${x}-${y}`} d={`M${x} ${y - 3.5}l1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1z`} />
          ))}
        </svg>
      );
    case 'knot':
      return (
        <svg {...common}>
          <path d="M18 12h26M76 12h26" />
          <path d="M50 12c0-5 5-8 10-4s10 8 10 4-5-8-10-4-10 8-10 4z" />
        </svg>
      );
    case 'wave':
      return <svg {...common}><path d="M16 12c6-6 10 6 16 0s10 6 16 0 10 6 16 0 10 6 16 0 10 6 16 0 10 6 16 0" /></svg>;
    case 'stars':
      return (
        <svg {...common} fill="currentColor" stroke="none">
          <circle cx="36" cy="12" r="1" /><circle cx="48" cy="9" r="1.4" /><circle cx="84" cy="12" r="1" /><circle cx="72" cy="15" r="1.4" />
          <path d="M60 4l1.8 6.2L68 12l-6.2 1.8L60 20l-1.8-6.2L52 12l6.2-1.8z" />
        </svg>
      );
    case 'diamond':
      return (
        <svg {...common}>
          <path d="M20 12h32M68 12h32" />
          <path d="M60 6l6 6-6 6-6-6z" />
        </svg>
      );
  }
}

/** A cover's emblem, drawn large and quiet. */
export function Motif({ kind, size = 96, className }: { kind: WorldCoverMotif; size?: number; className?: string }) {
  if (kind === 'none') return null;
  const common = { width: size, height: size, viewBox: '0 0 96 96', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, 'aria-hidden': true, className };
  switch (kind) {
    case 'circle': return <svg {...common}><circle cx="48" cy="48" r="34" /><circle cx="48" cy="48" r="26" strokeOpacity={0.5} /></svg>;
    case 'arch': return <svg {...common}><path d="M20 84V44a28 28 0 0156 0v40" /><path d="M30 84V46a18 18 0 0136 0v38" strokeOpacity={0.5} /></svg>;
    case 'diamond': return <svg {...common}><path d="M48 10l38 38-38 38-38-38z" /><path d="M48 24l24 24-24 24-24-24z" strokeOpacity={0.5} /></svg>;
    case 'sun': return (
      <svg {...common}>
        <circle cx="48" cy="48" r="16" />
        {Array.from({ length: 12 }, (_, i) => {
          const a = (i * Math.PI) / 6;
          return <path key={i} d={`M${48 + Math.cos(a) * 24} ${48 + Math.sin(a) * 24}L${48 + Math.cos(a) * 36} ${48 + Math.sin(a) * 36}`} />;
        })}
      </svg>
    );
    case 'moon': return <svg {...common}><path d="M60 16a32 32 0 100 64 26 26 0 010-64z" /></svg>;
    case 'mountain': return <svg {...common}><path d="M8 80l26-40 14 20 12-16 28 36z" /><path d="M34 40l6 10" strokeOpacity={0.5} /></svg>;
    case 'wave': return <svg {...common}><path d="M8 40c10-10 20 10 30 0s20 10 30 0 20 10 30 0M8 56c10-10 20 10 30 0s20 10 30 0 20 10 30 0" /></svg>;
    case 'tree': return <svg {...common}><path d="M48 86V40" /><path d="M48 18c-18 0-26 14-22 26 4 10 14 10 22 6 8 4 18 4 22-6 4-12-4-26-22-26z" /></svg>;
    case 'star': return <svg {...common}><path d="M48 10l9 29h30l-24 18 9 29-24-18-24 18 9-29-24-18h30z" /></svg>;
  }
}
