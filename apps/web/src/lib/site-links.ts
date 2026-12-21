import { REPO } from '@ensydo/kernel/forge';
import { getLocale } from './i18n.js';
import { openExternal } from './native/external.js';
import { isDesktop, isNative } from './native/platform.js';

/**
 * The website (apps/site): what the app is, and the downloads of its other apps. Placeholders
 * until the name and the domains are settled, as in apps/site/src/links.ts.
 */
export const SITE = 'https://ensydo.com/';
export const SITE_DOWNLOADS = `${SITE}download/`;
export const SITE_GUIDE = `${SITE}guide/`;
/** A topic of the user guide (apps/site/src/content/guide/<topic>.md), German under /de/ in the German app */
export const siteGuide = (topic: string) =>
  `${SITE}${getLocale() === 'de' ? 'de/' : ''}guide/${topic}/`;
/** Sync and encryption in plain words: the guide's page (every "End-to-end encrypted" links it) */
export const siteEncryption = () => siteGuide('sync');
/** Where each calendar provider shows its subscription (ICS) link: linked from adding a calendar */
export const siteCalendarLinks = () => siteGuide('calendar-links');
/** The code (AGPL): the repo's web page, from the kernel's forge (`REPO`), like apps/site/src/links.ts `SOURCE` */
export const SOURCE = REPO;

/** Opens a page of the website: a new tab, the system browser from the Android or desktop app. */
export function openSite(url: string) {
  if (isNative || isDesktop) void openExternal(url);
  else window.open(url, '_blank', 'noopener');
}
