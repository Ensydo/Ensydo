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

/**
 * How long a failed file upload waits before each try again, in ms: a dropped connection or a
 * proxy's 502 mid-upload shouldn't lose the file (jDxp17T8). Sync retries such failures itself.
 */
export const UPLOAD_RETRIES = [1_000, 4_000, 15_000];
/** After an upload spent its retries, how long the next ones get one try only, in ms */
export const UPLOAD_PAUSE = 60_000;
