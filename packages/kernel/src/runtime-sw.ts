/**
 * @ensydo/kernel's runtime in the web app's service worker (apps/web/vite.config.ts
 * `workerOnKernel`). A service worker may not have the browser loader's top-level await, so the
 * WASM loads in the background from the worker's start, and every export is a forwarder to its
 * port that works once it has: the worker's handlers await `ready` (`@ensydo/kernel/ready`)
 * before they call one. The WASM comes from the app's cache first: a service worker's own fetch
 * skips its fetch handler, so offline the network alone would fail it.
 */
import init, * as wasm from '../../../crates/target/shim-pkg/ensydo_wasm.js';
import { install, standIns } from '../../../crates/ensydo-wasm/shim/kernel.ts';
import { portName } from '../../../crates/ensydo-wasm/shim/names.ts';

type Port = <T>(module: string, name: string, real: T) => T;

const url = new URL('../../../crates/target/shim-pkg/ensydo_wasm_bg.wasm', import.meta.url);
let loaded: Port | null = null;
// (Typed without the WebWorker lib, which this package's Node and DOM types don't take.)
const { caches } = globalThis as unknown as {
  caches: { match(url: string): Promise<Response | undefined> };
};

/** Settles once the WASM runs: before then, calling an export throws. */
export const ready: Promise<void> = (async () => {
  const cached = await caches.match(url.href).catch(() => undefined);
  await init({ module_or_path: cached ?? fetch(url) });
  install(wasm);
  loaded = standIns(wasm, 'ts') as Port;
})();
// Offline before the WASM was ever cached: the handlers that await `ready` see the failure; it isn't
// an unhandled rejection besides.
ready.catch(() => {});

/** What the exports run on in this build. */
export const runsOn: 'rust' | 'ts' = 'rust';

const glue = wasm as Record<string, unknown>;

/**
 * `module`'s export `name`: a ported function or class calls the kernel's once it has loaded (the
 * glue's export names are there before it has); a ported object's methods likewise, one by one.
 * What isn't ported (the shell's part, data) stays as it is, and works before `ready` too.
 */
export const port: Port = <T>(module: string, name: string, real: T): T => {
  const key = portName(module, name);
  const kernel = () => {
    if (!loaded) throw new Error(`@ensydo/kernel: ${module} ${name} before the WASM loaded`);
    return loaded(module, name, real);
  };
  if (typeof real === 'function') return key in glue ? (forwarder(kernel) as T) : real;
  if (real && typeof real === 'object' && Object.keys(real).some((k) => `${key}_${k}` in glue))
    return Object.fromEntries(
      Object.entries(real).map(([k, v]) => [
        k,
        `${key}_${k}` in glue ? forwarder(() => (kernel() as Record<string, unknown>)[k]) : v,
      ]),
    ) as T;
  return real;
};

/**
 * A function that calls what `to` gives (once, then kept), called or constructed. The target is a
 * plain constructible function, so a class's forwarder can report its port's `prototype` (for
 * `instanceof`).
 */
function forwarder(to: () => unknown) {
  let resolved: ((...a: unknown[]) => unknown) | null = null;
  const fn = () => (resolved ??= to() as (...a: unknown[]) => unknown);
  // Only the Proxy's target.
  const target = function () {};
  const forward: typeof target = new Proxy(target, {
    apply: (_, self, args) => Reflect.apply(fn(), self, args),
    construct: (_, args, newTarget): object =>
      Reflect.construct(fn(), args, newTarget === forward ? fn() : newTarget) as object,
    get: (_, key) => Reflect.get(fn(), key) as unknown,
    has: (_, key) => Reflect.has(fn(), key),
  });
  return forward;
}
