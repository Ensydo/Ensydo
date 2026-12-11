import type { QueueEntry } from './bridge';
import type { Snapshot } from './snapshot';

/**
 * The browser extension's side of the bridge (bridge.ts), in chrome.storage.local: the snapshot
 * the popup shows and the queue of what was done there (saved pages, ticks). Like the Android
 * app's Store.kt: plaintext titles that never leave the browser's profile.
 *
 * Each queue entry is a key of its own (`q:<qid>`), so the popup, the extension's service worker
 * and the background page add and remove entries without overwriting each other's.
 *
 * The background page is an offscreen document in Chromium, which has no chrome.storage: it asks
 * the service worker (apps/extension/src/sw.ts) to read and write for it. (Firefox runs it in an
 * iframe, which has.)
 */

export const SNAPSHOT_KEY = 'snapshot';
const QUEUE_PREFIX = 'q:';

/** Messages the background page sends the service worker. */
export type ExtensionMessage =
  | { type: 'storage-get'; keys: string[] | null }
  | { type: 'storage-set'; items: Record<string, unknown> }
  | { type: 'storage-remove'; keys: string[] }
  /** Something was queued: run the background page */
  | { type: 'run' }
  /** The popup saves the tab's page: read it (selection, article) and queue it */
  | { type: 'save'; page: ClipPage }
  /** The background page's run is over */
  | { type: 'finished'; result: string }
  /** Login in the setup tab is done: close the tab and open the popup (`{ closed }` answers) */
  | { type: 'setup-done' };

const local = () => (globalThis.chrome?.storage as typeof chrome.storage | undefined)?.local;

export async function storageGet(keys: string[] | null): Promise<Record<string, unknown>> {
  const store = local();
  if (store) return store.get(keys);
  return chrome.runtime.sendMessage<ExtensionMessage>({ type: 'storage-get', keys });
}

async function storageSet(items: Record<string, unknown>): Promise<void> {
  const store = local();
  if (store) return store.set(items);
  await chrome.runtime.sendMessage<ExtensionMessage>({ type: 'storage-set', items });
}

async function storageRemove(keys: string[]): Promise<void> {
  const store = local();
  if (store) return store.remove(keys);
  await chrome.runtime.sendMessage<ExtensionMessage>({ type: 'storage-remove', keys });
}

/** A queue entry as stored */
export const queued = (entry: QueueEntry) => ({ [QUEUE_PREFIX + entry.qid]: entry });

export const extension = {
  setSnapshot: (snapshot: object) => storageSet({ [SNAPSHOT_KEY]: snapshot }),

  async snapshot(): Promise<Snapshot | null> {
    return ((await storageGet([SNAPSHOT_KEY]))[SNAPSHOT_KEY] as Snapshot | undefined) ?? null;
  },

  async queue(): Promise<QueueEntry[]> {
    const all = await storageGet(null);
    return Object.entries(all)
      .filter(([key]) => key.startsWith(QUEUE_PREFIX))
      .map(([, entry]) => entry as QueueEntry)
      .sort((a, b) => a.at - b.at);
  },

  /** Adds an entry and has the background page apply it. */
  async enqueue(entry: QueueEntry): Promise<void> {
    await storageSet(queued(entry));
    await chrome.runtime.sendMessage<ExtensionMessage>({ type: 'run' }).catch(() => {});
  },

  ack: (qids: string[]) => storageRemove(qids.map((q) => QUEUE_PREFIX + q)),

  /** Logged out: nothing of the account stays. */
  async loggedOut(): Promise<void> {
    const all = await storageGet(null);
    await storageRemove(
      Object.keys(all).filter((k) => k === SNAPSHOT_KEY || k.startsWith(QUEUE_PREFIX)),
    );
  },

  finish(result: string) {
    void chrome.runtime.sendMessage<ExtensionMessage>({ type: 'finished', result }).catch(() => {});
  },
};

const SETTINGS_KEY = 'settings';

/** How the popup saves a page (one-click-ticktick's options, the ones that still apply). */
export interface ClipSettings {
  /** The saved task's start date, from the day it's saved (kept under its old name) */
  due: 'none' | 'today' | 'tomorrow';
  /** The list it goes to; null: the Inbox */
  list: string | null;
  /** The page's article (Markdown) in the description, unless text is selected */
  content: boolean;
  /** A click on the icon saves the page at once (the popup confirms it); off: the popup's Save */
  oneClick: boolean;
}

export const CLIP_DEFAULTS: ClipSettings = {
  due: 'today',
  list: null,
  content: true,
  oneClick: false,
};

/** How long the popup stays after a one-click save, unless it's used */
export const ONE_CLICK_CLOSE_MS = 4_000;

/**
 * What the popup does as it opens: `save` the page at once (one-click), show it's `saved`
 * already, offer the Save `button`, or `nothing` (logged out, a page that can't be saved).
 */
export function onOpen(o: {
  settings: Pick<ClipSettings, 'oneClick'>;
  loggedIn: boolean;
  /** A web page */
  savable: boolean;
  /** The page is a task already (the snapshot's links) */
  known: boolean;
}): 'save' | 'saved' | 'button' | 'nothing' {
  if (!o.loggedIn || !o.savable) return 'nothing';
  if (o.known) return 'saved';
  return o.settings.oneClick ? 'save' : 'button';
}

/** A page the popup saves: as chosen there, the rest from the settings */
export interface ClipPage {
  tabId?: number;
  link: string;
  title: string;
  /** The task's ID: the popup's date and Undo apply to it */
  id: string;
  /** When it was clicked: the queue applies it before the popup's edits */
  at: number;
  /** Its start date ("YYYY-MM-DD"), or none */
  start: string | null;
  list: string | null;
  /** A tick on the icon once it's queued (one-click: the popup closes by itself) */
  badge?: boolean;
}

export async function clipSettings(): Promise<ClipSettings> {
  const saved = (await storageGet([SETTINGS_KEY]))[SETTINGS_KEY] as
    Partial<ClipSettings> | undefined;
  return { ...CLIP_DEFAULTS, ...saved };
}

export const saveClipSettings = (settings: ClipSettings) =>
  storageSet({ [SETTINGS_KEY]: settings });

/** Has the background page sync now (the popup was opened: show what's new). */
export const runBackgroundSoon = () =>
  chrome.runtime.sendMessage<ExtensionMessage>({ type: 'run' }).catch(() => {});
