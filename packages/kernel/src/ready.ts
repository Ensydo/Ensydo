/**
 * Settles once the exports can be called. In the app and in Node, at once (the WASM loaded before
 * any of them); in the service worker, once its WASM has loaded (runtime-sw.ts), which its
 * handlers await first.
 */
export { ready } from '#runtime';
