<script lang="ts">
  import { SettingsGroup } from './settings/index.js';
  import { m } from '#lib/i18n.js';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import { onMount } from 'svelte';

  /**
   * Settings → About: the tools the app is built with, and every open-source package it's made
   * of with its license (`/licenses.json`, written by the build: dev/licenses.ts).
   */

  /** What it shows: the tools (on About) or the packages with their licenses (About's sub-page). */
  let { show }: { show: 'tools' | 'licenses' } = $props();

  type Part = 'app' | 'server' | 'android' | 'extension';
  const PART: Record<Part, () => string> = {
    app: m.about_part_app,
    server: m.about_part_server,
    android: m.about_part_android,
    extension: m.about_part_extension,
  };

  /** As dev/licenses.ts writes it */
  interface Licenses {
    packages: {
      name: string;
      version: string;
      license: string;
      author?: string;
      url?: string;
      /** Where its license is, when there's no text of it */
      licenseUrl?: string;
      /** Where it ships */
      parts: Part[];
      /** Its license file's text, in `texts` */
      text?: number;
    }[];
    texts: string[];
  }

  /** Built with: what makes the app without shipping in it (or more than a package of it) */
  const TOOLS: [name: string, url: string][] = [
    ['Svelte & SvelteKit', 'https://svelte.dev'],
    ['Vite', 'https://vite.dev'],
    ['esbuild', 'https://esbuild.github.io'],
    ['TypeScript', 'https://www.typescriptlang.org'],
    ['Tailwind CSS', 'https://tailwindcss.com'],
    ['shadcn-svelte', 'https://shadcn-svelte.com'],
    ['Bits UI', 'https://bits-ui.com'],
    ['Lucide', 'https://lucide.dev'],
    ['Tiptap', 'https://tiptap.dev'],
    ['dnd-kit', 'https://dndkit.com'],
    ['Dexie.js', 'https://dexie.org'],
    ['RustCrypto', 'https://github.com/RustCrypto'],
    ['Hono', 'https://hono.dev'],
    ['Node.js', 'https://nodejs.org'],
    ['PostgreSQL', 'https://www.postgresql.org'],
    ['Capacitor', 'https://capacitorjs.com'],
    ['Kotlin', 'https://kotlinlang.org'],
    ['Android Jetpack', 'https://developer.android.com/jetpack'],
    ['UnifiedPush', 'https://unifiedpush.org'],
    ['Paraglide JS', 'https://inlang.com/m/gerre34r/library-inlang-paraglideJs'],
    ['OpenTelemetry', 'https://opentelemetry.io'],
    ['Playwright', 'https://playwright.dev'],
    ['Vitest', 'https://vitest.dev'],
    ['Inter', 'https://rsms.me/inter/'],
  ];

  let data = $state<Licenses | null>(null);
  let failed = $state(false);

  onMount(async () => {
    try {
      const res = await fetch('/licenses.json');
      if (!res.ok) throw new Error(String(res.status));
      data = (await res.json()) as Licenses;
    } catch {
      failed = true;
    }
  });
</script>

<!-- External sites, not the app's routes. -->
<!-- eslint-disable svelte/no-navigation-without-resolve -->
{#if show === 'tools'}
  <SettingsGroup title={m.about_built_with()} note={m.about_thanks()}>
    <ul class="flex flex-wrap gap-1.5 px-4 py-3" data-testid="about-tools">
      {#each TOOLS as [name, url] (name)}
        <li>
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            class="hover:bg-accent inline-flex rounded-pill border px-2.5 py-1 text-xs transition-colors"
            >{name}</a
          >
        </li>
      {/each}
    </ul>
  </SettingsGroup>
{:else if failed}
  <p class="text-destructive px-4 text-sm">{m.about_licenses_failed()}</p>
{:else if !data}
  <p class="text-muted-foreground px-4 text-sm">{m.about_licenses_loading()}</p>
{:else}
  <SettingsGroup
    title={m.about_licenses()}
    note={m.about_licenses_count({ count: data.packages.length })}
  >
    <ul class="flex flex-col divide-y" data-testid="about-licenses">
      {#each data.packages as p (`${p.name}@${p.version}`)}
        <li>
          <details class="group">
            <summary
              class="hover:bg-accent active:bg-accent flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 py-2 text-sm focus-ring-inset [&::-webkit-details-marker]:hidden"
            >
              <ChevronRight
                class="text-muted-foreground size-3.5 shrink-0 transition-transform group-open:rotate-90"
              />
              <span class="min-w-0 truncate font-medium">{p.name}</span>
              <span class="text-muted-foreground shrink-0 text-xs tabular-nums">{p.version}</span>
              <span class="text-muted-foreground ms-auto shrink-0 text-xs">{p.license}</span>
            </summary>
            <div class="flex flex-col gap-2 px-4 pb-3 ps-9.5">
              <p
                class="text-muted-foreground flex flex-wrap items-center gap-x-3 text-xs"
                data-testid="about-package-meta"
              >
                <span>{p.parts.map((part) => PART[part]()).join(' · ')}</span>
                {#if p.author}<span>{p.author}</span>{/if}
                {#if p.url}
                  <a
                    href={p.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="hover:text-foreground inline-flex items-center gap-1 underline-offset-2 hover:underline"
                    >{m.about_website()}<ExternalLink class="size-3" /></a
                  >
                {/if}
                {#if p.text === undefined && p.licenseUrl}
                  <a
                    href={p.licenseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="hover:text-foreground inline-flex items-center gap-1 underline-offset-2 hover:underline"
                    >{m.about_license_link()}<ExternalLink class="size-3" /></a
                  >
                {/if}
              </p>
              {#if p.text !== undefined}
                <pre
                  class="bg-fill-quiet max-h-64 overflow-auto rounded-md p-2 font-mono text-micro leading-snug whitespace-pre-wrap">{data
                    .texts[p.text]}</pre>
              {:else}
                <p class="text-muted-foreground text-xs">
                  {m.about_license_named({ license: p.license })}
                </p>
              {/if}
            </div>
          </details>
        </li>
      {/each}
    </ul>
  </SettingsGroup>
{/if}
