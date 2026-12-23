// Decrypting, decompressing and validating records is most of a sync's work (seconds for a
// first sync of 100k records); here it doesn't hold up the UI.
import { openRecordsPacked, type OpenJob } from '@ensydo/kernel';

export type OpenRequest = { id: number; jobs: OpenJob[] };
export type OpenResponse =
  | { id: number; ok: true; results: Uint8Array<ArrayBuffer> }
  | { id: number; ok: false; message: string };

self.onmessage = async (e: MessageEvent<OpenRequest>) => {
  const { id, jobs } = e.data;
  try {
    const results = await openRecordsPacked(jobs);
    self.postMessage({ id, ok: true, results } satisfies OpenResponse, {
      transfer: [results.buffer],
    });
  } catch (err) {
    // Something unexpected (invalid payloads stay pending): the sync fails as on the main thread.
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({ id, ok: false, message } satisfies OpenResponse);
  }
};
