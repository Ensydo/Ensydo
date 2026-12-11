/**
 * Search by meaning's model (n232y15P): downloads and checks its files, keeps them in Cache
 * Storage, and turns texts into vectors with ONNX Runtime (WASM; one thread unless the page is
 * cross-origin isolated). Its own worker, apart from the index's, so the ~270 MB it takes can go
 * when nothing needs it (meaning.svelte.ts ends it after a while idle).
 */
import type { InferenceSession, Tensor } from 'onnxruntime-web/wasm';
import type { Tokenizer } from '@huggingface/tokenizers';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { Failure, fetchFile } from './fetch-file';
import { MODEL, MODEL_CACHE, fileUrl, type ModelFile } from './model';
import { normalize } from './vectors';

export type EmbedRequest =
  | { id: number; t: 'have' }
  | { id: number; t: 'download'; base: string }
  | { id: number; t: 'load' }
  | { id: number; t: 'embed'; texts: string[] }
  | { id: number; t: 'forget' };

export type EmbedResponse =
  | { id: number; ok: true; have?: boolean; vecs?: Float32Array[]; threads?: number; ms?: number }
  | { id: number; ok: false; message: string; code?: 'missing' | 'hash' | 'network' | 'space' };

/** Sent while downloading (id -1: no request's answer) */
export type EmbedProgress = { id: -1; progress: { done: number; total: number } };

const keyOf = (f: ModelFile) => `/ensydo-model/${f.sha256}`;

const hex = (b: ArrayBuffer) =>
  [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

async function cached(f: ModelFile): Promise<Response | undefined> {
  const c = await caches.open(MODEL_CACHE);
  return c.match(keyOf(f));
}

async function have(): Promise<boolean> {
  for (const f of MODEL.files) if (!(await cached(f))) return false;
  return true;
}

const post = (r: EmbedResponse | EmbedProgress) => self.postMessage(r);

/** Downloads the files it lacks, unpacks and checks each before keeping it */
async function download(base: string) {
  const c = await caches.open(MODEL_CACHE);
  const total = MODEL.files.reduce((n, f) => n + f.download, 0);
  let done = 0;
  for (const f of MODEL.files) {
    if (await c.match(keyOf(f))) {
      done += f.download;
      continue;
    }
    const body = await fetchFile(fileUrl(base, f));
    let got = 0;
    const counted = body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, ctl) {
          got += chunk.length;
          post({ id: -1, progress: { done: done + Math.min(got, f.download), total } });
          ctl.enqueue(chunk);
        },
      }),
    );
    const bytes = await new Response(
      counted.pipeThrough(
        new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>,
      ),
    ).arrayBuffer();
    if (
      bytes.byteLength !== f.size ||
      hex(await crypto.subtle.digest('SHA-256', bytes)) !== f.sha256
    )
      throw new Failure('The downloaded model is not the expected one', 'hash');
    try {
      await c.put(keyOf(f), new Response(bytes));
    } catch {
      throw new Failure('No room for the model on this device', 'space');
    }
    done += f.download;
    post({ id: -1, progress: { done, total } });
  }
}

let session: InferenceSession | null = null;
let tokenizer: Tokenizer | null = null;
let ort: typeof import('onnxruntime-web/wasm') | null = null;
let threads = 1;

async function bytesOf(f: ModelFile): Promise<ArrayBuffer> {
  const r = await cached(f);
  if (!r) throw new Failure('The model is not on this device', 'missing');
  return r.arrayBuffer();
}

/** ONNX Runtime's WASM file (bundled with the app, not installed with it: kept here too) */
async function runtime(url: string): Promise<ArrayBuffer> {
  const c = await caches.open(MODEL_CACHE);
  const hit = await c.match(url);
  if (hit) return hit.arrayBuffer();
  const res = await fetch(url);
  if (!res.ok) throw new Failure('The search runtime could not be loaded', 'network');
  const bytes = await res.arrayBuffer();
  // Older runtimes' files go: only this one's is kept.
  for (const k of await c.keys())
    if (!new URL(k.url).pathname.startsWith('/ensydo-model/')) await c.delete(k);
  await c.put(url, new Response(bytes.slice(0)));
  return bytes;
}

async function load(): Promise<number> {
  if (session) return 0;
  const t0 = performance.now();
  const byRole = (r: ModelFile['role']) => MODEL.files.find((f) => f.role === r)!;
  const [modelBytes, tok, conf, wasmBinary, mod, tk] = await Promise.all([
    bytesOf(byRole('model')),
    bytesOf(byRole('tokenizer')),
    bytesOf(byRole('tokenizerConfig')),
    runtime(new URL(wasmUrl, self.location.href).href),
    import('onnxruntime-web/wasm'),
    import('@huggingface/tokenizers'),
  ]);
  const dec = new TextDecoder();
  tokenizer = new tk.Tokenizer(JSON.parse(dec.decode(tok)), JSON.parse(dec.decode(conf)));
  ort = mod;
  threads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  ort.env.wasm.numThreads = threads;
  ort.env.wasm.wasmBinary = wasmBinary;
  session = await ort.InferenceSession.create(new Uint8Array(modelBytes), {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  return performance.now() - t0;
}

/** One text at a time: batching shifts int8 vectors and isn't faster on WASM (56yL9sRm) */
async function embedOne(text: string): Promise<Float32Array> {
  const enc = tokenizer!.encode(text);
  let ids = enc.ids;
  if (ids.length > MODEL.maxTokens) ids = [...ids.slice(0, MODEL.maxTokens - 1), ids.at(-1)!];
  const n = ids.length;
  const T = ort!.Tensor;
  const feeds: Record<string, Tensor> = {
    input_ids: new T('int64', BigInt64Array.from(ids, BigInt), [1, n]),
    attention_mask: new T('int64', new BigInt64Array(n).fill(1n), [1, n]),
  };
  const out = await session!.run(feeds);
  const h = out[session!.outputNames[0]!]!;
  const v = new Float32Array((h.data as Float32Array).subarray(0, MODEL.dims));
  for (const t of Object.values(out)) t.dispose();
  return normalize(v);
}

self.onmessage = async (e: MessageEvent<EmbedRequest>) => {
  const r = e.data;
  try {
    switch (r.t) {
      case 'have':
        return post({ id: r.id, ok: true, have: await have() });
      case 'download':
        await download(r.base);
        return post({ id: r.id, ok: true });
      case 'load': {
        const ms = await load();
        return post({ id: r.id, ok: true, threads, ms });
      }
      case 'embed': {
        const vecs: Float32Array[] = [];
        for (const t of r.texts) vecs.push(await embedOne(t));
        return post({ id: r.id, ok: true, vecs });
      }
      case 'forget':
        await caches.delete(MODEL_CACHE);
        return post({ id: r.id, ok: true });
    }
  } catch (err) {
    post({
      id: r.id,
      ok: false,
      message: err instanceof Error ? err.message : String(err),
      code: err instanceof Failure ? err.code : undefined,
    });
  }
};
