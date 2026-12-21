/**
 * @ensydo/kernel's runtime in a browser build (`#runtime`'s `browser` condition): fetches and
 * compiles ensydo-wasm's WASM (crates/ensydo-wasm/shim/build.sh --app) before any entry point
 * runs (a top-level await every export waits for), then gives each export its port. The web app's service worker takes
 * `runtime-sw.ts` instead (apps/web/vite.config.ts `workerOnKernel`).
 */
import init, * as wasm from '../../../crates/target/shim-pkg/ensydo_wasm.js';
import { install, ports } from './kernel';
import { setPort } from './port';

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
 * What a port threw, on the console for the e2e's triage (the traces keep it).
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

/** `module`'s export `name`, from the kernel (kernel.ts `ports`). */
export const port: <T>(module: string, name: string) => T = ports(wasm, threw);
setPort(port);

/** Settled: the WASM loaded before any export (the top-level await above). */
export const ready: Promise<void> = Promise.resolve();
