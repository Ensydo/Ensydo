import { afterEach, describe, expect, it, vi } from 'vitest';

const notes: string[] = [];
vi.mock('./feedback.svelte', () => ({ feedback: { note: (m: string) => notes.push(m) } }));
vi.mock('./i18n', () => ({
  getLocale: () => 'en',
  m: new Proxy(
    {},
    { get: (_, key) => (v?: { name?: string }) => `${String(key)} ${v?.name ?? ''}` },
  ),
}));

afterEach(() => vi.unstubAllGlobals());

describe('download()', () => {
  it('saves through an <a download> and says so (the recovery key too, eCzIJd9X)', async () => {
    vi.useFakeTimers();
    try {
      const a = { href: '', download: '', click: vi.fn() };
      vi.stubGlobal('document', { createElement: () => a });
      const { download } = await import('./attachments');
      const text = 'Recovery key\n\nABCD-EFGH-IJKL\n';
      let saved: Blob | undefined;
      vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
        saved = b as Blob;
        return 'blob:key';
      });
      const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
      download(new Blob([text], { type: 'text/plain' }), 'ensydo-recovery-key.txt');
      expect(a).toMatchObject({ href: 'blob:key', download: 'ensydo-recovery-key.txt' });
      expect(a.click).toHaveBeenCalledTimes(1);
      expect(await saved!.text()).toBe(text);
      expect(notes).toEqual(['attachment_downloaded_web ensydo-recovery-key.txt']);
      // The browser may still be reading it.
      expect(revoke).not.toHaveBeenCalled();
      vi.advanceTimersByTime(60_000);
      expect(revoke).toHaveBeenCalledWith('blob:key');
    } finally {
      vi.useRealTimers();
    }
  });
});
