import { app } from '#lib/app.svelte.js';
import { m } from '#lib/i18n.js';
import { isExtension, isNative } from '#lib/native/platform.js';
import type { SettingsSection } from './section-ids.js';
import type { SettingsSectionDef } from './sections.js';

/**
 * Search in Settings: the settings themselves, not only the pages. Each entry is a row of a page
 * (its label as the page shows it, so picking it can find the row there and flash it) and a few
 * other words people use for it, and `when` its page shows it (the page's own condition: a hit
 * that opens a page without its row finds nothing to flash). The pages themselves are found by
 * their name and description.
 */
export interface SettingsHit {
  section: SettingsSection;
  /** The row's label on its page; null: the page itself */
  label: string | null;
  /** What the result says: the row's label, or the page's name */
  title: string;
}

const ROWS: {
  section: SettingsSection;
  label: () => string;
  words?: string;
  when?: () => boolean;
}[] = [
  { section: 'general', label: () => m.settings_language(), words: 'locale' },
  { section: 'general', label: () => m.settings_time_format(), words: '24h 12h am pm clock' },
  { section: 'general', label: () => m.settings_date_format() },
  { section: 'general', label: () => m.settings_week_start(), words: 'monday sunday' },
  { section: 'appearance', label: () => m.settings_theme(), words: 'dark mode light night' },
  { section: 'appearance', label: () => m.settings_background(), words: 'colour color' },
  { section: 'appearance', label: () => m.settings_density(), words: 'compact spacing' },
  { section: 'appearance', label: () => m.settings_text_size(), words: 'font bigger zoom' },
  { section: 'appearance', label: () => m.settings_animations(), words: 'motion reduce' },
  { section: 'appearance', label: () => m.settings_counts(), words: 'sidebar numbers' },
  { section: 'appearance', label: () => m.settings_progress(), words: 'sidebar' },
  { section: 'appearance', label: () => m.settings_notes_view(), words: 'sidebar' },
  { section: 'appearance', label: () => m.settings_swipe_right(), words: 'gesture swipe' },
  { section: 'appearance', label: () => m.settings_swipe_left(), words: 'gesture swipe' },
  { section: 'appearance', label: () => m.settings_detail_actions(), words: 'buttons task' },
  { section: 'notifications', label: () => m.default_reminder(), words: 'alarm alert' },
  { section: 'notifications', label: () => m.nudge_setting(), words: 'late' },
  { section: 'notifications', label: () => m.settings_activity(), words: 'shared' },
  { section: 'ai', label: () => m.ai_meaning(), words: 'ai semantic model' },
  { section: 'data', label: () => m.settings_backup(), words: 'restore copy' },
  { section: 'data', label: () => m.settings_export(), words: 'download json' },
  {
    section: 'data',
    label: () => m.local_delete_group(),
    words: 'reset wipe',
    when: () => app.local,
  },
  {
    section: 'privacy',
    label: () => m.settings_telemetry(),
    words: 'diagnostics',
    when: () => !!app.me?.telemetry?.available && !isExtension,
  },
  {
    section: 'privacy',
    label: () => m.usage_setting(),
    words: 'statistics analytics',
    when: () => !!app.me?.usageStats && !app.local && !isExtension,
  },
  {
    section: 'privacy',
    label: () => m.link_titles(),
    words: 'url',
    when: () => !!app.me && !isNative,
  },
  { section: 'about', label: () => m.settings_get_apps(), words: 'android desktop download' },
];

const norm = (s: string) => s.toLocaleLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

/** What matches `query` among the sections shown (`listed`): rows first, then pages. */
export function searchSettings(query: string, listed: SettingsSectionDef[]): SettingsHit[] {
  const q = norm(query.trim());
  if (!q) return [];
  const shown = new Set(listed.map((s) => s.id));
  const rows: SettingsHit[] = ROWS.filter(
    (r) =>
      shown.has(r.section) &&
      (r.when?.() ?? true) &&
      norm(`${r.label()} ${r.words ?? ''}`).includes(q),
  ).map((r) => ({ section: r.section, label: r.label(), title: r.label() }));
  const pages: SettingsHit[] = listed
    .filter((s) => norm(`${s.label()} ${s.desc()}`).includes(q))
    .map((s) => ({ section: s.id, label: null, title: s.label() }));
  return [...rows, ...pages];
}

/**
 * After a page shows: the row named `label` in `panel`, scrolled to and flashed once. The page
 * may still be loading (its chunk, data), so it looks for a few seconds before giving up.
 */
export function flashRow(panel: () => HTMLElement | null, label: string) {
  const until = performance.now() + 3000;
  const look = () => {
    const root = panel();
    const el = root
      ? [...root.querySelectorAll<HTMLElement>('label, h4, span.font-medium, span.text-sm')].find(
          (e) => e.firstChild?.textContent?.trim() === label,
        )
      : undefined;
    if (!el) {
      if (performance.now() < until) requestAnimationFrame(look);
      return;
    }
    // A row, or a group's or part's title (then only its heading flashes, not the whole part)
    const row = el.closest<HTMLElement>('.row-rule, button') ?? el;
    el.scrollIntoView({ block: 'nearest' });
    row.classList.remove('settings-flash');
    void row.offsetWidth;
    row.classList.add('settings-flash');
  };
  requestAnimationFrame(look);
}
