import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { requiredFeatures, restrictingFeatures } from './check-features';

// `aapt2 dump badging` of v0.655.0's -play.aab (its base module), the bundle Play warned about
// (JbH78Bzq): ML Kit's scanner activity locked to portrait implied a required portrait screen.
const v0655 = `package: name='com.ensydo.app' versionCode='2369' versionName='0.655.0'
minSdkVersion:'24'
feature-group: label=''
  uses-feature: name='android.hardware.faketouch'
  uses-implied-feature: name='android.hardware.faketouch' reason='default feature for all apps'
  uses-feature: name='android.hardware.microphone'
  uses-implied-feature: name='android.hardware.microphone' reason='requested android.permission.RECORD_AUDIO permission'
  uses-feature: name='android.hardware.screen.portrait'
  uses-implied-feature: name='android.hardware.screen.portrait' reason='one or more activities have specified a portrait orientation'
provides-component:'app-widget'
`;

describe('restricting features in a bundle’s badging', () => {
  it('finds the portrait screen v0.655.0 implied through the scanner', () => {
    expect(restrictingFeatures(v0655)).toEqual([
      {
        name: 'android.hardware.screen.portrait',
        reason: 'one or more activities have specified a portrait orientation',
      },
    ]);
  });

  it('lists every required feature, declared or implied', () => {
    expect(requiredFeatures(v0655).map((f) => f.name)).toEqual([
      'android.hardware.faketouch',
      'android.hardware.microphone',
      'android.hardware.screen.portrait',
    ]);
  });

  it('passes the bundle with the portrait screen declared optional', () => {
    // The same lines of a -play.aab built with src/play/AndroidManifest.xml's
    // `required="false"`: the scanner activity is still locked to portrait.
    const fixed = `package: name='com.ensydo.app' versionCode='1' versionName='0.0.0-test'
feature-group: label=''
  uses-feature-not-required: name='android.hardware.screen.portrait'
  uses-feature: name='android.hardware.faketouch'
  uses-implied-feature: name='android.hardware.faketouch' reason='default feature for all apps'
  uses-feature: name='android.hardware.microphone'
  uses-implied-feature: name='android.hardware.microphone' reason='requested android.permission.RECORD_AUDIO permission'
`;
    expect(restrictingFeatures(fixed)).toEqual([]);
    expect(requiredFeatures(fixed).map((f) => f.name)).toEqual([
      'android.hardware.faketouch',
      'android.hardware.microphone',
    ]);
  });

  it('flags a required feature someone declared, with no reason', () => {
    const declared = `${v0655}  uses-feature: name='android.hardware.telephony'\n`;
    expect(restrictingFeatures(declared).map((f) => f.name)).toEqual([
      'android.hardware.screen.portrait',
      'android.hardware.telephony',
    ]);
    expect(restrictingFeatures(declared)[1]!.reason).toBeUndefined();
  });
});

describe('the release', () => {
  it('checks the Play bundle right after building it, before it reaches Play', () => {
    const workflow = readFileSync(
      new URL('../../../.github/workflows/release.yml', import.meta.url),
      'utf8',
    );
    // The Gradle call, whatever flags it takes before the task (ojAoH0NY's pins and mirror).
    const bundle = workflow.search(/\.\/gradlew --no-daemon [^\n]*:app:bundlePlayRelease\b/);
    const check = workflow.indexOf('scripts/check-features.ts', bundle);
    expect(bundle).toBeGreaterThan(0);
    expect(check).toBeGreaterThan(bundle);
    expect(check).toBeLessThan(workflow.indexOf('name: android-unsigned-phone', bundle));
  });
});
