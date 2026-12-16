import { describe, expect, it, vi } from 'vitest';
import type { SettingsSectionDef } from './sections.js';
import { searchSettings } from './search.js';

const t = vi.hoisted(() => ({
  app: { me: null as unknown, local: false },
  platform: { isExtension: false, isNative: false },
}));
vi.mock('#lib/app.svelte.js', () => ({ app: t.app }));
vi.mock('#lib/native/platform.js', () => ({
  get isExtension() {
    return t.platform.isExtension;
  },
  get isNative() {
    return t.platform.isNative;
  },
}));
// The messages by their keys, a few in words, so the tests read like the app
const words: Record<string, string> = {
  settings_theme: 'Theme',
  settings_language: 'Language',
  settings_time_format: 'Time format',
  local_delete_group: 'Delete everything',
  link_titles: 'Link titles',
};
vi.mock('#lib/i18n.js', () => ({
  m: new Proxy({}, { get: (_, key: string) => () => words[key] ?? key }),
}));

const page = (id: string, label: string, desc = ''): SettingsSectionDef =>
  ({ id, label: () => label, desc: () => desc }) as unknown as SettingsSectionDef;
const appearance = page('appearance', 'Appearance', 'How the app looks and feels.');
const general = page('general', 'Language & region', 'Language, time and date.');
const data = page('data', 'Backup & export', 'A copy of everything.');
const privacy = page('privacy', 'Privacy', 'What leaves the device.');

describe('settings search', () => {
  it('finds nothing for an empty query', () => {
    expect(searchSettings('', [appearance])).toEqual([]);
    expect(searchSettings('   ', [appearance])).toEqual([]);
  });

  it('finds a setting by another word for it, ignoring case and accents', () => {
    const hit = { section: 'appearance', label: 'Theme', title: 'Theme' };
    expect(searchSettings('dark', [appearance])).toEqual([hit]);
    expect(searchSettings('DÄRK', [appearance])).toEqual([hit]);
  });

  it('lists the rows first, then the pages', () => {
    expect(searchSettings('language', [appearance, general]).map((h) => h.title)).toEqual([
      'Language',
      'Language & region',
    ]);
  });

  it('leaves out rows of pages that are not listed (Admin menu, hidden pages)', () => {
    expect(searchSettings('dark', [general])).toEqual([]);
  });

  it('leaves out rows their page does not show', () => {
    t.app.local = false;
    t.app.me = { id: 'u' };
    expect(searchSettings('delete everything', [data])).toEqual([]);
    t.app.local = true;
    expect(searchSettings('delete everything', [data]).map((h) => h.title)).toEqual([
      'Delete everything',
    ]);
    // Link titles: signed in, and not in the Android app (it reads pages itself)
    expect(searchSettings('link titles', [privacy])).toHaveLength(1);
    t.platform.isNative = true;
    expect(searchSettings('link titles', [privacy])).toEqual([]);
  });
});
