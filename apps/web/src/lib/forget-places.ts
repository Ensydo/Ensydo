import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { page } from '$app/state';
import { isAddress } from './addresses';
import { forgetStored } from './stored.svelte';
import { VIEW_KEY } from './workspace/views';

/**
 * Where the account was on this device, kept in plain storage: the last view and last tasks view
 * (navigation.svelte.ts; never a tag's since tb3cyt05, an older version's could be
 * `tag:<name>`), To schedule's filters (calendar-page/plan.svelte.ts; tag names only from an
 * older version) and the folded sections and groups (list-actions.svelte.ts; a group by tag is
 * folded as `<view>:tag:#<name>`, TaskGroups.svelte), and the last searches
 * (mobile-nav/recent-searches.svelte.ts), and the views' Completed choices
 * (workspace/model.svelte.ts; a tag's kept as `tag:<name>`).
 */
const PLACE_KEYS = [
  VIEW_KEY,
  'ensydo:last-tasks-view',
  'ensydo:calendar-plan-filters',
  'ensydo:collapsed-sections',
  'ensydo:recent-searches',
  'ensydo:view-done',
];

/**
 * A remembered address that names something of the account: a tag, list, filter or task
 * (`/tag/<name>`, `/l/<code>`, `/today/t/<code>`). Plain views (`/today`, `/calendar`) name
 * nothing and stay, so a start there keeps working offline.
 */
const naming = (pathname: string) => isAddress(pathname) && !/^\/[a-z]+$/.test(pathname);

/**
 * At a logout or the account's deletion (App.forget): drops those, and the addresses the service
 * worker remembered the shell under, so the next person at this device doesn't read the tags
 * opened. The address bar goes to `/` first: the page tells the worker the address it shows
 * whenever it's hidden (update.ts), which the reload after a logout, or a tab switch on the login
 * screen, would otherwise remember again. Never throws.
 */
export async function forgetPlaces() {
  try {
    if (naming(location.pathname)) history.replaceState(history.state, '', '/');
  } catch {
    // No page address to move (a worker or test without one).
  }
  // (In this page too: what reads them from memory forgets them; stored.svelte.ts.)
  for (const key of PLACE_KEYS) forgetStored(key);
  try {
    const store = globalThis.caches as CacheStorage | undefined;
    if (!store) return;
    for (const name of await store.keys()) {
      if (!name.startsWith('shell-')) continue;
      const cache = await store.open(name);
      for (const req of await cache.keys())
        if (naming(new URL(req.url).pathname)) await cache.delete(req);
    }
  } catch {
    // No Cache Storage to reach (a closed or refused one): nothing more to do here.
  }
}

/**
 * At a logout or the account's deletion too: what was kept in plain storage under the account's ID
 * (`ensydo:last-sync:<id>`, `ensydo:activity-seen:<id>`, ...). It's about the data that was here,
 * and after the next login it would say that data is synced and told already. Not the mark of a
 * recovery key nobody saved: Settings has to ask for that again. Never throws.
 */
export function forgetAccountNotes(userId: string) {
  try {
    for (const key of Object.keys(localStorage))
      if (
        key.startsWith('ensydo:') &&
        key.endsWith(`:${userId}`) &&
        key !== `ensydo:recovery-unsaved:${userId}`
      )
        localStorage.removeItem(key);
  } catch {
    // Storage refused: nothing kept there either.
  }
}

/**
 * After forgetPlaces when the page doesn't reload (local mode's Delete everything, a logout that
 * doesn't start over), once the app is off the screen: SvelteKit's `page.url` goes to `/` too.
 * The raw replaceState above moves only the browser's address, and the next Get started in this
 * page started where `page.url` still pointed (`/tag/<name>`) and remembered it again. Never
 * throws.
 */
export async function forgetAddress() {
  if (!naming(page.url.pathname)) return;
  try {
    await goto(resolve('/[...path]', { path: '' }), { replace: true, reset: false });
  } catch {
    // A navigation refused (the page going away): the next start reloads anyway.
  }
}
