import { isNative } from './native/platform';

// Boxed: a plugin proxy answers any method, `then` too, so resolving a promise with it fails.
type TapPlugin = { tick(): Promise<void>; confirm(): Promise<void>; press(): Promise<void> };
let tap: Promise<{ plugin: TapPlugin }> | undefined;

/**
 * A short tick under the finger, so a tap on the app's own bars feels like a button. The app
 * uses the phone's touch feedback (TapPlugin.kt); browsers that can vibrate get a very short
 * buzz.
 */
export function tick() {
  play('tick', 8);
}

/**
 * A press on the bottom bar's buttons: a touch longer and firmer than `tick` (the phone's
 * virtual-key effect), 14 ms in a browser (1MdVbXCq).
 */
export function press() {
  play('press', 14);
}

/**
 * The "done" feel of a task checked off, fired as its tick lands: the phone's confirm effect
 * (API 30+, else a context click), a slightly longer buzz in browsers.
 */
export function confirm() {
  play('confirm', 10);
}

function play(method: 'tick' | 'confirm' | 'press', ms: number) {
  const buzz = () => navigator.vibrate?.(ms);
  if (!isNative) return void buzz();
  tap ??= import('@capacitor/core').then(({ registerPlugin }) => ({
    plugin: registerPlugin<TapPlugin>('Tap'),
  }));
  // An app from before the plugin (or before `confirm`): `tick`, else the buzz, which without the
  // permission does nothing.
  tap
    .then(({ plugin }) => plugin[method]())
    .catch(() =>
      method === 'tick' ? buzz() : tap?.then(({ plugin }) => plugin.tick()).catch(buzz),
    );
}

/** A sheet settling into place: a little longer than a tick in a browser */
export function thud() {
  play('tick', 14);
}
