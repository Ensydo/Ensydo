// Decoding a 12-megapixel photo and scaling it down takes 100–300 ms on a phone; here it doesn't
// hold up the UI (#lib/previews).

export interface ThumbRequest {
  id: number;
  blob: Blob;
  max: number;
}

export type ThumbResponse =
  { id: number; ok: true; thumb: Blob; width: number; height: number } | { id: number; ok: false };

self.onmessage = async (e: MessageEvent<ThumbRequest>) => {
  const { id, blob, max } = e.data;
  try {
    const bitmap = await createImageBitmap(blob);
    const { width, height } = bitmap;
    const scale = Math.min(1, max / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    // Photos as JPEG; others may be transparent (WebP keeps that, or PNG where it can't).
    const type = blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
    const thumb = await canvas.convertToBlob({ type, quality: 0.8 });
    self.postMessage({ id, ok: true, thumb, width, height } satisfies ThumbResponse);
  } catch {
    self.postMessage({ id, ok: false } satisfies ThumbResponse);
  }
};
