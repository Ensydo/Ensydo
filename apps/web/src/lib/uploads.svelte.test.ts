import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachmentBlob } from './attachments';
import { knownPreviews } from './previews';
import { handedOver, startUpload, uploadProgress, uploads } from './uploads.svelte';

/** A browser's Image: decoded at once, 1080 × 2340 */
class FakeImage {
  src = '';
  naturalWidth = 1080;
  naturalHeight = 2340;
  decode = () => Promise.resolve();
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  uploads.clear();
  knownPreviews.clear();
});

describe('uploads', () => {
  it('tells how far a task’s files are together, and nothing once they’re all up', () => {
    expect(uploadProgress('t1')).toBeNull();
    const a = startUpload('t1', 'a.png');
    const b = startUpload('t1', 'b.png');
    expect(uploadProgress('t1')).toBe(0);
    a.progress(1);
    b.progress(0.5);
    expect(uploadProgress('t1')).toBe(0.75);
    a.done();
    expect(uploads.get('t1')?.map((u) => u.name)).toEqual(['b.png']);
    expect(uploadProgress('t1')).toBe(0.5);
    b.done();
    expect(uploads.has('t1')).toBe(false);
    expect(uploadProgress('t1')).toBeNull();
  });

  // hb4sVXgG: a shared screenshot showed only seconds later, once up and downloaded back.
  it('shows a picture from its own bytes, and the attachment it becomes from them too', async () => {
    vi.stubGlobal('Image', FakeImage);
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 16));
    const file = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
    const up = startUpload('t2', 'shot.jpg');
    expect(uploads.get('t2')?.[0]?.src).toBeNull();
    let shown = false;
    void up.show(file).then(() => (shown = true));
    // On screen (decoded, a frame drawn) before the caller goes on to encrypt it
    await vi.advanceTimersByTimeAsync(40);
    expect(shown).toBe(true);
    const src = uploads.get('t2')?.[0]?.src;
    expect(src).toMatch(/^blob:/);

    up.done('a1');
    // Its preview is that picture, the file itself is at hand: nothing to download (no engine).
    expect(knownPreviews.get('a1')).toEqual({
      id: 'a1',
      src,
      width: 1080,
      height: 2340,
      local: true,
    });
    expect(await attachmentBlob(null as never, null, 'l1', { id: 'a1' } as never)).toBe(file);
    // The placeholder stays until the task shows the attachment (AttachmentList), not counted.
    expect(uploads.get('t2')?.[0]?.id).toBe('a1');
    expect(uploadProgress('t2')).toBeNull();
    up.done();
    expect(uploads.get('t2')).toHaveLength(1);
    vi.runAllTimers();
    expect(uploads.has('t2')).toBe(false);

    // Shown as its attachment: gone at once (not back if the attachment goes)
    const next = startUpload('t2', 'next.jpg', file);
    await vi.advanceTimersByTimeAsync(40);
    next.done('a4');
    handedOver(uploads.get('t2')![0]!.key);
    expect(uploads.has('t2')).toBe(false);
  });

  it('shows other files as before, and drops a failed picture at once', () => {
    vi.stubGlobal('Image', FakeImage);
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 16));
    const doc = startUpload('t3', 'notes.txt', new Blob(['hi'], { type: 'text/plain' }));
    expect(uploads.get('t3')?.[0]?.src).toBeNull();
    doc.done('a2');
    expect(uploads.has('t3')).toBe(false);
    expect(knownPreviews.has('a2')).toBe(false);

    const failed = startUpload('t3', 'x.png', new Blob([], { type: 'image/png' }));
    failed.done();
    expect(uploads.has('t3')).toBe(false);
  });

  it("leaves a picture this browser can't show a row (HEIC on Android)", async () => {
    vi.stubGlobal(
      'Image',
      class extends FakeImage {
        override decode = () => Promise.reject(new Error('EncodingError'));
      },
    );
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 16));
    const up = startUpload('t4', 'shot.png');
    await up.show(new Blob([new Uint8Array([1])], { type: 'image/png' }));
    expect(uploads.get('t4')?.[0]?.src).toBeNull();
    up.done('a3');
    expect(knownPreviews.has('a3')).toBe(false);
    expect(uploads.has('t4')).toBe(false);
  });
});
