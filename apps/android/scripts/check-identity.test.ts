import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// check-identity.sh on what aapt2 prints of an APK (a stand-in prints it here).
const script = new URL('./check-identity.sh', import.meta.url).pathname;

const label = (name: string) =>
  `application-label:'${name}'\napplication-label-de:'${name}'\napplication: label='${name}' icon='res/a.xml'\nlaunchable-activity: name='com.ensydo.app.MainActivity'  label='${name}' icon=''\n`;
const TEXTS = `    resource 0x7f0e0001 string/native_check\n      () "On this phone"\n      (de) "Auf diesem Handy"\n`;
const attr = (name: string, value: string) =>
  `        A: http://schemas.android.com/apk/res/android:${name}(0x01010018)="${value}" (Raw: "${value}")\n`;
const MANIFEST =
  `      E: activity (line=9)\n${attr('name', 'com.ensydo.nativeapp.MainActivity')}` +
  `      E: provider (line=20)\n${attr('authorities', 'com.ensydo.app.files')}`;

function run(over: { id?: string; badging?: string; resources?: string; manifest?: string } = {}) {
  const bin = mkdtempSync(join(tmpdir(), 'identity-'));
  const put = (name: string, text: string) => writeFileSync(join(bin, name), text);
  put('packagename', `${over.id ?? 'com.ensydo.app'}\n`);
  put('badging', over.badging ?? label('Ensydo'));
  put('resources', over.resources ?? TEXTS);
  put('xmltree', over.manifest ?? MANIFEST);
  put('aapt2', `#!/usr/bin/env bash\ncat "${bin}/$2"\n`);
  chmodSync(join(bin, 'aapt2'), 0o755);
  const r = spawnSync('bash', [script, 'app.apk'], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, BUILD_TOOLS: bin },
  });
  return { status: r.status, stderr: r.stderr };
}

describe('check-identity.sh (as com.ensydo.app nothing names the app beside it)', () => {
  it('passes both builds under their own names', () => {
    const update = run();
    expect(update.status, update.stderr).toBe(0);
    const beside = run({ id: 'com.ensydo.nativeapp', badging: label('Ensydo Native') });
    expect(beside.status, beside.stderr).toBe(0);
    // An activity without its own label has the application's; aapt2 prints it empty.
    const inherits = label('Ensydo').replace(/(launchable-activity:.*label=)'Ensydo'/, "$1''");
    expect(inherits).toContain("label=''");
    const inherited = run({ badging: inherits });
    expect(inherited.status, inherited.stderr).toBe(0);
  });

  it('refuses the other name, in one language too', () => {
    expect(run({ badging: label('Ensydo Native') }).stderr).toMatch(/is called: Ensydo Native/);
    const german = label('Ensydo').replace("de:'Ensydo'", "de:'Ensydo Native'");
    expect(run({ badging: german }).status).toBe(1);
    expect(run({ id: 'com.ensydo.nativeapp' }).status).toBe(1);
    expect(run({ badging: '' }).status).toBe(1);
    expect(run({ badging: label('') }).status).toBe(1);
    const launcher = label('Ensydo').replace(/(launchable-activity:.*label=)'Ensydo'/, "$1'Other'");
    expect(run({ badging: launcher }).status).toBe(1);
  });

  it('refuses a text that speaks of the native app', () => {
    const r = run({ resources: `${TEXTS}      () "Not in the native app yet"\n` });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('Not in the native app yet');
  });

  it("refuses its ID in a provider, a link or a permission, not in a component's class", () => {
    for (const left of [
      attr('authorities', 'com.ensydo.nativeapp.files'),
      attr('scheme', 'com.ensydo.nativeapp'),
      `      E: uses-permission (line=3)\n${attr('name', 'com.ensydo.nativeapp.WAKE')}`,
    ]) {
      const r = run({ manifest: MANIFEST + left });
      expect(r.status, left).toBe(1);
      expect(r.stderr).toMatch(/still names com\.ensydo\.nativeapp/);
    }
  });

  it('refuses another app', () => {
    expect(run({ id: 'com.example' }).status).toBe(1);
  });
});
