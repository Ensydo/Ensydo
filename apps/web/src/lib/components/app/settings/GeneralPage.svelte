<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import { autoHour12, autoWeekStart, formats } from '#lib/format.svelte.js';
  import { chooseLanguage, languageChoice, m, type LanguageChoice } from '#lib/i18n.js';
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

<!-- (The page is named after it: the group needs no title of its own) -->
<SettingsGroup note={m.settings_formats_note()}>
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
