import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./feedback.svelte', () => ({ feedback: { warn: vi.fn() } }));
vi.mock('./i18n', () => ({ m: { link_copy_failed: () => 'failed' } }));

const { copyText } = await import('./copy.svelte');

function fakeDom(execCommand: () => boolean) {
  const area = {
    value: '',
    setAttribute() {},
    style: {} as Record<string, string>,
    select: vi.fn(),
    remove: vi.fn(),
  };
  vi.stubGlobal('document', {
    createElement: () => area,
    body: { append: vi.fn() },
    activeElement: null,
    execCommand,
  });
  return area;
}

describe('copyText', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses the clipboard API where there is one', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await copyText('hello');
    expect(writeText).toHaveBeenCalledWith('hello');
  });

  // Over plain http (a self-hosted server without HTTPS) navigator.clipboard doesn't exist
  // (P0Pms0S7): the copy buttons used to throw.
  it('falls back to a selected textarea when navigator.clipboard is missing', async () => {
    vi.stubGlobal('navigator', {});
    const area = fakeDom(() => true);
    await copyText('secret recovery key');
    expect(area.value).toBe('secret recovery key');
    expect(area.select).toHaveBeenCalled();
    expect(area.remove).toHaveBeenCalled();
  });

  it('throws when the browser refuses the fallback too, and still cleans up', async () => {
    vi.stubGlobal('navigator', {});
    const area = fakeDom(() => false);
    await expect(copyText('x')).rejects.toThrow();
    expect(area.remove).toHaveBeenCalled();
  });
});
