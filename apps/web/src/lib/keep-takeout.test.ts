import { strToU8, zipSync, type Zippable } from 'fflate';
import { describe, expect, it } from 'vitest';
import { keepFitting, readKeep } from './keep-takeout';

// Shaped like Takeout's Keep files (2026), made up here: no one's notes.
const note = (more: object) =>
  strToU8(
    JSON.stringify({ isTrashed: false, createdTimestampUsec: 1_600_000_000_000_000, ...more }),
  );
const zip = (name: string, files: Zippable) =>
  new File([zipSync(files) as Uint8Array<ArrayBuffer>], name);
const attach = (entry: string) => ({
  entry,
  name: 'x.jpg',
  kind: 'image/jpeg',
  item: '',
  list: '',
  addedAt: '',
});

describe('readKeep', () => {
  it("finds the notes and pictures, not another product's files", async () => {
    const takeout = await readKeep([
      zip('takeout.zip', {
        'Takeout/Notizen/Meer.json': note({ title: 'Meer' }),
        'Takeout/Notizen/Meer.html': strToU8('<p>'),
        'Takeout/Notizen/1.jpg': new Uint8Array([1, 2]),
        'Takeout/Tasks/Tasks.json': strToU8('{"kind":"tasks#taskLists","items":[]}'),
      }),
    ]);
    expect(takeout.unread).toEqual([]);
    expect(takeout.files.map((f) => f.name)).toEqual(['Takeout/Notizen/Meer.json']);
    expect(takeout.entries).toEqual([
      { name: 'Takeout/Notizen/Meer.html', size: 3 },
      { name: 'Takeout/Notizen/1.jpg', size: 2 },
    ]);
    const picture = await takeout.open(attach('Takeout/Notizen/1.jpg'), 100);
    expect([picture?.name, picture?.type]).toEqual(['x.jpg', 'image/jpeg']);
    expect(new Uint8Array(await picture!.arrayBuffer())).toEqual(new Uint8Array([1, 2]));
    expect(await takeout.open(attach('Takeout/Notizen/1.jpg'), 1)).toBeNull();
    expect(await takeout.open(attach('../../etc/passwd'), 100)).toBeNull();
  });

  it('takes several zips and loose notes together, and names what it cannot read', async () => {
    const takeout = await readKeep([
      zip('1.zip', { 'Takeout/Keep/a.json': note({ title: 'A' }) }),
      zip('2.zip', { 'Takeout/Keep/1.png': new Uint8Array([1]) }),
      new File([note({ title: 'B' })], 'b.json'),
      new File(['{}'], 'other.json'),
      new File(['PK, not a zip'], 'broken.zip'),
      new File(['x'], 'photo.jpg'),
    ]);
    expect(takeout.files.map((f) => f.name)).toEqual(['Takeout/Keep/a.json', 'b.json']);
    expect(takeout.size('Takeout/Keep/1.png')).toBe(1);
    expect(takeout.unread).toEqual(['other.json', 'broken.zip', 'photo.jpg']);
  });

  it("leaves a note file packed that is too large, and one that isn't what it says", async () => {
    const huge = note({ title: 'Huge', textContent: 'x'.repeat(3 * 1024 * 1024) });
    const broken = zipSync({ 'Keep/broken.json': note({ textContent: 'y'.repeat(500) }) });
    // Its packed bytes changed
    broken.fill(0xff, 60, 80);
    const takeout = await readKeep([
      zip('takeout.zip', { 'Keep/huge.json': huge, 'Keep/a.json': note({ title: 'A' }) }),
      new File([broken as Uint8Array<ArrayBuffer>], 'broken.zip'),
    ]);
    expect(takeout.files.map((f) => f.name)).toEqual(['Keep/a.json']);
    // The kernel names them: note files that couldn't come in.
    expect(takeout.entries.map((e) => e.name)).toEqual(['Keep/huge.json', 'Keep/broken.json']);
  });
});

// @feature:import.google-keep
describe('keepFitting', () => {
  const all = ['5', '4', '1'].map(attach);
  const fit = (quotaBytes: number, usedBytes: number) =>
    keepFitting(all, Number, { quotaBytes, usedBytes }).map((a) => a.entry);

  it('takes what the server has room for', () => {
    expect(fit(100, 0)).toEqual(['5', '4', '1']);
    expect(fit(100, 94)).toEqual(['5', '1']);
    expect(fit(100, 100)).toEqual([]);
  });
  it('takes all without a server, which has no quota', () => {
    expect(fit(0, 0)).toEqual(['5', '4', '1']);
  });
});
