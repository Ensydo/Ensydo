import { apiFetch } from './platform';

const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000];
/** The server pings every 25 s; nothing for this long means the connection died silently. */
const IDLE_MS = 60_000;

/**
 * Reads a server-sent event stream with fetch, so it can carry the app's token, and reconnects
 * like EventSource does (after the server's `retry:`). Calls `onEvent` with each event's name. A stream that goes quiet
 * (a network switch can leave the socket hanging) is dropped and reconnected; a 401 (logged
 * out) ends it; `onDrop` hears of every connection that ended.
 */
export function readSSE(
  path: string,
  onEvent: (type: string) => void,
  /** A connection ended or failed (it's tried again) */
  onDrop: () => void = () => {},
): { close(): void } {
  const abort = new AbortController();
  let failures = 0;
  /** The server's `retry:` (spread out per app, NFhvZO7l): the wait after a dropped stream */
  let retry: number | undefined;

  async function connect() {
    while (!abort.signal.aborted) {
      const attempt = new AbortController();
      const stop = () => attempt.abort();
      abort.signal.addEventListener('abort', stop);
      let idle: ReturnType<typeof setTimeout> | undefined;
      const alive = () => {
        clearTimeout(idle);
        idle = setTimeout(stop, IDLE_MS);
      };
      try {
        alive();
        const res = await apiFetch(path, {
          headers: { accept: 'text/event-stream' },
          signal: attempt.signal,
        });
        if (res.status === 401) return;
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = '';
        for (;;) {
          alive();
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          let end: number;
          while ((end = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            const ms = Number(/^retry: ?(\d+)$/m.exec(block)?.[1]);
            if (ms) retry = ms;
            const type = /^event: ?(.*)$/m.exec(block)?.[1];
            if (type) onEvent(type);
            failures = 0;
          }
        }
      } catch {
        if (abort.signal.aborted) return;
      } finally {
        clearTimeout(idle);
        abort.signal.removeEventListener('abort', stop);
      }
      onDrop();
      // Like EventSource: the server's retry after a stream that worked, then the growing pauses.
      const wait =
        failures === 0 && retry ? retry : RETRY_MS[Math.min(failures, RETRY_MS.length - 1)];
      failures++;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }

  void connect();
  return { close: () => abort.abort() };
}
