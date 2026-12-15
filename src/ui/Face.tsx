import { faceFill, hueRim } from './theme';
import { LivingClip } from './LivingClip';
import type { CSSProperties } from 'react';

/** Width as a fraction of height for a 3:4 photographic plate. */
export const FACE_PLATE_RATIO = 0.78;

export function facePlateSize(height: number, hasPhoto: boolean): { width: number; height: number } {
  if (!hasPhoto) return { width: height, height };
  return { width: Math.max(22, Math.round(height * FACE_PLATE_RATIO)), height };
}



/** Story face — 3:4 plate when a photo exists, circular hue+initial otherwise. Size is height. */
export function faceStyle(opts: {
  hue: number;
  size: number;
  portrait?: string | null;
  glow?: boolean;
}): CSSProperties {
  const { hue, size, portrait } = opts;
  const photo = (portrait ?? '').trim();
  const { width, height } = facePlateSize(size, !!photo);
  return {
    width,
    height,
    borderRadius: photo ? 2 : '50%',
    flexShrink: 0,
    border: `1px solid ${photo ? hueRim(hue, 0.35) : 'var(--color-line-strong)'}`,
    boxShadow: 'none',
    background: photo
      ? `center top / cover no-repeat url(${JSON.stringify(photo)})`
      : faceFill(hue),
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative'
  };
}

export function Face({
  hue, size, portrait, name, glow, clipId
}: {
  hue: number;
  size: number;
  portrait?: string | null;
  name?: string;
  glow?: boolean;
  /** A living avatar to play over the portrait (see LivingClip). */
  clipId?: string | null;
}) {
  const photo = (portrait ?? '').trim();
  const initial = (name ?? '?').trim().charAt(0).toUpperCase() || '?';
  return (
    <div
      className={`face-glass${photo ? ' face-plate' : ''}`}
      style={faceStyle({ hue, size, portrait, glow })}
      aria-hidden
    >
      {photo && clipId && <LivingClip clipId={clipId} />}
      {!photo && (
        <span
          className="serif"
          style={{
            fontSize: Math.max(12, Math.round(size * 0.38)),
            fontWeight: 500,
            color: 'var(--ink-heading)',
            lineHeight: 1
          }}
        >
          {initial}
        </span>
      )}
    </div>
  );
}
