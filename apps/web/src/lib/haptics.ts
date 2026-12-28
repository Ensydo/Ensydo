/**
 * A short tick under the finger, so a tap on the app's own bars feels like a button. Browsers
 * that can vibrate get a very short buzz.
 */
export function tick() {
  buzz(8);
}

/**
 * A press on the bottom bar's buttons: a touch longer than `tick` (1MdVbXCq).
 */
export function press() {
  buzz(14);
}

/**
 * The "done" feel of a task checked off, fired as its tick lands.
 */
export function confirm() {
  buzz(10);
}

function buzz(ms: number) {
  navigator.vibrate?.(ms);
}

/** A sheet settling into place: a little longer than a tick */
export function thud() {
  buzz(14);
}
