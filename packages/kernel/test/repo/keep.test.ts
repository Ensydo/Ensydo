// Google Keep's notes through the WASM (qBqE1nsP). What the kernel reads and leaves out, case by
// case: crates/ensydo-kernel/tests/keep.rs; what comes in: crates/ensydo-core/tests/import.rs.
import { describe, expect, it } from 'vitest';
import {
  generateKey,
  importKeep,
  isKeepNote,
  keepPreview,
  MemoryStorage,
  SyncEngine,
  type KeepInput,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';

const note = (at: number, more: object) =>
  JSON.stringify({ createdTimestampUsec: (1_600_000_000_000 + at) * 1000, ...more });

const input = (maxFileBytes?: number): KeepInput => ({
  files: [
    {
      name: 'Takeout/Keep/a.json',
      text: note(1, {
        title: 'Trip',
        textContent: 'Sea',
        attachments: [{ filePath: '1.jpg', mimetype: 'image/jpeg' }],
      }),
    },
    {
      name: 'Takeout/Keep/b.json',
      text: note(2, { title: 'Shop', listContent: [{ text: 'Tea', isChecked: true }] }),
    },
    { name: 'Takeout/Keep/c.json', text: note(3, { title: 'Gone', isTrashed: true }) },
  ],
  entries: [{ name: 'Takeout/Keep/1.jpg', size: 5 }, { name: 'Takeout/Keep/b.html' }],
  words: { list: 'Google Keep', archive: 'Google Keep archive', picture: 'Picture' },
  maxFileBytes,
});

const engineFor = async () =>
  SyncEngine.create({
    storage: new MemoryStorage(),
    transport: new FakeServer().transport(),
    userId: FAKE_USER_ID,
    masterKey: await generateKey(),
  });

describe("Google Keep's notes", () => {
  it('are counted, with what stays out and why', () => {
    expect(keepPreview(input(100))).toEqual({
      notes: 1,
      checklists: 1,
      archived: 0,
      pinned: 0,
      labels: 0,
      pictures: 1,
      files: 0,
      left: [{ why: 'trashed', count: 1, names: ['Gone'] }],
    });
    // No server that keeps files
    expect(keepPreview(input())).toMatchObject({
      pictures: 0,
      left: [{ why: 'trashed' }, { why: 'filesOff', count: 1, names: ['Trip'] }],
    });
    expect(keepPreview({ ...input(), files: [] })).toBeNull();
    expect(isKeepNote(input().files[0]!.text)).toBe(true);
    expect(isKeepNote('{"kind":"tasks#taskLists","items":[]}')).toBe(false);
  });

  it('come in once, with the pictures to attach', async () => {
    const engine = await engineFor();
    const told: [number, number][] = [];
    const made = await importKeep(engine, input(100), (...p) => void told.push(p));
    expect(made).toMatchObject({ lists: 1, notes: 2, already: 0 });
    expect(told).toEqual([[2, 2]]);
    const [file] = made.attach;
    expect(file).toMatchObject({
      entry: 'Takeout/Keep/1.jpg',
      name: '1.jpg',
      kind: 'image/jpeg',
      addedAt: expect.stringMatching(/^2020-09-13T12:26:40\.001\d{12}Z$/),
    });
    const trip = (await engine.storage.get(file!.item))?.payload;
    expect(trip?.fields).toMatchObject({
      title: 'Trip',
      body: 'Sea',
      kind: 'note',
      importedFrom: 'keep:1600000000001000',
    });

    // Again: nothing but the picture that never came
    const again = await importKeep(engine, input(100));
    expect(again).toMatchObject({ lists: 0, notes: 0, already: 2, attach: [{ item: file!.item }] });
  });

  it('fail when there are none', async () => {
    await expect(importKeep(await engineFor(), { ...input(), files: [] })).rejects.toThrow(
      'No notes from Google Keep',
    );
  });
});
