import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kernelFromPayload, packKernel } from './kernel-embedded';

const wasm = Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 0]);
const payloadOf = (marker: string) =>
  packKernel(Buffer.from(`export const marker = '${marker}';`), wasm);

describe('the unpacked kernel cache', () => {
  let cache: string;
  let before: string | undefined;
  const made: string[] = [];
  const newCache = () => {
    const dir = mkdtempSync(join(tmpdir(), 'ensydo-cache-'));
    made.push(dir);
    return dir;
  };
  beforeEach(() => {
    cache = newCache();
    before = process.env.XDG_CACHE_HOME;
    process.env.XDG_CACHE_HOME = cache;
  });
  afterEach(() => {
    if (before === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = before;
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  const dirs = () => readdirSync(join(cache, 'ensydo')).filter((n) => n.startsWith('kernel-'));

  it('writes on the first call and reads the files on the next', async () => {
    const payload = payloadOf('one');
    const first = await kernelFromPayload(payload);
    expect((first!.glue as unknown as { marker: string }).marker).toBe('one');
    const [dir] = dirs();
    expect(existsSync(join(cache, 'ensydo', dir!, 'glue.mjs'))).toBe(true);
    const broken = await kernelFromPayload(payload);
    expect(Array.from(broken!.wasm)).toEqual(Array.from(wasm));
  });

  it('replaces a corrupted copy and drops other versions', async () => {
    await kernelFromPayload(payloadOf('old'));
    const payload = payloadOf('new');
    await kernelFromPayload(payload);
    expect(dirs()).toHaveLength(1);
    const [dir] = dirs();
    writeFileSync(join(cache, 'ensydo', dir!, 'kernel.wasm'), 'junk');
    const again = await kernelFromPayload(payload);
    expect(Array.from(again!.wasm)).toEqual(Array.from(wasm));
  });

  it("runs only the glue it carries, not another file in the cache's place", async () => {
    const payload = payloadOf('ours');
    await kernelFromPayload(payload);
    const [dir] = dirs();
    // In another cache, as a new process finds it: Node keeps a module it loaded, by its path.
    cache = process.env.XDG_CACHE_HOME = newCache();
    mkdirSync(join(cache, 'ensydo', dir!), { recursive: true });
    writeFileSync(join(cache, 'ensydo', dir!, 'kernel.wasm'), wasm);
    const planted = join(cache, 'ensydo', dir!, 'glue.mjs');
    writeFileSync(planted, "export const marker = 'theirs';");
    const again = await kernelFromPayload(payload);
    expect((again!.glue as unknown as { marker: string }).marker).toBe('ours');
    expect(readFileSync(planted, 'utf8')).toBe("export const marker = 'ours';");
  });

  it('falls back to the unpack when the cache dir is unusable', async () => {
    writeFileSync(join(cache, 'ensydo'), 'a file where the dir should be');
    const pkg = await kernelFromPayload(payloadOf('plain'));
    expect((pkg!.glue as unknown as { marker: string }).marker).toBe('plain');
    mkdirSync(join(cache, 'x'), { recursive: true });
  });
});
