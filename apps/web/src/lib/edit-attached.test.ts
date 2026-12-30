import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Attachment } from './attachments.js';

const t = vi.hoisted(() => ({
  calls: [] as unknown[][],
  edited: null as { blob: Blob; type: string; name: string } | null,
  blobFails: false,
  me: { files: { maxFileBytes: 10 } } as object | null,
  warned: [] as string[],
}));
const engine = {};
vi.mock('./app.svelte.js', () => ({
  app: {
    engine,
    db: null,
    get me() {
      return t.me;
    },
  },
}));
vi.mock('./attachments.js', () => ({
  attachmentBlob: async () => {
    if (t.blobFails) throw new Error('gone');
    return new Blob(['old']);
  },
  formatSize: (n: number) => `${n} B`,
}));
vi.mock('./feedback.svelte.js', () => ({
  feedback: {
    warn: (n: { message: string }) => void t.warned.push(n.message),
  },
}));
vi.mock('./image-editor.svelte.js', () => ({ editImage: async () => t.edited }));
vi.mock('./waiting-files.js', () => ({
  replacePicture: async (_e: unknown, owner: { id: string }, a: Attachment, file: File) =>
    void t.calls.push([owner.id, a.id, file.name, file.type, await file.text()]),
}));
vi.mock('./i18n', () => ({
  m: new Proxy(
    {},
    { get: (_, k) => (a?: object) => (a ? `${String(k)} ${JSON.stringify(a)}` : k) },
  ),
}));
const { editAttached } = await import('./edit-attached.js');

const old = { id: 'old', name: 'a.png', type: 'image/png', addedAt: 'then' } as Attachment;
const comment = { id: 'c1', taskId: 't1', listId: 'l1' };

describe('editAttached', () => {
  beforeEach(() => {
    Object.assign(t, { calls: [], warned: [], blobFails: false });
    t.me = { files: { maxFileBytes: 10 } };
    t.edited = { blob: new Blob(['edited']), type: 'image/png', name: 'a.png' };
  });

  it('hands the edited copy on for the original’s place', async () => {
    expect(await editAttached(comment, old)).toBeNull();
    expect(t.calls).toEqual([['c1', 'old', 'a.png', 'image/png', 'edited']]);
  });

  it('keeps an edit while what the server takes isn’t known yet', async () => {
    t.me = null;
    expect(await editAttached(comment, old)).toBeNull();
    expect(t.calls).toHaveLength(1);
  });

  it('changes nothing when closed without saving', async () => {
    t.edited = null;
    expect(await editAttached(comment, old)).toBeNull();
    expect(t.calls).toEqual([]);
  });

  it('says what went wrong: too big, picture not loaded', async () => {
    t.edited = { blob: new Blob(['far too big']), type: 'image/png', name: 'a.png' };
    expect(await editAttached(comment, old)).toMatch(/attachment_too_big_size/);
    t.blobFails = true;
    expect(await editAttached(comment, old)).toBeNull();
    expect(t.warned).toEqual(['attachment_load_failed']);
    expect(t.calls).toEqual([]);
  });
});
