import * as v from 'valibot';
import { normalize } from '../merge';
import { DecryptionError, decryptJson, type RecordAddress } from '../record-crypto';
import { parsePayload, UnsupportedSchemaError, type Payload } from '../schema';

/** A server record to open: where it lives (its AAD), its key and its ciphertext. */
export interface OpenJob {
  address: RecordAddress;
  key: Uint8Array;
  data: Uint8Array;
}

/**
 * A record opened: its payload, or why not: `schema` for one written by a newer client (or one
 * that fails validation: a value this client doesn't know yet, a bad timestamp), `decrypt` for
 * one tampered with or corrupt. Both stay pending, so nothing is lost and the sync goes on.
 */
export type OpenResult =
  { payload: Payload } | { error: 'schema' } | { error: 'decrypt'; reason: string };

/**
 * Decrypts, decompresses and validates records: the costly part of a sync (a first one of 100k
 * records takes seconds). Has no state, so an app can run it in a Web Worker
 * (SyncEngineOptions.openRecords); this is the default, on the calling thread.
 */
export async function openRecords(jobs: OpenJob[]): Promise<OpenResult[]> {
  const out: OpenResult[] = [];
  for (const { address, key, data } of jobs) {
    try {
      out.push({ payload: normalize(parsePayload(await decryptJson(address, key, data))) });
    } catch (err) {
      if (err instanceof UnsupportedSchemaError || err instanceof v.ValiError)
        out.push({ error: 'schema' });
      else if (err instanceof DecryptionError) out.push({ error: 'decrypt', reason: err.message });
      else throw err;
    }
  }
  return out;
}
