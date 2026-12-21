/**
 * @ensydo/kernel's runtime in a browser build (`#runtime`'s `browser` condition): fetches and
 * compiles ensydo-wasm's WASM (crates/ensydo-wasm/shim/build.sh --app) before any entry point
 * runs (a top-level await every export waits for), then gives each export its port. What isn't
 * ported stays the core's TS (`standIns(…, 'ts')`). The web app's service worker takes
 * `runtime-sw.ts` instead (apps/web/vite.config.ts `workerOnKernel`).
 */
import init, * as wasm from '../../../crates/target/shim-pkg/ensydo_wasm.js';
import { install, standIns, type Watch } from '../../../crates/ensydo-wasm/shim/kernel.ts';

// In a module worker (kdf, open, calendar…), a message that comes while this waits finds no
// handler: the worker's own module sets it once the modules above it ran, and the browser doesn't
// queue for it. Such messages are held, and sent again once they ran (the timer: after the
// module graph's evaluation, which goes on in microtasks).
// (Typed without the WebWorker lib, which this package's Node and DOM types don't take.)
const scope = (globalThis as { WorkerGlobalScope?: abstract new () => unknown }).WorkerGlobalScope;
const worker = scope && globalThis instanceof scope ? (globalThis as unknown as EventTarget) : null;
const held: MessageEvent[] = [];
const hold = (e: Event) => {
  e.stopImmediatePropagation();
  held.push(e as MessageEvent);
};
worker?.addEventListener('message', hold);

// The glue's own `new URL('ensydo_wasm_bg.wasm', import.meta.url)`, which Vite emits next to it
// (once: the workers' bundles name it as the app's does, apps/web/vite.config.ts `oneWasm`).
await init();
install(wasm);

if (worker)
  setTimeout(() => {
    worker.removeEventListener('message', hold);
    for (const e of held)
      worker.dispatchEvent(new MessageEvent('message', { data: e.data, ports: [...e.ports] }));
  });

/**
 * What a port threw, on the console for the e2e's triage (e2e-share.ts reads it from the traces).
 * The error's class, and its message only for errors of the binding and the WASM itself: a
 * message of the core's own errors may quote what it read, and decrypted content stays out of logs.
 */
function threw(module: string, name: string, err: unknown) {
  const e = err instanceof Error ? err : null;
  const quoted = e && /^(RuntimeError|NotPorted|TypeError)$/.test(e.name);
  console.error(
    `ensydo-rust: ${module} ${name} threw ${e?.name ?? typeof err}${quoted ? `: ${e.message}` : ''}`,
  );
}

/**
 * What ran on the kernel and what fell back to TS, by export: counted, and put on the console
 * (debug) as `ensydo-core-calls {"rust|ts module name": n}` at most every 250 ms, for the e2e
 * fixture (e2e/helpers.ts), which flushes the rest with `__ensydoCoreFlush` before a page goes.
 */
const calls = new Map<string, number>();
let flushing: ReturnType<typeof setTimeout> | undefined;
function flush() {
  clearTimeout(flushing);
  flushing = undefined;
  if (!calls.size) return;
  console.debug(`ensydo-core-calls ${JSON.stringify(Object.fromEntries(calls))}`);
  calls.clear();
}
const ran: Watch['ran'] = (module, name, core) => {
  const key = `${core} ${module} ${name}`;
  calls.set(key, (calls.get(key) ?? 0) + 1);
  flushing ??= setTimeout(flush, 250);
};
Object.assign(globalThis, { __ensydoCoreFlush: flush });

/** The stand-in for `module`'s export `name` (kernel.ts `standIns`): unported ones stay TS. */
export const port = standIns(wasm, 'ts', { threw, ran });

/** Settled: the WASM loaded before any export (the top-level await above). */
export const ready: Promise<void> = Promise.resolve();
