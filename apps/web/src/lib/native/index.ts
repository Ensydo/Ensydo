import { Capacitor, registerPlugin, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { imeStarted, setOverlayHost } from '#lib/keyboard.svelte.js';
import type { app as App } from '../app.svelte';
import { backAtStart, goBack } from '../back.svelte';
import { predictiveBackFlag } from '../dev-flags.svelte.js';
/** predictive-back.svelte.ts's HANDLER_OFF (not imported: that module loads only with its flag) */
const PREDICTIVE_BACK_HANDLER_OFF = 'ensydo:predictive-back-handler-off';
import { reportError } from '../report';
import { setSharedFileSource, stashShare, type Shared, type SharedFiles } from '../share';
import { openFromOutside } from '../task-links.svelte';
import { isLoginRedirect } from './login';
import { loginRedirect as finishRedirect } from './redirect';
import { native } from './bridge';
import { DEFAULT_SERVER, serverUrl } from './platform';
import { checkAppUpdate } from './update';
import { syncWake } from './wake';

/** ShareIntentPlugin.kt: text, a link or files shared from another app. */
interface ShareIntent {
  /** `files`: the file shares not attached yet, as files() answers (not from APKs before hb4sVXgG) */
  take(): Promise<{ shared?: Shared; files?: SharedFiles[] }>;
  files(): Promise<{ shares: SharedFiles[] }>;
  setTask(o: { id: string; taskId: string }): Promise<void>;
  fileDone(o: { id: string; path: string }): Promise<void>;
  /**
   * `shared`: the text, when the app was running (else take() has it); `files`: the file shares
   * not attached yet (as files() would answer), when files came
   */
  addListener(
    event: 'shared',
    cb: (e: { shared?: Shared; files?: SharedFiles[] }) => void,
  ): Promise<unknown>;
}
const ShareIntent = registerPlugin<ShareIntent>('ShareIntent');

/** The file shares asked for in the start's batch, for the first time they're wanted */
let filesAtStart: SharedFiles[] | null = null;

setSharedFileSource({
  pending: async () => {
    const early = filesAtStart;
    filesAtStart = null;
    return early ?? (await ShareIntent.files()).shares;
  },
  // The app's local server hands out its own files to the WebView.
  read: async (path) => {
    const res = await fetch(Capacitor.convertFileSrc(`file://${path}`));
    if (!res.ok) throw new Error(`reading a shared file: ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  },
  setTask: (id, taskId) => ShareIntent.setTask({ id, taskId }),
  done: (id, path) => ShareIntent.fileDone({ id, path }),
});

async function takeShared(): Promise<boolean> {
  try {
    const { shared, files } = await ShareIntent.take();
    // For the start's saving of them: asking once the app shows, the call waited its turn behind
    // the start's others (hb4sVXgG).
    if (files) filesAtStart = files;
    if (shared) stashShare(new URLSearchParams({ ...shared }));
    return !!shared;
  } catch (err) {
    // Never keep the app from starting.
    console.warn('share intent:', err instanceof Error ? err.message : err);
    return false;
  }
}

/**
 * Runs one setup step. A step that fails or takes longer than a few seconds is reported and
 * skipped: a broken plugin must never keep the app from starting.
 */
async function step<T>(name: string, run: () => Promise<T>): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`timed out after ${STEP_TIMEOUT_MS} ms`)),
      STEP_TIMEOUT_MS,
    );
  });
  try {
    return await Promise.race([run(), timeout]);
  } catch (err) {
    reportError(`native start: ${name}`, err);
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
const STEP_TIMEOUT_MS = 3000;

/**
 * The status and navigation bars draw their icons for the app's theme (the `dark` class, see
 * theme.ts), not the phone's: left to the default, a phone in dark mode drew white icons over the
 * app in light. A black viewer full screen asks for light icons (`data-dark-bars`, dark-bars.ts).
 * The window under the page takes the page's background (`native.windowColor`): it shows below
 * the page while the keyboard rises (YHRwKuaI).
 */
function followTheme() {
  const html = document.documentElement;
  let dark: boolean | null = null;
  /** The theme the window has the page's colour for (read once per theme: it restyles the page) */
  let painted: boolean | null = null;
  const apply = () => {
    const theme = html.classList.contains('dark');
    if (theme !== painted) {
      const color = pageColor();
      if (color) {
        native.windowColor(color);
        painted = theme;
      }
    }
    const now = theme || html.hasAttribute('data-dark-bars');
    if (now === dark) return;
    dark = now;
    SystemBars.setStyle({ style: now ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(
      (err: unknown) => reportError('system bars style', err),
    );
  };
  apply();
  // (Once the page's styles are surely in.)
  requestAnimationFrame(apply);
  new MutationObserver(apply).observe(html, {
    attributes: true,
    attributeFilter: ['class', 'data-dark-bars'],
  });
}

/** The page's background as drawn, "#rrggbb" (CSS gives it as oklch); null before its styles */
function pageColor(): string | null {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
  ctx.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data;
  if (a < 255) return null;
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

const LAUNCH_TAKEN = 'ensydo:launch-link';

/** Starts the Android app: wires up the login redirect, sharing and the native parts, then boots. */
export async function startNative(app: typeof App) {
  followTheme();
  // The unlock screen's passphrase is for the server's domain; the login screen tells its own.
  native.autofillDomain(serverUrl() || DEFAULT_SERVER);
  /**
   * An App Link: an invitation (/join, or the join page's com.ensydo.app://join), another
   * device's QR code, opened from the camera (/link), or a link to a task or list (/t/…, /l/…),
   * which opens like a search result once the app is unlocked.
   */
  const openedLink = (url: string) => {
    if (!app.openedJoin(url) && !app.openedLink(url)) openFromOutside(url);
  };
  const loginRedirect = (url: string, starting = false) => finishRedirect(app, url, starting);

  const appModule = await step(
    'load @capacitor/app',
    // The module, not the plugin: resolving a promise with a plugin hangs (see reminders.ts).
    () => import('@capacitor/app'),
  );
  const CapApp = appModule?.App;
  await step('login redirect listener', async () =>
    CapApp?.addListener('appUrlOpen', ({ url }) => {
      if (isLoginRedirect(url)) void loginRedirect(url);
      else openedLink(url);
    }),
  );
  await step('back button', async () => {
    // Android's predictive Back, behind its developer flag (hYNd0mag): it takes Back over and keeps
    // @capacitor/app's handler out of the way. Without it (or an APK that can't), as before.
    if (
      CapApp &&
      predictiveBackFlag.on() &&
      (await import('./predictive-back.svelte.js')
        .then((m) => m.startPredictiveBack(CapApp))
        .catch(() => false))
    )
      return;
    // Its handler turned off by the page before a reload (the flag since turned off): on again.
    if (CapApp && sessionStorage.getItem(PREDICTIVE_BACK_HANDLER_OFF)) {
      await CapApp.toggleBackButtonHandler({ enabled: true }).catch(() => {});
      sessionStorage.removeItem(PREDICTIVE_BACK_HANDLER_OFF);
    }
    // Back goes back, as without a listener; with nothing to go back to, a layer still open closes
    // (lib/back.svelte.ts), else the app goes to the background, as Android's own Back at an app's
    // start does since Android 12 (no drawer: j1GfkxSY), and comes back warm.
    return CapApp?.addListener('backButton', ({ canGoBack }) => {
      if (canGoBack) void goBack();
      else if (!backAtStart()) void CapApp.minimizeApp();
    });
  });
  await step('share listener', () =>
    // Text is taken here; files wait in the app until saveShared attaches them.
    ShareIntent.addListener('shared', (e) => {
      if (e.files) {
        filesAtStart = null;
        void app.sharedFiles(e.files);
      } else if (e.shared) {
        stashShare(new URLSearchParams({ ...e.shared }));
        void app.shared();
      } else void takeShared().then(() => app.shared());
    }),
  );
  // Reminders, the widget and quick add (bridge.ts): what to show, and actions queued outside
  // the app while it runs or was away.
  const takeOpen = async () => {
    const { open } = (await native.plugin?.takeOpen()) ?? {};
    if (open) app.openNative(open);
  };
  await step('native listeners', async () => {
    await native.plugin?.addListener('open', () => void takeOpen());
    await native.plugin?.addListener('queued', () => void app.applyNativeQueue());
    // The keyboard's motion as it starts (ImeMotion.kt): what sits on it moves in step.
    await native.plugin?.addListener('ime', (e) => imeStarted(e));
    // The keyboard overlays the page while something that rides it holds it (ImeMotion.hold).
    const overlay = native.plugin?.keyboardOverlay;
    if (overlay) setOverlayHost((on) => void overlay.call(native.plugin, { on }));
    // A new wake endpoint or token (instant sync): the server gets it now.
    await native.plugin?.addListener('wake', () => {
      void syncWake().catch((err: unknown) => reportError('wake subscription', err));
    });
  });
  // What the app was opened for, at once: each waits for its plugin (a slow one up to
  // STEP_TIMEOUT_MS), and one after the other they held up the start for each.
  const [, , launched] = await Promise.all([
    step('native open', takeOpen),
    // Saved as a task once the app is unlocked (like the Web Share Target).
    step('take shared', takeShared),
    step('launch url', async () => CapApp?.getLaunchUrl()),
  ]);
  const launch = launched?.url;
  // An App Link that started the app: opened once it's unlocked. (One call for both: each plugin
  // call waits its turn, 100-200 ms of a cold start: WDYeGRm7.) The activity keeps its launch link
  // when the web code reloads: taken once.
  if (launch && !isLoginRedirect(launch) && sessionStorage.getItem(LAUNCH_TAKEN) !== launch) {
    sessionStorage.setItem(LAUNCH_TAKEN, launch);
    openedLink(launch);
  }
  await (launch && isLoginRedirect(launch) ? loginRedirect(launch, true) : app.boot());

  // A newer version, now and whenever the app comes back. Never in the way of starting. Installed
  // from Google Play: Play's own update screen (play-update.ts); else the release's APK is offered
  // (update.ts). The app never downloads web code (v5HB8aXi).
  if (CapApp) {
    const update = (away = Infinity) =>
      void (async () => {
        const play = await import('./play-update')
          .then((p) => p.checkPlayUpdate({ away }))
          .catch((err: unknown) => {
            reportError('play update check', err);
            return 'failed' as const;
          });
        // Play installs and restarts the app.
        if (play === 'started') return;
        const { build } = await CapApp.getInfo();
        await checkAppUpdate(build, false, { apk: play === 'unavailable' });
      })().catch((err: unknown) => reportError('app update check', err));
    update();
    // Back from the background: checked again (Play's screen only after a while away).
    let pausedAt = 0;
    await step('pause listener', () => CapApp.addListener('pause', () => (pausedAt = Date.now())));
    await step('resume listener', () =>
      CapApp.addListener('resume', () => update(pausedAt ? Date.now() - pausedAt : 0)),
    );
    // Shared files kept back while offline: attached once it's back, or the app is.
    await step('shared files retry', () => CapApp.addListener('resume', () => void app.shared()));
  }
  addEventListener('online', () => void app.shared());
}
