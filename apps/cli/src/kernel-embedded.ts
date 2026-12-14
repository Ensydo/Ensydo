import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';
import type { KernelGlue, KernelPackage } from './kernel-pkg';

/** Starts the comment dev/build.ts appends to the bundle: `<glue>:<wasm>`, each brotli as base64. */
export const KERNEL_MARK = 'ensydo-kernel:';

/**
 * The bundle's kernel (dev/build.ts puts this module in kernel-pkg.ts's place): read from the
 * comment at the end of this very file, so no other command parses more than that comment.
 */
export async function loadKernelPackage(): Promise<KernelPackage | null> {
  const file = readFileSync(fileURLToPath(import.meta.url), 'latin1');
  const at = file.lastIndexOf(`/*${KERNEL_MARK}`);
  if (at < 0) return null;
  const [glue, wasm] = file
    .slice(at + 2 + KERNEL_MARK.length, file.indexOf('*/', at))
    .split(':')
    .map((part) => brotliDecompressSync(Buffer.from(part, 'base64')));
  if (!glue || !wasm) return null;
  // The glue imports nothing: as a module of its own, from a data: URL.
  const url = `data:text/javascript;base64,${glue.toString('base64')}`;
  return { glue: (await import(url)) as KernelGlue, wasm: new Uint8Array(wasm) };
}
