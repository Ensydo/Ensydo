import type { Attachment } from '@ensydo/kernel';

/**
 * Drawings (XHNK3oSe): Excalidraw scenes attached as files, `*.excalidraw` (its own JSON), edited
 * in the app's drawing editor. This part knows nothing of Excalidraw, so the list and the
 * previews can tell drawings apart without loading it.
 */

/** Excalidraw's own MIME type for its files */
export const DRAWING_TYPE = 'application/vnd.excalidraw+json';

/** A drawing: by its type, or a `.excalidraw` file attached from elsewhere (any type) */
export const isDrawing = (a: Pick<Attachment, 'type' | 'name'>) =>
  a.type === DRAWING_TYPE || /\.excalidraw$/i.test(a.name);

/** A new drawing's file name: "Drawing", then "Drawing 2", … past the ones the task has */
export function drawingName(taken: readonly string[], base: string): string {
  const names = new Set(taken.map((n) => n.toLowerCase()));
  for (let i = 1; ; i++) {
    const name = `${i === 1 ? base : `${base} ${i}`}.excalidraw`;
    if (!names.has(name.toLowerCase())) return name;
  }
}

/**
 * The versions of one drawing among `all`: a saved edit replaces the file but keeps the first
 * one's `addedAt` (its place among the files), so two devices that each saved an edit offline
 * leave two drawings with the same `addedAt`. Those are merged when one of them is opened and
 * replaced by the merged one when it's saved. `a` itself first.
 */
export function versionsOf(all: readonly Attachment[], a: Attachment): Attachment[] {
  return [a, ...all.filter((b) => b.id !== a.id && b.addedAt === a.addedAt && isDrawing(b))];
}

/**
 * A drawing's pictures (Excalidraw's `files`), only those held in the drawing itself: Excalidraw
 * shows a `dataURL` as an image's address unchecked, so one pointing elsewhere would make the
 * apps without the web app's CSP (Android, desktop, extension) fetch it when the drawing opens.
 */
export function safeFiles<T extends object>(files: Record<string, T> | null | undefined) {
  const kept: Record<string, T> = {};
  for (const [id, f] of Object.entries(files ?? {})) {
    const url = (f as { dataURL?: unknown } | null)?.dataURL;
    if (typeof url === 'string' && /^data:image\//i.test(url)) kept[id] = f;
  }
  return kept;
}

/**
 * A drawing's shapes without web frames: Excalidraw draws an `iframe` element's stored HTML
 * (`customData.generationData`, its AI feature) as a frame on screen whatever
 * `validateEmbeddable`/`renderEmbeddable` say, so a crafted drawing could run its own page and
 * fetch any address when opened. The app offers neither frames nor embeds, so both go.
 */
export function safeElements<T extends { type: string }>(elements: readonly T[]): T[] {
  return elements.filter((e) => e.type !== 'iframe' && e.type !== 'embeddable');
}

/**
 * A drawing file's JSON, for Excalidraw's `restore`. Throws a fixed 'not a drawing' instead of
 * the parser's error, which quotes the file: an error opening a drawing is reported.
 */
export function parseDrawing(json: string): object {
  let scene: unknown;
  try {
    scene = JSON.parse(json);
  } catch {
    throw new Error('not a drawing');
  }
  if (!scene || typeof scene !== 'object') throw new Error('not a drawing');
  return scene;
}

/** Where a drawing that couldn't be saved yet waits on this device (the `drafts` table) */
export const pendingKey = (ownerId: string, addedAt: string) => `drawing:${ownerId}:${addedAt}`;
export const isPendingKey = (key: string) => key.startsWith('drawing:');

/**
 * Where a drawing is kept while its editor is open (bYlq1O45), one row per editor (`by`): the same
 * drawing may be open in two tabs.
 */
export const openKey = (ownerId: string, addedAt: string, by: string) =>
  `drawing-open:${ownerId}:${addedAt}:${by}`;
export const isOpenKey = (key: string) => key.startsWith('drawing-open:');
