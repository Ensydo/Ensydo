/**
 * The shim's runtime in the web app built with ENSYDO_CORE=rust (crates/AGENTS.md, "The WASM
 * shim"; plugin.ts `shim({ app: true })`): fetches and compiles the WASM build of ensydo-wasm
 * before any core module runs (a top-level await every stand-in waits for), then hands each core
 * export its stand-in. Unlike the tests' runtime.ts, what isn't ported stays the real TS, so the
 * app runs on the kernel as far as it's ported.
 */
import init, * as wasm from '../../target/shim-pkg/ensydo_wasm.js';
// Vite's asset URL: the file goes into the build next to the scripts.
import wasmUrl from '../../target/shim-pkg/ensydo_wasm_bg.wasm?url';
import { install, standIns } from './kernel.ts';

// In a module worker (kdf, open, calendar…), a message that comes while this waits finds no
// handler: the worker's own module sets it once the modules above it ran, and the browser doesn't
// queue for it. Such messages are held, and sent again once they ran (the timer: after the
// module graph's evaluation, which goes on in microtasks).
const worker =
  typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope
    ? (globalThis as unknown as Worker)
    : null;
const held: MessageEvent[] = [];
const hold = (e: Event) => {
  e.stopImmediatePropagation();
  held.push(e as MessageEvent);
};
worker?.addEventListener('message', hold);

await init({ module_or_path: wasmUrl });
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
function tell(module: string, name: string, err: unknown) {
  const e = err instanceof Error ? err : null;
  const quoted = e && /^(RuntimeError|NotPorted|TypeError)$/.test(e.name);
  console.error(
    `ensydo-rust: ${module} ${name} threw ${e?.name ?? typeof err}${quoted ? `: ${e.message}` : ''}`,
  );
}

/** The stand-in for `module`'s export `name` (kernel.ts `standIns`): unported ones stay TS. */
export const port = standIns(wasm, 'ts', tell);
