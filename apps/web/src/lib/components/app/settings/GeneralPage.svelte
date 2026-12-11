<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import { notesViewPref } from '#lib/nav.svelte.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { autoHour12, autoWeekStart, formats } from '#lib/format.svelte.js';
  import { chooseLanguage, languageChoice, m, type LanguageChoice } from '#lib/i18n.js';
  import { isDesktop } from '#lib/native/platform.js';
  import { openSite, SITE_DOWNLOADS } from '#lib/site-links.js';
  import { SWIPE_ACTIONS, type SwipeAction } from '#lib/swipe.js';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import DesktopSettings from '../DesktopSettings.svelte';
  import { languages } from './choices.js';
  import { SettingsGroup, SettingsRow, SettingsSelect } from './index.js';

  const language = languageChoice();
  const languageOptions = languages();

  /** Time, date and week: synced, "Automatic" from the language and region. */
  const formatRows = $derived([
    {
      id: 'time-format',
      key: 'timeFormat',
      label: m.settings_time_format(),
      value: formats.time,
      options: [
        {
          value: 'auto',
          label: `${m.format_auto()} (${autoHour12() ? m.time_12h() : m.time_24h()})`,
        },
        { value: '24', label: m.time_24h() },
        { value: '12', label: m.time_12h() },
      ],
    },
    {
      id: 'date-format',
      key: 'dateFormat',
      label: m.settings_date_format(),
      value: formats.date,
      options: [
        { value: 'auto', label: m.format_auto() },
        { value: 'dmy', label: '15.10.2026' },
        { value: 'mdy', label: '10/15/2026' },
        { value: 'ymd', label: '2026-10-15' },
      ],
    },
    {
      id: 'week-start',
      key: 'weekStart',
      label: m.settings_week_start(),
      value: formats.week,
      options: [
        {
          value: 'auto',
          label: `${m.format_auto()} (${autoWeekStart() === 0 ? m.week_sunday() : m.week_monday()})`,
        },
        { value: 'mon', label: m.week_monday() },
        { value: 'sun', label: m.week_sunday() },
      ],
    },
  ]);
</script>

<SettingsGroup title={m.settings_section_region()} note={m.settings_formats_note()}>
  <SettingsRow label={m.settings_language()} for="language">
    <SettingsSelect
      id="language"
      value={language}
      options={languageOptions}
      onchange={(v) => chooseLanguage(v as LanguageChoice)}
    />
  </SettingsRow>
  {#each formatRows as row (row.id)}
    <SettingsRow label={row.label} for={row.id}>
      <SettingsSelect
        id={row.id}
        value={row.value}
        options={row.options}
        onchange={(v) => void app.updateSettings({ [row.key]: v })}
      />
    </SettingsRow>
  {/each}
</SettingsGroup>
<SettingsGroup title={m.settings_section_sidebar()}>
  <SettingsRow label={m.settings_counts()} for="show-counts">
    <Switch id="show-counts" bind:checked={app.synced.showCounts.current} />
  </SettingsRow>
  <SettingsRow label={m.settings_progress()} for="show-progress">
    <Switch id="show-progress" bind:checked={app.synced.showProgress.current} />
  </SettingsRow>
  <!-- (1Gbh2nbZ) The Notes view among the smart views, on this device -->
  <SettingsRow label={m.settings_notes_view()} for="notes-view">
    <Switch id="notes-view" bind:checked={notesViewPref.current} />
  </SettingsRow>
</SettingsGroup>
{#if isDesktop}<DesktopSettings />{/if}
<!-- Swipes. Synced, so a computer can set the phone's too. -->
<SettingsGroup title={m.settings_gestures()} note={m.settings_swipe_desc()}>
  {#each [{ id: 'swipe-right', label: m.settings_swipe_right(), pref: app.synced.swipeRight }, { id: 'swipe-left', label: m.settings_swipe_left(), pref: app.synced.swipeLeft }] as s (s.id)}
    <SettingsRow label={s.label} for={s.id}>
      <SettingsSelect
        id={s.id}
        value={s.pref.current}
        options={SWIPE_ACTIONS.map((a) => ({ value: a.value, label: a.label() }))}
        onchange={(v) => (s.pref.current = v as SwipeAction)}
      />
    </SettingsRow>
  {/each}
</SettingsGroup>
<!-- The apps are on the website's download page (Apps & devices went). -->
<SettingsGroup>
  <button
    type="button"
    class="hover:bg-accent focus-ring-inset flex min-h-11 items-center gap-3 px-4 py-2.5 text-start outline-none"
    onclick={() => openSite(SITE_DOWNLOADS)}
    data-testid="settings-get-apps"
  >
    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
      <span class="text-sm font-medium">{m.settings_get_apps()}</span>
      <span class="text-muted-foreground text-meta">{m.settings_get_apps_desc()}</span>
    </span>
    <ExternalLink class="text-muted-foreground size-4 shrink-0" />
  </button>
</SettingsGroup>
