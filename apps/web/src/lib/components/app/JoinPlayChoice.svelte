<script lang="ts">
  import Globe from '@lucide/svelte/icons/globe';
  import Smartphone from '@lucide/svelte/icons/smartphone';
  import { joinHandle } from '#lib/api.js';
  import { m } from '#lib/i18n.js';
  import { appJoinIntent } from '#lib/join-link.js';
  import { playLink } from '#lib/play-invite.js';
  import AuthButton from './auth/AuthButton.svelte';
  import AuthFrame from './auth/AuthFrame.svelte';
  import QuietLink from './auth/QuietLink.svelte';

  /**
   * The join page in an Android browser when the app is on Google Play (vRcXnnYn,
   * lib/play-invite.ts): "Get the app" (Play carries the invitation into the app it installs) or
   * "Continue in the browser" (LoginScreen's form). Loaded only there, not with the start.
   */
  let {
    title,
    sub,
    token,
    onbrowser,
    onlogin,
  }: {
    title: string;
    sub: string;
    token: string;
    onbrowser: () => void;
    onlogin: () => void;
  } = $props();

  /** The invitation's one-time handle for the Play link (null: none, the plain listing then) */
  let handle = $state<string | null>(null);
  /**
   * The handle came, or won't (at most 2 s): "Get the app" waits for it, as Chrome only follows
   * the intent from a tap on a link that's ready.
   */
  let asked = $state(false);
  $effect(() => {
    let stale = false;
    const done = (h: string | null) => {
      if (stale || asked) return;
      handle = h;
      asked = true;
    };
    const timer = setTimeout(() => done(null), 2000);
    void joinHandle(token).then(done, () => done(null));
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  });
  /** The app opens on the invitation; without it, Play installs it, then the same. */
  const href = $derived(
    appJoinIntent(
      location.origin,
      token,
      playLink(handle ? { kind: 'invite', server: location.origin, handle } : null),
    ),
  );
  /** "Get the app" was tapped: back here, the app may be installed now. */
  let gotApp = $state(false);
</script>

<AuthFrame {title} {sub}>
  {#if gotApp}
    <p class="text-muted-foreground text-sm" data-testid="join-play-installed">
      {m.android_join_text()}
    </p>
  {/if}
  {#snippet actions()}
    <AuthButton {href} disabled={!asked} onclick={() => (gotApp = true)} data-testid="join-get-app">
      <Smartphone />{gotApp ? m.android_join_open() : m.join_get_app()}
    </AuthButton>
    <AuthButton variant="secondary" onclick={onbrowser} data-testid="join-in-browser">
      <Globe />{m.join_in_browser()}
    </AuthButton>
  {/snippet}
  {#snippet footer()}
    <QuietLink onclick={onlogin} testid="join-have-account">{m.join_have_account()}</QuietLink>
  {/snippet}
</AuthFrame>
