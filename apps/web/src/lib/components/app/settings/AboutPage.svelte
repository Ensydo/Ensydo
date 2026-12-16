<script lang="ts">
  import { m } from '#lib/i18n.js';
  import SettingsBack from './SettingsBack.svelte';
  import BookOpen from '@lucide/svelte/icons/book-open';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Code from '@lucide/svelte/icons/code';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import Globe from '@lucide/svelte/icons/globe';
  import MonitorSmartphone from '@lucide/svelte/icons/monitor-smartphone';
  import Scale from '@lucide/svelte/icons/scale';
  import Star from '@lucide/svelte/icons/star';
  import { native } from '#lib/native/bridge.js';
  import { closeOnBack } from '#lib/back.svelte.js';
  import { openSite, SITE, SITE_DOWNLOADS, SITE_GUIDE, SOURCE } from '#lib/site-links.js';
  import OpenSource from '../OpenSource.svelte';
  import { SettingsGroup } from './index.js';
  import { appVersion } from './version.svelte.js';

  /**
   * Settings › About (its own page again): Ensydo itself first, where to
   * find more, what it's built with; the licenses on a page
   * of their own, like an import source.
   */
  let licenses = $state(false);
  closeOnBack(
    () => licenses,
    () => (licenses = false),
  );
  const version = $derived(__APP_TAG__ || appVersion.served || __APP_VERSION__);
  const links = [
    { id: 'website', icon: Globe, label: () => m.about_website(), desc: 'ensydo.com', url: SITE },
    {
      id: 'guide',
      icon: BookOpen,
      label: () => m.about_guide(),
      desc: 'ensydo.com/guide',
      url: SITE_GUIDE,
    },
    {
      id: 'source',
      icon: Code,
      label: () => m.about_source(),
      desc: m.about_source_desc(),
      url: SOURCE,
    },
  ];

  // The Play build (installed from Play or not) links to its store page: "Rate on Google Play".
  let playBuild = $state(false);
  $effect(() => {
    void native.reviewInfo().then((i) => (playBuild = !!i?.playBuild));
  });
</script>

{#snippet row(
  icon: typeof Globe,
  label: string,
  desc: string,
  run: () => void,
  testid: string,
  out = true,
)}
  {@const Icon = icon}
  <button
    type="button"
    class="hover:bg-accent focus-ring-inset flex min-h-11 items-center gap-3 px-4 py-2.5 text-start outline-none row-rule"
    onclick={run}
    data-testid={testid}
  >
    <Icon class="text-muted-foreground size-4.5 shrink-0" />
    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
      <span class="text-sm font-medium">{label}</span>
      <span class="text-muted-foreground truncate text-meta">{desc}</span>
    </span>
    {#if out}<ExternalLink class="text-muted-foreground size-4 shrink-0" />{:else}<ChevronRight
        class="text-muted-foreground size-4 shrink-0"
      />{/if}
  </button>
{/snippet}

{#if licenses}
  <div class="flex flex-col gap-6" data-testid="about-licenses-page">
    <SettingsBack
      label={m.settings_about()}
      onclick={() => (licenses = false)}
      testid="about-back"
    />
    <OpenSource show="licenses" />
  </div>
{:else}
  <div class="flex items-center gap-4 max-sm:px-4" data-testid="about-app">
    <img src="/icons/icon.svg" alt="" class="size-16 shrink-0 rounded-2xl" />
    <div class="flex min-w-0 flex-col gap-0.5">
      <p class="text-lg font-semibold title-lg">
        Ensydo <span class="text-muted-foreground text-sm font-normal tabular-nums">{version}</span>
      </p>
      <p class="text-sm font-medium">{m.about_tagline()}</p>
      <p class="text-muted-foreground text-sm">{m.about_lede()}</p>
    </div>
  </div>
  <SettingsGroup testid="about-links">
    {#each links as l (l.id)}
      {@render row(l.icon, l.label(), l.desc, () => openSite(l.url), `about-${l.id}`)}
    {/each}
    <!-- The apps are on the website's download page (moved here from General) -->
    {@render row(
      MonitorSmartphone,
      m.settings_get_apps(),
      m.settings_get_apps_desc(),
      () => openSite(SITE_DOWNLOADS),
      'settings-get-apps',
    )}
    {#if playBuild}
      {@render row(
        Star,
        m.about_rate(),
        'play.google.com',
        () => void native.openStore(),
        'about-rate',
      )}
    {/if}
  </SettingsGroup>
  <OpenSource show="tools" />
  <SettingsGroup>
    {@render row(
      Scale,
      m.about_licenses(),
      m.about_licenses_desc(),
      () => (licenses = true),
      'about-licenses-open',
      false,
    )}
  </SettingsGroup>
{/if}
