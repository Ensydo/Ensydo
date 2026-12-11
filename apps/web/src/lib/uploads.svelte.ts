import { SvelteMap } from 'svelte/reactivity';
import { kindOf } from './attachment-kind';
import { keepBlob } from './attachments';
import { knownPreviews } from './previews';

/** A file on its way to a task: a placeholder in its details (AttachmentList's `uploading`) */
export interface Upload {
  key: number;
  name: string;
  /** How far it is, 0 to 1 */
  progress: number;
  /**
   * A picture's own bytes (an object URL), shown in its place while it goes up: a shared
   * screenshot shows at once, not seconds later once uploaded and downloaded again (hb4sVXgG).
   */
  src: string | null;
  /** The attachment it became: its placeholder stays until the task shows that one */
  id: string | null;
}

/**
 * Files on their way to a task, by task ID: picked in its details (TaskAttachments), added with a
 * new task (actions.svelte.ts) or shared from another app (launch.svelte.ts). Kept here, not in
 * the details, so they go on when the details close: the task's row shows them coming (TaskRow).
 */
export const uploads = new SvelteMap<string, Upload[]>();

let nextKey = 0;
/** How to drop each upload's placeholder, by key (`handedOver`) */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not shown
const removers = new Map<number, () => void>();

/** A placeholder's attachment is shown now: it goes (a list showing both calls it). */
export const handedOver = (key: number) => removers.get(key)?.();

/** The longest a picture's showing holds up its upload */
const SHOWN_MS = 500;

/** How long a stored file's placeholder may wait for its task to show the attachment */
const HANDOVER_MS = 5000;

/**
 * A file starts uploading to `taskId`: its placeholder, to update and to end with `done` (with
 * the attachment's ID once stored). With the file itself, a picture shows from it meanwhile, and
 * the attachment it becomes is shown from it too (nothing is downloaded back).
 */
export function startUpload(taskId: string, name: string, file?: Blob) {
  const upload = $state<Upload>({ key: nextKey++, name, progress: 0, src: null, id: null });
  uploads.set(taskId, [...(uploads.get(taskId) ?? []), upload]);
  let kept: Blob | null = null;
  let ended = false;
  // Its size, for the viewer once it's an attachment (a preview needs it to be swiped to)
  let size: { width: number; height: number } | null = null;
  /**
   * Its contents, once read: a picture shows from them. Resolves once it's on screen (decoded
   * and a frame drawn), at most SHOWN_MS later, so work that holds the page up for a while (a
   * file's encryption) comes after it, not before (hb4sVXgG).
   */
  const show = (f: Blob): Promise<void> => {
    if (kept || kindOf({ type: f.type, name }) !== 'image') return Promise.resolve();
    // Only pictures are kept (in memory, as the attachment's contents): a video would weigh.
    kept = f;
    const src = URL.createObjectURL(f);
    const img = new Image();
    img.src = src;
    // Shown once decoded: one this WebView can't show (HEIC) stays a row, not a broken tile.
    const decoded = img.decode().then(
      () => {
        size = { width: img.naturalWidth, height: img.naturalHeight };
        if (!ended || upload.id) upload.src = src;
      },
      () => URL.revokeObjectURL(src),
    );
    const drawn = decoded.then(
      () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
    );
    return Promise.race([drawn, new Promise<void>((r) => setTimeout(r, SHOWN_MS))]);
  };
  if (file) void show(file);
  const remove = () => {
    removers.delete(upload.key);
    const left = (uploads.get(taskId) ?? []).filter((u) => u !== upload);
    if (left.length) uploads.set(taskId, left);
    else uploads.delete(taskId);
  };
  removers.set(upload.key, remove);
  return {
    progress: (p: number) => (upload.progress = p),
    show,
    /** Up and stored as attachment `id`, or (none) failed or given up. Once; later calls do nothing. */
    done: (id?: string) => {
      if (ended) return;
      ended = true;
      const src = upload.src;
      if (id && kept) keepBlob(id, kept);
      if (id && src && size) {
        // Its preview is the picture already shown, until its thumbnail is made from the kept
        // file (AttachmentList): no spinner, no download.
        knownPreviews.set(id, { id, src, ...size, local: true });
        // Its placeholder makes way once the task shows the attachment (AttachmentList calls
        // handedOver), so nothing jumps in between; at the latest after a while.
        upload.id = id;
        setTimeout(remove, HANDOVER_MS);
        return;
      }
      remove();
      if (src) URL.revokeObjectURL(src);
    },
  };
}

/** How far the files on their way to `taskId` are together (0 to 1), or null when there are none */
export function uploadProgress(taskId: string): number | null {
  const coming = uploads.get(taskId)?.filter((u) => u.id === null);
  if (!coming?.length) return null;
  return coming.reduce((sum, u) => sum + u.progress, 0) / coming.length;
}
