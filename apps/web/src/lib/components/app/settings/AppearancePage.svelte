<script lang="ts">
  import { segmentGlide } from '#lib/segment-glide.js';
  import { MediaQuery } from 'svelte/reactivity';
  import Check from '@lucide/svelte/icons/check';
  import {
    ACCENT_PICKER,
    ACCENTS,
    BACKGROUNDS,
    BACKGROUND_SWATCH,
    DEFAULT_BACKGROUND,
    type Density,
    type TextSize,
  } from '#lib/appearance.js';
  import { app } from '#lib/app.svelte.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { DETAIL_ACTIONS, toggleDetailAction } from '#lib/detail-actions.js';
  import { m } from '#lib/i18n.js';
  import { prefs } from '#lib/prefs.svelte.js';
  import { chooseTheme, themeChoice } from '#lib/theme-choice.svelte.js';
  import { tip } from '#lib/tip.js';
  import { cn } from '#lib/utils.js';
  import { themes } from './choices.js';
  import { notesViewPref } from '#lib/nav.svelte.js';
  import { SWIPE_ACTIONS, type SwipeAction } from '#lib/swipe.js';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import { SettingsGroup, SettingsRow, SettingsSelect } from './index.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import BottomBarSettings from './BottomBarSettings.svelte';

  const { shell } = getWorkspace();

  const themeOptions = themes();
  const densities: { value: Density; label: string }[] = [
    { value: 'compact', label: m.density_compact() },
    { value: 'normal', label: m.density_normal() },
    { value: 'roomy', label: m.density_roomy() },
  ];
  const textSizes: { value: TextSize; label: string }[] = [
    { value: 'xsmall', label: m.text_xsmall() },
    { value: 'small', label: m.text_small() },
    { value: 'normal', label: m.text_normal() },
    { value: 'large', label: m.text_large() },
    { value: 'xlarge', label: m.text_xlarge() },
  ];
  /** Animations: as the system asks (shown in brackets), or off on this device */
  const systemReduced = new MediaQuery('prefers-reduced-motion: reduce');
  const animationChoices = $derived([
    {
      value: 'system',
      label: `${m.format_auto()} (${systemReduced.current ? m.animations_off() : m.animations_on()})`,
    },
    { value: 'off', label: m.animations_off() },
  ]);

  /** The task-detail buttons fold behind one row: 15 switches pushed Theme off the first screen. */
  let actionsOpen = $state(false);
</script>

{#snippet segments(
  options: readonly { value: string; label: string; icon?: typeof Check }[],
  current: string,
  choose: (value: string) => void,
  name: { labelledby?: string; label?: string; testid?: string },
  lg = false,
)}
  <!-- The same white thumb on a grey track as Profile › Show and View options (A15): the theme,
       and the layout's three-way choices -->
  <div
    class={cn('segmented grid grid-cols-3', lg && 'segmented-lg')}
    role="radiogroup"
    {@attach segmentGlide}
    aria-labelledby={name.labelledby}
    aria-label={name.label}
    data-testid={name.testid}
  >
    {#each options as o (o.value)}
      <button
        type="button"
        role="radio"
        aria-checked={current === o.value}
        class="segment"
        onclick={() => choose(o.value)}
      >
        {#if o.icon}<o.icon class="size-4" />{/if}
        {o.label}
      </button>
    {/each}
  </div>
{/snippet}

<SettingsGroup title={m.settings_theme()} id="theme-label">
  <div class="p-3">
    {@render segments(
      themeOptions,
      themeChoice.current,
      (v) => chooseTheme(v as typeof themeChoice.current),
      { labelledby: 'theme-label' },
      true,
    )}
  </div>
</SettingsGroup>
<SettingsGroup
  title={m.settings_background()}
  id="background-label"
  scope="all"
  testid="background"
>
  {#each [{ theme: 'light', label: m.settings_background_light(), pref: app.synced.lightBackground }, { theme: 'dark', label: m.settings_background_dark(), pref: app.synced.darkBackground }] as const as row (row.theme)}
    <SettingsRow label={row.label}>
      <div
        class="flex flex-wrap justify-end gap-2.5"
        role="radiogroup"
        aria-label="{m.settings_background()}: {row.label}"
      >
        {#each BACKGROUNDS[row.theme] as b (b.name)}
          <!-- (A name this version doesn't know, from a newer app: the default shows, and is ticked) -->
          {@const current = BACKGROUNDS[row.theme].some((o) => o.name === row.pref.current)
            ? row.pref.current
            : DEFAULT_BACKGROUND[row.theme]}
          {@const picked = current === b.name}
          <!-- The colour itself, outlined so white shows on white and black on black; its tick
               in that theme's text colour -->
          <button
            type="button"
            role="radio"
            aria-checked={picked}
            aria-label={b.label()}
            {...tip(b.label())}
            data-background={b.name}
            class={cn(
              'flex size-control items-center justify-center rounded-full border',
              BACKGROUND_SWATCH[row.theme],
            )}
            style:background-color="rgb({b.rgb})"
            onclick={() => ((row.pref as { current: string }).current = b.name)}
          >
            {#if picked}<Check class="size-4" />{/if}
          </button>
        {/each}
      </div>
    </SettingsRow>
  {/each}
</SettingsGroup>
<!-- The accent picker: off for now, Ensydo's brand colour for everyone (ACCENT_PICKER) -->
{#if ACCENT_PICKER}<SettingsGroup title={m.settings_accent()} id="accent-label" scope="all">
    <SettingsRow class="py-3">
      <div class="flex flex-wrap gap-2.5" role="radiogroup" aria-labelledby="accent-label">
        {#each ACCENTS as a (a.name)}
          <button
            type="button"
            role="radio"
            aria-checked={app.settings.accent === a.name}
            aria-label={a.label()}
            {...tip(a.label())}
            data-accent={a.name ?? undefined}
            class={cn(
              'flex size-control items-center justify-center rounded-full text-white',
              a.swatch,
            )}
            onclick={() => void app.updateSettings({ accent: a.name })}
          >
            {#if app.settings.accent === a.name}<Check class="size-4" />{/if}
          </button>
        {/each}
      </div>
    </SettingsRow>
  </SettingsGroup>{/if}
<SettingsGroup title={m.settings_section_layout()} scope="device">
  <!-- Density: three short choices, all of them in the row (no list to open) -->
  <SettingsRow label={m.settings_density()}>
    {@render segments(
      densities,
      prefs.density.current,
      (v) => (prefs.density.current = v as Density),
      { label: m.settings_density(), testid: 'density' },
    )}
  </SettingsRow>
  <!-- Text size: five, too many for the row -->
  <SettingsRow label={m.settings_text_size()} for="text-size">
    <SettingsSelect
      id="text-size"
      value={prefs.textSize.current}
      options={textSizes}
      onchange={(v) => (prefs.textSize.current = v as TextSize)}
    />
  </SettingsRow>
  <SettingsRow label={m.settings_animations()} for="animations">
    <SettingsSelect
      id="animations"
      value={prefs.animations.current}
      options={animationChoices}
      onchange={(v) => (prefs.animations.current = v as typeof prefs.animations.current)}
    />
  </SettingsRow>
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
<!-- (The phone bar's four places, iaCy6q3W) -->
{#if shell.phone}<BottomBarSettings />{/if}
<SettingsGroup
  title={m.settings_detail_actions()}
  id="detail-actions-label"
  desc={m.settings_detail_actions_desc()}
  testid="detail-actions"
>
  {@const chosen = app.synced.detailActions.current}
  <button
    type="button"
    class="hover:bg-accent focus-ring-inset flex min-h-11 items-center gap-3 px-4 py-2.5 text-start text-sm outline-none"
    aria-expanded={actionsOpen}
    data-testid="detail-actions-toggle"
    onclick={() => (actionsOpen = !actionsOpen)}
  >
    <span class="flex-1 font-medium">{m.settings_detail_actions_choose()}</span>
    <span class="text-muted-foreground"
      >{m.settings_detail_actions_shown({
        n: DETAIL_ACTIONS.filter((a) => chosen.includes(a.id)).length,
      })}</span
    >
    <ChevronDown
      class={cn(
        'text-muted-foreground size-4 shrink-0 transition-transform',
        actionsOpen && 'rotate-180',
      )}
    />
  </button>
  {#each actionsOpen ? DETAIL_ACTIONS : [] as a (a.id)}
    <div class="flex min-h-11 items-center justify-between gap-4 px-4 py-2.5 row-rule">
      <Label for="detail-action-{a.id}">
        <a.icon class="text-muted-foreground size-4" />
        {a.label()}
      </Label>
      <Switch
        id="detail-action-{a.id}"
        checked={chosen.includes(a.id)}
        onCheckedChange={(on) =>
          (app.synced.detailActions.current = toggleDetailAction(chosen, a.id, on))}
      />
    </div>
  {/each}
</SettingsGroup>
