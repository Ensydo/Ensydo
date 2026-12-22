import type { QueueEntry } from '../../web/src/lib/native/bridge';
import { clipSettings, queued, type ExtensionMessage } from '../../web/src/lib/native/extension';

/**
 * The extension's service worker: no crypto, no app code. It saves pages (from the popup and the
 * context menu) into the queue, and runs the background page (the web app's /background route in
 * an offscreen document) whenever something is queued and every 15 minutes: that applies the
 * queue, syncs and writes the snapshot the popup shows (web/src/lib/native/extension.ts).
 *
 * In Firefox this is a background script in a page of its own (no service workers, no offscreen
 * documents): the background page runs in an iframe there instead.
 */

const BACKGROUND = 'background.html';
const SYNC_ALARM = 'sync';
const MENU = { page: 'save-page', link: 'save-link', selection: 'save-selection' } as const;

/** Something was queued while the background page ran: once more after it. */
let again = false;

const offscreen = !!chrome.offscreen;
const frame = () => document.querySelector<HTMLIFrameElement>('iframe');

async function backgroundOpen(): Promise<boolean> {
  if (!offscreen) return !!frame();
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
  });
  return contexts.length > 0;
}

async function run() {
  if (await backgroundOpen()) {
    again = true;
    return;
  }
  if (!offscreen) {
    const iframe = document.createElement('iframe');
    iframe.src = BACKGROUND;
    document.body.append(iframe);
    return;
  }
  try {
    await chrome.offscreen.createDocument({
      url: BACKGROUND,
      reasons: [chrome.offscreen.Reason.LOCAL_STORAGE],
      justification: 'Saves and syncs your tasks, end-to-end encrypted',
    });
  } catch {
    // Opened by a run that started at the same time.
    again = true;
  }
}

async function closeBackground() {
  if (offscreen) await chrome.offscreen.closeDocument().catch(() => {});
  else frame()?.remove();
}

async function finished() {
  await closeBackground();
  if (again) {
    again = false;
    await run();
  }
}

const localDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The item's description limit (core's schema), less room for the quote and a long link */
const CONTENT_MAX = 16_000;
/** How long reading the page may take before it's saved without */
const READ_MS = 5_000;

/** What's selected on the page, and its article as Markdown (clip.ts) unless something is. */
async function readPage(tabId: number, content: boolean): Promise<{ quote: string; text: string }> {
  const target = { tabId };
  const read = async () => {
    const [selected] = await chrome.scripting.executeScript({
      target,
      func: () => getSelection()?.toString() ?? '',
    });
    const quote = typeof selected?.result === 'string' ? selected.result.trim() : '';
    // A selection is what matters on the page: no article then.
    if (quote || !content) return { quote, text: '' };
    await chrome.scripting.executeScript({ target, files: ['clip.js'] });
    const [article] = await chrome.scripting.executeScript({
      target,
      func: (max: number) => globalThis.ensydoClip?.(max) ?? '',
      args: [CONTENT_MAX],
    });
    return { quote, text: typeof article?.result === 'string' ? article.result : '' };
  };
  const none = { quote: '', text: '' };
  // Pages the extension may not read (the browser's own, its add-on store) are saved without.
  return Promise.race([
    read().catch(() => none),
    new Promise<typeof none>((r) => setTimeout(() => r(none), READ_MS)),
  ]);
}

/**
 * Saves a page as a task, with the popup's defaults unless it chose: the selected text as a quote
 * (or `quote`, the context menu's), else the page's article (settings.content). `id` and `at`
 * come from the popup, so its edits and Undo apply to this task, after it.
 */
async function save(o: {
  tabId?: number;
  link: string;
  title: string;
  quote?: string;
  /** Read the page: it's the one saved, not a link on it */
  read: boolean;
  id?: string;
  at?: number;
  start?: string | null;
  list?: string | null;
}) {
  if (!/^https?:/.test(o.link)) return;
  const settings = await clipSettings();
  const day = new Date();
  if (settings.due === 'tomorrow') day.setDate(day.getDate() + 1);
  const start = o.start !== undefined ? o.start : settings.due !== 'none' ? localDate(day) : null;
  const list = o.list !== undefined ? o.list : settings.list;
  const page = o.read && o.tabId !== undefined ? await readPage(o.tabId, settings.content) : null;
  const quote = (o.quote ?? page?.quote ?? '').trim().slice(0, CONTENT_MAX);
  const body = [quote && quote.replace(/^/gm, '> '), page?.text].filter(Boolean).join('\n\n');
  const entry: QueueEntry = {
    qid: crypto.randomUUID(),
    at: o.at ?? Date.now(),
    type: 'add',
    id: o.id ?? crypto.randomUUID(),
    title: o.title || o.link,
    literal: true,
    link: o.link,
    ...(body ? { body } : {}),
    ...(start ? { start } : {}),
    ...(list ? { list } : {}),
  };
  await chrome.storage.local.set(queued(entry));
  void run();
}

/** Saved from the context menu or with one click: a tick on the icon for a moment. */
async function tick(tabId: number | undefined) {
  if (tabId === undefined) return;
  await chrome.action.setBadgeBackgroundColor({ tabId, color: '#16a34a' });
  await chrome.action.setBadgeText({ tabId, text: '✓' });
  setTimeout(() => void chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {}), 2000);
}

/** A link's address without the scheme, as its title when there's nothing else */
const bare = (link: string) => link.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

chrome.runtime.onInstalled.addListener(() => {
  const lang = chrome.i18n.getUILanguage().startsWith('de') ? 'de' : 'en';
  const [page, link, selection] = {
    en: ['Save page to Ensydo', 'Save link to Ensydo', 'Save selection to Ensydo'] as const,
    de: [
      'Seite in Ensydo speichern',
      'Link in Ensydo speichern',
      'Auswahl in Ensydo speichern',
    ] as const,
  }[lang];
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU.page, title: page, contexts: ['page', 'frame'] });
    chrome.contextMenus.create({ id: MENU.link, title: link, contexts: ['link'] });
    chrome.contextMenus.create({ id: MENU.selection, title: selection, contexts: ['selection'] });
  });
  void chrome.alarms.create(SYNC_ALARM, { periodInMinutes: 15 });
  void run();
});

chrome.runtime.onStartup.addListener(() => void run());

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== SYNC_ALARM) return;
  // A run that never finished (it gives up on the network after 30 s) doesn't block the next.
  if (await backgroundOpen()) await closeBackground();
  await run();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab) return;
  const tabId = tab.id;
  const page = info.pageUrl ?? tab.url ?? '';
  const title = tab.title ?? '';
  void (
    info.menuItemId === MENU.link && info.linkUrl
      ? save({
          link: info.linkUrl,
          title: info.selectionText?.trim() || bare(info.linkUrl),
          read: false,
        })
      : info.menuItemId === MENU.selection
        ? save({ tabId, link: page, title, quote: info.selectionText ?? '', read: false })
        : save({ tabId, link: page, title, read: true })
  ).then(() => tick(tabId));
});

chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, respond) => {
  // Only the extension's own pages: not its scripts running in a web page either (clip.js), whose
  // process is that page's.
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return;
  switch (message.type) {
    case 'run':
      void run();
      return;
    case 'save':
      void save({ ...message.page, read: true }).then(() => {
        if (message.page.badge) void tick(message.page.tabId);
      });
      return;
    case 'finished':
      void finished();
      return;
    // The login tab the popup's "set up" opened is done: close it and open the popup (Chrome 127+;
    // Firefox only from a click, so there the tab just closes). Not closed: the page says so.
    case 'setup-done': {
      const tabId = sender.tab?.id;
      void (async () => {
        let closed = false;
        if (tabId !== undefined) {
          closed = await chrome.tabs.remove(tabId).then(
            () => true,
            () => false,
          );
        }
        if (closed) await chrome.action.openPopup().catch(() => {});
        try {
          respond({ closed });
        } catch {
          // The tab that asked is gone.
        }
      })();
      return true;
    }
    // The background page (offscreen) has no chrome.storage.
    case 'storage-get':
      void chrome.storage.local.get(message.keys).then(respond);
      return true;
    case 'storage-set':
      void chrome.storage.local.set(message.items).then(() => respond(null));
      return true;
    case 'storage-remove':
      void chrome.storage.local.remove(message.keys).then(() => respond(null));
      return true;
  }
});
