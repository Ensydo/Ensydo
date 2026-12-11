import { beforeEach, describe, expect, it, vi } from 'vitest';

// The browser extension: its store listings declare no diagnostics (apps/extension/store/privacy.md).
vi.mock('$app/env', () => ({ version: 'test' }));
vi.mock('./native/platform', () => ({
  DEFAULT_SERVER: 'https://ensydo.example',
  isBundled: true,
  isExtension: true,
  isNative: false,
  serverUrl: () => 'https://ensydo.example',
  token: () => 'token',
}));
vi.mock('./telemetry-otel', () => ({ start: vi.fn() }));

const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
  vi.stubGlobal('fetch', vi.fn());
});

describe('telemetry in the extension', () => {
  it('stays off even when the account has Send diagnostics on', async () => {
    const { syncTelemetry } = await import('./telemetry');
    const otel = await import('./telemetry-otel');
    syncTelemetry({ id: 'u1', telemetry: { available: true, on: true } });
    await Promise.resolve();
    expect(otel.start).not.toHaveBeenCalled();
    expect(store.has('ensydo:error-reports')).toBe(false);
  });

  it('sends no error reports, even with the flag left from elsewhere', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { reportError } = await import('./report');
    store.set('ensydo:error-reports', 'true');
    reportError('x', new Error('not sent'));
    await new Promise((r) => setTimeout(r, 10));
    expect(fetch).not.toHaveBeenCalled();
  });
});
