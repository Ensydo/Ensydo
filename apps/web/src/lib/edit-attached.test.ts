import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Attachment } from './attachments.js';

const t = vi.hoisted(() => ({
  calls: [] as unknown[][],
  edited: null as { blob: Blob; type: string; name: string } | null,
  blobFails: false,
  addFails: false,
  undo: null as null | (() => Promise<void>),
  commit: null as null | (() => unknown),
  warned: [] as string[],
  deleted: [] as string[],
}));
vi.mock('@ensydo/kernel', () => ({
  addAttachment: async (
    _e: unknown,
    owner: string,
    file: { name: string; addedAt: string; replaces: string[] },
  ) => {
    if (t.addFails) throw new Error('offline');
    t.calls.push(['add', owner, file.name, file.addedAt, file.replaces]);
    return 'new';
  },
  setAttachmentDeleted: async (_e: unknown, owner: string, id: string, at: string | null) =>
    void t.calls.push(['deleted', owner, id, at === null ? null : 'now']),
}));
const engine = { files: { delete: async (_l: string, id: string) => void t.deleted.push(id) } };
vi.mock('./app.svelte.js', () => ({
  app: { engine, db: null, me: { files: { maxFileBytes: 10 } }, changed: () => {} },
}));
vi.mock('./attachments.js', () => ({
  attachmentBlob: async () => {
    if (t.blobFails) throw new Error('gone');
    return new Blob(['old']);
  },
  fileErrorMessage: (e: Error) => `failed: ${e.message}`,
  formatSize: (n: number) => `${n} B`,
}));
vi.mock('./feedback.svelte.js', () => ({
  feedback: {
    warn: (n: { message: string }) => void t.warned.push(n.message),
    undoable: (_m: string, undo: () => Promise<void>, o: { commit: () => unknown }) => {
      t.undo = undo;
      t.commit = o.commit;
    },
  },
}));
vi.mock('./image-editor.svelte.js', () => ({ editImage: async () => t.edited }));
vi.mock('./uploads.svelte.js', () => ({
  startUpload: () => ({
    progress: () => {},
    done: (id?: string) => void t.calls.push(['upload done', id]),
  }),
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
    Object.assign(t, { calls: [], warned: [], deleted: [], blobFails: false, addFails: false });
    t.edited = { blob: new Blob(['edited']), type: 'image/png', name: 'a.png' };
  });

  it('puts the edited copy in the original’s place on its owner, and Undo swaps them back', async () => {
    expect(await editAttached(comment, old)).toBeNull();
    expect(t.calls).toEqual([
      ['add', 'c1', 'a.png', 'then', ['old']],
      ['upload done', 'new'],
      ['upload done', undefined],
    ]);
    t.calls = [];
    await t.undo!();
    expect(t.calls).toEqual([
      ['deleted', 'c1', 'new', 'now'],
      ['deleted', 'c1', 'old', null],
    ]);
    expect(t.deleted).toEqual(['new']);
    await t.commit!();
    expect(t.deleted).toEqual(['new', 'old']);
  });

  it('changes nothing when closed without saving', async () => {
    t.edited = null;
    expect(await editAttached(comment, old)).toBeNull();
    expect(t.calls).toEqual([]);
  });

  it('says what went wrong: too big, upload failed, picture not loaded', async () => {
    t.edited = { blob: new Blob(['far too big']), type: 'image/png', name: 'a.png' };
    expect(await editAttached(comment, old)).toMatch(/attachment_too_big_size/);
    t.edited = { blob: new Blob(['ok']), type: 'image/png', name: 'a.png' };
    t.addFails = true;
    expect(await editAttached(comment, old)).toBe('failed: offline');
    expect(t.calls).toEqual([['upload done', undefined]]);
    t.blobFails = true;
    expect(await editAttached(comment, old)).toBeNull();
    expect(t.warned).toEqual(['attachment_load_failed']);
  });
});
