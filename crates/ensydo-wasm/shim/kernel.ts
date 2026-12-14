/**
 * The WASM kernel under the core's exports, for both loaders: `runtime.ts` (the core's tests, in
 * Node) and `browser.ts` (the web app built with ENSYDO_CORE=rust, crates/AGENTS.md "The WASM
 * shim"). Each loads ensydo-wasm its own way, then calls `install` and takes its `port` from
 * `standIns`.
 */
import * as account from '../../../packages/core/src/account.ts';
import * as calendar from '../../../packages/core/src/calendar.ts';
import * as host from '../../../packages/core/src/host.ts';
import * as keys from '../../../packages/core/src/keys.ts';
import * as localCrypto from '../../../packages/core/src/local-crypto.ts';
import * as nesting from '../../../packages/core/src/nesting.ts';
import * as recordCrypto from '../../../packages/core/src/record-crypto.ts';
import * as schema from '../../../packages/core/src/schema.ts';
import * as sharing from '../../../packages/core/src/sharing.ts';
import * as syncEngine from '../../../packages/core/src/sync/engine.ts';
import * as transport from '../../../packages/core/src/sync/transport.ts';
import * as viewLinks from '../../../packages/core/src/view-links.ts';
import { rejoinMoved } from '../../../packages/core/src/repo/moved.ts';
import { portName } from './names.ts';

/** What `install` calls in the loaded WASM (ensydo-wasm `lib.rs`). */
interface Installs {
  installHost(host: object): void;
  installErrors(errors: Record<string, unknown>): void;
  installRejoinMoved(fn: unknown): void;
}

/** Hands the loaded WASM what it takes from the core's TS: the host, error classes, the repo layer. */
export function install(wasm: Installs) {
  // The same module instance the core's TS uses (plugin.ts SHELL), so a test's setHost reaches Rust.
  wasm.installHost(host);

  // The core's error classes, the same instances the core's importers see (the real modules:
  // a loader isn't swapped), so a port throws what `toThrow(X)` and `instanceof X` check for.
  const errorClasses = Object.fromEntries(
    [
      ...Object.entries(account),
      ...Object.entries(calendar),
      ...Object.entries(keys),
      ...Object.entries(localCrypto),
      ...Object.entries(nesting),
      ...Object.entries(recordCrypto),
      ...Object.entries(syncEngine),
      ...Object.entries(transport),
      ...Object.entries(schema),
      ...Object.entries(sharing),
      ...Object.entries(viewLinks),
    ].filter(([, v]) => typeof v === 'function' && v.prototype instanceof Error),
  );
  // valibot's ValiError, the class a test's `toThrow(v.ValiError)` checks: taken from what the real
  // parsePayload throws for a payload without fields, so it's the core's own valibot.
  const ValiError = (() => {
    try {
      schema.parsePayload({ type: 'section', schema: schema.PAYLOAD_SCHEMA });
    } catch (e) {
      return (e as object).constructor;
    }
    throw new Error('parsePayload took a payload without fields');
  })();
  wasm.installErrors({ ...errorClasses, ValiError });

  // What the sync engine calls in the repo layer, which stays TS (ensydo-kernel's Shell::rejoin_moved).
  wasm.installRejoinMoved(rejoinMoved);
}

/** What an unported function or class throws when it's called (`standIns(…, 'throw')`). */
export class NotPorted extends Error {
  constructor(module: string, name: string) {
    super(`Not ported to Rust yet: ${module} ${name} (crates/ensydo-wasm)`);
    this.name = 'NotPorted';
  }
}

/** A function that throws NotPorted, called or constructed (`new`). */
const notPorted = (module: string, name: string) =>
  function notPorted() {
    throw new NotPorted(module, name);
  };

/** Methods and static members of a class, as the TS has them. */
const members = (cls: { prototype?: object }) =>
  new Set([...Object.getOwnPropertyNames(cls.prototype ?? {}), ...Object.getOwnPropertyNames(cls)]);

/**
 * What the app (`standIns`' `watch`) is told: `threw`, what a port threw (the module, the export
 * as `Class.method`, the error); `ran`, each call, on the kernel ('rust'), on the TS it fell back
 * to ('ts'), or of a partly ported class's missing member ('gap', which throws NotPorted), so the
 * e2e shows what ran where (e2e-share.ts).
 */
export interface Watch {
  threw(module: string, name: string, err: unknown): void;
  ran(module: string, name: string, core: 'rust' | 'ts' | 'gap'): void;
}

/** `fn`, a port: counted, and what it throws or rejects with told before it's passed on. */
function watched(watch: Watch | undefined, module: string, name: string, fn: unknown): unknown {
  if (!watch || typeof fn !== 'function') return fn;
  return function (this: unknown, ...args: unknown[]) {
    watch.ran(module, name, 'rust');
    try {
      const r: unknown = Reflect.apply(fn, this, args);
      return r instanceof Promise
        ? r.catch((err: unknown) => {
            watch.threw(module, name, err);
            throw err;
          })
        : r;
    } catch (err) {
      watch.threw(module, name, err);
      throw err;
    }
  };
}

/**
 * `real`, an unported function or class the app runs as TS: its calls, `new`s and static calls
 * counted. A Proxy, so `instanceof`, statics and subclasses see the class itself.
 */
function fellBack(watch: Watch | undefined, module: string, name: string, real: unknown): unknown {
  if (!watch || typeof real !== 'function') return real;
  // One wrapper per static, so reading it twice gives the same function.
  const statics = new Map<string, (...args: unknown[]) => unknown>();
  const proxy: unknown = new Proxy(real, {
    apply(target, self, args) {
      watch.ran(module, name, 'ts');
      return Reflect.apply(target, self, args);
    },
    construct(target, args, newTarget) {
      watch.ran(module, name, 'ts');
      return Reflect.construct(target, args, newTarget);
    },
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof prop !== 'string' || typeof value !== 'function' || !Object.hasOwn(target, prop))
        return value;
      let wrapper = statics.get(prop);
      if (!wrapper) {
        // Called on the stand-in, `this` is the class itself (a static #private needs it).
        wrapper = function (this: unknown, ...args: unknown[]) {
          watch.ran(module, `${name}.${prop}`, 'ts');
          return Reflect.apply(value, this === proxy ? target : this, args);
        };
        statics.set(prop, wrapper);
      }
      return wrapper;
    },
  });
  return proxy;
}

/** What a partly ported class lacks: NotPorted, told and counted in the app. */
function gap(watch: Watch | undefined, module: string, name: string) {
  const stub = notPorted(module, name);
  if (!watch) return stub;
  return function notPorted() {
    watch.ran(module, name, 'gap');
    try {
      stub();
    } catch (err) {
      watch.threw(module, name, err);
      throw err;
    }
  };
}

/**
 * A WASM class that ports part of a TS class: what it lacks of the TS class's methods and static
 * members throws NotPorted (not a TypeError), so a partial port shows what's left. In both modes:
 * a TS method can't run on a Rust instance's state.
 */
function partly(
  module: string,
  name: string,
  ported: object,
  real: { prototype?: object },
  watch?: Watch,
) {
  const own = new Set(Object.getOwnPropertyNames((real.prototype ?? {}) as object));
  const all = members(real);
  // One wrapper per method (shared by the instances: `this` is the call's), so `a.m === a.m`.
  const methods = new Map<unknown, unknown>();
  const statics = new Map<unknown, unknown>();
  const gaps = new Map<string, unknown>();
  const missingMember = (member: string) => {
    if (!gaps.has(member)) gaps.set(member, gap(watch, module, `${name}.${member}`));
    return gaps.get(member);
  };
  const wrap = (instance: object) =>
    new Proxy(instance, {
      get(o, prop) {
        if (typeof prop === 'string' && !(prop in o) && own.has(prop)) return missingMember(prop);
        const value: unknown = Reflect.get(o, prop, o);
        if (typeof prop !== 'string' || typeof value !== 'function' || !own.has(prop)) return value;
        if (!methods.has(value))
          methods.set(value, watched(watch, module, `${name}.${prop}`, value));
        return methods.get(value);
      },
      // On the instance itself, as `get` reads it (a setter then sees the same `this`).
      set(o, prop, value) {
        return Reflect.set(o, prop, value, o);
      },
    });
  const cls = ported as new (...a: unknown[]) => object;
  // An instance a static method returns (`SyncEngine.create`), or resolves to, is wrapped too.
  const wrapped = (v: unknown): unknown =>
    v instanceof cls
      ? wrap(v)
      : v instanceof Promise
        ? v.then((r: unknown) => (r instanceof cls ? wrap(r) : r))
        : v;
  return new Proxy(ported, {
    construct(target, args) {
      watch?.ran(module, name, 'rust');
      try {
        return wrap(Reflect.construct(target as new (...a: unknown[]) => object, args));
      } catch (err) {
        watch?.threw(module, name, err);
        throw err;
      }
    },
    get(target, prop, receiver) {
      if (typeof prop === 'string' && !(prop in target) && all.has(prop))
        return missingMember(prop);
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function' || prop === 'constructor' || !Object.hasOwn(target, prop))
        return value;
      if (!statics.has(value)) {
        const call = watched(watch, module, `${name}.${String(prop)}`, (...args: unknown[]) =>
          Reflect.apply(value, target, args),
        ) as (...args: unknown[]) => unknown;
        statics.set(value, (...args: unknown[]) => wrapped(call(...args)));
      }
      return statics.get(value);
    },
  });
}

/** A plain object of functions only: behaviour, not data (a valibot schema has data too). */
const isMethods = (v: unknown): v is Record<string, unknown> =>
  !!v &&
  typeof v === 'object' &&
  Object.getPrototypeOf(v) === Object.prototype &&
  Object.values(v).length > 0 &&
  Object.values(v).every((x) => typeof x === 'function');

/** Properties tools look for on any value (vitest, promises, JSON): left undefined. */
const INSPECTED = /^(then|toJSON|asymmetricMatch|nodeType|constructor|_|\$|@@)/;

/**
 * The stand-in maker over the loaded WASM: `port(module, name, real)` gives
 * - the WASM port if there is one (a class: what it lacks throws NotPorted);
 * - the real value for data (constants, schemas) and for error classes (a test's `toThrow(X)`
 *   checks against the class the ported code throws; a port throws the core's own class);
 * - for an object of functions (`legacyRecordIds`), the same per function: `<port name>_<key>`;
 * - else, for a function or class without a port: `unported` says. 'throw' (the tests) gives a
 *   stub that throws NotPorted, its static members too, so a test shows what's left; 'ts' (the
 *   app) gives the real TS, so the app runs on whatever is ported and TS for the rest.
 *
 * `watch` (the app): told what each port throws and what ran where, for the e2e (e2e-share.ts).
 */
export function standIns(wasm: object, unported: 'throw' | 'ts', watch?: Watch) {
  const ports = wasm as Record<string, unknown>;
  const missing = (module: string, name: string, real: unknown) =>
    unported === 'ts' ? fellBack(watch, module, name, real) : notPorted(module, name);
  return function port(module: string, name: string, real: unknown): unknown {
    const key = portName(module, name);
    if (key in ports) {
      const ported = ports[key] as object;
      return typeof real === 'function' && real.prototype && typeof ported === 'function'
        ? partly(module, name, ported, real as { prototype?: object }, watch)
        : watched(watch, module, name, ported);
    }
    if (typeof real === 'function' && real.prototype instanceof Error) return real;
    if (isMethods(real))
      return Object.fromEntries(
        Object.entries(real).map(([k, fn]) => [
          k,
          `${key}_${k}` in ports
            ? watched(watch, module, `${name}.${k}`, ports[`${key}_${k}`])
            : missing(module, `${name}.${k}`, fn),
        ]),
      );
    if (typeof real !== 'function') return real;
    if (unported === 'ts') return fellBack(watch, module, name, real);
    // A class's static methods (`SyncEngine.create`) throw NotPorted too, not a TypeError.
    return new Proxy(notPorted(module, name), {
      get(target, prop, receiver) {
        if (prop in target || typeof prop !== 'string' || INSPECTED.test(prop))
          return Reflect.get(target, prop, receiver);
        return notPorted(module, `${name}.${prop}`);
      },
    });
  };
}
