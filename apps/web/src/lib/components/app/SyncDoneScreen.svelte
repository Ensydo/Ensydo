<script lang="ts">
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import CreditCard from '@lucide/svelte/icons/credit-card';
  import Lock from '@lucide/svelte/icons/lock';
  import Mail from '@lucide/svelte/icons/mail';
  import { app } from '#lib/app.svelte.js';
  import { billing, planDay } from '#lib/billing.svelte.js';
  import { syncStatus } from '#lib/trial-status.js';
  import SyncPerks from './SyncPerks.svelte';
  import TrialDays from './TrialDays.svelte';
  import { intlLocale, m } from '#lib/i18n.js';
  import {
    entry,
    flushFunnel,
    funnel,
    keptWhat,
    keepWhat,
    syncFlow,
  } from '#lib/sync-flow.svelte.js';
  import AuthButton from './auth/AuthButton.svelte';
  import AuthFrame from './auth/AuthFrame.svelte';
  import StateIcon from './auth/StateIcon.svelte';
  import QuietLink from './auth/QuietLink.svelte';
  import { renderSVG } from 'uqr';
  import { isBundled, isNative, serverUrl } from '#lib/native/platform.js';
  import { appOpenIntent, doneKind } from '#lib/sync-done.js';
  import { androidApp, appLink } from '#lib/android-app.js';
  import { SITE_DOWNLOADS, openSite } from '#lib/site-links.js';

  /**
   * The sync flow's end (T0GEFYhj, mockup "✓ Done"): the tasks are in the account, and until when
   * it's free. Then, by device (QZJa1c2r): a computer shows a QR code for the phone, a phone's
   * browser on Android opens the app (which signs in with Continue with the browser), an iPhone
   * says how to put it on the home screen, an installed app just goes back.
   */
  const until = syncFlow.done?.until ?? null;
  /** On the free trial: said in words, with its days (T0GEFYhj) */
  const trial = $derived.by(() => {
    const s = syncStatus(app.me, billing.offer?.trialDays ?? 0);
    return s?.kind === 'trial' ? s : null;
  });
  const what = keptWhat();
  const kind = doneKind({
    native: isNative,
    standalone:
      typeof matchMedia !== 'undefined' && matchMedia('(display-mode: standalone)').matches,
    userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent,
    touchPoints: typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints,
  });
  // The server's web app (the desktop app is bundled: its server's).
  const origin = isBundled ? serverUrl() : typeof location === 'undefined' ? '' : location.origin;
  // Dark on white in both themes: phone cameras read that best (as DeviceLinkPanel).
  /** Without the app: Google Play on a server whose app is there (vRcXnnYn), else the APK page */
  let playFallback = $state<string | undefined>(undefined);
  if (kind === 'android')
    void androidApp().then((a) => a === 'play' && (playFallback = appLink('play')));
  const qr = kind === 'computer' && origin ? renderSVG(origin, { border: 2 }) : null;
  flushFunnel();
  funnel('done', { entry: entry() ?? 'none', kind });
  function back() {
    syncFlow.done = null;
    keepWhat(null);
  }
</script>

<AuthFrame title={trial ? m.trial_started_title() : m.sync_flow_done_title()} testid="sync-done">
  {#snippet icon()}<StateIcon icon={CircleCheck} />{/snippet}
  {#snippet sub()}
    <p>
      {#if what}{m.sync_flow_done_text(what)}{/if}
      {#if trial}<span data-testid="sync-done-until"
          >{m.trial_started_until({ date: planDay(trial.until, intlLocale()) })}</span
        >{:else if until}<span data-testid="sync-done-until"
          >{m.sync_flow_done_free({ date: planDay(until, intlLocale()) })}</span
        >{/if}
    </p>
  {/snippet}
  {#if trial}
    <div class="bg-muted rounded-surface p-4">
      <TrialDays
        left={trial.left}
        since={trial.since}
        until={trial.until}
        progress={trial.progress}
      />
    </div>
    <SyncPerks
      testid="sync-done-trial"
      perks={[
        { icon: Mail, title: m.trial_perk_mail() },
        { icon: Lock, title: m.trial_perk_e2e(), encryption: true },
        { icon: CreditCard, title: m.trial_perk_card() },
      ]}
    />
  {/if}
  {#if qr}
    <div class="flex flex-col items-center gap-2" data-testid="sync-done-qr" data-url={origin}>
      <div class="rounded-surface size-44 overflow-hidden bg-white [&>svg]:size-full">
        <!-- eslint-disable-next-line svelte/no-at-html-tags -- uqr's SVG of our own URL -->
        {@html qr}
      </div>
      <p class="text-muted-foreground text-center text-sm">{m.sync_done_scan()}</p>
    </div>
  {:else if kind === 'iphone'}
    <p class="text-muted-foreground text-sm" data-testid="sync-done-iphone">
      {m.sync_done_iphone()}
    </p>
  {/if}
  {#snippet actions()}
    {#if kind === 'android'}
      <AuthButton href={appOpenIntent(origin, playFallback)} data-testid="sync-done-app">
        {m.sync_done_open_app()}
      </AuthButton>
      <p class="text-muted-foreground text-center text-xs">{m.sync_done_not_installed()}</p>
    {:else}
      <AuthButton onclick={back} data-testid="sync-done-back">
        {m.sync_flow_done_back()}
      </AuthButton>
    {/if}
  {/snippet}
  {#snippet footer()}
    {#if kind === 'android'}
      <QuietLink onclick={back} testid="sync-done-back">{m.sync_done_keep_browser()}</QuietLink>
    {:else}
      <QuietLink
        onclick={() => openSite(SITE_DOWNLOADS)}
        testid="sync-done-apps"
        class="self-center">{m.sync_done_other_apps()} ↗</QuietLink
      >
    {/if}
  {/snippet}
</AuthFrame>
