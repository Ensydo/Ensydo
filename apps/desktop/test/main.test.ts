import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findLink, isAppUrl, isWebUrl } from '../src/links';
import {
  contentSecurityPolicy,
  contentType,
  resolveAsset,
  serveFile,
  untypedExtensions,
} from '../src/serve';
import { open, seal, type SafeStorage } from '../src/vault';

describe('serving the web build', () => {
  const root = mkdtempSync(join(tmpdir(), 'desktop-web-'));
  mkdirSync(join(root, '_app'));
  writeFileSync(join(root, 'index.html'), '<!doctype html>');
  writeFileSync(join(root, '_app/start.js'), '');

  it("serves the build's files, and index.html for the app's routes", () => {
    expect(resolveAsset(root, 'app://local/_app/start.js')).toBe(join(root, '_app/start.js'));
    expect(resolveAsset(root, 'app://local/')).toBe(join(root, 'index.html'));
    expect(resolveAsset(root, 'app://local/l/abc?x=1')).toBe(join(root, 'index.html'));
    expect(resolveAsset(root, 'app://local/_app')).toBe(join(root, 'index.html'));
  });

  it('serves nothing outside the build, and no stale assets', () => {
    // The URL parser takes these to /etc/passwd: an app route.
    expect(resolveAsset(root, 'app://local/../../etc/passwd')).toBe(join(root, 'index.html'));
    expect(resolveAsset(root, 'app://local/%2e%2e/%2e%2e/etc/passwd')).toBe(
      join(root, 'index.html'),
    );
    // An encoded slash isn't parsed away, but decoded it would leave the build.
    expect(resolveAsset(root, 'app://local/..%2fsecret.txt')).toBeNull();
    expect(resolveAsset(root, 'app://local/_app/gone.js')).toBeNull();
  });

  it('answers with the file, its type and the given headers', async () => {
    writeFileSync(join(root, '_app/data.wasm'), new Uint8Array([0, 97, 115, 109]));
    const res = await serveFile(join(root, '_app/data.wasm'), {
      'X-Content-Type-Options': 'nosniff',
    });
    expect(res.status).toBe(200);
    // Streaming compiles need it, and with nosniff nothing else would run as a script.
    expect(res.headers.get('Content-Type')).toBe('application/wasm');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([0, 97, 115, 109]);
    const page = await serveFile(join(root, 'index.html'), {});
    expect(await page.text()).toBe('<!doctype html>');
    expect(page.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
  });

  it('gives every file of the build a type, scripts a script one', () => {
    expect(contentType('/w/_app/immutable/chunks/a.B3x.js')).toMatch(/^text\/javascript/);
    expect(contentType('/w/pdf.worker.MJS')).toMatch(/^text\/javascript/);
    expect(contentType('/w/_app/immutable/assets/0.css')).toMatch(/^text\/css/);
    expect(contentType('/w/fonts/inter.woff2')).toBe('font/woff2');
    expect(contentType('/w/standard_fonts/a.pfb')).toBe('application/octet-stream');
  });

  it('finds the kinds of files a build would serve without a type', () => {
    expect(
      untypedExtensions(['a.js', 'b.CSS', 'standard_fonts/x.pfb', 'db-version', 'eng.gz.0.bin']),
    ).toEqual([]);
    expect(untypedExtensions(['a.js', 'pic.heic', 'other.heic', 'x.map'])).toEqual([
      '.heic',
      '.map',
    ]);
  });

  it('answers 404 for a file gone since it was found', async () => {
    expect((await serveFile(join(root, 'gone.js'), {})).status).toBe(404);
  });

  it("lets only the bundle's scripts run, and the API be anywhere", () => {
    const csp = contentSecurityPolicy(["'sha256-abc'"]);
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval' 'sha256-abc'");
    expect(csp).toContain("connect-src 'self' https: http:");
    expect(csp).toContain("object-src 'none'");
    // Pictures and sound are the app's own, or opened on the device: nothing in a task can make
    // the app call another server for one.
    expect(csp).toContain("img-src 'self' data: blob:;");
    expect(csp).toContain("media-src 'self' blob:;");
    // No form sends anywhere else.
    expect(csp).toContain("form-action 'self'");
  });
});

describe('links', () => {
  it('finds the ensydo:// link among the arguments', () => {
    expect(findLink(['/usr/bin/app', '--flag', 'ensydo://auth?code=1'])).toBe(
      'ensydo://auth?code=1',
    );
    expect(findLink(['/usr/bin/app', '--quick-add'])).toBeUndefined();
  });

  it("knows the app's own pages, though Node gives their origin as null", () => {
    expect(new URL('app://local/').origin).toBe('null');
    expect(isAppUrl('app://local/')).toBe(true);
    expect(isAppUrl('app://local/l/abc')).toBe(true);
    expect(isAppUrl('app://localhost/')).toBe(false);
    expect(isAppUrl('app://local.evil/')).toBe(false);
    expect(isAppUrl('https://local/')).toBe(false);
    expect(isAppUrl(undefined)).toBe(false);
  });

  it('lets only web pages leave for the system browser', () => {
    expect(isWebUrl('https://app.ensydo.com/x')).toBe(true);
    expect(isWebUrl('mailto:a@b.c')).toBe(true);
    expect(isWebUrl('file:///etc/passwd')).toBe(false);
    expect(isWebUrl('javascript:alert(1)')).toBe(false);
    expect(isWebUrl('not a url')).toBe(false);
  });
});

describe('the vault', () => {
  /** safeStorage: `key` stands for the keyring's key; another one can't decrypt. */
  const storage = (backend: string, key = 'K', available = true): SafeStorage => ({
    isEncryptionAvailable: () => available,
    getSelectedStorageBackend: () => backend,
    encryptString: (plain) => Buffer.from(`${key}|${plain}`),
    decryptString: (buf) => {
      const [k, plain] = buf.toString().split('|');
      if (k !== key) throw new Error('bad key');
      return plain!;
    },
  });

  it('seals with the keyring and opens again', () => {
    const sealed = seal(storage('gnome_libsecret'), 'secret', 'linux')!;
    expect(sealed.startsWith('ks1:')).toBe(true);
    expect(open(storage('gnome_libsecret'), sealed, 'linux')).toEqual({ plain: 'secret' });
    expect(open(storage('dpapi'), seal(storage('dpapi'), 'x', 'win32')!, 'win32')).toEqual({
      plain: 'x',
    });
  });

  it("is gone with another keyring's key", () => {
    const sealed = seal(storage('kwallet6'), 'secret', 'linux')!;
    expect(open(storage('kwallet6', 'other'), sealed, 'linux')).toEqual({ gone: true });
  });

  it("seals nothing without a keyring, and doesn't call a sealed value gone then", () => {
    expect(seal(storage('basic_text'), 'secret', 'linux')).toBeNull();
    expect(seal(storage('gnome_libsecret', 'K', false), 'secret', 'linux')).toBeNull();
    const sealed = seal(storage('gnome_libsecret'), 'secret', 'linux')!;
    expect(open(storage('basic_text'), sealed, 'linux')).toHaveProperty('error');
    expect(open(storage('gnome_libsecret', 'K', false), sealed, 'linux')).toHaveProperty('error');
    expect(open(storage('gnome_libsecret'), 'plain', 'linux')).toHaveProperty('error');
  });
});
