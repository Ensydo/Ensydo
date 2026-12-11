/**
 * The app's own addresses besides `/` ([...path]: a view, a list, a filter or a tag, a task in
 * one of them, settings), without a query. Each segment is plain, so it can stand in a URL
 * pattern as it is (service worker's static routes).
 */
const ADDRESS = /^(?:\/[a-z]+|\/(?:l|f|tag|settings)\/[\w%.~-]+)?(?:\/t\/[\w%.~-]+)?$/;

export const isAddress = (pathname: string) =>
  pathname !== '/' && pathname.length <= 200 && ADDRESS.test(pathname) && pathname !== '/share';

/**
 * A tag's address (`/tag/<name>`, a task in it too): the service worker doesn't remember it, so
 * the tag's name doesn't sit unsealed in its cache (tb3cyt05, as the app's last view).
 */
export const isTagAddress = (pathname: string) => pathname.startsWith('/tag/');

/**
 * Which kind of address a start opened at, for telemetry (no codes): the app's start, a list, a
 * task (in whatever view), another view, or anything else (settings, a lab, …).
 */
export function pathClass(pathname: string): 'root' | 'list' | 'task' | 'view' | 'other' {
  if (pathname === '/') return 'root';
  if (!isAddress(pathname)) return 'other';
  if (/\/t\/[^/]+$/.test(pathname)) return 'task';
  if (pathname.startsWith('/l/')) return 'list';
  return pathname.startsWith('/settings') ? 'other' : 'view';
}
