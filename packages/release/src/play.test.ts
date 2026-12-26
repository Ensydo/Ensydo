import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Release } from './common.ts';
import * as play from './play.ts';
import { releaseNotes } from './release-notes.ts';

const BODY = `ensydo 0.653.0, built from f4c5e38: the server image \`forge.example/owner/ensydo:0.653.0\`, the Android app, the browser extensions and the CLI.

Android: install the APK (outside Google Play the app offers new ones in its account menu).

## Changes since v0.652.0

### Features

- **web:** a subtask moved to another section shows there, still its subtask (3sjHeZGe)
- **web:** save the recovery key as a PDF made on the device (cUJpCkXq)
- **android:** snooze reminders for 15 min (rJejDmGO, aT1LO9WT)
- see [the docs](https://example.com/docs) for \`ensydo\` *now* (Settings)

### Performance

- **release:** the release tool uploads the bundles one at a time

And 3 internal change(s): tests, refactoring, tooling, docs.

ensydo-build: 2324`;

const asset = (name: string, id = 1) => ({
  id,
  name,
  browser_download_url: `https://github.com/o/ensydo/releases/download/v0.653.0/${name}`,
});
const PHONE = 'ensydo-0.653.0-f4c5e38-play.aab';
const WEAR = 'ensydo-0.653.0-f4c5e38-wear.aab';
const rel = (...names: string[]): Release => ({
  id: 7,
  tag_name: 'v0.653.0',
  name: 'ensydo 0.653.0',
  body: BODY,
  prerelease: false,
  assets: names.map((n, i) => asset(n, i)),
});

describe('bundlesOf', () => {
  it('finds the phone and the watch bundle with their versionCodes', () => {
    expect(play.bundlesOf(rel('ensydo-0.653.0-f4c5e38-play.apk', WEAR, PHONE))).toEqual([
      { kind: 'phone', name: PHONE, code: 2324 },
      { kind: 'wear', name: WEAR, code: 100_002_324 },
    ]);
  });

  it('is empty for a release without bundles, and refuses bundles without a build number', () => {
    expect(play.bundlesOf(rel('ensydo-0.653.0-f4c5e38-play.apk'))).toEqual([]);
    expect(() => play.bundlesOf({ ...rel(PHONE), body: 'no build' })).toThrow(/ensydo-build/);
  });
});

describe('uploadFirst', () => {
  const SHA = 'f4c5e38aaaa';
  const dirWith = (...names: string[]) => {
    const dir = mkdtempSync(join(tmpdir(), 'play-first-'));
    for (const n of names) writeFileSync(join(dir, n), '2324');
    return dir;
  };
  const first = (dir: string, p: ReturnType<typeof fakePlay>, key: string | undefined = 'S0VZ') =>
    play.uploadFirst(
      { tag: 'v0.653.0', sha: SHA, build: 2324, dir },
      { key, edits: async () => p.edits, body: BODY, log: () => {} },
    );

  it('puts the phone’s bundle on the internal track, and the release after it only sets the track', async () => {
    const p = fakePlay();
    await first(dirWith(PHONE), p);
    expect(p.calls.map((c) => c.split(' {')[0])).toEqual([
      'insert',
      'tracks e1',
      'bundles e1',
      `upload e1 ${PHONE}`,
      'setTrack e1 internal',
      'commit e1',
    ]);
    // The same commit's release, built anew: another file, the same versionCode.
    p.calls.length = 0;
    const r = await run(rel(PHONE), p);
    expect(r.result).toBe('done');
    expect(p.calls).toEqual([
      'insert',
      'tracks e2',
      'bundles e2',
      `setTrack e2 internal {"name":"0.653.0","versionCodes":["2324"],"status":"completed",${NOTES}}`,
      'commit e2',
    ]);
  });

  it('also when Play took the versionCode but doesn’t list it', async () => {
    const p = fakePlay();
    const upload = p.edits.upload;
    p.edits.upload = async (...a) => {
      await upload(...a);
      throw new Error('Version code 2324 has already been used.');
    };
    const r = await run(rel(PHONE), p);
    expect(r.result).toBe('done');
    expect(r.logs).toContain(
      `::warning::${PHONE}: Play took versionCode 2324 before, using that bundle`,
    );
    expect(p.calls.at(-1)).toBe('commit e1');
  });

  it('refuses anything but that one bundle, and a missing key', async () => {
    const p = fakePlay();
    await expect(first(dirWith(), p)).rejects.toThrow('has nothing, not only');
    await expect(first(dirWith(PHONE, WEAR), p)).rejects.toThrow('not only');
    await expect(first(dirWith(PHONE.replace('.aab', '.apk')), p)).rejects.toThrow('not only');
    await expect(first(dirWith(PHONE), p, '')).rejects.toThrow('nothing went to Google Play');
    expect(p.calls).toEqual([]);
    await expect(first(dirWith(PHONE), fakePlay({ fail: 'commit' }))).rejects.toThrow(
      `Google Play, ${PHONE}: commit broke`,
    );
  });
});

describe('signedBy', () => {
  const known = play.knownCerts();
  const [ours, old] = [...known.keys()] as [string, string];
  const colons = (h: string) => h.toUpperCase().match(/../g)!.join(':');
  const ask = async (certs: play.CertDeps['certs'], key: string | undefined = 'S0VZ') => {
    const waits: number[] = [];
    const r = await play.signedBy(7, {
      key,
      certs,
      known,
      wait: async (ms) => waits.push(ms),
    });
    return { ...r, waits: waits.length };
  };

  it('names the certificate, however Play writes it', async () => {
    expect([...known.values()]).toEqual(['RELEASE_CERT_SHA256', 'OLD_RELEASE_CERT_SHA256']);
    for (const form of [ours, colons(ours), Buffer.from(ours, 'hex').toString('base64')])
      expect(await ask(async () => [form])).toEqual({
        checked: true,
        text: `Play's signing key: ${colons(ours)} is RELEASE_CERT_SHA256`,
        waits: 0,
      });
    expect((await ask(async () => [old])).text).toMatch(/ is OLD_RELEASE_CERT_SHA256$/);
    expect((await ask(async () => ['ab'.repeat(32)])).text).toMatch(/ is ANOTHER certificate, /);
    expect((await ask(async () => [ours, 'ab'.repeat(32), ours])).text).toMatch(
      /^Play's signing key: 2 keys\. .* is RELEASE_CERT_SHA256; .* is ANOTHER /,
    );
  });

  it('says NOT CHECKED when Play doesn’t answer, never that it’s the same', async () => {
    const denied = await ask(async () => {
      throw new Error('The caller does not have permission');
    });
    expect(denied).toMatchObject({ checked: false, waits: 0 });
    expect(denied.text).toContain('NOT CHECKED (The caller does not have permission)');
    expect(await ask(async () => [])).toMatchObject({ checked: false, waits: 5 });
    expect(await ask(async () => [ours], '')).toMatchObject({ checked: false });
    // One key read and one not is no answer either.
    for (const odd of ['', 'abc'])
      expect(await ask(async () => [ours, odd])).toMatchObject({ checked: false });
  });

  it('waits for Play to make the APKs', async () => {
    let n = 0;
    const r = await ask(async () => {
      if (++n === 1) throw new Error('not found');
      return n < 3 ? [] : [ours];
    });
    expect(r).toMatchObject({ checked: true, waits: 2 });
  });
});

describe('trackFor', () => {
  it('takes the internal track the app has, the watch its Wear OS one', () => {
    expect(play.trackFor('phone', ['production', 'qa', 'wear:qa'])).toBe('qa');
    expect(play.trackFor('phone', ['internal', 'qa'])).toBe('internal');
    expect(play.trackFor('wear', ['internal', 'wear:qa'])).toBe('wear:qa');
    // Not listed (no release on it yet): the first name, and Play answers on tracks.update.
    expect(play.trackFor('wear', ['internal', 'production'])).toBe('wear:internal');
    expect(play.trackFor('phone', [])).toBe('internal');
  });
});

describe('playNotes', () => {
  it("takes the changes users see from release-notes.ts's text, not the internal ones folded under them", () => {
    const body = releaseNotes({
      version: '1.1.0',
      sha: 'abcdef0',
      prev: 'v1.0.0',
      image: 'ghcr.io/o/r',
      web: 'https://github.com/o/r',
      build: 7,
      commits: [
        { subject: 'feat(web): a thing (AbCd1234)', body: '' },
        { subject: 'test: more tests', body: '' },
        { subject: 'chore(android): bump gradle', body: '' },
      ],
    });
    expect(play.playNotes(body, '1.1.0')).toBe('• A thing');
    expect(
      play.playNotes(
        releaseNotes({
          version: '0.1.0',
          sha: 'a',
          prev: '',
          image: 'i',
          web: 'w',
          build: 1,
          commits: [{ subject: 'fix: b', body: '' }],
        }),
        '0.1.0',
      ),
    ).toBe('• B');
  });

  it('lists the changes users see, without scopes, task codes or markdown', () => {
    expect(play.playNotes(BODY, '0.653.0')).toBe(
      [
        '• A subtask moved to another section shows there, still its subtask',
        '• Save the recovery key as a PDF made on the device',
        '• Snooze reminders for 15 min',
        '• See the docs for ensydo now (Settings)',
      ].join('\n'),
    );
  });

  it("leaves the native app's lines out of the main app's notes until it is the main app", () => {
    const info = {
      ...{ version: '1.1.0', sha: 'abcdef0', prev: 'v1.0.0', image: 'i', web: 'w', build: 7 },
      commits: [
        {
          subject: 'feat(android): only there',
          body: '',
          files: ['apps/android/native/app/src/main/A.kt'],
        },
        { subject: 'fix: for everyone', body: '', files: ['apps/web/src/a.ts'] },
        { subject: 'test: more', body: '', files: [] },
      ],
    };
    const apart = releaseNotes({ ...info, apart: true });
    expect(play.playNotes(apart, '1.1.0')).toBe('• For everyone');
    expect(play.playNotes(apart, '1.1.0', 'native')).toBe('• Only there\n• For everyone');
    const only = releaseNotes({ ...info, apart: true, commits: info.commits.slice(0, 1) });
    expect(play.playNotes(only, '1.1.0')).toBe('Ensydo 1.1.0: small fixes and improvements.');
    // After the switch there is no such section, and the main app is the native one.
    expect(play.playNotes(releaseNotes(info), '1.1.0')).toBe('• Only there\n• For everyone');
  });

  it('stays within Play’s limit, cut at a whole line', () => {
    const many = Array.from({ length: 40 }, (_, i) => `- **web:** change number ${i} of many`);
    const notes = play.playNotes(`## Changes since v1\n\n${many.join('\n')}\n`, '1.0.0');
    expect(notes.length).toBeLessThanOrEqual(play.NOTES_MAX);
    expect(notes.split('\n').at(-1)).toBe('• …and more');
    expect(notes.split('\n').slice(0, -1)).toEqual(
      many.slice(0, notes.split('\n').length - 1).map((l) => `• C${l.slice(12)}`),
    );
    const long = play.playNotes(`## Changes since v1\n\n- ${'x'.repeat(600)}\n`, '1.0.0');
    expect(long.length).toBe(play.NOTES_MAX);
  });

  it('says something for a release with only internal changes', () => {
    expect(play.playNotes('## Changes since v1\n\n- **release:** faster\n', '1.2.3')).toBe(
      'Ensydo 1.2.3: small fixes and improvements.',
    );
  });
});

/** A fake Play: the calls in order, bundles it has, tracks, and calls that fail */
function fakePlay(o: { has?: number[]; tracks?: string[]; code?: number; fail?: string } = {}) {
  const calls: string[] = [];
  const has = [...(o.has ?? [])];
  let n = 0;
  const step = async <T>(name: string, value: T): Promise<T> => {
    calls.push(name);
    if (o.fail && name.startsWith(o.fail)) throw new Error(`${o.fail} broke`);
    return value;
  };
  const edits: play.Edits = {
    insert: () => step('insert', `e${++n}`),
    bundles: (e) => step(`bundles ${e}`, has),
    upload: async (e, file) => {
      const code = o.code ?? Number(readFileSync(file, 'utf8'));
      await step(`upload ${e} ${file.split('/').pop()}`, 0);
      has.push(code);
      return code;
    },
    tracks: (e) => step(`tracks ${e}`, o.tracks ?? ['production', 'internal', 'wear:internal']),
    setTrack: (e, t, r) => step(`setTrack ${e} ${t} ${JSON.stringify(r)}`, undefined),
    deobfuscation: async (e, code, file) =>
      step(`deobfuscation ${e} ${code} ${readFileSync(file, 'utf8')}`, undefined),
    validate: (e) => step(`validate ${e}`, undefined),
    commit: (e) => step(`commit ${e}`, undefined),
    remove: (e) => step(`remove ${e}`, undefined),
  };
  return { edits, calls };
}

/** The step against a fake GitHub and Play; the "downloaded" files hold their versionCode */
async function run(
  release: Release | null,
  play_: ReturnType<typeof fakePlay>,
  o: { key?: string; dry?: boolean } = {},
) {
  const logs: string[] = [];
  const keys: string[] = [];
  const result = await play
    .upload('v0.653.0', {
      release: async () => release,
      key: 'key' in o ? o.key : 'S0VZ',
      edits: async (k) => (keys.push(k), play_.edits),
      fetchFile: async (url, dir, name) => {
        const { writeFileSync } = await import('node:fs');
        const file = join(dir, name);
        writeFileSync(file, name.endsWith('-wear.aab') ? '100002324' : '2324');
        expect(url).toMatch(new RegExp(`/${name}$`));
        return file;
      },
      dry: !!o.dry,
      log: (l) => logs.push(l),
    })
    .catch((e: Error) => e);
  return { result, logs, keys };
}

const NOTES =
  '"releaseNotes":[{"language":"en-US","text":"• A subtask moved to another section shows there, still its subtask\\n• Save the recovery key as a PDF made on the device\\n• Snooze reminders for 15 min\\n• See the docs for ensydo now (Settings)"}]';

describe('upload', () => {
  it('skips without the key, and touches neither GitHub nor Play', async () => {
    const p = fakePlay();
    for (const key of [undefined, '']) {
      const r = await run(null, p, { key });
      expect(r.result).toBe('skipped');
      expect(r.logs).toEqual(['no PLAY_SERVICE_ACCOUNT_B64 secret: not uploading to Google Play']);
    }
    expect(p.calls).toEqual([]);
  });

  it('puts each bundle onto its internal track in an edit of its own, named after the version', async () => {
    const p = fakePlay();
    const r = await run(rel(PHONE, WEAR), p);
    expect(r.result).toBe('done');
    expect(r.keys).toEqual(['S0VZ']);
    expect(p.calls).toEqual([
      'insert',
      'tracks e1',
      'bundles e1',
      `upload e1 ${PHONE}`,
      `setTrack e1 internal {"name":"0.653.0","versionCodes":["2324"],"status":"completed",${NOTES}}`,
      'commit e1',
      'insert',
      'tracks e2',
      'bundles e2',
      `upload e2 ${WEAR}`,
      `setTrack e2 wear:internal {"name":"0.653.0","versionCodes":["100002324"],"status":"completed",${NOTES}}`,
      'commit e2',
    ]);
    expect(r.logs).toContain(`${PHONE}: on internal as 0.653.0`);
  });

  it('doesn’t upload a bundle Play has already (a rerun), only sets its track', async () => {
    const p = fakePlay({ has: [2324] });
    const r = await run(rel(PHONE), p);
    expect(r.result).toBe('done');
    expect(p.calls.map((c) => c.split(' {')[0])).toEqual([
      'insert',
      'tracks e1',
      'bundles e1',
      'setTrack e1 internal',
      'commit e1',
    ]);
    expect(r.logs).toContain(`${PHONE}: Play has versionCode 2324 already, not uploading it again`);
  });

  it('with DRY, validates the edit and deletes it instead of committing', async () => {
    const p = fakePlay();
    const r = await run(rel(PHONE), p, { dry: true });
    expect(r.result).toBe('done');
    expect(p.calls.slice(-2)).toEqual(['validate e1', 'remove e1']);
    expect(p.calls).not.toContain('commit e1');
  });

  it('deletes a failed edit, still tries the other bundle, then fails', async () => {
    const p = fakePlay({ fail: 'upload e1' });
    const r = await run(rel(PHONE, WEAR), p);
    expect(r.result).toBeInstanceOf(Error);
    expect((r.result as Error).message).toBe(`Google Play, ${PHONE}: upload e1 broke`);
    expect(p.calls).toContain('remove e1');
    expect(p.calls).toContain('commit e2');
    expect(r.logs).toContain(`Google Play, ${PHONE}: upload e1 broke`);
  });

  it('refuses a bundle whose versionCode isn’t the release’s', async () => {
    const p = fakePlay({ code: 99 });
    const r = await run(rel(PHONE), p);
    expect((r.result as Error).message).toMatch(/is versionCode 99, the release says 2324/);
    expect(p.calls).not.toContain('commit e1');
    expect(p.calls.at(-1)).toBe('remove e1');
  });

  it('tries the internal track when Play doesn’t list it, before uploading', async () => {
    const p = fakePlay({ tracks: ['production'], fail: 'setTrack' });
    const r = await run(rel(PHONE), p);
    expect((r.result as Error).message).toBe(`Google Play, ${PHONE}: setTrack broke`);
    expect(r.logs).toContain("internal isn't among production: trying it");
    expect(p.calls.at(-1)).toBe('remove e1');
  });

  it('does nothing for a release without bundles, and fails for a missing release', async () => {
    const p = fakePlay();
    expect((await run(rel('ensydo-0.653.0-f4c5e38-play.apk'), p)).result).toBe('none');
    expect(p.calls).toEqual([]);
    expect(((await run(null, p)).result as Error).message).toBe('no release v0.653.0');
  });

  it('fails a bundle without a download URL', async () => {
    const r = await run({ ...rel(PHONE), assets: [{ id: 1, name: PHONE }] }, fakePlay());
    expect((r.result as Error).message).toMatch(/has no download URL/);
  });
});

describe('uploadNative', () => {
  const AAB = 'ensydo-native-0.653.0-f4c5e38.aab';
  /** The signing job's files: the bundle (its versionCode as text) and the gzipped mapping */
  function files(o: { aab?: string[]; mapping?: boolean } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'native-'));
    for (const n of o.aab ?? [AAB]) writeFileSync(join(dir, n), '2324');
    writeFileSync(join(dir, 'ensydo-native-0.653.0-f4c5e38.apk'), 'apk');
    if (o.mapping ?? true)
      writeFileSync(join(dir, 'ensydo-native-0.653.0-f4c5e38-mapping.txt.gz'), gzipSync('a -> b'));
    return dir;
  }
  async function runNative(
    dir: string,
    p: ReturnType<typeof fakePlay>,
    o: { key?: string; release?: Release | null; insert?: Error } = {},
  ) {
    const logs: string[] = [];
    const edits = o.insert ? { ...p.edits, insert: () => Promise.reject(o.insert) } : p.edits;
    const result = await play
      .uploadNative('v0.653.0', dir, {
        release: async () => ('release' in o ? o.release! : rel(PHONE)),
        key: 'key' in o ? o.key : 'S0VZ',
        edits: async () => edits,
        dry: false,
        log: (l) => logs.push(l),
      })
      .catch((e: Error) => e);
    return { result, logs };
  }

  it('puts the bundle and its R8 mapping onto the native app’s internal track, named after the version', async () => {
    const p = fakePlay({ tracks: ['production', 'qa'] });
    const r = await runNative(files(), p);
    expect(r.result).toBe('done');
    expect(p.calls).toEqual([
      'insert',
      'tracks e1',
      'bundles e1',
      `upload e1 ${AAB}`,
      'deobfuscation e1 2324 a -> b',
      `setTrack e1 qa {"name":"0.653.0","versionCodes":["2324"],"status":"completed",${NOTES}}`,
      'commit e1',
    ]);
    expect(r.logs).toContain(`${AAB}: on qa as 0.653.0`);
  });

  it('uploads the mapping again on a rerun, and goes on without one', async () => {
    const p = fakePlay({ has: [2324] });
    expect((await runNative(files(), p)).result).toBe('done');
    expect(p.calls).not.toContain(`upload e1 ${AAB}`);
    expect(p.calls).toContain('deobfuscation e1 2324 a -> b');
    const q = fakePlay();
    const r = await runNative(files({ mapping: false }), q);
    expect(r.result).toBe('done');
    expect(q.calls.some((c) => c.startsWith('deobfuscation'))).toBe(false);
    expect(r.logs).toContain(
      'no ensydo-native-0.653.0-f4c5e38-mapping.txt.gz: uploading the bundle without its R8 mapping',
    );
  });

  it('skips while Play doesn’t know the app yet, and only then', async () => {
    const r = await runNative(files(), fakePlay(), {
      insert: new Error('Package not found: com.ensydo.nativeapp.'),
    });
    expect(r.result).toBe('skipped');
    expect(r.logs.at(-1)).toMatch(
      /^com\.ensydo\.nativeapp isn't on Play yet: upload the first AAB in Play Console/,
    );
    const other = await runNative(files(), fakePlay(), {
      insert: new Error('The caller does not have permission'),
    });
    expect((other.result as Error).message).toBe(
      `Google Play, ${AAB}: The caller does not have permission`,
    );
    const p = fakePlay({ fail: 'upload' });
    expect(((await runNative(files(), p)).result as Error).message).toBe(
      `Google Play, ${AAB}: upload broke`,
    );
    expect(p.calls.at(-1)).toBe('remove e1');
  });

  it('refuses a bundle whose versionCode isn’t the release’s build number', async () => {
    const p = fakePlay({ code: 2323 });
    const r = await runNative(files(), p);
    expect((r.result as Error).message).toMatch(/is versionCode 2323, the release says 2324/);
    expect(p.calls).not.toContain('commit e1');
  });

  it('skips without the key or a bundle, and refuses another version’s bundle or a missing release', async () => {
    const p = fakePlay();
    expect((await runNative(files(), p, { key: '' })).result).toBe('skipped');
    expect((await runNative(files({ aab: [] }), p)).result).toBe('none');
    expect(p.calls).toEqual([]);
    const other = await runNative(files({ aab: ['ensydo-native-0.652.0-f4c5e38.aab'] }), p);
    expect((other.result as Error).message).toMatch(/not one bundle of 0\.653\.0/);
    expect(((await runNative(files(), p, { release: null })).result as Error).message).toBe(
      'no release v0.653.0',
    );
    const noBuild = await runNative(files(), p, { release: { ...rel(PHONE), body: 'no build' } });
    expect((noBuild.result as Error).message).toMatch(/ensydo-build/);
  });
});

describe('download', () => {
  it('fetches a release file with the token into the directory', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'play-test-'));
    const seen: [string, unknown][] = [];
    const f = (async (url: string, init: RequestInit) => {
      seen.push([url, init.headers]);
      return new Response('bundle bytes');
    }) as typeof fetch;
    const file = await play.download('https://g/x.aab', 'tok', dir, 'x.aab', f);
    expect(file).toBe(join(dir, 'x.aab'));
    expect(readFileSync(file, 'utf8')).toBe('bundle bytes');
    expect(seen).toEqual([['https://g/x.aab', { Authorization: 'token tok' }]]);
    let tries = 0;
    const bad = (async () => (
      tries++,
      new Response('no', { status: 404 })
    )) as unknown as typeof fetch;
    await expect(play.download('https://g/y.aab', 'tok', dir, 'y.aab', bad)).rejects.toThrow(
      'GET https://g/y.aab: 404',
    );
    expect(tries).toBe(1);
  });

  it('tries a download again after a dropped connection or a 5xx', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'play-test-'));
    const answers: (Response | Error)[] = [
      new Error('reset'),
      new Response('busy', { status: 502 }),
      new Response('bytes'),
    ];
    const f = (async () => {
      const a = answers.shift()!;
      if (a instanceof Error) throw a;
      return a;
    }) as unknown as typeof fetch;
    const waits: number[] = [];
    const wait = async (ms: number) => waits.push(ms);
    const file = await play.download('https://g/z.aab', 't', dir, 'z.aab', f, { wait });
    expect(readFileSync(file, 'utf8')).toBe('bytes');
    expect(waits).toEqual([2000, 4000]);
    const down = (async () => {
      throw new Error('down');
    }) as unknown as typeof fetch;
    await expect(
      play.download('https://g/w.aab', 't', dir, 'w.aab', down, { tries: 2, wait }),
    ).rejects.toThrow('GET https://g/w.aab: no answer');
  });

  it('messageOf keeps only the message', () => {
    expect(play.messageOf(Object.assign(new Error('boom'), { config: { token: 'x' } }))).toBe(
      'boom',
    );
    expect(play.messageOf('plain')).toBe('plain');
  });
});
