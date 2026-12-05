import { useEffect, useMemo, type CSSProperties } from 'react';
import type { WorldLook } from '../../types';
import { cx } from '../kit/variants';
import { textureImage } from './textures';
import { Motif } from './ornaments';
import { loadPairing } from './pairings';
import { lookVars } from './ThemeScope';

/**
 * A world as a book cover, drawn from its look: its colors, faces, texture, and emblem in one of
 * six layouts. No two worlds share all of them, so a shelf of worlds reads as a shelf of books.
 */
export function Cover({
  look, title, line, className, motifSize = 64, bare
}: {
  look: WorldLook;
  title: string;
  line?: string;
  className?: string;
  motifSize?: number;
  /** The board and emblem only, for thumbnails beside the title. */
  bare?: boolean;
}) {
  useEffect(() => { void loadPairing(look.type); }, [look.type]);
  // Covers are boards: the same in either theme, so a world is recognisable at a glance.
  // The board is dark, so its texture is drawn for a dark surface.
  const vars = useMemo(() => ({ ...lookVars(look, 'light'), '--w-texture': textureImage(look.texture, true) }), [look]);
  const layout = look.cover.layout;
  const image = look.cover.image;
  const name = title.trim() || 'Untitled world';
  const motif = <Motif kind={look.cover.motif} size={motifSize} />;

  if (bare) {
    return (
      <div className={cx('cover cover--bare', className)} style={vars as CSSProperties} aria-hidden="true">
        {image && <img className="cover-image" src={image} alt="" />}
        <span className="cover-motif">{look.cover.motif !== 'none' && motif}</span>
      </div>
    );
  }

  return (
    <div className={cx('cover', `cover--${layout}`, className)} style={vars as CSSProperties} role="img" aria-label={`Cover of ${name}`}>
      {image && <><img className="cover-image" src={image} alt="" /><div className="cover-shade" /></>}
      {layout === 'band' && (
        <>
          <div className="cover-body">
            <p className="cover-title">{name}</p>
            {line && <p className="cover-line">{line}</p>}
          </div>
          <div className="cover-band">{look.cover.motif !== 'none' && <Motif kind={look.cover.motif} size={motifSize * 0.6} />}</div>
        </>
      )}
      {layout === 'frame' && (
        <div className="cover-body">
          <span className="cover-motif">{motif}</span>
          <p className="cover-title">{name}</p>
          {line && <p className="cover-line">{line}</p>}
        </div>
      )}
      {layout === 'center' && (
        <>
          <span className="cover-motif"><Motif kind={look.cover.motif} size={motifSize * 2.2} /></span>
          <div className="cover-body">
            <p className="cover-title">{name}</p>
            {line && <p className="cover-line">{line}</p>}
          </div>
        </>
      )}
      {layout === 'spine' && (
        <div className="cover-body">
          <p className="cover-title">{name}</p>
          <span className="cover-motif">{motif}</span>
          {line && <p className="cover-line">{line}</p>}
        </div>
      )}
      {layout === 'emblem' && (
        <div className="cover-body">
          <p className="cover-title">{name}</p>
          <span className="cover-medal">{look.cover.motif !== 'none' && <Motif kind={look.cover.motif} size={motifSize * 0.8} />}</span>
          {line && <p className="cover-line">{line}</p>}
        </div>
      )}
      {layout === 'field' && (
        <>
          <span className="cover-motif">{motif}</span>
          <div className="cover-body">
            <p className="cover-title">{name}</p>
            {line && <p className="cover-line">{line}</p>}
          </div>
        </>
      )}
    </div>
  );
}
