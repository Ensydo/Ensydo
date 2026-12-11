/**
 * Checks that an APK carries every file of the web build under its own name (F0gbKIcd):
 *
 *   tsx scripts/check-assets.ts <apk> <web build dir>
 *
 * The Android build changes asset names on its own: AGP's asset merge unpacks every `….gz` file
 * and drops the suffix, so OCR's models shipped as `eng.traineddata.<hash>` while the app asked
 * for `….gz` and got a 404. Run after every APK build (test/build-debug.sh, release.yaml); exits
 * 1 and names the files the app would not find.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/** The names of a zip's entries, from its central directory (APKs need no zip64) */
export function zipNames(zip: Buffer): string[] {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip file');
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('broken central directory');
    const nameLength = zip.readUInt16LE(at + 28);
    const extra = zip.readUInt16LE(at + 30);
    const comment = zip.readUInt16LE(at + 32);
    names.push(zip.toString('utf8', at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extra + comment;
  }
  return names;
}

function files(dir: string, root = dir): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path, root) : [relative(root, path)];
  });
}

/** The web build's files the APK lacks (Capacitor puts them under assets/public/) */
export function missingAssets(apkNames: string[], webFiles: string[]): string[] {
  const have = new Set(apkNames);
  return webFiles.filter((f) => !have.has(`assets/public/${f.split('\\').join('/')}`));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [apk, web] = process.argv.slice(2);
  if (!apk || !web) throw new Error('usage: check-assets.ts <apk> <web build dir>');
  const webFiles = files(web);
  const missing = missingAssets(zipNames(readFileSync(apk)), webFiles);
  if (missing.length) {
    console.error(`${apk} lacks ${missing.length} of the web build's files:`);
    for (const f of missing.slice(0, 50)) console.error(`  ${f}`);
    process.exit(1);
  }
  console.log(`${apk}: all ${webFiles.length} files of the web build are in its assets`);
}
