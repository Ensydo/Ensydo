import { FEEDBACK_SCREENSHOT_BYTES } from '@ensydo/kernel/protocol';
import type { Screenshot } from './send-feedback.svelte';

/** The longest side a screenshot is sent at when it's too big as it is */
const MAX_SIDE = 2000;
const TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

function base64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/**
 * A picked (or taken) picture as Send feedback sends it: as it is when it's a PNG, JPEG or WebP under 2 MB,
 * else drawn smaller as a JPEG until it fits. Throws if the browser can't read it.
 */
export async function feedbackScreenshot(
  file: Blob,
): Promise<Screenshot & { url: string; blob: Blob }> {
  let blob: Blob = file;
  if (!TYPES.has(file.type) || file.size > FEEDBACK_SCREENSHOT_BYTES) {
    const image = await createImageBitmap(file);
    let scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
    for (let quality = 0.85; ; quality -= 0.15, scale *= 0.8) {
      const canvas = new OffscreenCanvas(
        Math.max(1, Math.round(image.width * scale)),
        Math.max(1, Math.round(image.height * scale)),
      );
      canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
      blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: Math.max(0.4, quality) });
      if (blob.size <= FEEDBACK_SCREENSHOT_BYTES || canvas.width < 200) break;
    }
    image.close();
  }
  if (blob.size > FEEDBACK_SCREENSHOT_BYTES) throw new Error('screenshot too big');
  return {
    type: blob.type as Screenshot['type'],
    data: base64(new Uint8Array(await blob.arrayBuffer())),
    url: URL.createObjectURL(blob),
    blob,
  };
}

/** A blacked-out box, in the picture's own pixels */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The picture with its boxes painted in solid black, as a PNG (as it is without boxes) */
export async function redacted(source: Blob, boxes: readonly Box[]): Promise<Blob> {
  if (!boxes.length) return source;
  const image = await createImageBitmap(source);
  const canvas = new OffscreenCanvas(image.width, image.height);
  const g = canvas.getContext('2d')!;
  g.drawImage(image, 0, 0);
  image.close();
  g.fillStyle = '#000';
  for (const b of boxes) g.fillRect(b.x, b.y, b.w, b.h);
  return canvas.convertToBlob({ type: 'image/png' });
}
