import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { NotZipError, unzipEntry, zipEntries } from './zip-entries';

const blob = (...parts: Uint8Array[]) => new Blob(parts as BlobPart[]);
const text = (b: Uint8Array | null) => b && new TextDecoder().decode(b);
const MB = 1024 * 1024;

/** `zip` changed at each `where` (from the signature of its first entry in the list, or its end) */
function patched(zip: Uint8Array, set: (v: DataView, list: number, end: number) => void) {
  const out = zip.slice();
  const v = new DataView(out.buffer);
  let end = out.length - 22;
  while (v.getUint32(end, true) !== 0x06054b50) end--;
  set(v, v.getUint32(end + 16, true), end);
  return blob(out);
}

/** The zip as one over 4 GB is written: its numbers in the 8-byte records. */
function zip64(name: string, content: Uint8Array): Blob {
  const file = zipSync({ [name]: [content, { level: 0 }] });
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const list = v.getUint32(file.length - 22 + 16, true);
  const entry = file.slice(list, file.length - 22);
  const e = new DataView(entry.buffer);
  for (const at of [20, 24, 42]) e.setUint32(at, 0xffffffff, true);
  e.setUint16(30, 28, true);
  const extra = new DataView(new ArrayBuffer(28));
  extra.setUint16(0, 1, true);
  extra.setUint16(2, 24, true);
  extra.setBigUint64(4, BigInt(content.length), true);
  extra.setBigUint64(12, BigInt(content.length), true);
  extra.setBigUint64(20, 0n, true);
  const length = entry.length + 28;
  const end = new DataView(new ArrayBuffer(56 + 20 + 22));
  end.setUint32(0, 0x06064b50, true);
  end.setBigUint64(40, BigInt(length), true);
  end.setBigUint64(48, BigInt(list), true);
  end.setUint32(56, 0x07064b50, true);
  end.setBigUint64(64, BigInt(list + length), true);
  end.setUint32(76, 0x06054b50, true);
  end.setUint32(76 + 12, 0xffffffff, true);
  end.setUint32(76 + 16, 0xffffffff, true);
  return blob(file.slice(0, list), entry, new Uint8Array(extra.buffer), new Uint8Array(end.buffer));
}

describe('zipEntries', () => {
  it('lists the files and unpacks the ones asked for', async () => {
    const zip = blob(
      zipSync({
        'Takeout/Notizen/Größe.json': strToU8('{"a":1}'),
        'Takeout/1.jpg': [new Uint8Array([1, 2, 3]), { level: 0 }],
        'Takeout/empty/': new Uint8Array(),
      }),
    );
    const list = await zipEntries(zip);
    expect(list.map((e) => [e.name, e.size])).toEqual([
      ['Takeout/Notizen/Größe.json', 7],
      ['Takeout/1.jpg', 3],
    ]);
    expect(text(await unzipEntry(zip, list[0]!, 100))).toBe('{"a":1}');
    expect(await unzipEntry(zip, list[1]!, 100)).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('reads one over 4 GB by its 8-byte numbers', async () => {
    const zip = zip64('a.json', strToU8('{}'));
    const [entry] = await zipEntries(zip);
    expect(entry).toMatchObject({ name: 'a.json', size: 2, packed: 2, at: 0 });
    expect(text(await unzipEntry(zip, entry!, 100))).toBe('{}');
  });

  it('refuses what is no zip, or one cut off', async () => {
    const whole = zipSync({ 'a.json': strToU8('{}') });
    const bad = [
      new Uint8Array(),
      strToU8('PK, but not a zip'),
      whole.slice(0, whole.length - 10),
      whole.slice(whole.length - 22),
    ];
    for (const b of bad) await expect(zipEntries(blob(b))).rejects.toThrow(NotZipError);
    // A list past the end of the file, and one longer than any real one
    for (const at of [12, 16])
      await expect(
        zipEntries(patched(whole, (v, _, end) => v.setUint32(end + at, 0xfffffff0, true))),
      ).rejects.toThrow(NotZipError);
  });

  it('refuses a list of contents that breaks off, not leaving files out unsaid', async () => {
    const bytes = zipSync({ 'a.txt': strToU8('a'), 'b.txt': strToU8('b') });
    // The second entry of the list isn't one any more.
    const second = new TextDecoder('latin1').decode(bytes).lastIndexOf('b.txt') - 46;
    bytes[second] = 0;
    await expect(zipEntries(new File([bytes as Uint8Array<ArrayBuffer>], 'x.zip'))).rejects.toThrow(
      NotZipError,
    );
  });

  it('refuses files that share their bytes: a small zip could fill a device with them', async () => {
    const whole = zipSync({ 'a.png': [new Uint8Array(1000), { level: 0 }] });
    const list = new DataView(whole.buffer, whole.byteOffset).getUint32(whole.length - 6, true);
    const entry = whole.slice(list, whole.length - 22);
    /** Its one file, `times` times in the list */
    const zip = (times: number) => {
      const end = whole.slice(whole.length - 22);
      new DataView(end.buffer).setUint32(12, entry.length * times, true);
      return blob(whole.slice(0, list), ...Array.from({ length: times }, () => entry), end);
    };
    expect(await zipEntries(zip(1))).toHaveLength(1);
    await expect(zipEntries(zip(3))).rejects.toThrow(NotZipError);
    // One that says it's longer than the zip
    const long = patched(whole, (v, at) => v.setUint32(at + 20, 0xfffff, true));
    await expect(zipEntries(long)).rejects.toThrow(NotZipError);
  });

  it('unpacks no more than the limit, whatever size an entry claims', async () => {
    const bomb = zipSync({ 'a.json': new Uint8Array(5 * MB) });
    expect(bomb.length).toBeLessThan(MB);
    const said = await zipEntries(blob(bomb));
    expect(await unzipEntry(blob(bomb), said[0]!, MB)).toBeNull();
    // It says it's small
    const liar = patched(bomb, (v, list) => v.setUint32(list + 24, 10, true));
    const [small] = await zipEntries(liar);
    expect(small!.size).toBe(10);
    expect(await unzipEntry(liar, small!, MB)).toBeNull();
  });

  it('gives nothing for an entry that is broken, encrypted or somewhere else', async () => {
    const whole = zipSync({ 'a.json': strToU8('{"a":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}') });
    const changes: ((v: DataView, list: number) => void)[] = [
      (v, list) => v.setUint16(list + 8, 1, true),
      (v, list) => v.setUint16(list + 10, 99, true),
      (v, list) => v.setUint32(list + 42, 7, true),
      (v, list) => v.setUint32(list + 24, 40, true),
      (v) => v.setUint32(36, 0xffffffff, true),
    ];
    for (const change of changes) {
      const zip = patched(whole, change);
      const [entry] = await zipEntries(zip);
      expect(await unzipEntry(zip, entry!, MB)).toBeNull();
    }
  });
});
