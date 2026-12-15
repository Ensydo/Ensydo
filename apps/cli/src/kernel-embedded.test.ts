import { existsSync, mkdtempSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kernelFromPayload } from './kernel-embedded';

const pack = (bytes: Uint8Array) => brotliCompressSync(bytes).toString('base64');
const wasm = Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
const payloadOf = (marker: string) =>
  `${pack(Buffer.from(`export const marker = '${marker}';`))}:${pack(wasm)}`;

describe('the unpacked kernel cache', () => {
  let cache: string;
  let before: string | undefined;
  beforeEach(() => {
    cache = mkdtempSync(join(tmpdir(), 'ensydo-cache-'));
    before = process.env.XDG_CACHE_HOME;
    process.env.XDG_CACHE_HOME = cache;
  });
  afterEach(() => {
    if (before === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = before;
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

  it('falls back to the unpack when the cache dir is unusable', async () => {
    writeFileSync(join(cache, 'ensydo'), 'a file where the dir should be');
    const pkg = await kernelFromPayload(payloadOf('plain'));
    expect((pkg!.glue as unknown as { marker: string }).marker).toBe('plain');
    mkdirSync(join(cache, 'x'), { recursive: true });
  });
});
