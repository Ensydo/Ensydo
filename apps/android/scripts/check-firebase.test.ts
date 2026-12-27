import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { firebaseValues, missingValues } from './check-firebase';

const source = readFileSync(
  new URL('../android/app/src/play/google-services.json', import.meta.url),
  'utf8',
);
const values = firebaseValues(source);

/** Strings as both resource tables hold them: each after its length */
const table = (strings: string[]) =>
  Buffer.concat(strings.flatMap((s) => [Buffer.from([0, s.length]), Buffer.from(s)]));

describe('check-firebase (the Play files can start Firebase, YubVtrVn)', () => {
  it("takes the app's values from google-services.json", () => {
    expect(Object.keys(values)).toEqual([
      'google_app_id',
      'gcm_defaultSenderId',
      'google_api_key',
      'project_id',
    ]);
    expect(values.google_app_id).toContain(values.gcm_defaultSenderId);
    expect(() => firebaseValues(source, 'com.ensydo.nativeapp')).toThrow(/no app/);
  });

  it('is content with every name and value there', () => {
    expect(missingValues(table(Object.entries(values).flat()), values)).toEqual([]);
  });

  it('names every one a build without the file lacks', () => {
    expect(missingValues(table(['app_name', 'Ensydo']), values)).toEqual(Object.keys(values));
  });

  it('sees a value the shrinker emptied, and no other string that holds it', () => {
    const emptied = Object.entries(values).flatMap(([name, value]) =>
      name === 'project_id' ? [name, '', 'ensydo.com'] : [name, value],
    );
    expect(missingValues(table(emptied), values)).toEqual(['project_id']);
  });

  it('runs in the release on the APK and the bundle, before they are handed on', () => {
    const workflow = readFileSync(
      new URL('../../../.github/workflows/release.yml', import.meta.url),
      'utf8',
    );
    const check = workflow.indexOf(
      'node apps/android/scripts/check-firebase.ts native-files/*-play.apk native-files/*-play.aab',
    );
    expect(check).toBeGreaterThan(workflow.indexOf(':app:bundlePlayRelease'));
    expect(check).toBeLessThan(workflow.indexOf('name: android-unsigned-phone'));
  });
});
