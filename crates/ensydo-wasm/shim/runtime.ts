/**
 * The shim's runtime (plugin.ts): loads the WASM build of ensydo-wasm (`build.sh` writes it to
 * crates/target/shim-pkg) and hands each core export its stand-in.
 */
import { readFileSync } from 'node:fs';
import * as wasm from '../../target/shim-pkg/ensydo_wasm.js';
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
import { portName } from './plugin.ts';

wasm.initSync({
  module: readFileSync(new URL('../../target/shim-pkg/ensydo_wasm_bg.wasm', import.meta.url)),
});

// The same module instance the tests import (plugin.ts SHELL), so their setHost reaches Rust.
wasm.installHost(host);

// The core's error classes, the same instances the tests import (the real modules: runtime.ts
// isn't a test), so a port throws what `toThrow(X)` checks for.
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

const ports = wasm as unknown as Record<string, unknown>;

/**
 * `test-world.ts` `user({ old: true })` makes an app from before the identity reset by replacing
 * an engine's `identity` and `identityEpoch` with its own functions, and `restart` puts the
 * prototype's back. The Rust engine reads its own identity and epoch, so an assignment reaches it
 * here: its value goes to `giveIdentity`/`giveIdentityEpoch` (the prototype's own: back to the
 * engine's), and reading the property gives the function assigned.
 */
function catchIdentityOverrides(proto: Record<string, unknown>) {
  const given = new WeakMap<object, Record<string, unknown>>();
  const give = { identity: 'giveIdentity', identityEpoch: 'giveIdentityEpoch' } as const;
  for (const [name, method] of Object.entries(give)) {
    const own = proto[name];
    Object.defineProperty(proto, name, {
      configurable: true,
      get(this: object) {
        return given.get(this)?.[name] ?? own;
      },
      set(this: Record<string, (v: unknown) => void>, fn: unknown) {
        const mine = { ...given.get(this) };
        if (fn === own || fn === undefined) {
          delete mine[name];
          this[method]!(null);
        } else {
          mine[name] = fn;
          // The test's own function, run once: what it gives is what the engine uses from now.
          void Promise.resolve((fn as () => unknown)()).then((v) => this[method]!(v));
        }
        given.set(this, mine);
      },
    });
  }
}
catchIdentityOverrides(
  (ports.sync_engine__SyncEngine as { prototype: Record<string, unknown> }).prototype,
);

/** What an unported function or class throws when a test calls it. */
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
 * A WASM class that ports part of a TS class: what it lacks of the TS class's methods and static
 * members throws NotPorted (not a TypeError), so a partial port shows what's left.
 */
function partly(module: string, name: string, ported: object, real: { prototype?: object }) {
  const own = new Set(Object.getOwnPropertyNames((real.prototype ?? {}) as object));
  const all = members(real);
  const wrap = (instance: object) =>
    new Proxy(instance, {
      get(o, prop) {
        if (typeof prop === 'string' && !(prop in o) && own.has(prop))
          return notPorted(module, `${name}.${prop}`);
        return Reflect.get(o, prop, o);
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
      return wrap(Reflect.construct(target as new (...a: unknown[]) => object, args));
    },
    get(target, prop, receiver) {
      if (typeof prop === 'string' && !(prop in target) && all.has(prop))
        return notPorted(module, `${name}.${prop}`);
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function' || prop === 'constructor' || !Object.hasOwn(target, prop))
        return value;
      return function (this: unknown, ...args: unknown[]) {
        return wrapped(Reflect.apply(value, target, args));
      };
    },
  });
}

/**
 * The stand-in for `module`'s export `name`:
 * - the WASM port if there is one (a class: what it lacks throws NotPorted);
 * - the real value for data (constants, schemas) and for error classes (a test's `toThrow(X)`
 *   checks against the class the ported code throws; a port throws the core's own class);
 * - for an object of functions (`legacyRecordIds`), the same per function: `<port name>_<key>`;
 * - else, for a function or class, a stub that throws NotPorted, its static members too.
 */
export function port(module: string, name: string, real: unknown): unknown {
  const key = portName(module, name);
  if (key in ports) {
    const ported = ports[key] as object;
    return typeof real === 'function' && real.prototype && typeof ported === 'function'
      ? partly(module, name, ported, real as { prototype?: object })
      : ported;
  }
  if (typeof real === 'function' && real.prototype instanceof Error) return real;
  if (isMethods(real))
    return Object.fromEntries(
      Object.keys(real).map((k) => [
        k,
        `${key}_${k}` in ports ? ports[`${key}_${k}`] : notPorted(module, `${name}.${k}`),
      ]),
    );
  if (typeof real !== 'function') return real;
  // A class's static methods (`SyncEngine.create`) throw NotPorted too, not a TypeError.
  return new Proxy(notPorted(module, name), {
    get(target, prop, receiver) {
      if (prop in target || typeof prop !== 'string' || INSPECTED.test(prop))
        return Reflect.get(target, prop, receiver);
      return notPorted(module, `${name}.${prop}`);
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
