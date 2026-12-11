import { reloadPage } from './native/platform';
import {
  baseLocale,
  extractLocaleFromNavigator,
  isLocale,
  overwriteGetLocale,
  type Locale,
} from './paraglide/runtime';

export { m } from './paraglide/messages';

/**
 * The language: chosen in Settings (per device), else the browser's, else English. Resolved
 * here instead of by Paraglide, which would store the browser's language as if it were chosen.
 */
const KEY = 'ensydo:language';

function read(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null; // the service worker has no localStorage
  }
}

export type LanguageChoice = 'system' | Locale;

export function languageChoice(): LanguageChoice {
  const chosen = read();
  return chosen && isLocale(chosen) ? chosen : 'system';
}

function resolve(): Locale {
  const chosen = languageChoice();
  if (chosen !== 'system') return chosen;
  try {
    return extractLocaleFromNavigator() ?? baseLocale;
  } catch {
    return baseLocale;
  }
}

const locale = resolve();
overwriteGetLocale(() => locale);
// Not in the service worker, which has no document.
const doc = (globalThis as { document?: { documentElement: { lang: string } } }).document;
if (doc) doc.documentElement.lang = locale;

export const getLocale = () => locale;

/** Switches the language; reloads, as every text is rendered in it. */
export function chooseLanguage(choice: LanguageChoice) {
  if (choice === 'system') localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, choice);
  // Once what's still being stored is (reloadPage).
  void reloadPage();
}

/** For Intl formatting: the browser's variant of the language (en-GB, de-AT), if it has one. */
export function intlLocale(): string {
  const nav = typeof navigator !== 'undefined' ? navigator.languages : undefined;
  return nav?.find((l) => l.split('-')[0] === locale) ?? locale;
}
