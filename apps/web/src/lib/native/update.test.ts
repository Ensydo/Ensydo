import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let releases: object[] = [];
vi.mock('../i18n', () => ({ m: { update_app: () => 'Update', update_app_short: () => 'Update' } }));
const reloadPage = vi.fn(async () => {});
const server = vi.hoisted(() => ({
  chosen: 'https://chosen.example',
  built: 'https://built.example',
}));
vi.mock('./platform', () => ({
  serverUrl: () => server.chosen,
  get DEFAULT_SERVER() {
    return server.built;
  },
  reloadPage: () => reloadPage(),
}));
const get = vi.fn(async (_o: { url: string }) => ({ status: 200, data: releases }));
vi.mock('@capacitor/core', () => ({ CapacitorHttp: { get: (o: { url: string }) => get(o) } }));
const play = vi.hoisted(() => ({ answer: 'unavailable' as string | Error }));
const playRun = vi.fn();
vi.mock('./play-update', () => ({
  checkPlayUpdate: async () => {
    if (play.answer instanceof Error) throw play.answer;
    if (play.answer === 'offered') feedback.update = { label: 'Play', short: '', run: playRun };
    return play.answer;
  },
}));
vi.mock('@capacitor/app', () => ({ App: { getInfo: async () => ({ build: '790' }) } }));
const reportError = vi.fn();
vi.mock('../report', () => ({ reportError: (...a: unknown[]) => reportError(...a) }));
const { checkAppUpdate, checkForUpdate, forceAppUpdate, newerRelease } = await import('./update');
const { feedback } = await import('../feedback.svelte');

const rel = (tag_name: string, extra: object = {}) => ({
  tag_name,
  html_url: `u/${tag_name}`,
  ...extra,
});

describe('newerRelease', () => {
  it('picks the newest android release above the installed one', () => {
    const r = newerRelease(
      [rel('android-90'), rel('android-95'), rel('v0.16.0'), rel('android-93')],
      92,
    );
    expect(r?.tag_name).toBe('android-95');
  });
  it('is null when the installed app is the newest', () => {
    expect(newerRelease([rel('android-92'), rel('android-80')], 92)).toBeNull();
  });
  it('skips drafts and prereleases', () => {
    const r = newerRelease(
      [rel('android-99', { draft: true }), rel('android-98', { prerelease: true })],
      92,
    );
    expect(r).toBeNull();
  });
});

describe('checkAppUpdate', () => {
  beforeEach(() => {
    feedback.update = null;
  });

  it('offers a newer APK in the account menu, even from releases that still carry a live update', async () => {
    // Releases from before v5HB8aXi have bundle.zip/bundle.json too: only the APK is offered.
    releases = [
      rel('android-800', { assets: [{ name: 'bundle.json', browser_download_url: 'b' }] }),
      rel('android-790'),
    ];
    expect(await checkAppUpdate('790', true)).toBe('apk');
    expect(feedback.update?.label).toBe('Update');
  });

  it('offers nothing when the APK is the newest', async () => {
    releases = [rel('android-790')];
    expect(await checkAppUpdate('790', true)).toBe('none');
    expect(feedback.update).toBeNull();
  });

  it('never asks from a debug build', async () => {
    releases = [rel('android-800')];
    expect(await checkAppUpdate('1', true)).toBe('none');
    expect(await checkAppUpdate('dev', true)).toBe('none');
  });

  // 0nT4NuT4: local mode chose no server; the APK's own server answers instead of a relative URL.
  it("asks the chosen server, else the APK's own one in local mode, else nobody", async () => {
    releases = [rel('android-800')];
    get.mockClear();
    await checkAppUpdate('790', true);
    expect(get).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: 'https://chosen.example/api/app/releases' }),
    );
    server.chosen = '';
    await checkAppUpdate('790', true);
    expect(get).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: 'https://built.example/api/app/releases' }),
    );
    server.built = '';
    get.mockClear();
    feedback.update = null;
    expect(await checkAppUpdate('790', true)).toBe('none');
    expect(get).not.toHaveBeenCalled();
    server.chosen = 'https://chosen.example';
    server.built = 'https://built.example';
  });
});

describe('checkForUpdate and forceAppUpdate', () => {
  // Each test an hour later: checkAppUpdate asks at most every 10 minutes.
  let later = 0;
  let clock: { mockRestore(): void } | undefined;
  beforeEach(() => {
    later += 3_600_000;
    const now = Date.now() + later;
    clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    feedback.update = null;
    get.mockClear();
    reportError.mockClear();
    reloadPage.mockClear();
    playRun.mockClear();
    releases = [rel('android-800')];
  });
  afterEach(() => {
    clock?.mockRestore();
  });

  it("asks the releases only where Play didn't install the app", async () => {
    play.answer = 'unavailable';
    await checkForUpdate();
    expect(get).toHaveBeenCalledTimes(1);
    expect(feedback.update?.label).toBe('Update');
  });

  it.each(['started', 'offered', 'none', 'failed'])(
    "never asks the server from a Play install (Play said '%s')",
    async (answer) => {
      play.answer = answer;
      await checkForUpdate();
      expect(get).not.toHaveBeenCalled();
      expect(feedback.update?.label).not.toBe('Update');
    },
  );

  it('reports a Play check that threw and still asks nothing', async () => {
    play.answer = new Error('no bridge');
    await checkForUpdate();
    expect(reportError).toHaveBeenCalledWith('play update check', expect.any(Error));
    expect(get).not.toHaveBeenCalled();
  });

  it("Settings → Developer: Play's offer or a reload where Play installed it, never the releases", async () => {
    play.answer = 'offered';
    await forceAppUpdate();
    expect(playRun).toHaveBeenCalledTimes(1);
    for (const answer of ['none', 'failed']) {
      feedback.update = null;
      play.answer = answer;
      await forceAppUpdate();
    }
    expect(reloadPage).toHaveBeenCalledTimes(2);
    expect(get).not.toHaveBeenCalled();
  });

  it("Settings → Developer: the newer APK's release page where Play didn't install it", async () => {
    play.answer = 'unavailable';
    const open = vi.fn();
    vi.doMock('@capacitor/browser', () => ({ Browser: { open } }));
    await forceAppUpdate();
    expect(get).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith({ url: 'u/android-800' });
    expect(reloadPage).not.toHaveBeenCalled();
    // Nothing newer: the app reloads its own code.
    feedback.update = null;
    releases = [rel('android-790')];
    await forceAppUpdate();
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });
});
