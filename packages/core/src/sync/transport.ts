import {
  SYNC_PROTOCOL,
  type ForgetRequest,
  type ForgetResponse,
  type PullResponse,
  type PushRequest,
  type PushResponse,
} from '../protocol';
import { decodeWire, encodeWire, WIRE_TYPE } from '../wire';

export interface Transport {
  /** `epoch`: the sync epoch the cursors belong to, once the server told one. */
  pull(cursors: Record<string, number>, epoch?: string): Promise<PullResponse>;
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
    from: { space: string; id: string },
    to: { space: string; item: string; id?: string },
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

export class HttpError extends Error {
  /** `code`: the server's `error` (e.g. `storage_full`), where it sent one */
  constructor(
    readonly status: number,
    readonly code?: string,
  ) {
    super(code ? `HTTP ${status} ${code}` : `HTTP ${status}`);
    this.name = 'HttpError';
  }
}

/** An HttpError for a failed answer, with the code from its JSON body if it has one. */
async function failure(res: { status: number; json(): Promise<unknown> }): Promise<HttpError> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return new HttpError(res.status, typeof body?.error === 'string' ? body.error : undefined);
}

/**
 * How long a failed file upload waits before each try again, in ms: a dropped connection or a
 * proxy's 502 mid-upload shouldn't lose the file (jDxp17T8). Sync retries such failures itself.
 */
export const UPLOAD_RETRIES = [1_000, 4_000, 15_000];
/** After an upload spent its retries, how long the next ones get one try only, in ms */
export const UPLOAD_PAUSE = 60_000;

/** The device says it has no connection (a browser's `navigator.onLine`; unknown elsewhere). */
const offline = () =>
  (globalThis as { navigator?: { onLine?: boolean } }).navigator?.onLine === false;

/**
 * A failure that may pass by itself: the network (fetch's and XHR's TypeError), a timeout, or
 * an overloaded or unreachable server. Not a refusal (413, 403, 402 and other 4xx).
 */
export function transient(err: unknown): boolean {
  if (err instanceof TypeError) return true;
  if (err instanceof HttpError)
    return err.status >= 500 || err.status === 408 || err.status === 429;
  return err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
}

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
  init: { method: string; headers: Record<string, string>; body: Uint8Array<ArrayBuffer> },
  onProgress: (fraction: number) => void,
) => Promise<{ ok: boolean; status: number }>;

/**
 * Transport over fetch, e.g. `fetchTransport('/api', fetch)`. With `upload`, file uploads that
 * want progress go through it.
 */
export function fetchTransport(base: string, fetchFn: FetchLike, upload?: UploadLike): Transport {
  /** Sync requests and answers are MessagePack (wire.ts). */
  const sync = async <T>(path: string, body: unknown): Promise<T> => {
    const res = await fetchFn(`${base}${path}`, {
      credentials: 'same-origin',
      method: 'POST',
      headers: { 'content-type': WIRE_TYPE, accept: WIRE_TYPE },
      body: encodeWire(body),
    });
    if (!res.ok) throw await failure(res);
    return decodeWire(new Uint8Array(await res.arrayBuffer())) as T;
  };
  const send = async (path: string, init: Parameters<FetchLike>[1]) => {
    const res = await fetchFn(`${base}${path}`, { credentials: 'same-origin', ...init });
    if (!res.ok) throw await failure(res);
    return res;
  };
  /** Until when uploads fail at once: one that spent its retries leaves the next ones a try each */
  let failingUntil = 0;
  const file = (space: string, id: string) =>
    `/spaces/${encodeURIComponent(space)}/files/${encodeURIComponent(id)}`;
  return {
    pull: (cursors, epoch) =>
      sync('/sync/pull', { protocol: SYNC_PROTOCOL, cursors, ...(epoch ? { epoch } : {}) }),
    push: (request) => sync('/sync/push', { ...request, protocol: SYNC_PROTOCOL }),
    forget: (request) => sync('/sync/forget', { ...request, protocol: SYNC_PROTOCOL }),
    files: {
      put: async (space, id, item, data, onProgress) => {
        const path = `${file(space, id)}?item=${encodeURIComponent(item)}`;
        const init = {
          method: 'PUT',
          headers: { 'content-type': 'application/octet-stream' },
          body: data as Uint8Array<ArrayBuffer>,
        };
        const attempt = async () => {
          if (!upload || !onProgress) return void (await send(path, init));
          const res = await upload(`${base}${path}`, init, onProgress);
          if (!res.ok) throw new HttpError(res.status);
        };
        for (let retry = 0; ; retry++) {
          try {
            await attempt();
            break;
          } catch (err) {
            // An earlier attempt stored it, but its answer was lost: the file is up (its ID is
            // new for each attachment, so it's these bytes).
            if (retry > 0 && err instanceof HttpError && err.status === 409) break;
            if (!transient(err)) throw err;
            // Spent, or another upload just spent its retries: a loop over many files doesn't
            // wait for each.
            if (retry >= UPLOAD_RETRIES.length || Date.now() < failingUntil) {
              failingUntil = Date.now() + UPLOAD_PAUSE;
              throw err;
            }
            // Offline: no use waiting, the caller says so at once.
            if (offline()) throw err;
          }
          onProgress?.(0);
          await new Promise<void>((resolve) => setTimeout(resolve, UPLOAD_RETRIES[retry]));
        }
        failingUntil = 0;
        onProgress?.(1);
      },
      get: async (space, id) =>
        new Uint8Array(await (await send(file(space, id), {})).arrayBuffer()),
      delete: async (space, id) => {
        await send(file(space, id), { method: 'DELETE' });
      },
      copy: async (from, to) => {
        const id = to.id ?? from.id;
        await send(`${file(to.space, id)}/copy`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            from: from.space,
            item: to.item,
            ...(id === from.id ? {} : { source: from.id }),
          }),
        });
      },
      missing: async (files) => {
        const res = await fetchFn(`${base}/files/missing`, {
          credentials: 'same-origin',
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ files }),
        });
        // An older server can't tell: all of them, then (409 for the ones it has).
        if (res.status === 404) return files;
        if (!res.ok) throw new HttpError(res.status);
        return ((await res.json()) as { missing: FileRef[] }).missing;
      },
    },
  };
}
