/**
 * "Sync is on", the sync flow's end (QZJa1c2r, mockups "Done, on a computer" / "Done, on a
 * phone"): what comes after it depends on the device it's on.
 */

/** The app's package (ANDROID_PACKAGE in crates/ensydo-server/src/config.rs, as join-link.ts) */
const PACKAGE = 'com.ensydo.app';

/**
 * - `computer`: a QR code for the phone
 * - `android`: a phone's browser on Android: Open in the Ensydo app
 * - `iphone`: Safari on an iPhone or iPad: how to add it to the home screen
 * - `installed`: the Android app or the web app on a phone's home screen: just back to the tasks
 */
export type DoneKind = 'computer' | 'android' | 'iphone' | 'installed';

export interface DoneEnv {
  /** The Android app */
  native: boolean;
  /** The web app runs from the home screen (display-mode: standalone) */
  standalone: boolean;
  userAgent: string;
  /** Touch points (an iPad's Safari says it's a Mac: it has touch) */
  touchPoints?: number;
}

export function doneKind(env: DoneEnv): DoneKind {
  if (env.native) return 'installed';
  const android = /Android/i.test(env.userAgent);
  const iphone =
    /iPhone|iPad|iPod/.test(env.userAgent) ||
    (/Macintosh/.test(env.userAgent) && (env.touchPoints ?? 0) > 1);
  if (!android && !iphone) return 'computer';
  if (env.standalone) return 'installed';
  return android ? 'android' : 'iphone';
}

/**
 * Opens the Ensydo app on Android from its browser: its launcher activity by package, so it needs
 * no link of its own in the app (any installed version opens); without the app, the browser goes
 * to `fallback`: the server's download page (as the join link, join-link.ts), or Google Play
 * (android-app.ts appLink). The app then signs in with Continue with the browser, which carries
 * the key over (app-handoff).
 */
export function appOpenIntent(server: string, to = new URL('/android', server).href): string {
  const fallback = encodeURIComponent(to);
  return `intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=${PACKAGE};S.browser_fallback_url=${fallback};end`;
}
