import { beforeEach, describe, expect, it, vi } from 'vitest';

let releases: object[] = [];
vi.mock('../i18n', () => ({ m: { update_app: () => 'Update', update_app_short: () => 'Update' } }));
vi.mock('./platform', () => ({ serverUrl: () => '', reloadPage: async () => {} }));
vi.mock('@capacitor/core', () => ({
  CapacitorHttp: { get: async () => ({ status: 200, data: releases }) },
}));
const { checkAppUpdate, newerRelease } = await import('./update');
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

  it('offers nothing when the APK is the newest, or Play brings the update', async () => {
    releases = [rel('android-790')];
    expect(await checkAppUpdate('790', true)).toBe('none');
    releases = [rel('android-800')];
    expect(await checkAppUpdate('790', true, { apk: false })).toBe('apk');
    expect(feedback.update).toBeNull();
  });

  it('never asks from a debug build', async () => {
    releases = [rel('android-800')];
    expect(await checkAppUpdate('1', true)).toBe('none');
    expect(await checkAppUpdate('dev', true)).toBe('none');
  });
});
