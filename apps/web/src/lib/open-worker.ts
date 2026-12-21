import { openRecords, type OpenJob, type OpenResult } from '@ensydo/kernel';
import type { OpenRequest, OpenResponse } from './open.worker';

let worker: Worker | undefined;
/** The worker couldn't start or crashed: records are opened on this thread from then on. */
let broken = false;
let nextId = 0;
const waiting = new Map<
  number,
  { resolve: (r: OpenResponse) => void; reject: (e: Error) => void }
>();

function fail(message: string) {
  broken = true;
  worker?.terminate();
  worker = undefined;
  for (const { reject } of waiting.values()) reject(new Error(message));
  waiting.clear();
}

function start(): Worker {
  const w = new Worker(new URL('./open.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<OpenResponse>) => {
    waiting.get(e.data.id)?.resolve(e.data);
    waiting.delete(e.data.id);
  };
  w.onerror = (e) => {
    e.preventDefault?.();
    fail('The decryption worker failed');
  };
  w.onmessageerror = () => fail('The decryption worker failed');
  return w;
}

/** SyncEngineOptions.openRecords: in a Web Worker, or here if that doesn't work. */
export async function openInWorker(jobs: OpenJob[]): Promise<OpenResult[]> {
  if (broken || typeof Worker === 'undefined') return openRecords(jobs);
  worker ??= start();
  const id = nextId++;
  let res: OpenResponse;
  try {
    res = await new Promise<OpenResponse>((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      worker!.postMessage({ id, jobs } satisfies OpenRequest);
    });
  } catch {
    return openRecords(jobs);
  }
  if (!res.ok) throw new Error(res.message);
  return res.results;
}
