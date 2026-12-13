<script lang="ts">
  // First: sets the language before anything renders.
  import '#lib/i18n.js';
  import './layout.css';
  import './glass.css';
  import './islands.css';
  import './redesign.css';
  import './press.css';
  import TipHost from '#lib/components/app/TipHost.svelte';
  import CrashToast from '#lib/components/app/CrashToast.svelte';
  import AskedReportSheet from '#lib/components/app/AskedReportSheet.svelte';
  import { toastUncaught } from '#lib/crash.svelte.js';
  import { mount, onMount, unmount } from 'svelte';
  import { isBundled } from '#lib/native/platform.js';
  import { blockTouchContextMenu } from '#lib/context-menu.js';
  import { wearGlass } from '#lib/glass.js';
  import { wearIslands } from '#lib/islands.js';
  import { trackNear } from '#lib/near.js';
  import { trackModality } from '#lib/focus-modality.js';
  import { reportUncaught } from '#lib/report.js';
  import { noteUse } from '#lib/review-prompt.js';
  import { setAnimationSpeed } from '#lib/animation-speed.js';
  import { applyMotion } from '#lib/appearance.js';
  import { prefs } from '#lib/prefs.svelte.js';
  // Before the browser offers to install the app (it does once, early): Apps & devices shows it.
  import '#lib/install-prompt.svelte.js';
  import type { LayoutProps } from './$types';
  import type { Component } from 'svelte';
  import { touchOnly } from '#lib/pointer.js';

  let { children }: LayoutProps = $props();

  /**
   * Touch screens: the scrollbar of every scroller without one of its own (7rhbe5tw), on every
   * page (the browser's is hidden there, layout.css). Loaded apart, and only on touch screens.
   */
  let TouchScrollbar = $state<Component | null>(null);
  $effect(() => {
    if (!touchOnly() || TouchScrollbar) return;
    void import('#lib/components/app/TouchScrollbar.svelte').then(
      (m) => (TouchScrollbar = m.default),
      () => {},
    );
  });

  $effect(() => setAnimationSpeed(Number(prefs.animationSpeed.current)));
  $effect(() => applyMotion(prefs.animations.current));

  onMount(() => {
    // A list's read-only page (/s/<token>, and the old /v/<token> that sends on to it; task
    // 1i6f9mqd): no account, so nothing of the app's runs there: no error reports, no service
    // worker (it would cache the app for a visitor).
    if (/^\/[sv]\//.test(location.pathname)) return blockTouchContextMenu();
    reportUncaught();
    // A day the app was used on (the store review prompt, review-prompt.ts)
    noteUse();
    const stopCrashToast = toastUncaught();
    const stopContextMenu = blockTouchContextMenu();
    const stopNear = trackNear();
    // Focus marks only after Tab or the arrow keys (focus-modality.ts)
    const stopModality = trackModality();
    const stopGlass = wearGlass(document);
    const stopIslands = wearIslands(document);
    // The phone chrome's fade while a finger scrolls (Te60Nzzu), loaded apart: not needed to start
    let stopScrollChrome = () => {};
    let stopped = false;
    void import('#lib/scroll-chrome.js').then(({ wearScrollChrome }) => {
      if (!stopped) stopScrollChrome = wearScrollChrome(document);
    });
    // The islands tuner (/dev/islands-tune, fqSwRzrC): a panel over the app, only while it's on,
    // loaded apart (lab code stays out of the start)
    let stopTuner = () => {};
    let tunerOn = false;
    try {
      tunerOn = localStorage.getItem('ensydo:islands-tune') === '1';
    } catch {
      // (No storage: no tuner)
    }
    if (tunerOn)
      void import('#lib/components/dev/IslandsTuner.svelte').then(({ default: Tuner }) => {
        const tuner = mount(Tuner, { target: document.body });
        stopTuner = () => void unmount(tuner);
      });
    // The text tuner (/dev/type-tune) the same way
    let stopTypeTuner = () => {};
    let typeTunerOn = false;
    try {
      typeTunerOn = localStorage.getItem('ensydo:type-tune') === '1';
    } catch {
      // (No storage: no tuner)
    }
    if (typeTunerOn)
      void import('#lib/components/dev/TypeTuner.svelte').then(({ default: Tuner }) => {
        const tuner = mount(Tuner, { target: document.body });
        stopTypeTuner = () => void unmount(tuner);
      });
    // The list look tuner (/dev/list-look) the same way
    let stopLookTuner = () => {};
    let lookTunerOn = false;
    try {
      lookTunerOn = localStorage.getItem('ensydo:list-look') === '1';
    } catch {
      // (No storage: no tuner)
    }
    if (lookTunerOn)
      void import('#lib/components/dev/ListLookTuner.svelte').then(({ default: Tuner }) => {
        const tuner = mount(Tuner, { target: document.body });
        stopLookTuner = () => void unmount(tuner);
      });
    // Not under vite dev in an automated browser (motion:check): there the worker imports the
    // unbundled sources (paraglide's messages alone are ~8 MB with their source maps), and
    // Chromium can't keep that many script bytes for an incognito context, which every
    // Playwright context is ("ServiceWorker cannot be started", tv3vYgFl).
    if (
      !isBundled &&
      'serviceWorker' in navigator &&
      !(import.meta.env.DEV && navigator.webdriver)
    ) {
      // Once the start is through (`ensydo:start-done`: the app's first sync done, or a screen
      // before the app shown; other pages after 10 s): its install fetches and caches the app's
      // ~360 files and the browser compiles the scripts, which took the network and the CPU from
      // a first start's own (an e2e test's waited ~0.5 s longer for its Inbox).
      let registering: Promise<ServiceWorkerRegistration> | undefined;
      const register = () =>
        (registering ??= navigator.serviceWorker.register('/service-worker.js', {
          type: 'module',
        }));
      addEventListener('ensydo:start-done', () => void register(), { once: true });
      setTimeout(() => void register(), 10_000);
      // Asked for before that (Settings' notifications, lib/notifications.ts): it registers now.
      addEventListener('ensydo:worker-wanted', (e) => {
        (e as CustomEvent<{ reg?: Promise<ServiceWorkerRegistration> }>).detail.reg = register();
      });
      // A minute in, once the page is idle, the worker caches what it left out of its install
      // (Mermaid's chunks, Wg6OcCgl; the drawing editor, XHNK3oSe: ~12 MB), once per page load.
      // Not right after the start: Chrome compiles the scripts it caches, and asked at once that
      // took the CPU from the start (e2e second devices' first syncs timed out, 4 of 8).
      void navigator.serviceWorker.ready.then((reg) => {
        const ask = () => reg.active?.postMessage({ type: 'later' });
        setTimeout(() => {
          if ('requestIdleCallback' in window) requestIdleCallback(ask, { timeout: 10_000 });
          else ask();
        }, 60_000);
      });
    }
    return () => {
      stopModality();
      stopTuner();
      stopTypeTuner();
      stopLookTuner();
      stopContextMenu();
      stopNear();
      stopIslands();
      stopped = true;
      stopScrollChrome();
      stopGlass();
      stopCrashToast();
    };
  });
</script>

{@render children()}
{#if TouchScrollbar}<TouchScrollbar />{/if}
<TipHost />
<!-- Unexpected errors: a toast over whatever failed (lib/crash.svelte.ts) -->
<CrashToast />
<!-- With diagnostics off: "Send a report?" of that one error (8hkzzCvi, behind its flag) -->
<AskedReportSheet />
