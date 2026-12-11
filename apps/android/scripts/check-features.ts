/**
 * Checks that an App Bundle requires no hardware feature that keeps Google Play from offering the
 * app to whole device classes (JbH78Bzq):
 *
 *   tsx scripts/check-features.ts <aab>
 *
 * A `uses-feature` Android counts as required, declared or implied, limits the devices Play offers
 * the app to. Implied ones come from the merged manifest without anyone writing them: an activity
 * locked to portrait implies `android.hardware.screen.portrait` (v0.655.0: ML Kit's document
 * scanner activity), so Play warned that the app excludes landscape-only phones, tablets, desktops
 * and Android XR. The fix is an explicit `required="false"` (src/play/AndroidManifest.xml); this
 * check keeps a library update from bringing such a feature back unnoticed.
 *
 * It asks Android's own tool rather than reading the manifest itself: the bundle's base module is
 * repacked as a proto APK (its manifest at the top, resources.pb, res/) and `aapt2 dump badging`
 * lists the features the platform (and Play) derives from it, with the reason for implied ones.
 * Run in release.yaml's AAB step, before the bundle reaches Play. Needs `unzip`, `zip` and the
 * SDK's build-tools (ANDROID_HOME); exits 1 and names each restricting feature.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Features that, when required, rule out a whole class of devices Play lists (phones, tablets,
 * Chromebooks and desktops, Android XR, TV): a fixed screen orientation, a touchscreen, telephony.
 */
export const RESTRICTING = [
  'android.hardware.screen.portrait',
  'android.hardware.screen.landscape',
  'android.hardware.touchscreen',
  'android.hardware.telephony',
];

export interface Feature {
  name: string;
  /** Why Android implies it (`uses-implied-feature`), when nobody declared it */
  reason?: string;
}

/**
 * The required features in `aapt2 dump badging` output: its `uses-feature:` lines (declared or
 * implied; optional ones are `uses-feature-not-required:`), with the reason of the matching
 * `uses-implied-feature:` line.
 */
export function requiredFeatures(badging: string): Feature[] {
  const reasons = new Map<string, string>();
  for (const m of badging.matchAll(/^\s*uses-implied-feature: name='([^']+)' reason='([^']*)'/gm))
    reasons.set(m[1]!, m[2]!);
  const names = [...badging.matchAll(/^\s*uses-feature: name='([^']+)'/gm)].map((m) => m[1]!);
  return [...new Set(names)].map((name) => ({ name, reason: reasons.get(name) }));
}

/** The required features of `badging` that restrict where Play offers the app */
export function restrictingFeatures(badging: string): Feature[] {
  return requiredFeatures(badging).filter((f) => RESTRICTING.includes(f.name));
}

/** The newest build-tools' aapt2 under ANDROID_HOME */
function aapt2(): string {
  const home = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
  if (!home) throw new Error('ANDROID_HOME is not set');
  const versions = readdirSync(join(home, 'build-tools')).sort((a, b) =>
    a.localeCompare(b, 'en', { numeric: true }),
  );
  if (!versions.length) throw new Error(`no build-tools in ${home}`);
  return join(home, 'build-tools', versions.at(-1)!, 'aapt2');
}

/** `aapt2 dump badging` of the bundle's base module, repacked as a proto APK */
export function bundleBadging(aab: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'check-features-'));
  try {
    execFileSync('unzip', [
      '-q',
      resolve(aab),
      'base/manifest/*',
      'base/resources.pb',
      'base/res/*',
      '-d',
      dir,
    ]);
    const base = join(dir, 'base');
    renameSync(join(base, 'manifest', 'AndroidManifest.xml'), join(base, 'AndroidManifest.xml'));
    const apk = join(dir, 'base.apk');
    execFileSync('zip', ['-qrX', apk, 'AndroidManifest.xml', 'resources.pb', 'res'], { cwd: base });
    return execFileSync(aapt2(), ['dump', 'badging', apk], {
      encoding: 'utf8',
      maxBuffer: 64 << 20,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [aab] = process.argv.slice(2);
  if (!aab) throw new Error('usage: check-features.ts <aab>');
  const badging = bundleBadging(aab);
  const restricting = restrictingFeatures(badging);
  if (restricting.length) {
    console.error(
      `${aab} requires features that keep Google Play from offering it to some devices:`,
    );
    for (const f of restricting)
      console.error(`  ${f.name}${f.reason ? ` (implied: ${f.reason})` : ''}`);
    console.error(
      'Declare each optional in apps/android/android/app/src/play/AndroidManifest.xml:\n' +
        '  <uses-feature android:name="…" android:required="false" />',
    );
    process.exit(1);
  }
  const required = requiredFeatures(badging).map((f) => f.name);
  console.log(
    `${aab}: no restricting required feature (required: ${required.join(', ') || 'none'})`,
  );
}
