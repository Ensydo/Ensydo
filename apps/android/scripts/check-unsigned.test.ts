import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// check-unsigned.sh, release.yml's `android-sign` before it has the keys, with stand-ins for aapt2
// and unzip: an APK here is a text file, its first line the package, the rest the files in it.
const script = new URL('./check-unsigned.sh', import.meta.url).pathname;
const CORE = 'lib/arm64-v8a/libensydo_core_uniffi.so';
const STEM = 'ensydo-1.2.3-abcdef0';
const NATIVE = `com.ensydo.app\nclasses.dex\n${CORE}\n`;
const WATCH = 'com.ensydo.app\nclasses.dex\n';

const phone = {
  [`${STEM}-play.apk`]: NATIVE,
  [`${STEM}-play.aab`]: 'aab',
  [`${STEM}-play-mapping.txt.gz`]: 'map',
};
const watch = {
  [`${STEM}-wear.apk`]: WATCH,
  [`${STEM}-wear.aab`]: 'aab',
  [`${STEM}-wear-mapping.txt.gz`]: 'map',
};

function run(from: Record<string, string>, wear?: Record<string, string>, link?: string) {
  const dir = mkdtempSync(join(tmpdir(), 'unsigned-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'aapt2'), '#!/usr/bin/env bash\nhead -n 1 "$3"\n');
  writeFileSync(join(bin, 'unzip'), '#!/usr/bin/env bash\ntail -n +2 "$2"\n');
  for (const tool of ['aapt2', 'unzip']) chmodSync(join(bin, tool), 0o755);
  const put = (name: string, files: Record<string, string>) => {
    mkdirSync(join(dir, name));
    for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, name, f), text);
  };
  put('phone', from);
  if (link) symlinkSync('/etc/hostname', join(dir, 'phone', link));
  if (wear) put('watch', wear);
  const out = join(dir, 'out');
  const r = spawnSync('bash', [script, STEM, join(dir, 'phone'), join(dir, 'watch'), out], {
    encoding: 'utf8',
    env: { PATH: `${bin}:${process.env.PATH}`, BUILD_TOOLS: bin },
  });
  return {
    status: r.status,
    stderr: r.stderr,
    files: existsSync(out) ? readdirSync(out).sort() : [],
  };
}

const without = (files: Record<string, string>, name: string) =>
  Object.fromEntries(Object.entries(files).filter(([f]) => f !== name));

describe('check-unsigned.sh (only the expected files get our signature)', () => {
  it("passes the phone's three files, with and without a watch app", () => {
    const alone = run(phone);
    expect(alone.status, alone.stderr).toBe(0);
    expect(alone.files).toEqual(Object.keys(phone).sort());
    const both = run(phone, watch);
    expect(both.status, both.stderr).toBe(0);
    expect(both.files).toEqual([...Object.keys(phone), ...Object.keys(watch)].sort());
    expect(run(phone, {}).status).toBe(0);
  });

  const refused: [string, () => ReturnType<typeof run>, RegExp][] = [
    [
      'another APK beside it',
      () => run({ ...phone, [`${STEM}-aaa.apk`]: NATIVE }),
      /phone's files/,
    ],
    ['a hidden file', () => run({ ...phone, '.x.apk': NATIVE }), /phone's files/],
    ['a missing bundle', () => run(without(phone, `${STEM}-play.aab`)), /phone's files/],
    [
      "the phone's name in the watch's files",
      () => run(phone, { ...watch, [`${STEM}-play.apk`]: NATIVE }),
      /watch's files/,
    ],
    ['half a watch app', () => run(phone, without(watch, `${STEM}-wear.aab`)), /watch's files/],
    [
      'a link instead of a file',
      () => run(without(phone, `${STEM}-play.aab`), undefined, `${STEM}-play.aab`),
      /plain file/,
    ],
    [
      'another ID on the phone',
      () =>
        run({ ...phone, [`${STEM}-play.apk`]: NATIVE.replace('ensydo.app', 'ensydo.nativeapp') }),
      /is com\.ensydo\.nativeapp/,
    ],
    [
      'another ID on the watch',
      () => run(phone, { ...watch, [`${STEM}-wear.apk`]: 'com.other\n' }),
      /is com\.other/,
    ],
    [
      'an app without the Rust core',
      () => run({ ...phone, [`${STEM}-play.apk`]: WATCH }),
      /isn't the native app/,
    ],
  ];
  it.each(refused)('refuses %s and hands nothing on', (_what, start, why) => {
    const r = start();
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(why);
    expect(r.files).toEqual([]);
  });
});
