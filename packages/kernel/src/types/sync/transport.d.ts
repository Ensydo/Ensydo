import { HttpError, UPLOAD_PAUSE, UPLOAD_RETRIES } from '../../data/sync/transport';
export { HttpError, UPLOAD_PAUSE, UPLOAD_RETRIES };
import {
  type ForgetRequest,
  type ForgetResponse,
  type PullResponse,
  type PushRequest,
  type PushResponse,
} from '../protocol';
export interface Transport {
  /**
   * `epoch`: the sync epoch the cursors belong to, once the server told one. `pushed`: pushes
   * whose answer never came, asked about (PullResponse.pushed).
   */
  pull(cursors: Record<string, number>, epoch?: string, pushed?: string[]): Promise<PullResponse>;
  push(request: PushRequest): Promise<PushResponse>;
  /** Deletes records under legacy derived IDs for good (POST /api/sync/forget; rekey.ts). */
  forget?(request: ForgetRequest): Promise<ForgetResponse>;
  /** Attachments (encrypted files), stored per space; `item` is the item they belong to. */
  files?: FileTransport;
}
export interface FileTransport {
  /** `onProgress` hears how much of it is up (0 to 1), where the transport can tell. */
  put(
    space: string,
    id: string,
    item: string,
    data: Uint8Array,
    onProgress?: (fraction: number) => void,
  ): Promise<void>;
  get(space: string, id: string): Promise<Uint8Array>;
  delete(space: string, id: string): Promise<void>;
  /**
   * Copies a file to another space, for another item (moving a task to another list), or under
   * a new ID `to.id` (a duplicate's own file, in the same space too). A server from before new
   * IDs answers 404 for one (duplicateItem then copies under the same ID).
   */
  copy(
    from: {
      space: string;
      id: string;
    },
    to: {
      space: string;
      item: string;
      id?: string;
    },
  ): Promise<void>;
  /**
   * Of these files, the ones the server has no record of, in lists the user may add files to
   * (restoreFiles in repo.ts). Without it, every file counts as missing.
   */
  missing?(files: FileRef[]): Promise<FileRef[]>;
}
/** A file on the server: its list and ID. */
export interface FileRef {
  space: string;
  id: string;
}
/**
 * A failure that may pass by itself: the network (fetch's and XHR's TypeError), a timeout, or
 * an overloaded or unreachable server. Not a refusal (413, 403, 402 and other 4xx).
 */
export declare function transient(err: unknown): boolean;
/** The part of fetch the transport needs; core doesn't assume a global fetch. */
export type FetchLike = (
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string | Uint8Array<ArrayBuffer>;
    credentials?: 'same-origin';
  },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;
/**
 * Sends a request body and reports how much of it is out (fetch can't): XMLHttpRequest in a
 * browser. Answers like FetchLike, without a body.
 */
export type UploadLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: Uint8Array<ArrayBuffer>;
  },
  onProgress: (fraction: number) => void,
) => Promise<{
  ok: boolean;
  status: number;
}>;
/**
 * Transport over fetch, e.g. `fetchTransport('/api', fetch)`. With `upload`, file uploads that
 * want progress go through it.
 */
export declare function fetchTransport(
  base: string,
  fetchFn: FetchLike,
  upload?: UploadLike,
): Transport;
