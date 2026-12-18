import Smartphone from '@lucide/svelte/icons/smartphone';
import { m } from './i18n';
import { offer } from './offers';
import { getAuthMethods } from './api';
import { knownMe } from './app/records';
import { isBundled } from './native/platform';
import { playLink } from './play-invite';

/** The Android app's download page on this server (routes/android). */
export const ANDROID_PAGE = '/android';

/** Where this server's Android app comes from: Google Play, its APK page, or nowhere */
export type AndroidApp = 'play' | 'apk' | null;

let offered: Promise<AndroidApp> | null = null;

/**
 * Whether and how this server offers the Android app: Google Play when it says so
 * (`AuthMethods.androidPlay`, vRcXnnYn), else its APK page while it has one (`/api/app/latest`,
 * crates/ensydo-server/src/releases.rs). The web app links it then (Settings → Help, the invitation
 * screen, the banner). Never in the Android app or the extension. Asked once per page load.
 */
export function androidApp(): Promise<AndroidApp> {
  if (isBundled) return Promise.resolve(null);
  offered ??= getAuthMethods()
    .then(
      (methods) => !!methods.androidPlay,
      () => false,
    )
    .then((play) =>
      play
        ? 'play'
        : fetch('/api/app/latest').then(
            (r) => (r.ok ? 'apk' : null),
            () => null,
          ),
    );
  return offered;
}

/**
 * "Get the app" from this browser: the APK page, or the Play listing. In an Android browser
 * signed in to an account the Play link says so, and the app it installs offers Continue with
 * the browser first (lib/play-invite.ts).
 */
export function appLink(kind: 'play' | 'apk'): string {
  if (kind === 'apk') return ANDROID_PAGE;
  const me = /Android/i.test(navigator.userAgent) ? knownMe() : null;
  return playLink(me && !me.local ? { kind: 'browser', server: location.origin } : null);
}

/** The Android banner's flag before offers.ts (shown once a device) */
const OFFERED = 'ensydo:android-offered';
/** When this device first ran the app with an account (the phone banner waits a week) */
const FIRST = 'ensydo:first-start';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The app on a phone, by the rules of offers.ts (one offer a start, ✕ is not now), with an
 * account, on a server that offers the app (Play or its APK). In an Android browser (not the layout: an iPhone or a
 * narrow desktop window can't use it): a banner linking it (appLink). On a computer
 * after a week, when no Android app is among the user's devices (`hasApp`): one pointing at Apps &
 * devices, with its QR code. Not on the sign-up screen, which has its own line (LoginScreen).
 */
export async function offerAndroidApp({ hasApp, apps }: { hasApp: boolean; apps: () => void }) {
  if (isBundled || hasApp) return;
  const android = /Android/i.test(navigator.userAgent);
  let first = Date.now();
  try {
    first = Number(localStorage.getItem(FIRST)) || first;
    localStorage.setItem(FIRST, String(first));
  } catch {
    return;
  }
  const mobile = android || /iPhone|iPad|iPod/.test(navigator.userAgent);
  if (!android && (mobile || Date.now() - first < WEEK_MS)) return;
  const kind = await androidApp();
  if (!kind) return;
  if (android)
    offer(
      {
        key: 'android-offer',
        icon: Smartphone,
        message: m.android_offer_title(),
        detail: m.android_offer_text(),
        action: {
          label: m.android_offer_get(),
          run: () => void window.open(appLink(kind), '_blank', 'noopener'),
        },
      },
      { legacy: OFFERED },
    );
  else
    offer({
      key: 'phone-offer',
      icon: Smartphone,
      message: m.phone_offer_title(),
      detail: m.phone_offer_text(),
      action: { label: m.phone_offer_get(), run: apps },
    });
}
