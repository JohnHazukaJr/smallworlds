/**
 * Read an image file, downscale it, and return a JPEG data URL small enough
 * to live comfortably inside IndexedDB alongside the episode.
 */
export async function fileToSceneImage(file: File, maxDim = 1920, quality = 0.85): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Could not read that file as an image.'));
      i.src = url;
    });
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image processing is not available in this browser.');
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Character photos. Long edge stays at the portrait request size so story plates stay sharp. */
export const PORTRAIT_MAX_PX = 1536;
export const PORTRAIT_JPEG_QUALITY = 0.82;

export async function fileToPortraitImage(file: File): Promise<string> {
  return fileToSceneImage(file, PORTRAIT_MAX_PX, PORTRAIT_JPEG_QUALITY);
}

/** Expression faces are small: they sit beside lines and sync inside the character record. */
export const EXPRESSION_MAX_PX = 512;

/** Width and height scaled so the long edge is at most maxDim. Never scales up. */
export function fitWithin(width: number, height: number, maxDim: number): { w: number; h: number } {
  const scale = Math.min(1, maxDim / Math.max(width, height, 1));
  return { w: Math.max(1, Math.round(width * scale)), h: Math.max(1, Math.round(height * scale)) };
}

/** A picture (data or object URL) as a smaller JPEG data URL. */
export async function downscaleImage(src: string, maxDim = EXPRESSION_MAX_PX, quality = 0.82): Promise<string> {
  return (await shrinkImage(src, maxDim, quality)).dataUrl;
}

/** The same, and how large it came out. */
export async function shrinkImage(src: string, maxDim: number, quality = 0.82): Promise<{ dataUrl: string; w: number; h: number }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('Could not read that picture.'));
    i.src = src;
  });
  const { w, h } = fitWithin(img.width, img.height, maxDim);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image processing is not available in this browser.');
  ctx.drawImage(img, 0, 0, w, h);
  return { dataUrl: canvas.toDataURL('image/jpeg', quality), w, h };
}
