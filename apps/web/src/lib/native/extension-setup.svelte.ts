import { isExtension } from './platform';
import type { ExtensionMessage } from './extension';

const KEY = 'ensydo:setup-tab';
const SAW = 'ensydo:setup-tab-saw-login';

/** The popup opens `app.html?setup`; a reload (reloadPage) drops the query, so it's kept here. */
function isSetupTab(): boolean {
  if (!isExtension || typeof location === 'undefined') return false;
  if (new URLSearchParams(location.search).has('setup')) sessionStorage.setItem(KEY, '1');
  return sessionStorage.getItem(KEY) === '1';
}

/**
 * The extension's login tab, opened by the popup's "set up" button (3MPPhQi0). Once the person
 * has logged in and unlocked there, the tab closes and the popup opens again; where that can't
 * be done the page says they can close it (`finished`). A tab opened any other way, or one that
 * started already signed in, is left alone.
 */
export const setupTab = $state({
  active: isSetupTab(),
  // Kept like `active`: a reload between the login and the app must still end the tab.
  sawLogin: isExtension && typeof sessionStorage !== 'undefined' && !!sessionStorage.getItem(SAW),
  finished: false,
});

/**
 * Called with the app's screen: logged in and unlocked after a login screen = setup is done, once
 * the device also stays unlocked (`keeps`, App.keepsUnlocked). Closed before that, the next page
 * asked for the password again.
 */
export function setupScreen(screen: string, keeps: boolean): void {
  if (!setupTab.active) return;
  if (['start', 'login', 'setup', 'recovery-key', 'unlock', 'recover'].includes(screen)) {
    setupTab.sawLogin = true;
    sessionStorage.setItem(SAW, '1');
  }
  if (screen === 'ready' && keeps && setupTab.sawLogin) void finishSetup();
}

async function finishSetup(): Promise<void> {
  setupTab.active = false;
  sessionStorage.removeItem(KEY);
  sessionStorage.removeItem(SAW);
  const answer = await chrome.runtime
    .sendMessage<ExtensionMessage, { closed?: boolean } | undefined>({ type: 'setup-done' })
    .catch(() => undefined);
  // The tab is gone when it closed; the page only lives on when it couldn't be.
  if (!answer?.closed) setupTab.finished = true;
}
