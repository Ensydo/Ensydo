import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// sign.sh, release.yml's `android-sign` (the keys never meet pnpm install or Gradle), with stand-ins
// for zipalign, apksigner and jarsigner that log their calls and what the keystore held then.
const script = new URL('./sign.sh', import.meta.url).pathname;

const stub = (log: string) => `#!/usr/bin/env bash
tool=$(basename "$0"); args=("$@")
ks=; for ((i = 0; i < \${#args[@]}; i++)); do
  case "\${args[i]}" in --ks|-keystore) ks=\${args[i+1]} ;; esac
done
echo "$tool $* | ks=$([ -n "$ks" ] && cat "$ks") pass=$APK_KEYSTORE_PASSWORD/$UPLOAD_KEYSTORE_PASSWORD" >> ${log}
case "$tool:$1" in
  zipalign:*) cp "\${args[-2]}" "\${args[-1]}" ;;
  apksigner:sign) for ((i = 0; i < \${#args[@]}; i++)); do [ "\${args[i]}" = --out ] && out=\${args[i+1]}; done
    { cat "\${args[-1]}"; echo signed-apk; } > "$out" ;;
  apksigner:verify) [ -z "$BREAK_VERIFY" ] && grep -q signed-apk "\${args[-1]}" &&
    for c in $SIGNERS; do echo "Signer #1 certificate SHA-256 digest: $c"; done ;;
  jarsigner:-verify) grep -q signed-aab "$2" && echo "jar verified." ;;
  jarsigner:*) for ((i = 0; i < \${#args[@]}; i++)); do [ "\${args[i]}" = -signedjar ] && out=\${args[i+1]} && in=\${args[i+2]}; done
    { cat "$in"; echo signed-aab; } > "$out" ;;
esac
`;

function run(env: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'sign-'));
  const bin = join(dir, 'bin');
  const log = join(dir, 'calls.log');
  mkdirSync(bin);
  for (const tool of ['zipalign', 'apksigner', 'jarsigner']) {
    writeFileSync(join(bin, tool), stub(log));
    chmodSync(join(bin, tool), 0o755);
  }
  mkdirSync(join(dir, 'in'));
  for (const f of ['e-play.apk', 'e-wear.apk', 'e-play.aab', 'e-play-mapping.txt.gz'])
    writeFileSync(join(dir, 'in', f), `${f}\n`);
  const r = spawnSync('bash', [script, join(dir, 'in'), join(dir, 'out')], {
    encoding: 'utf8',
    env: { PATH: `${bin}:${process.env.PATH}`, TMPDIR: dir, ...env },
  });
  const out = join(dir, 'out');
  return {
    status: r.status,
    stderr: r.stderr,
    calls: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [],
    files: existsSync(out) ? readdirSync(out).sort() : [],
    read: (f: string) => readFileSync(join(out, f), 'utf8'),
    // Only the output and the stand-ins are left: the keystores' temp dir is gone.
    left: readdirSync(dir).sort(),
  };
}

const b64 = (s: string) => Buffer.from(s).toString('base64');
const CERT = '5a'.repeat(32);
const APP = {
  APK_KEYSTORE_B64: b64('app-key'),
  APK_KEYSTORE_PASSWORD: 'store-pass-x',
  APK_CERT_SHA256: CERT,
  SIGNERS: CERT,
};
const UPLOAD = { UPLOAD_KEYSTORE_B64: b64('upload-key'), UPLOAD_KEYSTORE_PASSWORD: 'key-pass-y' };

describe('sign.sh (the release signs apart from the build)', () => {
  it('signs APKs with the app key and bundles with the upload key, copies the rest', () => {
    const r = run({ ...APP, ...UPLOAD });
    expect(r.status, r.stderr).toBe(0);
    expect(r.files).toEqual(['e-play-mapping.txt.gz', 'e-play.aab', 'e-play.apk', 'e-wear.apk']);
    expect(r.read('e-play.apk')).toBe('e-play.apk\nsigned-apk\n');
    expect(r.read('e-wear.apk')).toBe('e-wear.apk\nsigned-apk\n');
    expect(r.read('e-play.aab')).toBe('e-play.aab\nsigned-aab\n');
    expect(r.read('e-play-mapping.txt.gz')).toBe('e-play-mapping.txt.gz\n');
    const signs = r.calls.filter((c) => /^(apksigner sign|jarsigner -keystore)/.test(c));
    expect(signs).toHaveLength(3);
    for (const c of signs.filter((x) => x.startsWith('apksigner')))
      expect(c).toMatch(/--ks-key-alias ensydo .*\| ks=app-key /);
    expect(signs.find((c) => c.startsWith('jarsigner'))).toMatch(/ upload \| ks=upload-key /);
    // Aligned before signing, each APK; passwords only through the environment (with hyphens, so
    // no random temp name in the command can hold one, nooVuOZ3).
    expect(r.calls.filter((c) => c.startsWith('zipalign -P 16 -f 4 '))).toHaveLength(2);
    for (const c of signs) expect(c.split(' | ')[0]).not.toMatch(/store-pass-x|key-pass-y/);
    expect(r.left).toEqual(['bin', 'calls.log', 'in', 'out']);
  });

  it('leaves the bundles out without the upload key', () => {
    const r = run(APP);
    expect(r.status, r.stderr).toBe(0);
    expect(r.files).toEqual(['e-play-mapping.txt.gz', 'e-play.apk', 'e-wear.apk']);
    expect(r.calls.some((c) => c.startsWith('jarsigner'))).toBe(false);
  });

  it('stops without the app key, signing nothing', () => {
    const r = run(UPLOAD);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/no Android signing secrets/);
    expect(r.files).toEqual([]);
    expect(r.calls).toEqual([]);
  });

  it('stops when a signature does not verify', () => {
    const r = run({ ...APP, ...UPLOAD, BREAK_VERIFY: '1' });
    expect(r.status).not.toBe(0);
    expect(r.left).toEqual(['bin', 'calls.log', 'in', 'out']);
  });

  it.each([
    ['another key', 'b7'.repeat(32)],
    ['a second signer', `${CERT} ${'b7'.repeat(32)}`],
    ['no certificate named', ''],
  ])("stops on an APK that isn't signed by our certificate alone: %s", (_, SIGNERS) => {
    const r = run({ ...APP, ...UPLOAD, SIGNERS });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/is signed by .*, not by 5a5a/);
    expect(r.files.filter((f) => f.endsWith('.apk'))).toEqual([]);
    expect(r.left).toEqual(['bin', 'calls.log', 'in', 'out']);
  });

  it('stops without the certificate to expect, signing nothing', () => {
    const r = run({ ...APP, ...UPLOAD, APK_CERT_SHA256: '' });
    expect(r.status).toBe(1);
    expect(r.calls).toEqual([]);
  });
});
