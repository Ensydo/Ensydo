/** The Settings sections, in the order of their lists (`sections.ts` has what each one is). */
export const SETTINGS_SECTION_IDS = [
  'profile',
  'appearance',
  'notifications',
  'general',
  'ai',
  'desktop',
  'calendars',
  'agents',
  'templates',
  'tags',
  'data',
  'import',
  'sync',
  'plan',
  'groups',
  'privacy',
  'invitations',
  'people',
  'feedback',
  'yourfeedback',
  'help',
  'support',
  'about',
  'dev',
] as const;

export type SettingsSection = (typeof SETTINGS_SECTION_IDS)[number];

/**
 * Sections merged into others (16 pages became 11), for old links. Apps & devices
 * went: its downloads are on the website; the signed-in devices are in Privacy & security.
 */
const MOVED: Record<string, SettingsSection> = {
  devices: 'privacy',
  apps: 'about',
  gestures: 'appearance',
  export: 'data',
  backup: 'data',
  security: 'privacy',
};

/** A section named in a link (`/settings/<section>`, lib/routes.ts); null for anything else. */
export function parseSettingsSection(id: string): SettingsSection | null {
  const moved = MOVED[id];
  if (moved) return moved;
  return (SETTINGS_SECTION_IDS as readonly string[]).includes(id) ? (id as SettingsSection) : null;
}

/** The sections of the Admin menu (the account menu's Admin row): the rest are the user's settings. */
export const ADMIN_SECTION_IDS: readonly SettingsSection[] = ['invitations', 'people', 'feedback'];
export const isAdminSection = (id: SettingsSection) => ADMIN_SECTION_IDS.includes(id);
