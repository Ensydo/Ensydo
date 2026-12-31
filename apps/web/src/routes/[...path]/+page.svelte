<script module lang="ts">
  import { part } from '#lib/lazy.svelte.js';

  const logoutPart = part(() => import('#lib/components/app/LogoutDialog.svelte'));
  const reauthPart = part(() => import('#lib/components/app/ReauthDialog.svelte'));
</script>

<script lang="ts">
  import { syncStatus } from '#lib/trial-status.js';
  import { billing } from '#lib/billing.svelte.js';
  import { m } from '#lib/i18n.js';
  import { onMount, tick } from 'svelte';
  import { app } from '#lib/app.svelte.js';
  import { syncFlow, takeSyncLink, actOnSyncLink } from '#lib/sync-flow.svelte.js';
  import { preloadMarkdownEditor } from '#lib/markdown-editor.svelte.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import Lazy from '#lib/components/app/Lazy.svelte';
  import { reauth } from '#lib/reauth.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import Guard from '#lib/components/app/Guard.svelte';
  import { isBundled, isDesktop, reloadPage } from '#lib/native/platform.js';
  import { setupScreen, setupTab } from '#lib/native/extension-setup.svelte.js';
  import { hiddenSince } from '#lib/visibility.js';
  import { reportError } from '#lib/report.js';
  import { reloadOnUpdate, resetApp } from '#lib/update.js';
  import type { Component } from 'svelte';
  import { MOTION, reducedMotion } from '#lib/motion.svelte.js';
  import { appLeavesNow } from '#lib/motion/runtime/app-leaves.js';
  import { play, type Playing } from '#lib/motion/runtime/play.js';
  import { CURVES, REST } from '#lib/motion/runtime/plan.js';

  /**
   * The splash's stand-in goes: its page colour fades off the first screen while
   * its mark glides onto the start screen's own, so only one mark is ever seen. The start screen's
   * own entrance (17Oj2x7D: its icon settles and draws its tick) takes over instead: the splash's
   * mark is gone before it shows. A first screen without a mark (the app), or reduced motion: it
   * fades.
   */
  function leaveBootShell() {
    const shell = document.getElementById('boot-shell');
    if (!shell || shell.dataset.leaving !== undefined) return;
    shell.dataset.leaving = '';
    shell.style.pointerEvents = 'none';
    // After the first screen is laid out, so its mark is where it stays.
    requestAnimationFrame(() => {
      const away = (el: HTMLElement, key: string, duration: number) =>
        play(el, {
          key,
          kind: 'leave',
          from: REST,
          to: { ...REST, opacity: 0 },
          duration,
          delay: 0,
          curve: CURVES.out,
        });
      const splash = shell.querySelector<HTMLElement>('.bs-splash');
      const mark = splash?.querySelector<HTMLElement>('img');
      const entrance = document.querySelector('[data-testid="start-screen"] [data-play]');
      const target = entrance
        ? null
        : document.querySelector<HTMLElement>('[data-testid="start-screen"] .start-mark');
      shell.querySelector('.bs-spin')?.remove();
      const going: Playing[] = [];
      if (!reducedMotion() && splash?.offsetParent && mark && (target || entrance)) {
        // The page colour on a layer of its own, so it fades without the mark.
        const page = document.createElement('div');
        page.style.cssText = 'position:absolute;inset:0;background:var(--background)';
        shell.prepend(page);
        shell.style.background = 'transparent';
        going.push(away(page, 'boot-page', MOTION.sheet));
        if (target) {
          const a = mark.getBoundingClientRect();
          const b = target.getBoundingClientRect();
          const scale = b.width / a.width;
          mark.style.transformOrigin = '0 0';
          // (Its own mark waits under the gliding one: one mark, not two.)
          target.style.opacity = '0';
          going.push(
            play(mark, {
              key: 'boot-mark',
              kind: 'pose',
              from: REST,
              to: { ...REST, tx: b.left - a.left, ty: b.top - a.top, sx: scale, sy: scale },
              duration: MOTION.sheet,
              delay: 0,
              curve: CURVES.sheet,
            }),
          );
        } else going.push(away(mark, 'boot-mark', MOTION.fade));
      } else going.push(away(shell, 'boot-shell', MOTION.sheet));
      void Promise.all(going.map((g) => g.finished)).then(() => {
        if (target) target.style.opacity = '';
        shell.remove();
      });
    });
  }

  // The app's code runs: telemetry's "app start" tells loading it from waiting for the server.
  performance.mark('ensydo:js');

  /**
   * A part the start needs didn't come: the error page, which app.html's script reloads once the
   * server has it again (a release replaced it, LvfQ3dSJ).
   */
  let partMissing = $state(false);
  function startFailed(what: string, err: unknown) {
    reportError(what, err);
    app.message = err instanceof Error ? err.message : String(err);
    app.screen = 'error';
    partMissing = true;
    void tick().then(() => dispatchEvent(new Event('ensydo:part-missing')));
  }

  /**
   * The app itself is the biggest part: it loads (and is parsed) while boot waits for the
   * server, not before boot starts.
   */
  let MainApp = $state<Component | null>(null);
  import('#lib/components/app/MainApp.svelte')
    .then((mod) => (MainApp = mod.default))
    .catch((err: unknown) => startFailed('app chunk', err));

  // The app goes: at once, before the page below is updated, so the next one to open is a new one.
  let shown = false;
  $effect.pre(() => {
    const ready = app.screen === 'ready';
    if (shown && !ready) appLeavesNow();
    shown = ready;
  });

  /**
   * The screens before the app (a first visit, signing in, the passphrase, the recovery key) load
   * only when shown: a start that's signed in and unlocked on the device never needs them, and
   * phones parsed them before every start (6XlCkb0G).
   */
  const screens = {
    start: part(() => import('#lib/components/app/StartScreen.svelte')),
    login: part(() => import('#lib/components/app/LoginScreen.svelte')),
    passphrase: part(() => import('#lib/components/app/PassphraseScreen.svelte')),
    recoveryKey: part(() => import('#lib/components/app/RecoveryKeyScreen.svelte')),
    localTasks: part(() => import('#lib/components/app/LocalTasksScreen.svelte')),
    syncStart: part(() => import('#lib/components/app/SyncStartScreen.svelte')),
    syncDone: part(() => import('#lib/components/app/SyncDoneScreen.svelte')),
    trialOffer: part(() => import('#lib/components/app/TrialOfferScreen.svelte')),
    joinAsk: part(() => import('#lib/components/app/JoinAskDialog.svelte')),
    handoff: part(() => import('#lib/components/app/AppHandoffDialog.svelte')),
    deviceLink: part(() => import('#lib/components/app/DeviceLinkDialog.svelte')),
    afresh: part(() => import('#lib/components/app/AfreshDialog.svelte')),
  };
  /**
   * Started from Start syncing with a recovery key nobody saw: the account's new one is shown
   * once, before the app (the sync flow's last step, RecoveryKeyScreen).
   */
  const keyLast = $derived(app.screen === 'ready' && !!app.unsavedRecoveryKey);
  /** Logged in while a local profile's tasks are on this device: asked about first (VF8OYsDA) */
  const askLocal = $derived(app.screen === 'ready' && !keyLast && !!app.localTasks);
  /** The sync flow (T0GEFYhj): its first step over local mode, its end once the tasks are in */
  /**
   * Also while local mode starts again (Back from the account, step 2): step 1 stays up through the
   * reload instead of the loading screen flashing between them.
   */
  const syncStart = $derived(
    syncFlow.start && ((app.screen === 'ready' && app.local) || app.screen === 'loading'),
  );
  const syncDone = $derived(app.screen === 'ready' && !keyLast && !askLocal && !!syncFlow.done);
  /** The free trial offered to an account without a plan (T0GEFYhj) */
  const trialOffer = $derived(
    app.screen === 'ready' &&
      !app.local &&
      !keyLast &&
      !askLocal &&
      !syncDone &&
      !!syncFlow.offer &&
      // Started meanwhile (another device): gone.
      syncStatus(app.me, billing.offer?.trialDays ?? 0)?.kind === 'offer',
  );
  const screen = $derived(
    app.screen === 'start'
      ? screens.start
      : app.screen === 'login'
        ? screens.login
        : app.screen === 'setup' || app.screen === 'unlock' || app.screen === 'recover'
          ? screens.passphrase
          : app.screen === 'recovery-key' || keyLast
            ? screens.recoveryKey
            : askLocal
              ? screens.localTasks
              : null,
  );
  // Over the app, which stays as it is behind them.
  // The extension's login tab closes itself once logged in (3MPPhQi0).
  $effect(() => setupScreen(app.screen, app.keepsUnlocked));
  // A screen before the app (the start screen, the login, an unlock): its start is through (the
  // app's own ends with its first sync, sync-loop.svelte.ts).
  $effect(() => {
    if (app.screen !== 'loading' && app.screen !== 'ready')
      dispatchEvent(new Event('ensydo:start-done'));
  });

  $effect(() => {
    if (syncStart) {
      void screens.syncStart.load().catch((err: unknown) => reportError('screen chunk', err));
      // Step 2 is the login: there at once, no loading between.
      void screens.login.load().catch((err: unknown) => reportError('screen chunk', err));
    }
    if (syncDone)
      void screens.syncDone.load().catch((err: unknown) => reportError('screen chunk', err));
    if (trialOffer)
      void screens.trialOffer.load().catch((err: unknown) => reportError('screen chunk', err));
  });
  $effect(() => {
    screen?.load().catch((err: unknown) => startFailed('screen chunk', err));
  });
  const starting = $derived(
    app.screen === 'loading' ||
      (app.screen === 'ready' && !MainApp) ||
      (screen !== null && !screen.current),
  );
  const Start = $derived(screens.start.current);
  // On the start screen Log in is loaded too, so it slides in at once, never a blank frame between
  // them.
  $effect(() => {
    if (Start) void screens.login.load().catch(() => {});
  });
  const Login = $derived(screens.login.current);
  const Passphrase = $derived(screens.passphrase.current);
  const RecoveryKey = $derived(screens.recoveryKey.current);
  const LocalTasks = $derived(screens.localTasks.current);
  const SyncStart = $derived(screens.syncStart.current);
  const SyncDone = $derived(screens.syncDone.current);
  const TrialOffer = $derived(screens.trialOffer.current);
  const JoinAsk = $derived(screens.joinAsk.current);
  const Handoff = $derived(screens.handoff.current);
  const DeviceLink = $derived(screens.deviceLink.current);
  const Afresh = $derived(screens.afresh.current);
  // (Stays once loaded, so it can close with its animation.)
  $effect(() => {
    if (app.pendingJoin)
      void screens.joinAsk.load().catch((err: unknown) => reportError('screen chunk', err));
  });
  // Log out's question didn't load: said as when the server is away. (Lazy, below, calls it off.)
  $effect(() => {
    if (app.logoutPending !== null)
      void logoutPart.load().catch((err: unknown) => {
        reportError('screen chunk', err);
        feedback.warn({ key: 'logout', message: m.settings_offline() });
      });
  });
  // Another app or device asks to be signed in. Didn't load: said as when the server is away, and
  // nothing is handed over; the request itself stays kept, so the page asks after a reload (which
  // a missing file brings, update.ts). (Not through Lazy's keys: an Enter pressed before the
  // question shows must never answer it.)
  $effect(() => {
    if (app.pendingHandoff && app.screen === 'ready')
      void screens.handoff.load().catch((err: unknown) => {
        reportError('screen chunk', err);
        feedback.warn({ key: 'handoff', message: m.settings_offline() });
        app.pendingHandoff = null;
      });
  });
  $effect(() => {
    if (app.pendingLink && app.screen === 'ready')
      void screens.deviceLink.load().catch((err: unknown) => {
        reportError('screen chunk', err);
        feedback.warn({ key: 'link', message: m.settings_offline() });
        app.pendingLink = null;
      });
  });
  $effect(() => {
    if (app.pendingAfresh)
      void screens.afresh.load().catch((err: unknown) => {
        reportError('screen chunk', err);
        app.answerAfresh(false);
      });
  });

  /** (In the extension the page's address isn't its file: a plain reload finds none.) */
  const tryAgain = () => (isBundled ? void reloadPage() : location.reload());

  /** The app's outline from app.html stands in until there's something to show. */
  $effect(() => {
    if (!starting) leaveBootShell();
  });

  // Once the app shows, the editor loads in the background: ready by the time a task opens.
  $effect(() => {
    if (app.screen !== 'ready' || !MainApp) return;
    return preloadMarkdownEditor();
  });

  onMount(() => {
    if (isDesktop) {
      void import('#lib/native/desktop-start.js')
        .then(({ startDesktop }) => startDesktop(app))
        .catch((err: unknown) => {
          reportError('desktop start', err);
          if (app.screen === 'loading') void app.boot();
        });
      return;
    }
    // Bundled files update with the extension, not by a service worker.
    if (!isBundled) reloadOnUpdate();
    // Before the boot sets the address of the route it opens.
    syncLinked = takeSyncLink();
    void app.boot();
  });

  // The website's `/?sync` link: once the app has settled on the start screen or in local mode.
  let syncLinked = $state(false);
  $effect(() => {
    if (!syncLinked || (app.screen !== 'start' && app.screen !== 'ready')) return;
    void actOnSyncLink(app).then((done) => {
      if (done) syncLinked = false;
    });
  });

  /** Starting takes unusually long: say what it waits for, and offer a way out. */
  let slow = $state(false);
  $effect(() => {
    // (Waiting for an answer isn't slow.)
    if (!starting || app.pendingAfresh) return;
    const began = performance.now();
    const timer = setTimeout(() => {
      slow = true;
      // Not when the page went to the background meanwhile: nothing runs there.
      if (hiddenSince(began)) return;
      reportError(
        'slow start',
        new Error(`still loading after 8 s (step: ${app.bootStep || 'none'})`),
      );
    }, 8000);
    return () => clearTimeout(timer);
  });
</script>

<!-- Whatever throws in here is built again, not swapped for an error page (lib/crash.svelte.ts). -->
<Guard where="page">
  {#if starting}
    <!-- Over the app's outline (app.html), which is all there is to see while it starts. -->
    <div
      class="text-muted-foreground fixed inset-x-0 bottom-24 z-(--z-toast) flex flex-col items-center gap-4 p-4 text-center text-sm"
      data-testid="loading"
      data-part-missing={partMissing ? '' : undefined}
    >
      <p class="sr-only">{m.loading()}</p>
      {#if slow && !app.pendingAfresh}
        <div class="surface-float max-w-sm space-y-3 p-4">
          <p>
            {app.bootStep ? m.loading_slow_step({ step: app.bootStep }) : m.loading_slow()}
          </p>
          <div class="flex justify-center gap-2">
            <Button variant="outline" onclick={() => location.reload()}>{m.action_reload()}</Button>
            <Button variant="outline" onclick={() => void resetApp()}>{m.action_reset_app()}</Button
            >
          </div>
        </div>
      {/if}
    </div>
  {:else if app.screen === 'start' && Start}
    <Start />
  {:else if app.screen === 'login' && Login}
    <Login />
  {:else if (app.screen === 'setup' || app.screen === 'unlock' || app.screen === 'recover') && Passphrase}
    {#key app.screen}
      <Passphrase mode={app.screen} />
    {/key}
  {:else if (app.screen === 'recovery-key' || keyLast) && RecoveryKey}
    <RecoveryKey />
  {:else if askLocal && LocalTasks}
    <LocalTasks />
  {:else if setupTab.finished}
    <div class="flex min-h-dvh items-center justify-center p-4 text-center">
      <p class="text-sm" data-testid="extension-setup-done">{m.extension_setup_done()}</p>
    </div>
  {:else if app.screen === 'ready' && MainApp}
    <MainApp />
    {#if (syncDone && SyncDone) || (trialOffer && TrialOffer)}
      <div class="bg-background fixed inset-0 z-(--z-overlay) overflow-y-auto">
        {#if syncDone && SyncDone}<SyncDone />{:else if TrialOffer}<TrialOffer />{/if}
      </div>
    {/if}
  {:else}
    <div
      class="flex min-h-dvh flex-col items-center justify-center gap-4 p-4 pt-safe-or-4 pb-safe-or-4 text-center"
      data-part-missing={partMissing ? '' : undefined}
    >
      <p class="text-sm">{app.message}</p>
      <Button variant="outline" onclick={tryAgain}>{m.action_try_again()}</Button>
    </div>
  {/if}

  <!-- The sync flow's step 1, over the app or over local mode starting again (Back from step 2) -->
  {#if syncStart && SyncStart}
    <div class="bg-background fixed inset-0 z-(--z-overlay) overflow-y-auto">
      <SyncStart />
    </div>
  {/if}

  <!-- (Its part didn't load: called off, nothing is deleted without the question. An Enter pressed
       before it shows doesn't answer it.) -->
  <Lazy
    part={logoutPart}
    when={app.logoutPending !== null}
    keys={{ cancel: () => (app.logoutPending = null), enter: false }}
  >
    {#snippet children(LogoutDialog: Component)}<LogoutDialog />{/snippet}
  </Lazy>
  {#if DeviceLink}<DeviceLink />{/if}
  <!-- (Its part didn't load: as if it was closed, or whoever asked would wait for ever.) -->
  <Lazy part={reauthPart} when={reauth.asking} keys={{ cancel: () => reauth.done(false) }}>
    {#snippet children(ReauthDialog: Component)}<ReauthDialog />{/snippet}
  </Lazy>
  {#if Handoff}<Handoff />{/if}
  {#if JoinAsk}<JoinAsk />{/if}
  {#if Afresh}<Afresh />{/if}
</Guard>
