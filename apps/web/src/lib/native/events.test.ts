import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>();
vi.mock('./platform', () => ({ apiFetch: (p: string, i?: RequestInit) => apiFetch(p, i) }));
const { readSSE } = await import('./events');

/** A response whose body sends `ready` and then hangs until the request is aborted. */
function hangingStream(init?: RequestInit): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('event: ready\ndata:\n\n'));
      init?.signal?.addEventListener('abort', () => controller.error(new Error('aborted')));
    },
  });
  return new Response(body, { status: 200 });
}

describe('readSSE', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    apiFetch.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('reconnects a stream that went quiet', async () => {
    apiFetch.mockImplementation(async (_p, init) => hangingStream(init));
    const events: string[] = [];
    const sse = readSSE('/api/sync/events', (t) => events.push(t));
    await vi.advanceTimersByTimeAsync(10);
    expect(events).toEqual(['ready']);
    await vi.advanceTimersByTimeAsync(60_000 + 1_000 + 10);
    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(events).toEqual(['ready', 'ready']);
    sse.close();
  });

  it('gives up on 401', async () => {
    apiFetch.mockResolvedValue(new Response(null, { status: 401 }));
    const sse = readSSE('/api/sync/events', () => {});
    await vi.advanceTimersByTimeAsync(120_000);
    expect(apiFetch).toHaveBeenCalledTimes(1);
    sse.close();
  });

  it('retries other failures', async () => {
    apiFetch.mockResolvedValue(new Response(null, { status: 502 }));
    const sse = readSSE('/api/sync/events', () => {});
    await vi.advanceTimersByTimeAsync(3_100);
    expect(apiFetch).toHaveBeenCalledTimes(3);
    sse.close();
  });

  it("waits the server's retry before reconnecting a dropped stream, then the growing pauses", async () => {
    const ends: (() => void)[] = [];
    apiFetch.mockImplementation(async () => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('event: ready\nretry: 9000\ndata:\n\n'));
          ends.push(() => controller.close());
        },
      });
      return new Response(body, { status: 200 });
    });
    const sse = readSSE('/api/sync/events', () => {});
    await vi.advanceTimersByTimeAsync(10);
    // The server restarts: the stream ends.
    ends[0]!();
    await vi.advanceTimersByTimeAsync(8_900);
    expect(apiFetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(apiFetch).toHaveBeenCalledTimes(2);
    // Down for good: the table's next pauses (2 s, 5 s, …) after a failed attempt, not 9 s again.
    apiFetch.mockResolvedValue(new Response(null, { status: 502 }));
    ends[1]!();
    await vi.advanceTimersByTimeAsync(9_100);
    expect(apiFetch).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1_800);
    expect(apiFetch).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(300);
    expect(apiFetch).toHaveBeenCalledTimes(4);
    sse.close();
  });
});
