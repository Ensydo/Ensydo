import { describe, expect, it, vi } from 'vitest';

// The Android app: pages are read on the phone, never through the server.
const { get, fetchLinkTitle } = vi.hoisted(() => ({
  get: vi.fn(),
  fetchLinkTitle: vi.fn(),
}));
vi.mock('@capacitor/core', () => ({ CapacitorHttp: { get } }));
vi.mock('./api', () => ({ fetchLinkTitle }));
vi.mock('./native/platform', () => ({ isNative: true }));

const { linkTitle, linkTitlesOn } = await import('./link-titles');

describe('link titles in the Android app', () => {
  it('are always on and read on the device', async () => {
    expect(linkTitlesOn(false, false)).toBe(true);
    get.mockResolvedValueOnce({
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
      data: '<html><head><title>On the phone &amp; private</title></head></html>',
    });
    expect(await linkTitle('https://example.com/phone')).toBe('On the phone & private');
    expect(get).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://example.com/phone' }));
    expect(fetchLinkTitle).not.toHaveBeenCalled();
  });

  it('give no title for other files, errors or failures', async () => {
    get.mockResolvedValueOnce({ status: 200, headers: { 'content-type': 'image/png' }, data: 'x' });
    expect(await linkTitle('https://example.com/a.png')).toBeNull();
    get.mockResolvedValueOnce({ status: 404, headers: {}, data: '<title>Not found</title>' });
    expect(await linkTitle('https://example.com/gone')).toBeNull();
    get.mockRejectedValueOnce(new Error('offline'));
    expect(await linkTitle('https://example.com/offline')).toBeNull();
  });
});
