import { MAX_AVATAR_LENGTH } from '@ensydo/kernel';

/** Avatars are stored this big (square, in pixels): enough for a 2x screen at 64 px. */
const SIZE = 128;

/**
 * Turns an image (a file the user picked, or a data: URL) into a small square WebP data: URL
 * for the profile, cropped to the middle. Throws if it can't be read.
 */
export async function shrinkAvatar(source: Blob | string): Promise<string> {
  const bitmap = await createImageBitmap(typeof source === 'string' ? await load(source) : source);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(
    bitmap,
    (bitmap.width - side) / 2,
    (bitmap.height - side) / 2,
    side,
    side,
    0,
    0,
    SIZE,
    SIZE,
  );
  bitmap.close();
  for (const quality of [0.85, 0.7, 0.5]) {
    const url = canvas.toDataURL('image/webp', quality);
    // Browsers without WebP encoding hand back PNG; fine if it fits.
    if (url.length <= MAX_AVATAR_LENGTH) return url;
  }
  throw new Error('The picture is too big');
}

/**
 * A data: URL as an image. Not through fetch(): the CSP has no connect-src for data:, so that
 * failed in the deployed app (img-src allows data:).
 */
async function load(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}
