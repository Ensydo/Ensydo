/**
 * What the runtimes (`runtime.ts`, `runtime-browser.ts`, `runtime-sw.ts`) do with the loaded
 * WASM: `install` hands it the host and the error classes it throws, and `ports` looks up each
 * export's port by its name in ensydo-wasm (`portName`). No browser or Node imports here.
 */
import { ValiError } from 'valibot';
import * as account from './data/account';
import * as backup from './data/backup';
import * as calendar from './data/calendar';
import * as keys from './data/keys';
import * as localCrypto from './data/local-crypto';
import * as nesting from './data/nesting';
import * as recordCrypto from './data/record-crypto';
import * as schema from './data/schema';
import * as sharing from './data/sharing';
import * as syncEngine from './data/sync/engine';
import * as transport from './data/sync/transport';
import * as viewLinks from './data/view-links';
import * as host from './shell/host';

import { portName } from './names';

export { portName };

/** What `install` calls in the loaded WASM (ensydo-wasm `lib.rs`). */
interface Installs {
  installHost(host: object): void;
  installErrors(errors: Record<string, unknown>): void;
}

/** Hands the loaded WASM the host (shell/host.ts: a test's `setHost` reaches Rust) and the error classes. */
export function install(wasm: Installs) {
  wasm.installHost(host);
  // The package's own error classes, so a port throws what `instanceof X` and `toThrow(X)` check for.
  const errorClasses = Object.fromEntries(
    [
      account,
      backup,
      calendar,
      keys,
      localCrypto,
      nesting,
      recordCrypto,
      schema,
      sharing,
      syncEngine,
      transport,
      viewLinks,
    ]
      .flatMap((m) => Object.entries(m))
      .filter(([, v]) => typeof v === 'function' && v.prototype instanceof Error),
  );
  wasm.installErrors({ ...errorClasses, ValiError });
}

/** What a port that the loaded WASM lacks throws (a stale build: rebuild it). */
export class NotPorted extends Error {
  constructor(module: string, name: string) {
    super(`Not in this build of the kernel: ${module} ${name} (crates/ensydo-wasm)`);
    this.name = 'NotPorted';
  }
}

/** Told what each port throws (the app: on the console, for the e2e's triage). */
export type Threw = (module: string, name: string, err: unknown) => void;

/** `fn`, a port: what it throws or rejects with told before it's passed on. */
function watched(threw: Threw | undefined, module: string, name: string, fn: unknown): unknown {
  if (!threw || typeof fn !== 'function') return fn;
  // A class stays itself (`new`, statics, `instanceof`).
  if (/^class[\s{]/.test(Function.prototype.toString.call(fn))) return fn;
  return function (this: unknown, ...args: unknown[]) {
    try {
      const r: unknown = Reflect.apply(fn, this, args);
      return r instanceof Promise
        ? r.catch((err: unknown) => {
            threw(module, name, err);
            throw err;
          })
        : r;
    } catch (err) {
      threw(module, name, err);
      throw err;
    }
  };
}

/**
 * `port(module, name)` over the loaded WASM: the export's port, or for an object of functions
 * (`legacyRecordIds`) one port per function (`<port name>_<key>`). One the build lacks throws
 * NotPorted when it's called (dev/gen.ts --check keeps the entry points to what ensydo-wasm has).
 */
export function ports(wasm: object, threw?: Threw) {
  const all = wasm as Record<string, unknown>;
  return function port<T>(module: string, name: string): T {
    const key = portName(module, name);
    if (key in all) return watched(threw, module, name, all[key]) as T;
    const methods = Object.keys(all).filter(
      (k) => k.startsWith(`${key}_`) && !k.includes('__', key.length),
    );
    if (methods.length)
      return Object.fromEntries(
        methods.map((k) => {
          const method = k.slice(key.length + 1);
          return [method, watched(threw, module, `${name}.${method}`, all[k])];
        }),
      ) as T;
    return function notPorted() {
      throw new NotPorted(module, name);
    } as T;
  };
}
