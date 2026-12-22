import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import type { KernelGlue, KernelPackage } from '@ensydo/kernel/load';

/**
 * Starts the comment dev/build.ts appends to the bundle: `packKernel`'s glue and WASM (brotli as
 * base64), then the SHA-256 of each unpacked.
 */
export const KERNEL_MARK = 'ensydo-kernel:';

const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

/** The comment's payload, as `kernelFromPayload` reads it (dev/build.ts). */
export const packKernel = (glue: Uint8Array, wasm: Uint8Array, quality = 11) =>
  [
    ...[glue, wasm].map((bytes) =>
      brotliCompressSync(bytes, {
        params: { [constants.BROTLI_PARAM_QUALITY]: quality },
      }).toString('base64'),
    ),
    sha256(glue),
    sha256(wasm),
  ].join(':');

/** The per-user cache of the unpacked kernel: `<root>/ensydo/kernel-<hash>/`. */
const cacheRoot = () => join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'ensydo');

/**
 * The kernel from the comment's payload. The first start unpacks it (brotli, ~50 ms) and keeps the
 * glue and WASM in the cache dir, so later starts only read and hash them; any cache error falls
 * back to the in-memory unpack.
 */
export async function kernelFromPayload(payload: string): Promise<KernelPackage | null> {
  const [glue, wasm, glueHash, wasmHash] = payload.split(':');
  if (!glue || !wasm || !glueHash || !wasmHash) return null;
  const name = `kernel-${sha256(payload).slice(0, 16)}`;
  let dir: string | undefined;
  try {
    dir = join(cacheRoot(), name);
    const glueFile = join(dir, 'glue.mjs');
    const wasmFile = join(dir, 'kernel.wasm');
    // Only what this bundle carries runs: a truncated copy (a full disk) or another program's file
    // in its place isn't it, and the write below replaces it.
    if (existsSync(glueFile) && existsSync(wasmFile)) {
      const bytes = readFileSync(wasmFile);
      if (sha256(readFileSync(glueFile)) === glueHash && sha256(bytes) === wasmHash)
        return { glue: (await import(pathToFileURL(glueFile).href)) as KernelGlue, wasm: bytes };
    }
  } catch {
    /* unpack below */
  }
  const [glueBytes, wasmBytes] = [glue, wasm].map((part) =>
    brotliDecompressSync(Buffer.from(part, 'base64')),
  );
  try {
    if (!dir) throw new Error('no cache dir');
    const root = cacheRoot();
    mkdirSync(root, { recursive: true, mode: 0o700 });
    for (const old of readdirSync(root))
      if (old.startsWith('kernel-') && old !== name)
        rmSync(join(root, old), { recursive: true, force: true });
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `.${process.pid}.tmp`;
    // The WASM first and the glue last: the glue's presence says the pair is there.
    writeFileSync(join(dir, `kernel.wasm${tmp}`), wasmBytes!, { mode: 0o600 });
    renameSync(join(dir, `kernel.wasm${tmp}`), join(dir, 'kernel.wasm'));
    writeFileSync(join(dir, `glue.mjs${tmp}`), glueBytes!, { mode: 0o600 });
    renameSync(join(dir, `glue.mjs${tmp}`), join(dir, 'glue.mjs'));
    return {
      glue: (await import(pathToFileURL(join(dir, 'glue.mjs')).href)) as KernelGlue,
      wasm: new Uint8Array(wasmBytes!),
    };
  } catch {
    // Read-only home, a full disk: the glue imports nothing, as a module of its own from a data: URL.
    const url = `data:text/javascript;base64,${glueBytes!.toString('base64')}`;
    return { glue: (await import(url)) as KernelGlue, wasm: new Uint8Array(wasmBytes!) };
  }
}

/**
 * The bundle's kernel (dev/build.ts puts this module in @ensydo/kernel/load's place): read from the
 * comment at the end of this very file, so no other command parses more than that comment.
 * Once: @ensydo/kernel's runtime loads it at start.
 */
let loaded: Promise<KernelPackage | null> | undefined;
export const loadKernelPackage = () => (loaded ??= unpack());

async function unpack(): Promise<KernelPackage | null> {
  const file = readFileSync(fileURLToPath(import.meta.url), 'latin1');
  const at = file.lastIndexOf(`/*${KERNEL_MARK}`);
  if (at < 0) return null;
  return kernelFromPayload(file.slice(at + 2 + KERNEL_MARK.length, file.indexOf('*/', at)));
}
