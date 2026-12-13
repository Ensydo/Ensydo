/**
 * The shim's runtime (plugin.ts): loads the WASM build of ensydo-wasm (`build.sh` writes it to
 * crates/target/shim-pkg) and hands each core export its stand-in.
 */
import { readFileSync } from 'node:fs';
import * as wasm from '../../target/shim-pkg/ensydo_wasm.js';
import { portName } from './plugin.ts';

wasm.initSync({
  module: readFileSync(new URL('../../target/shim-pkg/ensydo_wasm_bg.wasm', import.meta.url)),
});

const ports = wasm as unknown as Record<string, unknown>;

/** What an unported function or class throws when a test calls it. */
export class NotPorted extends Error {
  constructor(module: string, name: string) {
    super(`Not ported to Rust yet: ${module} ${name} (crates/ensydo-wasm)`);
    this.name = 'NotPorted';
  }
}

/**
 * The stand-in for `module`'s export `name`: the WASM port if there is one; else, for a function
 * or class, a stub that throws NotPorted; else (constants, schemas: data) the real value.
 */
export function port(module: string, name: string, real: unknown): unknown {
  const key = portName(module, name);
  if (key in ports) return ports[key];
  if (typeof real !== 'function') return real;
  const stub = function notPorted() {
    throw new NotPorted(module, name);
  };
  // A class's static methods (`SyncEngine.create`) throw NotPorted too, not a TypeError.
  return new Proxy(stub, {
    get(target, prop, receiver) {
      if (prop in target || typeof prop !== 'string' || INSPECTED.test(prop))
        return Reflect.get(target, prop, receiver);
      return () => {
        throw new NotPorted(module, `${name}.${prop}`);
      };
    },
  });
}

/** Properties tools look for on any value (vitest, promises, JSON): left undefined. */
const INSPECTED = /^(then|toJSON|asymmetricMatch|nodeType|constructor|_|\$|@@)/;
