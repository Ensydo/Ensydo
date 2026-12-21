import { fromShortId } from '@ensydo/kernel';

/** Where the app runs, as far as the links it opens with care */
export interface LaunchState {
  /** The Android or desktop app (native/platform's isBundled) */
  bundled: boolean;
  /** The browser extension's pages */
  extension: boolean;
}

/** What the URL the app opened with asks of the start (App.boot does it). */
export interface LaunchRoute {
  /**
   * Where the address bar goes (history.replaceState), as the link is for this one start and its
   * token stays out of the history; null: it stays as it is.
   */
  address: string | null;
  /** A device link (/link), for openedLink; null: the one kept from earlier counts. */
  link: string | null;
  /**
   * The Android app asked to sign in with this browser's session (/app-signin, web only), to
   * parse; null: the request kept from earlier counts.
   */
  handoff: string | null;
  /** An admin's invitation's token (/join#token=) */
  join: string | null;
  /** A password reset link (/reset-password#token=&email=): the start stops at the login. */
  reset: { token: string; email: string } | null;
  /** The task a reminder notification opens (?task=, as a UUID) */
  task: string | null;
  /** A reminder email's reminder (?reminder=&at=): the server only knows its token. */
  reminder: { token: string; at: number } | null;
  /** Why a login didn't work (?login_error=), for the login screen */
  loginError: string | null;
}

/**
 * What the launch URL `href` asks for. The links with a path of their own (/link, /app-signin,
 * /join, /verify-email, /reset-password) take the address bar back to `/`, so their query isn't
 * read; the others' query parameters are.
 */
export function routeLaunch(href: string, state: LaunchState): LaunchRoute {
  const url = new URL(href);
  const route: LaunchRoute = {
    address: null,
    link: null,
    handoff: null,
    join: null,
    reset: null,
    task: null,
    reminder: null,
    loginError: null,
  };
  // Tokens are in the fragment: they never reach a server's access log.
  const hash = new URLSearchParams(url.hash.slice(1));
  switch (url.pathname) {
    case '/link':
      route.link = href;
      return { ...route, address: '/' };
    case '/app-signin':
      // The apps sign in themselves; the extension can't hand over.
      if (state.bundled || state.extension) break;
      route.handoff = href;
      return { ...route, address: '/' };
    case '/join':
      route.join = hash.get('token') || null;
      return { ...route, address: '/' };
    // A confirmation link mailed before codes (QTz8rUC7): it just opens the app, where Settings
    // confirms with a code.
    case '/verify-email':
      return { ...route, address: '/' };
    case '/reset-password': {
      const [token, email] = [hash.get('token'), hash.get('email')];
      if (token && email) route.reset = { token, email };
      return { ...route, address: '/' };
    }
  }
  const params = url.searchParams;
  route.task = fromShortId(params.get('task') ?? '');
  const reminder = params.get('reminder');
  const at = Number(params.get('at'));
  if (reminder && at) route.reminder = { token: reminder, at };
  route.loginError = params.get('login_error') || null;
  if (route.task || route.reminder || route.loginError) route.address = '/';
  return route;
}
