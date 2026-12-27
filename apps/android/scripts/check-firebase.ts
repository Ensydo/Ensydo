/**
 * Checks that the finished Play files hold the Firebase project's values (YubVtrVn: 0.720.0 had
 * none, so FCM never started and changes from other devices came by the 15-minute sync only):
 *
 *   node scripts/check-firebase.ts <apk or aab>...
 *
 * Firebase looks its values up as string resources, by name, when the app starts, and stays off
 * without a word if they aren't there. So each must be in the file's resource table (an APK's
 * `resources.arsc`, a bundle's `base/resources.pb`), its name and its value from the
 * google-services.json the build reads. Run in release.yml's `android-native` and on native-app.yml's APK. Needs `unzip`;
 * exits 1 and names what is missing.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/** Where the build takes them from (native/app/build.gradle) */
const SOURCE = new URL('../android/app/src/play/google-services.json', import.meta.url);

interface GoogleServices {
  project_info: { project_number: string; project_id: string };
  client: {
    client_info: { mobilesdk_app_id: string; android_client_info: { package_name: string } };
    api_key: { current_key: string }[];
  }[];
}

/** The string resources Firebase needs for push, as the google-services plugin names them */
export function firebaseValues(json: string, app = 'com.ensydo.app'): Record<string, string> {
  const file = JSON.parse(json) as GoogleServices;
  const client = file.client.find((c) => c.client_info.android_client_info.package_name === app);
  if (!client) throw new Error(`google-services.json has no app ${app}`);
  return {
    google_app_id: client.client_info.mobilesdk_app_id,
    gcm_defaultSenderId: file.project_info.project_number,
    google_api_key: client.api_key[0]!.current_key,
    project_id: file.project_info.project_id,
  };
}

/** Whether the table has exactly this string: both formats write its length in the byte before it */
function has(table: Buffer, text: string): boolean {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length > 127) throw new Error(`too long to look for: ${text}`);
  return table.includes(Buffer.concat([Buffer.from([bytes.length]), bytes]));
}

/** The names in `values` that the resource table lacks, or has without their value */
export function missingValues(table: Buffer, values: Record<string, string>): string[] {
  return Object.entries(values)
    .filter(([name, value]) => !has(table, name) || !has(table, value))
    .map(([name]) => name);
}

/** The resource table of an APK or an App Bundle */
function resourceTable(file: string): Buffer {
  const entry = file.endsWith('.aab') ? 'base/resources.pb' : 'resources.arsc';
  return execFileSync('unzip', ['-p', file, entry], { maxBuffer: 256 << 20 });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const files = process.argv.slice(2);
  if (!files.length) throw new Error('usage: check-firebase.ts <apk or aab>...');
  const values = firebaseValues(readFileSync(SOURCE, 'utf8'));
  let bad = false;
  for (const file of files) {
    const missing = missingValues(resourceTable(file), values);
    if (missing.length) {
      bad = true;
      console.error(
        `${file} lacks Firebase's ${missing.join(', ')}: push through Google can't start`,
      );
    } else console.log(`${file}: Firebase's values are in it`);
  }
  if (bad) process.exit(1);
}
