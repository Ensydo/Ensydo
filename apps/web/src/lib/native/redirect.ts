import type { app as App } from '../app.svelte';
import { reportError } from '../report';
import { finishLogin, takeHandedKey } from './login';

/**
 * A login redirect reaching the Android or desktop app, or the extension's login tab
 * (native/login.ts); `starting`: the app was launched with it, so it boots in any case.
 */
export async function loginRedirect(app: typeof App, url: string, starting = false) {
  const error = await finishLogin(url).catch((err: unknown) => {
    reportError('finish login', err);
    return 'failed';
  });
  // Not our login in progress: ignored.
  if (error === undefined) {
    if (starting) await app.boot();
  } else if (error) {
    app.loginFailed(error);
    app.screen = 'login';
  } else {
    app.message = null;
    // Signed in from the browser, which sent the master key: no unlock to ask for.
    const handed = takeHandedKey();
    if (handed) app.handedOver(handed);
    await app.boot();
  }
}
