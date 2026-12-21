/**
 * The shim itself: which exports it swaps, how it names them, and what a stand-in does. Needs
 * the WASM built (`build.sh`). Run with `pnpm exec vitest run --root crates/ensydo-wasm/shim`.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { setHost } from '../../../packages/core/src/host.ts';
import { MemoryStorage } from '../../../packages/core/src/sync/storage.ts';
import * as wasm from '../../target/shim-pkg/ensydo_wasm.js';
import { standIns } from './kernel.ts';
import { coreSrc, exportsOf, kernelSrc, portName, shim, standIn } from './plugin.ts';
import { NotPorted, port } from './runtime.ts';

const source = (text: string) => {
  const file = join(mkdtempSync(join(tmpdir(), 'shim-test-')), 'm.ts');
  writeFileSync(file, text);
  return file;
};

describe('the shim', () => {
  it("leaves the app's service worker TS: it may not have the loader's top-level await", () => {
    const { applyToEnvironment } = shim({ app: true });
    expect(applyToEnvironment?.({ name: 'serviceWorker' } as never)).toBe(false);
    expect(applyToEnvironment?.({ name: 'client' } as never)).toBe(true);
  });

  it("gives @ensydo/kernel's entry points the build's loader for their port, and no one else", async () => {
    const { resolveId } = shim({ app: true, runtime: '/loader.ts' }) as {
      resolveId: (source: string, importer?: string, options?: object) => Promise<unknown>;
    };
    const ctx = { resolve: async () => null };
    const from = (importer: string) => resolveId.call(ctx, '#runtime', importer, {});
    expect(await from(join(kernelSrc, 'index.ts'))).toBe('/loader.ts');
    expect(await from(`${join(kernelSrc, 'calendar.ts')}?v=1`)).toBe('/loader.ts');
    expect(await from('/elsewhere/src/index.ts')).toBeNull();
  });

  it("runs the kernel's ViewBuilder and cold-path guard in the app too: its view is patched per change (iwSTm6K1)", () => {
    const view = join(coreSrc, 'view.ts');
    const coldPath = join(coreSrc, 'cold-path.ts');
    for (const file of [view, coldPath])
      expect(standIn(file, 'browser.ts', true)).toBe(standIn(file, 'browser.ts'));
    expect(standIn(view, 'browser.ts', true)).toContain(
      'const $shim$ViewBuilder = port("view.ts", "ViewBuilder", real["ViewBuilder"]);',
    );
  });

  it('names a port after its module and export', () => {
    expect(portName('hlc.ts', 'compareHlc')).toBe('hlc__compareHlc');
    expect(portName('sync/engine.ts', 'SyncEngine')).toBe('sync_engine__SyncEngine');
    expect(portName('share-requests.ts', 'x')).toBe('share_requests__x');
  });

  it("swaps a module's value exports, leaves its types, and keeps re-exports as JS", () => {
    const file = source(`
      import { b } from './b';
      export function f() {}
      export async function g() {}
      export class C {}
      export enum E { A }
      export const x = 1, y = 2;
      export let z = 3;
      export interface I {}
      export type T = string;
      declare const hidden: number;
      export declare const ambient: number;
      const local = 4;
      type L = number;
      export { local as renamed, b, type L as LL };
      export type { T as T2 };
      export { type I as I2, m, n as o } from './m';
      export type { Q } from './q';
      export * from './star';
      export * as ns from './ns';
      export default function () {}
    `);
    const { own, from } = exportsOf(file);
    expect(own.sort()).toEqual(['C', 'E', 'b', 'default', 'f', 'g', 'renamed', 'x', 'y', 'z']);
    expect(from).toEqual([
      "export { m, n as o } from './m';",
      "export * from './star';",
      "export * as ns from './ns';",
    ]);
  });

  it('gives a test the WASM where a function is ported', () => {
    const ts = (a: string, b: string) => (a < b ? -1 : 1);
    const stand = port('hlc.ts', 'compareHlc', ts) as typeof ts;
    expect(stand).not.toBe(ts);
    expect(stand('a', 'b')).toBe(-1);
  });

  it("throws NotPorted where it isn't, also for a class and its static methods", () => {
    class Engine {
      static create() {
        return new Engine();
      }
    }
    const fn = port('sync/engine.ts', 'applyPush', () => 1) as () => number;
    const cls = port('sync/engine.ts', 'Engine', Engine) as typeof Engine;
    expect(() => fn()).toThrow(NotPorted);
    expect(() => fn()).toThrow('Not ported to Rust yet: sync/engine.ts applyPush');
    expect(() => new cls()).toThrow(NotPorted);
    expect(() => cls.create()).toThrow('sync/engine.ts Engine.create');
    // What tools look for on any value stays undefined: a stub isn't a promise.
    expect((cls as unknown as { then?: unknown }).then).toBeUndefined();
  });

  it("keeps the core's error classes, so toThrow(X) checks what a port throws", () => {
    class LockedError extends Error {}
    expect(port('sync/engine.ts', 'LockedError', LockedError)).toBe(LockedError);
  });

  it('swaps each function of an object of functions', () => {
    const ids = port('legacy-labels.ts', 'oldDerivedIds', {
      moved: () => 'x',
      gone: () => 'x',
    }) as { moved: (a: string, b: string) => Promise<string>; gone: () => string };
    // A ported key is the WASM's, one without a port throws.
    expect(ids.moved('a', 'b')).toBeInstanceOf(Promise);
    expect(() => ids.gone()).toThrow('legacy-labels.ts oldDerivedIds.gone');
  });

  it('names what a partly ported class lacks: a method or a static member the TS has', () => {
    class Hlc {
      constructor(readonly device: string) {}
      now() {
        return '';
      }
      extra() {
        return 1;
      }
      static make() {
        return new Hlc('aa');
      }
    }
    const Ported = port('hlc.ts', 'Hlc', Hlc) as typeof Hlc;
    const hlc = new Ported('aa', () => 1000);
    expect(hlc.now()).toBe('0000000rs000aa');
    expect(hlc.device).toBe('aa');
    expect(hlc).toBeInstanceOf(Ported);
    expect(() => hlc.extra()).toThrow('hlc.ts Hlc.extra');
    expect(() => Ported.make()).toThrow('hlc.ts Hlc.make');
  });

  it('wraps what a static method makes, so a partly ported instance names what it lacks', async () => {
    class Engine {
      static async create() {
        return new Engine();
      }
      get locked() {
        return true;
      }
      stillOnlyInTs() {
        return 1;
      }
    }
    const Ported = port('sync/engine.ts', 'SyncEngine', Engine) as typeof Engine;
    const transport = { pull: () => Promise.reject(new Error('offline')), push: () => 0 };
    const create = Ported.create as unknown as (opts: object) => Promise<Engine>;
    const engine = await create({ storage: new MemoryStorage(), transport, userId: 'u' });
    expect(engine).toBeInstanceOf(Ported);
    expect(engine.locked).toBe(true);
    expect(() => engine.stillOnlyInTs()).toThrow('sync/engine.ts SyncEngine.stillOnlyInTs');
  });

  it("rejects with the storage's own error object, also with two failing at once", async () => {
    class Engine {
      static async create() {
        return new Engine();
      }
      async pulledAll() {
        return false;
      }
    }
    const Ported = port('sync/engine.ts', 'SyncEngine', Engine) as typeof Engine;
    const transport = { pull: () => Promise.reject(new Error('offline')), push: () => 0 };
    const storage = new MemoryStorage();
    const create = Ported.create as unknown as (opts: object) => Promise<Engine>;
    const [a, b] = await Promise.all([1, 2].map(() => create({ storage, transport, userId: 'u' })));
    const failures = [new Error('disk full'), new Error('disk full')];
    let n = 0;
    storage.getMeta = () => Promise.reject(failures[n++]);
    const [ra, rb] = await Promise.allSettled([a.pulledAll(), b.pulledAll()]);
    expect(ra).toEqual({ status: 'rejected', reason: failures[0] });
    expect(rb).toEqual({ status: 'rejected', reason: failures[1] });
    expect((ra as PromiseRejectedResult).reason).toBe(failures[0]);
    expect((rb as PromiseRejectedResult).reason).toBe(failures[1]);
  });

  it("hands an engine's replaced identity and identityEpoch to Rust, and back on restart", async () => {
    // test-world.ts user({ old: true }) and its restart, as a test does them.
    type Keys = { publicKey: string; secretKey: Uint8Array };
    class Engine {
      static async create() {
        return new Engine();
      }
      async identity(): Promise<Keys> {
        throw new Error('TS');
      }
      async identityEpoch() {
        return 0;
      }
      async shareIdentity(): Promise<Keys> {
        throw new Error('TS');
      }
    }
    const Ported = port('sync/engine.ts', 'SyncEngine', Engine) as typeof Engine;
    const transport = { pull: () => Promise.reject(new Error('offline')), push: () => 0 };
    const create = Ported.create as unknown as (opts: object) => Promise<Engine>;
    const masterKey = new Uint8Array(32).fill(7);
    const engine = await create({
      storage: new MemoryStorage(),
      transport,
      userId: 'u',
      masterKey,
    });
    const own = await engine.identity();
    const epoch = await engine.identityEpoch();
    const old = { publicKey: 'b2xkIGtleQ==', secretKey: new Uint8Array(32).fill(1) };
    engine.identity = async () => old;
    engine.identityEpoch = async () => 1;
    await Promise.resolve();
    expect(await engine.identity()).toBe(old);
    // What Rust works with itself: the given ones.
    expect((await engine.shareIdentity()).publicKey).toBe(old.publicKey);
    expect(await Ported.prototype.identityEpoch.call(engine)).toBe(1);
    // restart(): the prototype's own again, in Rust too.
    engine.identity = Ported.prototype.identity;
    engine.identityEpoch = Ported.prototype.identityEpoch;
    expect(await engine.identity()).toEqual(own);
    expect((await engine.shareIdentity()).publicKey).toBe(own.publicKey);
    expect(await engine.identityEpoch()).toBe(epoch);
  });

  it("reads the core's host: a test's setHost moves the Rust clock too", () => {
    const Hlc = port('hlc.ts', 'Hlc', class {}) as new (device: string) => { now(): string };
    const restore = setHost({ now: () => 1000 });
    try {
      expect(new Hlc('aa').now()).toBe('0000000rs000aa');
    } finally {
      restore();
    }
  });

  it('gives the app (ENSYDO_CORE=rust) the real TS where nothing is ported, the WASM where it is', () => {
    const app = standIns(wasm, 'ts');
    const applyPush = () => 1;
    class Engine {}
    expect(app('sync/engine.ts', 'applyPush', applyPush)).toBe(applyPush);
    expect(app('sync/engine.ts', 'Engine', Engine)).toBe(Engine);
    const gone = () => 'x';
    const ids = app('legacy-labels.ts', 'oldDerivedIds', { moved: () => 'x', gone }) as {
      moved: (a: string, b: string) => Promise<string>;
      gone: () => string;
    };
    expect(ids.moved('a', 'b')).toBeInstanceOf(Promise);
    expect(ids.gone).toBe(gone);
    const cmp = (a: string, b: string) => (a < b ? -1 : 1);
    expect(app('hlc.ts', 'compareHlc', cmp)).not.toBe(cmp);
  });

  it('tells the app what a port throws, and passes it on', async () => {
    const told: string[] = [];
    const app = standIns(wasm, 'ts', {
      threw: (module, name, err) => told.push(`${module} ${name} ${(err as Error).message}`),
      ran: () => {},
    });
    const parseHlc = app('hlc.ts', 'parseHlc', () => null) as (ts: string) => unknown;
    expect(() => parseHlc('not one')).toThrow('Invalid HLC timestamp');
    const isBound = app('account.ts', 'isBound', () => null) as (s: object) => Promise<boolean>;
    const disk = new Error('disk full');
    await expect(isBound({ getMeta: () => Promise.reject(disk) })).rejects.toBe(disk);
    // The TS class's methods are what's watched.
    class TsHlc {
      receive() {}
    }
    const Hlc = app('hlc.ts', 'Hlc', TsHlc) as new (device: string) => {
      receive(remote: string): void;
    };
    expect(() => new Hlc('aa').receive('not one')).toThrow();
    expect(told).toEqual([
      'hlc.ts parseHlc Invalid HLC timestamp: not one',
      'account.ts isBound disk full',
      expect.stringMatching(/^hlc\.ts Hlc\.receive /),
    ]);
  });

  it('counts what the app ran on the kernel and what fell back to TS', () => {
    const ran: string[] = [];
    const app = standIns(wasm, 'ts', {
      threw: () => {},
      ran: (module, name, core) => ran.push(`${core} ${module} ${name}`),
    });
    const compareHlc = app('hlc.ts', 'compareHlc', () => 0) as (a: string, b: string) => number;
    expect(compareHlc('a', 'b')).toBe(-1);
    const applyPush = app('sync/engine.ts', 'applyPush', (n: number) => n + 1) as (
      n: number,
    ) => number;
    expect(applyPush(1)).toBe(2);
    class Store {
      static #made(store: Store) {
        return store;
      }
      static open() {
        return this.#made(new this());
      }
    }
    const Ts = app('repo.ts', 'Store', Store) as typeof Store;
    // Called on the stand-in, a static runs on the class itself (its #private is there).
    const store = Ts.open();
    expect(store).toBeInstanceOf(Store);
    expect(store).toBeInstanceOf(Ts);
    expect(Ts.open).toBe(Ts.open);
    class Sub extends Ts {}
    expect(new Sub()).toBeInstanceOf(Store);
    // A partly ported class: its port's methods count as the kernel's, what it lacks as a gap.
    const told: string[] = [];
    const counted = standIns(wasm, 'ts', {
      threw: (module, name, err) => told.push(`${module} ${name} ${(err as Error).name}`),
      ran: (module, name, core) => ran.push(`${core} ${module} ${name}`),
    });
    class TsHlc {
      now() {}
      unported() {}
    }
    const Hlc = counted('hlc.ts', 'Hlc', TsHlc) as new (device: string) => {
      now(): string;
      unported(): void;
    };
    const hlc = new Hlc('aa');
    expect(hlc.now).toBe(hlc.now);
    expect(() => hlc.unported()).toThrow(NotPorted);
    expect(told).toEqual(['hlc.ts Hlc.unported NotPorted']);
    expect(ran).toEqual([
      'rust hlc.ts compareHlc',
      'ts sync/engine.ts applyPush',
      'ts repo.ts Store.open',
      'ts repo.ts Store',
      'rust hlc.ts Hlc',
      'gap hlc.ts Hlc.unported',
    ]);
  });

  it('passes data through: constants and schemas', () => {
    const schema = { kind: 'schema' };
    expect(port('protocol.ts', 'MAX', 5)).toBe(5);
    expect(port('protocol.ts', 'Schema', schema)).toBe(schema);
  });

  it("needs no eval: the app's CSP allows 'wasm-unsafe-eval' but not 'unsafe-eval'", () => {
    // wasm-bindgen's glue imports `new Function` only for a binding that calls
    // js_sys::Function::new_with_args (or eval): the web app on the kernel then threw EvalError.
    const glue = readFileSync(
      new URL('../../target/shim-pkg/ensydo_wasm.js', import.meta.url),
      'utf8',
    );
    expect(glue).not.toMatch(/\bnew Function\(|\beval\(/);
  });
});
