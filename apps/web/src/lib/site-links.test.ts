import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

let locale = 'en';
vi.mock('./i18n.js', () => ({ getLocale: () => locale }));
vi.mock('./native/external.js', () => ({ openExternal: vi.fn() }));
vi.mock('./native/platform.js', () => ({ isDesktop: false, isNative: false }));

const { siteGuide, siteEncryption, siteCalendarLinks } = await import('./site-links');

/** The site's guide topics (apps/site/src/content/guide/<topic>.md, German in de/) */
const GUIDE = resolve(import.meta.dirname, '../../../site/src/content/guide');

describe('links into the website guide', () => {
  afterEach(() => {
    locale = 'en';
  });

  it('every "Learn more" about the encryption opens the sync guide in the app\'s language', () => {
    expect(siteEncryption()).toBe('https://ensydo.com/guide/sync/');
    locale = 'de';
    expect(siteEncryption()).toBe('https://ensydo.com/de/guide/sync/');
  });

  it("adding a calendar links the page on finding its link, in the app's language", () => {
    expect(siteCalendarLinks()).toBe('https://ensydo.com/guide/calendar-links/');
    locale = 'de';
    expect(siteCalendarLinks()).toBe('https://ensydo.com/de/guide/calendar-links/');
  });

  it.each([
    ['encryption', siteEncryption],
    ['calendar links', siteCalendarLinks],
  ])('the %s link points at a page the site builds, in English and German', (_, link) => {
    const topic = new URL(link()).pathname.split('/').at(-2)!;
    expect(existsSync(resolve(GUIDE, `${topic}.md`))).toBe(true);
    expect(existsSync(resolve(GUIDE, 'de', `${topic}.md`))).toBe(true);
  });

  it("builds a topic's address", () => {
    expect(siteGuide('today')).toBe('https://ensydo.com/guide/today/');
  });
});
