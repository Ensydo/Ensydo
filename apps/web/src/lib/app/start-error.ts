import { m } from '../i18n';
import { storageFull } from '../storage-full';

/** What the screen says when the app can't open: a full device in words, with what to do. */
export function startError(err: unknown): string {
  if (storageFull(err)) return m.change_not_saved_full();
  return err instanceof Error ? err.message : String(err);
}
