import { desktop } from './desktop';
import { extension } from './extension';
import { isExtension } from './platform';

/**
 * What the extension and the desktop app have around the web app.
 *
 * The browser extension, in chrome.storage (./extension.ts):
 * - The snapshot: what its popup shows without the app (today's tasks, the lists), written after
 *   every sync and local change (./snapshot.ts).
 * - The queue: what the user did in the popup (saved pages, ticks), applied here and then
 *   acknowledged (./queue.ts).
 *
 * The desktop app: values wrapped with the OS keyring's key (./vault.ts).
 */

/** An action taken outside the app, waiting to be applied. */
export type QueueEntry =
  /** `occ`: which occurrence (snapshot.ts), missing in older entries */
  | { qid: string; at: number; type: 'done'; itemId: string; occ?: string }
  /**
   * The popup, on a task it just saved: another start date ("YYYY-MM-DD"), or none. Older entries
   * have `due` instead (`queuedStart`).
   */
  | {
      qid: string;
      at: number;
      type: 'edit';
      itemId: string;
      start?: string | null;
      due?: string | null;
    }
  /** The popup: Undo of a task it just saved */
  | { qid: string; at: number; type: 'trash'; itemId: string }
  | {
      qid: string;
      at: number;
      type: 'add';
      /** The task's ID, chosen by the popup to edit or undo it right after */
      id?: string;
      title: string;
      /** The title is taken as it is, not read as quick add ("#tag", dates): a page's title */
      literal?: boolean;
      /** The description (the page's selection or article) */
      body?: string;
      /** The page: the title links to it */
      link?: string;
      /** The start date: "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm" */
      start?: string;
      /** `start`, as older queued entries have it (`queuedStart`) */
      due?: string;
      list?: string;
      priority?: number;
    };

export const native = {
  /** The snapshot and the queue exist here */
  available: isExtension,

  async setSnapshot(snapshot: object): Promise<void> {
    if (isExtension) await extension.setSnapshot(snapshot);
  },

  async queue(): Promise<QueueEntry[]> {
    return isExtension ? extension.queue() : [];
  },

  async ack(qids: string[]): Promise<void> {
    if (isExtension && qids.length) await extension.ack(qids);
  },

  async loggedOut(): Promise<void> {
    if (isExtension) return extension.loggedOut();
    await desktop?.loggedOut?.();
  },

  /**
   * Wraps a value with the OS keyring's key (vault.ts). Null when it can't (the web, a Linux
   * desktop without a keyring): the value stays as it is.
   */
  async vaultSeal(plain: string): Promise<string | null> {
    return desktop ? desktop.vaultSeal(plain).catch(() => null) : null;
  },

  /** Opens what vaultSeal wrapped: null when this computer's key can't (another one's); throws on failures. */
  async vaultOpen(sealed: string): Promise<string | null> {
    const r: { plain?: string; gone?: boolean; error?: string } = desktop
      ? await desktop.vaultOpen(sealed)
      : { error: 'no vault here' };
    if (r.gone) return null;
    if (typeof r.plain !== 'string') throw new Error(`vault: ${r.error ?? 'no answer'}`);
    return r.plain;
  },

  /** The background page is done (it's closed after this). */
  finish(result: string) {
    if (isExtension) extension.finish(result);
  },
};
