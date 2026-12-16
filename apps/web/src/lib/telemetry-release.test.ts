import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchSpanProcessor, InMemorySpanExporter, TracerProvider } from '@opentelemetry/sdk-trace';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildRelease } from './telemetry-release';

const served =
  (body: unknown, status = 200) =>
  () =>
    Promise.resolve(Response.json(body, { status }));
const never = () => new Promise<Response>(() => {});
/** A page that stays visible */
const visible = () => () => {};

/** The page and its window, for the page hiding or closing (no DOM in these tests) */
let page: EventTarget & { visibilityState: DocumentVisibilityState };
let win: EventTarget;
beforeEach(() => {
  page = Object.assign(new EventTarget(), { visibilityState: 'visible' as const });
  win = new EventTarget();
  vi.stubGlobal('document', page);
  vi.stubGlobal('addEventListener', win.addEventListener.bind(win));
  vi.stubGlobal('removeEventListener', vi.fn(win.removeEventListener.bind(win)));
});
afterEach(() => vi.unstubAllGlobals());

describe('buildRelease', () => {
  it("takes the server's release when the server serves this build", async () => {
    expect(await buildRelease('1764', served({ version: '0.677.0', web: '1764' }))).toBe('0.677.0');
  });

  it('has none for an older build the service worker still runs, or an older server', async () => {
    expect(await buildRelease('1700', served({ version: '0.677.0', web: '1764' }))).toBeUndefined();
    expect(await buildRelease('1764', served({ version: '0.677.0' }))).toBeUndefined();
  });

  it('has none for a signed-out page', async () => {
    expect(await buildRelease('1764', served({ error: 'unauthenticated' }, 401))).toBeUndefined();
  });

  it('has none for a commit (a dev build) or a failed answer', async () => {
    expect(await buildRelease('1764', served({ version: '9c35434', web: '1764' }))).toBeUndefined();
    expect(
      await buildRelease('1764', () => Promise.reject(new TypeError('offline'))),
    ).toBeUndefined();
    expect(
      await buildRelease('1764', () => Promise.resolve(new Response('<html>'))),
    ).toBeUndefined();
  });

  it("doesn't hold the spans back for a server that doesn't answer", async () => {
    vi.useFakeTimers();
    try {
      const release = buildRelease('1764', never, 10_000, visible);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await release).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up at once when the page is hidden or closing, and stops listening', async () => {
    const hidden = buildRelease('1764', never);
    page.visibilityState = 'hidden';
    page.dispatchEvent(new Event('visibilitychange'));
    expect(await hidden).toBeUndefined();
    expect(removeEventListener).toHaveBeenCalledWith('pagehide', expect.any(Function));

    page.visibilityState = 'visible';
    const closed = buildRelease('1764', never);
    page.dispatchEvent(new Event('visibilitychange'));
    win.dispatchEvent(new Event('pagehide'));
    expect(await closed).toBeUndefined();
  });
});

describe('ensydo.release on the exported spans', () => {
  it('holds the spans back until the release is known, then sends it with them', async () => {
    let answer!: (r: Response) => void;
    const release = buildRelease('1764', () => new Promise((r) => (answer = r)));
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      resource: resourceFromAttributes({ 'service.version': '1764', 'ensydo.release': release }),
      spanProcessors: [new BatchSpanProcessor({ exporter, scheduledDelayMillis: 1 })],
    });
    provider.getTracer('test').startSpan('app start').end();
    const flushed = provider.forceFlush();
    await new Promise((r) => setTimeout(r, 20));
    expect(exporter.getFinishedSpans()).toEqual([]);
    answer(Response.json({ version: '0.677.0', web: '1764' }));
    await flushed;
    const [span] = exporter.getFinishedSpans();
    expect(span?.resource.attributes).toMatchObject({
      'service.version': '1764',
      'ensydo.release': '0.677.0',
    });
  });

  it('sends the spans in the event that hides the page, without the release', async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      resource: resourceFromAttributes({ 'ensydo.release': buildRelease('1764', never) }),
      spanProcessors: [new BatchSpanProcessor({ exporter, scheduledDelayMillis: 60_000 })],
    });
    provider.getTracer('test').startSpan('app start').end();
    win.dispatchEvent(new Event('pagehide'));
    await provider.forceFlush();
    expect(exporter.getFinishedSpans()).toHaveLength(1);
    expect(exporter.getFinishedSpans()[0]?.resource.attributes['ensydo.release']).toBeUndefined();
  });
});
