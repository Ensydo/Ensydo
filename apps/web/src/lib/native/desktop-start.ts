import type { app as App } from '../app.svelte';
import { reportError } from '../report';
import { openFromOutside } from '../task-links.svelte';
import { desktop } from './desktop';
import { isLoginRedirect } from './login';
import { loginRedirect } from './redirect';

/**
 * Starts the desktop app (apps/desktop): `ensydo://` links and the login redirect (from 127.0.0.1,
 * apps/desktop/src/loopback.ts) reach it while it runs, links also when it was started with one;
 * then it boots.
 */
export async function startDesktop(app: typeof App) {
  const opened = (url: string) => {
    if (isLoginRedirect(url)) void loginRedirect(app, url);
    else if (!app.openedJoin(url) && !app.openedLink(url)) openFromOutside(url);
  };
  desktop?.onLink(opened);
  // A task from the quick-add window (desktop-quick-add.ts) is in the database: up with it.
  desktop?.onQuickAdded(() => app.changed());
  const launch = await desktop?.takeLaunchLink().catch((err: unknown) => {
    reportError('desktop launch link', err);
    return null;
  });
  if (launch && isLoginRedirect(launch)) return loginRedirect(app, launch, true);
  await app.boot();
  if (launch) opened(launch);
}
