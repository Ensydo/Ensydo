import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppMe } from '#lib/app.svelte.js';
import { parseSettingsSection, SETTINGS_SECTION_IDS } from './section-ids.js';
import { SETTINGS_GROUPS, SETTINGS_SECTIONS, settingsSection } from './sections.js';

const t = vi.hoisted(() => ({
  app: {
    me: null as unknown,
    get local() {
      return !!(this.me as { local?: boolean } | null)?.local;
    },
  },
  prefs: { devSettings: { current: false } },
  billing: { donate: null as { url: string } | null, sells: true },
}));
vi.mock('#lib/app.svelte.js', () => ({ app: t.app }));
vi.mock('#lib/prefs.svelte.js', () => ({ prefs: t.prefs }));
vi.mock('#lib/billing.svelte.js', () => ({ billing: t.billing }));
vi.mock('#lib/theme-choice.svelte.js', () => ({ themeChoice: { current: 'system' } }));
vi.mock('#lib/i18n.js', () => ({
  m: new Proxy({}, { get: () => () => '' }),
  languageChoice: () => 'system',
}));
vi.mock('./choices.js', () => ({ languages: () => [], themes: () => [] }));
vi.mock('#lib/send-feedback.svelte.js', () => ({ sendFeedback: { unread: 0 } }));

const { app, prefs, billing } = t;

/** The tabs the lists show, by group, for this kind of account. */
function listed(me: Partial<AppMe> | null, dev = false) {
  app.me = me as AppMe | null;
  prefs.devSettings.current = dev;
  const visible = SETTINGS_SECTIONS.filter((s) => s.visible());
  return Object.fromEntries(
    SETTINGS_GROUPS.map((g) => [g.id, visible.filter((s) => s.group === g.id).map((s) => s.id)]),
  );
}

describe('settings sections', () => {
  afterEach(() => {
    app.me = null;
    prefs.devSettings.current = false;
  });

  it('lists every id once, and the profile on its own', () => {
    expect(SETTINGS_SECTIONS.map((s) => s.id)).toEqual([...SETTINGS_SECTION_IDS]);
    expect(SETTINGS_SECTIONS.filter((s) => s.group === null).map((s) => s.id)).toEqual(['profile']);
    for (const id of SETTINGS_SECTION_IDS) expect(settingsSection(id)?.id).toBe(id);
  });

  it('local mode: syncing starts from the profile card, not a row; calendars and agents listed, they lead to it', () => {
    expect(listed({ local: true })).toEqual({
      app: ['appearance', 'notifications', 'general', 'ai'],
      data: ['templates', 'tags', 'data', 'import'],
      connections: ['calendars', 'agents'],
      account: ['privacy'],
      admin: [],
      help: ['yourfeedback', 'help', 'about'],
    });
  });

  it('an account: groups (billing or not), privacy & security and agents, the plan only on a server with billing', () => {
    const me = { id: 'u', email: 'a@b.c' };
    expect(listed(me).account).toEqual(['groups', 'privacy']);
    expect(listed(me).connections).toEqual(['calendars', 'agents']);
    expect(listed({ ...me, plan: {} } as Partial<AppMe>).account).toEqual([
      'plan',
      'groups',
      'privacy',
    ]);
  });

  it('admins get the admin group (its own menu), Developer shows once switched on', () => {
    const me = { id: 'u', email: 'a@b.c' };
    expect(listed(me).admin).toEqual([]);
    expect(listed({ ...me, admin: true }).admin).toEqual(['invitations', 'people']);
    // On the server that takes feedback (app.ensydo.com), its inbox too.
    expect(listed({ ...me, admin: true, feedback: { new: 0 } }).admin).toEqual([
      'invitations',
      'people',
      'feedback',
    ]);
    expect(listed(me).help).toEqual(['yourfeedback', 'help', 'about']);
    expect(listed(me, true).help).toEqual(['yourfeedback', 'help', 'about', 'dev']);
  });

  it('lists Support Ensydo where the server takes support, not in the Play build or local mode', () => {
    const me = { id: 'u1', email: 'a@b.c' };
    billing.donate = { url: 'https://example.test/support' };
    try {
      expect(listed(me).help).toEqual(['yourfeedback', 'help', 'support', 'about']);
      billing.sells = false;
      expect(listed(me).help).not.toContain('support');
      billing.sells = true;
      expect(listed({ local: true } as Partial<AppMe>).help).not.toContain('support');
    } finally {
      billing.donate = null;
      billing.sells = true;
    }
  });

  it('reads a section from a link', () => {
    expect(parseSettingsSection('data')).toBe('data');
    // Merged sections' old links land where they went.
    expect(parseSettingsSection('backup')).toBe('data');
    expect(parseSettingsSection('security')).toBe('privacy');
    expect(parseSettingsSection('devices')).toBe('privacy');
    expect(parseSettingsSection('apps')).toBe('about');
    expect(parseSettingsSection('gestures')).toBe('appearance');
    expect(parseSettingsSection('')).toBeNull();
    expect(parseSettingsSection('nope')).toBeNull();
  });
});
