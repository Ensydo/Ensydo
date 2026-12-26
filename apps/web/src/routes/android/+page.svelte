<script lang="ts">
  import { resolve } from '$app/paths';
  import { renderSVG } from 'uqr';
  import { onMount } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { getLocale, m } from '#lib/i18n.js';
  import { androidApp, appLink } from '#lib/android-app.js';
  import { joinHandle } from '#lib/api.js';
  import { appJoinIntent, JOIN_KEY } from '#lib/join-link.js';
  import { PLAY_LISTING, playLink } from '#lib/play-invite.js';

  /**
   * The Android app's download page, to send people to (and where the app's update toast opens):
   * the newest APK this server runs the code of, from `/api/app/latest`
   * (crates/ensydo-server/src/releases.rs), with a QR code for when it's opened on a computer. On a
   * server whose app is on Google Play (vRcXnnYn) the Play listing instead, no APK, except with
   * `?apk`, where an app Play didn't install opens its update: Play may not be able to update that one
   * (croQgLEH). Like /support, it doesn't start the app.
   */
  interface Latest {
    tag: string;
    version: string | null;
    apk: { size: number };
    published: string;
  }

  let latest = $state<Latest | null | undefined>(undefined);
  /** The app is on Google Play: its listing, nothing to download here */
  let play = $state(false);
  /** With the app on Play, the kept invitation's handle, so the install carries it (vRcXnnYn) */
  let handle = $state<string | null>(null);
  const onAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
  const host = location.host;
  const apk = new URLSearchParams(location.search).has('apk');
  /**
   * An invitation opened in this browser (app.keepJoinToken): the join page's "Sign up in the app"
   * came here because the app wasn't installed; once it is, this opens the invitation there.
   */
  const joinToken = onAndroid ? localStorage.getItem(JOIN_KEY) : null;
  // Dark on white in both themes: phone cameras read that best.
  const qr = $derived(
    renderSVG(play ? PLAY_LISTING : location.origin + location.pathname + (apk ? '?apk' : ''), {
      border: 2,
    }),
  );

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    void androidApp().then((kind) => {
      if (kind === 'play' && !apk) {
        play = true;
        if (joinToken)
          void joinHandle(joinToken).then(
            (h) => (handle = h),
            () => {},
          );
        return;
      }
      fetch('/api/app/latest')
        .then((r) => (r.ok ? (r.json() as Promise<Latest>) : null))
        .then((l) => (latest = l))
        .catch(() => (latest = null));
    });
  });

  const details = (l: Latest) =>
    m
      .android_details({
        version: l.version ?? l.tag,
        size: new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 1 }).format(
          l.apk.size / 1e6,
        ),
        date: l.published
          ? new Date(l.published).toLocaleDateString(getLocale(), { dateStyle: 'medium' })
          : '',
      })
      .replace(/ · $/, '');
</script>

<svelte:head>
  <title>{m.android_title()}</title>
</svelte:head>

<main
  class="mx-auto flex min-h-dvh max-w-xl flex-col gap-6 px-5 py-10 sm:px-8 sm:py-14"
  data-testid="android-page"
>
  <header class="flex flex-col gap-2">
    <h1 class="text-2xl font-semibold">{m.android_title()}</h1>
    <p class="text-muted-foreground">{m.android_intro()}</p>
  </header>

  {#if play}
    <section class="flex flex-col gap-2">
      <Button href={appLink('play')} size="lg" class="self-start" data-testid="android-play">
        {m.android_play_get()}
      </Button>
    </section>
    {#if joinToken}
      <section
        class="bg-muted flex flex-col gap-2 rounded-lg p-3 text-sm"
        data-testid="android-join"
      >
        <p>{m.android_join_text()}</p>
        <Button
          href={appJoinIntent(
            location.origin,
            joinToken,
            playLink(handle ? { kind: 'invite', server: location.origin, handle } : null),
          )}
          variant="outline"
          class="self-start"
        >
          {m.android_join_open()}
        </Button>
      </section>
    {/if}
    {#if !onAndroid}
      <section class="flex flex-col gap-2">
        <p class="text-sm">{m.android_play_scan()}</p>
        <div
          class="aspect-square w-44 overflow-hidden rounded-lg bg-white [&>svg]:size-full"
          data-testid="android-qr"
        >
          <!-- eslint-disable-next-line svelte/no-at-html-tags -- uqr's SVG of the Play listing's URL -->
          {@html qr}
        </div>
      </section>
    {/if}
    <p class="text-muted-foreground text-sm">{m.android_step_login({ host })}</p>
  {:else if latest === undefined}
    <p class="text-muted-foreground text-sm" role="status">{m.android_loading()}</p>
  {:else if latest === null}
    <p class="text-sm" role="status" data-testid="android-none">{m.android_none()}</p>
  {:else}
    <section class="flex flex-col gap-2">
      <!-- An API path, not a page: the browser downloads it (SvelteKit would route it). -->
      <Button
        href="/api/app/latest.apk"
        data-sveltekit-reload
        size="lg"
        class="self-start"
        data-testid="android-download"
      >
        {m.android_download()}
      </Button>
      <p class="text-muted-foreground text-sm" data-testid="android-details">{details(latest)}</p>
      <p class="text-muted-foreground text-sm">{m.android_needs()}</p>
    </section>

    {#if joinToken}
      <section
        class="bg-muted flex flex-col gap-2 rounded-lg p-3 text-sm"
        data-testid="android-join"
      >
        <p>{m.android_join_text()}</p>
        <Button
          href={appJoinIntent(location.origin, joinToken)}
          variant="outline"
          class="self-start"
        >
          {m.android_join_open()}
        </Button>
      </section>
    {/if}

    {#if !onAndroid}
      <section class="flex flex-col gap-2">
        <p class="text-sm">{m.android_scan()}</p>
        <div
          class="aspect-square w-44 overflow-hidden rounded-lg bg-white [&>svg]:size-full"
          data-testid="android-qr"
        >
          <!-- eslint-disable-next-line svelte/no-at-html-tags -- uqr's SVG of this page's URL -->
          {@html qr}
        </div>
      </section>
    {/if}

    <section class="flex flex-col gap-2">
      <h2 class="font-medium">{m.android_steps_title()}</h2>
      <ol class="text-muted-foreground list-decimal space-y-1.5 pl-5 text-sm">
        <li>{m.android_step_open()}</li>
        <li>{m.android_step_allow()}</li>
        <li>{m.android_step_protect()}</li>
        <li>{m.android_step_login({ host })}</li>
      </ol>
      <p class="text-muted-foreground text-sm">{m.android_updates()}</p>
    </section>
  {/if}

  <a
    class="text-muted-foreground mt-4 text-sm underline underline-offset-2"
    href={resolve('/[...path]', { path: '' })}>{m.android_to_app()}</a
  >
</main>
