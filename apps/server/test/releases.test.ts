import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { apiBase, releaseBuild, Releases } from '../src/releases';
import { releaseRoutes } from '../src/routes/releases';
import { testConfig, TEST_DATA_KEY } from './env';

const REPO = new URL('https://git.lan/owner/ensydo');
const APP = new URL('https://ensydo.example');

const release = (n: number, extra: Record<string, unknown> = {}) => ({
  tag_name: `android-${n}`,
  draft: false,
  prerelease: false,
  published_at: `2026-10-${10 + (n % 10)}T00:00:00Z`,
  assets: [
    {
      name: `ensydo-0.5${n}.0-abcdef${n}-play.apk`,
      size: 1000 + n,
      browser_download_url: `https://git.lan/owner/ensydo/releases/download/android-${n}/ensydo-0.5${n}.0-abcdef${n}-play.apk`,
    },
    {
      name: 'bundle.json',
      size: 10,
      browser_download_url: `https://git.lan/owner/ensydo/releases/download/android-${n}/bundle.json`,
    },
  ],
  ...extra,
});

/** A fake repo: the release list, and each asset's body is its URL. */
function fakeRepo(list: unknown[] | (() => Response)) {
  const calls: { url: string; auth: string | null }[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const auth = new Headers(init?.headers).get('authorization');
    calls.push({ url, auth });
    if (url.startsWith(`${apiBase(REPO)}/releases`))
      return typeof list === 'function' ? list() : Response.json(list);
    if (url.startsWith('https://git.lan/owner/ensydo/releases/download/'))
      return new Response(url, { headers: { 'content-length': String(url.length) } });
    return new Response('nope', { status: 404 });
  }) as typeof fetch;
  return { fetchFn, calls };
}

/** A version's release (release.yaml): tag v0.<n>.0, its build in the text. */
const versionRelease = (n: number, build: number, apk = true) => ({
  tag_name: `v0.${n}.0`,
  body: `ensydo 0.${n}.0, built from abcdef0.\n\n- a change\n\nensydo-build: ${build}`,
  draft: false,
  prerelease: false,
  published_at: '2026-10-29T13:00:00Z',
  assets: [
    ...(apk
      ? [
          {
            name: `ensydo-0.${n}.0-abcdef0-play.apk`,
            size: 2000,
            browser_download_url: `https://git.lan/owner/ensydo/releases/download/v0.${n}.0/ensydo-0.${n}.0-abcdef0-play.apk`,
          },
        ]
      : []),
    {
      name: 'bundle.json',
      size: 10,
      browser_download_url: `https://git.lan/owner/ensydo/releases/download/v0.${n}.0/bundle.json`,
    },
  ],
});

describe('android releases', () => {
  it("reads a release's build from its tag or its text", () => {
    expect(releaseBuild('android-12', undefined)).toBe(12);
    expect(releaseBuild('v0.575.0', 'notes\n\nensydo-build: 1093\n')).toBe(1093);
    expect(releaseBuild('v0.575.0', 'no build line')).toBeNaN();
    expect(releaseBuild('extension', 'ensydo-build: 5')).toBeNaN();
  });

  it('offers version releases as android-<build>, before a per-commit one of the same build', async () => {
    const { fetchFn } = fakeRepo([
      release(10),
      versionRelease(575, 12),
      release(12),
      versionRelease(576, 13, false), // its APK isn't there yet
      { ...release(14), prerelease: true }, // a dev build
    ]);
    const r = new Releases({ repo: REPO }, APP, fetchFn);
    const list = await r.releases();
    expect(list.map((x) => x.tag_name)).toEqual(['android-12', 'android-10']);
    expect(list[0]!.assets.map((a) => a.name)).toEqual([
      'ensydo-0.575.0-abcdef0-play.apk',
      'bundle.json',
    ]);
    expect(list[0]!.assets[1]!.browser_download_url).toBe(
      'https://ensydo.example/api/app/download/android-12/bundle.json',
    );
    const latest = await r.latest(12);
    expect(latest).toMatchObject({
      tag: 'android-12',
      build: 12,
      version: '0.575.0',
      commit: 'abcdef0',
    });
    // The download goes to the version's release.
    const res = await r.download('android-12', 'bundle.json');
    expect(await res!.text()).toBe(
      'https://git.lan/owner/ensydo/releases/download/v0.575.0/bundle.json',
    );
  });

  it('lists android releases newest first, with assets on this server', async () => {
    const { fetchFn } = fakeRepo([
      release(10),
      release(12),
      { tag_name: 'extension', prerelease: true, assets: [] },
      release(13, { draft: true }),
      release(11),
    ]);
    const r = new Releases({ repo: REPO }, APP, fetchFn);
    const list = await r.releases();
    expect(list.map((x) => x.tag_name)).toEqual(['android-12', 'android-11', 'android-10']);
    expect(list[0]!.html_url).toBe('https://ensydo.example/android');
    expect(list[0]!.assets[1]).toEqual({
      name: 'bundle.json',
      size: 10,
      browser_download_url: 'https://ensydo.example/api/app/download/android-12/bundle.json',
    });
  });

  it('offers the newest APK the server runs the code of', async () => {
    const { fetchFn } = fakeRepo([release(10), release(11), release(12)]);
    const r = new Releases({ repo: REPO }, APP, fetchFn);
    expect((await r.latest(11))?.tag).toBe('android-11');
    expect(await r.latest(11)).toMatchObject({
      build: 11,
      version: '0.511.0',
      commit: 'abcdef11',
      apk: {
        browser_download_url:
          'https://ensydo.example/api/app/download/android-11/ensydo-0.511.0-abcdef11-play.apk',
      },
    });
    // Unknown build, or older than every release: the newest.
    expect((await r.latest(0))?.tag).toBe('android-12');
    expect((await r.latest(5))?.tag).toBe('android-12');
  });

  it('downloads only assets the list names, with the token', async () => {
    const { fetchFn, calls } = fakeRepo([release(10)]);
    const r = new Releases({ repo: REPO, token: 'secret' }, APP, fetchFn);
    const res = await r.download('android-10', 'bundle.json');
    expect(await res!.text()).toBe(
      'https://git.lan/owner/ensydo/releases/download/android-10/bundle.json',
    );
    expect(res!.headers.get('content-type')).toBe('application/json');
    expect(calls.every((c) => c.auth === 'token secret')).toBe(true);
    expect(await r.download('android-10', '../../other/repo')).toBeNull();
    expect(await r.download('android-9', 'bundle.json')).toBeNull();
  });

  it('reads the list once a minute, and serves the old one when the repo is down', async () => {
    let now = 0;
    let up = true;
    const { fetchFn, calls } = fakeRepo(() =>
      up ? Response.json([release(10)]) : new Response('down', { status: 503 }),
    );
    const r = new Releases({ repo: REPO }, APP, fetchFn, () => now);
    await Promise.all([r.releases(), r.releases()]);
    now = 30_000;
    await r.releases();
    expect(calls).toHaveLength(1);
    up = false;
    now = 120_000;
    expect((await r.releases()).map((x) => x.tag_name)).toEqual(['android-10']);
    expect(calls).toHaveLength(2);
    // Without an old list, a failure is an error.
    await expect(new Releases({ repo: REPO }, APP, fetchFn).releases()).rejects.toThrow('503');
  });

  it('serves the routes: list, latest, a stable APK link, downloads', async () => {
    const { fetchFn } = fakeRepo([release(10), release(11)]);
    const app = releaseRoutes(
      { config: testConfig },
      { releases: new Releases({ repo: REPO }, APP, fetchFn), serverBuild: () => 10 },
    );
    expect((await app.request('/app/releases')).status).toBe(200);
    expect(await (await app.request('/app/latest')).json()).toMatchObject({ tag: 'android-10' });
    const link = await app.request('/app/latest.apk');
    expect(link.status).toBe(302);
    expect(link.headers.get('location')).toBe(
      'https://ensydo.example/api/app/download/android-10/ensydo-0.510.0-abcdef10-play.apk',
    );
    const apk = await app.request('/app/download/android-10/ensydo-0.510.0-abcdef10-play.apk');
    expect(apk.headers.get('content-type')).toBe('application/vnd.android.package-archive');
    expect((await app.request('/app/download/android-10/nope.apk')).status).toBe(404);

    // No repo: 404; repo down: 502.
    const off = releaseRoutes({ config: testConfig });
    expect((await off.request('/app/releases')).status).toBe(404);
    const down = releaseRoutes(
      { config: testConfig },
      {
        releases: new Releases(
          { repo: REPO },
          APP,
          fakeRepo(() => new Response('', { status: 500 })).fetchFn,
        ),
      },
    );
    expect((await down.request('/app/latest')).status).toBe(502);
  });

  it('offers the newest desktop apps the server runs the code of, with stable links', async () => {
    const file = (n: number, name: string) => ({
      name,
      size: 5000 + n,
      browser_download_url: `https://git.lan/owner/ensydo/releases/download/v0.${n}.0/${name}`,
    });
    const withDesktop = (n: number, build: number, files: ('linux' | 'windows')[]) => {
      const r = versionRelease(n, build);
      if (files.includes('linux')) r.assets.push(file(n, `ensydo-0.${n}.0-x86_64.flatpak`));
      if (files.includes('windows')) r.assets.push(file(n, `ensydo-0.${n}.0-x64-setup.exe`));
      return r;
    };
    // v0.13.0 got its Flatpak but not its installer yet; v0.14.0 is newer than the server.
    const { fetchFn } = fakeRepo([
      withDesktop(14, 14, ['linux', 'windows']),
      withDesktop(13, 13, ['linux']),
      withDesktop(12, 12, ['linux', 'windows']),
      versionRelease(11, 11),
    ]);
    const r = new Releases({ repo: REPO }, APP, fetchFn);
    expect(await r.file('linux', 13)).toEqual({
      tag: 'android-13',
      version: '0.13.0',
      file: {
        name: 'ensydo-0.13.0-x86_64.flatpak',
        size: 5013,
        browser_download_url:
          'https://ensydo.example/api/app/download/android-13/ensydo-0.13.0-x86_64.flatpak',
      },
      published: '2026-10-29T13:00:00Z',
    });
    expect((await r.file('windows', 13))?.version).toBe('0.12.0');
    expect((await r.file('windows', 0))?.version).toBe('0.14.0');
    expect(
      await new Releases({ repo: REPO }, APP, fakeRepo([versionRelease(11, 11)]).fetchFn).file(
        'linux',
        0,
      ),
    ).toBeNull();

    const app = releaseRoutes({ config: testConfig }, { releases: r, serverBuild: () => 13 });
    expect(await (await app.request('/app/latest')).json()).toMatchObject({
      tag: 'android-13',
      linux: { version: '0.13.0' },
      windows: { version: '0.12.0' },
    });
    const linux = await app.request('/app/latest/linux');
    expect(linux.status).toBe(302);
    expect(linux.headers.get('location')).toBe(
      'https://ensydo.example/api/app/download/android-13/ensydo-0.13.0-x86_64.flatpak',
    );
    const windows = await app.request('/app/latest/windows');
    expect(windows.headers.get('location')).toBe(
      'https://ensydo.example/api/app/download/android-12/ensydo-0.12.0-x64-setup.exe',
    );
    expect((await app.request('/app/latest/mac')).status).toBe(404);
    const exe = await app.request('/app/download/android-12/ensydo-0.12.0-x64-setup.exe');
    expect(exe.headers.get('content-type')).toBe('application/vnd.microsoft.portable-executable');
    expect(exe.headers.get('content-disposition')).toBe(
      'attachment; filename="ensydo-0.12.0-x64-setup.exe"',
    );

    // No release with a desktop app yet: 404, and the APK's route still answers.
    const none = releaseRoutes(
      { config: testConfig },
      { releases: new Releases({ repo: REPO }, APP, fakeRepo([versionRelease(11, 11)]).fetchFn) },
    );
    expect((await none.request('/app/latest/windows')).status).toBe(404);
    expect(await (await none.request('/app/latest')).json()).toMatchObject({
      tag: 'android-11',
      linux: null,
      windows: null,
    });
  });

  it('offers the watch app of the newest release that has one, never as the phone APK', async () => {
    const wear = (n: number) => ({
      name: `ensydo-0.${n}.0-abcdef0-wear.apk`,
      size: 300 + n,
      browser_download_url: `https://git.lan/owner/ensydo/releases/download/v0.${n}.0/ensydo-0.${n}.0-abcdef0-wear.apk`,
    });
    // The watch APK sorts before the phone's in a release: the phone must still get its own.
    const withWear = (n: number) => {
      const r = versionRelease(n, n);
      r.assets.unshift(wear(n));
      return r;
    };
    // v0.13.0 didn't change the watch app; v0.14.0 is newer than the server.
    const { fetchFn } = fakeRepo([
      withWear(14),
      versionRelease(13, 13),
      withWear(12),
      versionRelease(11, 11),
    ]);
    const r = new Releases({ repo: REPO }, APP, fetchFn);
    expect(await r.latest(13)).toMatchObject({
      tag: 'android-13',
      version: '0.13.0',
      apk: { name: 'ensydo-0.13.0-abcdef0-play.apk' },
    });
    expect((await r.latest(14))?.apk.name).toBe('ensydo-0.14.0-abcdef0-play.apk');
    expect(await r.file('wear', 13)).toEqual({
      tag: 'android-12',
      version: '0.12.0',
      file: {
        name: 'ensydo-0.12.0-abcdef0-wear.apk',
        size: 312,
        browser_download_url:
          'https://ensydo.example/api/app/download/android-12/ensydo-0.12.0-abcdef0-wear.apk',
      },
      published: '2026-10-29T13:00:00Z',
    });
    expect((await r.file('wear', 0))?.version).toBe('0.14.0');

    // A release with only a watch APK (its phone build failed) isn't offered to phones.
    const onlyWear = versionRelease(15, 15, false);
    onlyWear.assets.push(wear(15));
    const r2 = new Releases({ repo: REPO }, APP, fakeRepo([onlyWear, withWear(14)]).fetchFn);
    expect((await r2.latest(0))?.tag).toBe('android-14');

    const app = releaseRoutes({ config: testConfig }, { releases: r, serverBuild: () => 13 });
    expect(await (await app.request('/app/latest')).json()).toMatchObject({
      tag: 'android-13',
      wear: { version: '0.12.0' },
    });
    expect((await app.request('/app/latest.apk')).headers.get('location')).toBe(
      'https://ensydo.example/api/app/download/android-13/ensydo-0.13.0-abcdef0-play.apk',
    );
    const link = await app.request('/app/latest/wear');
    expect(link.status).toBe(302);
    expect(link.headers.get('location')).toBe(
      'https://ensydo.example/api/app/download/android-12/ensydo-0.12.0-abcdef0-wear.apk',
    );
    const apk = await app.request('/app/download/android-12/ensydo-0.12.0-abcdef0-wear.apk');
    expect(apk.headers.get('content-type')).toBe('application/vnd.android.package-archive');

    // No release with a watch app yet: 404, and /app/latest says null.
    const none = releaseRoutes(
      { config: testConfig },
      { releases: new Releases({ repo: REPO }, APP, fakeRepo([versionRelease(11, 11)]).fetchFn) },
    );
    expect((await none.request('/app/latest/wear')).status).toBe(404);
    expect(await (await none.request('/app/latest')).json()).toMatchObject({ wear: null });
  });

  it('takes the repo from ANDROID_RELEASES', () => {
    const base = {
      DATABASE_URL: 'postgres://x',
      ENSYDO_DATA_KEY: TEST_DATA_KEY,
      ENSYDO_APP_URL: 'https://ensydo.example',
    };
    expect(loadConfig(base).androidReleases?.repo.href).toBe(
      'https://gitea.schorn.me/chrschorn/ensydo',
    );
    expect(
      loadConfig({
        ...base,
        ENSYDO_ANDROID_RELEASES: 'https://git.lan/me/ensydo/',
        ENSYDO_ANDROID_RELEASES_TOKEN: 't',
      }).androidReleases,
    ).toEqual({ repo: new URL('https://git.lan/me/ensydo/'), token: 't' });
    expect(loadConfig({ ...base, ENSYDO_ANDROID_RELEASES: 'off' }).androidReleases).toBeUndefined();
    expect(() => loadConfig({ ...base, ENSYDO_ANDROID_RELEASES: 'https://git.lan/me' })).toThrow(
      'ANDROID_RELEASES',
    );
    expect(apiBase(new URL('https://git.lan/me/ensydo.git'))).toBe(
      'https://git.lan/api/v1/repos/me/ensydo',
    );
  });
});
