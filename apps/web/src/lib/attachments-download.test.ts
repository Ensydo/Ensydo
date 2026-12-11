import { describe, expect, it, vi } from 'vitest';

/**
 * In the Android app, download() saves through DownloadsPlugin.kt: the WebView ignores
 * `<a download>` of a blob. The recovery key's Download uses it too (eCzIJd9X, review 08#7).
 */
const calls: { method: string; args: Record<string, unknown> }[] = [];
const written: string[] = [];
vi.mock('@capacitor/core', () => ({
  Capacitor: { isPluginAvailable: (name: string) => name === 'Downloads' },
  registerPlugin: () => ({
    start: async (args: Record<string, unknown>) => {
      calls.push({ method: 'start', args });
      return { handle: 'h1' };
    },
    write: async (args: { handle: string; data: string }) => {
      calls.push({ method: 'write', args });
      written.push(args.data);
    },
    finish: async (args: Record<string, unknown>) => {
      calls.push({ method: 'finish', args });
      return { uri: 'content://downloads/1' };
    },
    open: async () => {},
  }),
}));
const notes: string[] = [];
vi.mock('./feedback.svelte', () => ({
  feedback: {
    note: (m: string) => notes.push(m),
    offer: (m: string) => notes.push(m),
  },
}));
vi.mock('./i18n', () => ({
  getLocale: () => 'en',
  m: new Proxy(
    {},
    { get: (_, key) => (v?: { name?: string }) => `${String(key)} ${v?.name ?? ''}` },
  ),
}));
// The app: platform.ts reads it at import.
vi.stubGlobal('Capacitor', { isNativePlatform: () => true });

describe('download() in the Android app', () => {
  it('hands the file to the Downloads plugin, not to an <a download>', async () => {
    const createElement = vi.fn();
    vi.stubGlobal('document', { createElement });
    const { download } = await import('./attachments');
    const text = 'Recovery key\n\nABCD-EFGH-IJKL\n';
    await download(new Blob([text], { type: 'text/plain' }), 'ensydo-recovery-key.txt');
    expect(createElement).not.toHaveBeenCalled();
    expect(calls.map((c) => c.method)).toEqual(['start', 'write', 'finish']);
    expect(calls[0]!.args).toEqual({ name: 'ensydo-recovery-key.txt', type: 'text/plain' });
    expect(calls[2]!.args).toEqual({ handle: 'h1', ok: true });
    expect(Buffer.from(written.join(''), 'base64').toString()).toBe(text);
    expect(notes).toEqual(['attachment_downloaded ensydo-recovery-key.txt']);
  });
});
