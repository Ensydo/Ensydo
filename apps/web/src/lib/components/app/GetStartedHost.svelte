<script lang="ts">
  import { openSite, SITE_DOWNLOADS } from '#lib/site-links.js';
  import { onMount, untrack } from 'svelte';
  import { deviceOf } from '@ensydo/kernel';
  import { offerAndroidApp } from '#lib/android-app.js';
  import { PASSKEY_OFFER_SEEN, showPasskeyOffer } from '#lib/passkey-offer.js';
  import { showRecoveryCheck } from '#lib/recovery-check-offer.js';
  import { app } from '#lib/app.svelte.js';
  import { backupFolder, folderBackups, lastDownload } from '#lib/backup.js';
  import { getStarted, LATER_KEY, NET_KEY } from '#lib/get-started.svelte.js';
  import { isDesktop, isExtension, isNative } from '#lib/native/platform.js';
  import {
    notificationState,
    notificationsAllowed,
    notificationsSupported,
  } from '#lib/notifications.js';
  import { localSince } from '#lib/local-card.js';
  import { showcaseLists } from '#lib/showcase.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * Keeps the Get started checklist (lib/get-started.svelte.ts) up to date: what this device is,
   * and what the account and device have, and records the steps done as they get done. Renders
   * nothing.
   */
  const { data } = getWorkspace();

  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const mobile = /Android/i.test(ua) ? 'android' : /iPhone|iPad|iPod/.test(ua) ? 'ios' : null;
  const homeScreen =
    typeof matchMedia !== 'undefined' && matchMedia('(display-mode: standalone)').matches;

  // Device-bound answers, read now and again when the app comes back (a permission given in the
  // browser's settings, a backup made elsewhere in the app).
  let notifications = $state<'on' | 'off' | 'blocked' | 'unsupported'>('unsupported');
  let allowed = $state(false);
  let backups = $state(false);
  async function check() {
    allowed = notificationsAllowed();
    notifications = await notificationState().catch(() => 'unsupported' as const);
    backups =
      app.local &&
      app.recoveryKnown &&
      (folderBackups ? !!(await backupFolder().catch(() => null)) : lastDownload() !== null);
  }
  onMount(() => {
    void check();
    const again = () => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', again);
    addEventListener('focus', again);
    return () => {
      document.removeEventListener('visibilitychange', again);
      removeEventListener('focus', again);
    };
  });
  // Again after a step's own button changed something (permission, backups).
  $effect(() => {
    if (getStarted.checks) untrack(() => void check());
  });

  $effect(() => {
    getStarted.env = {
      local: app.local,
      native: isNative,
      desktop: isDesktop,
      extension: isExtension,
      mobile: isNative ? null : mobile,
      notifications: isNative || notificationsSupported(),
      // Local mode asks no server (its prices load once the flow opens).
      sync: app.local,
    };
  });
  $effect(() => {
    let dated = false;
    for (const t of data.view.tasks.values())
      if (t.start) {
        dated = true;
        break;
      }
    getStarted.facts = {
      tasks: data.view.tasks.size > 0,
      dated,
      showcase: Object.keys(app.synced.showcases.current).length > 0,
      devices: [...data.view.devices.values()],
      homeScreen,
      // Allowed in the browser counts, subscribed or not: a browser whose push service refuses
      // (Brave) would otherwise keep a step whose button can't do more (uoHugVOz).
      notifications: notifications === 'on' || allowed,
      backups,
      imported: false,
    };
    getStarted.blocked = notifications === 'blocked';
  });
  // Local mode: where the backup card stands on this device (Später, the safety net).
  $effect(() => {
    if (!app.local) {
      getStarted.backup = null;
      return;
    }
    const tasks = data.view.tasks.size;
    untrack(() => {
      let laterAt: number | null = null;
      let netShown = false;
      try {
        const later = localStorage.getItem(LATER_KEY);
        laterAt = later === null ? null : Number(later);
        netShown = localStorage.getItem(NET_KEY) !== null;
      } catch {
        // Storage refused: the card follows the plain order.
      }
      getStarted.backup = { tasks, laterAt, since: localSince(), netShown };
    });
  });
  // Local mode: where "Other devices" stands (gFiOFrVt): own tasks (the tour's left out), and
  // whether this start of the app is the one local mode began in.
  $effect(() => {
    if (!app.local) {
      getStarted.devices = null;
      return;
    }
    const lists = data.view.lists;
    const tour = new Set(
      Object.keys(app.synced.showcases.current).flatMap((id) => showcaseLists(lists, id)),
    );
    let tasks = 0;
    for (const t of data.view.tasks.values()) if (!tour.has(t.listId)) tasks++;
    untrack(() => {
      const since = localSince();
      getStarted.devices = {
        tasks,
        since,
        firstSession: since !== null && since >= performance.timeOrigin,
      };
    });
  });
  // The safety net's card counts as shown once it's on screen.
  $effect(() => {
    if (getStarted.card === 'backup' && getStarted.backup && !getStarted.backup.netShown)
      untrack(() => getStarted.sawNet());
  });
  // The last step done: one toast, and Get started leaves the Inbox and Today.
  // Not when the steps changed because local mode was left (Start syncing): nothing was done.
  let wasOpen = 0;
  let wasLocal = app.local;
  $effect(() => {
    const open = getStarted.ready && !getStarted.hidden ? getStarted.open.length : 0;
    const local = getStarted.env?.local ?? app.local;
    if (wasOpen > 0 && open === 0 && getStarted.steps.length && local === wasLocal)
      untrack(() => getStarted.finished());
    wasOpen = open;
    wasLocal = local;
  });
  // A device that never synced may not have the account's answers yet (a new phone): nothing
  // shows or is recorded until it has, or the record's older answers would be overwritten.
  $effect(() => {
    getStarted.ready = data.loaded && (app.local || app.lastSynced !== null);
  });
  // The offer banners, once a start, after this start's first sync (a ✕ on another device is
  // known then): the recovery key check when it's due (recovery-check-offer.ts; local mode too,
  // once its key was shown), else a passkey after an unlock that took more than a tap
  // (passkey-offer.ts), else the app's (android-app.ts).
  let offered = false;
  $effect(() => {
    if (!getStarted.ready || offered || app.demo) return;
    if (!app.local && !app.syncedOnce) return;
    offered = true;
    const synced = app.synced;
    const keyKnown = !app.local || app.recoveryKnown;
    if (keyKnown && showRecoveryCheck({ seen: synced.tipsSeen, local: app.local })) return;
    if (app.local) return;
    const passkey = showPasskeyOffer({
      add: app.addPasskey,
      dismissed: !!synced.tipsSeen.current[PASSKEY_OFFER_SEEN],
      dismiss: () => {
        synced.tipsSeen.current = {
          ...synced.tipsSeen.current,
          [PASSKEY_OFFER_SEEN]: new Date().toISOString(),
        };
      },
    });
    if (passkey) return;
    const hasApp = [...data.view.devices.values()].some((d) => deviceOf(d).kind === 'app');
    void offerAndroidApp({
      hasApp,
      apps: () => openSite(SITE_DOWNLOADS),
    });
  });
  // Done once: done for good, on every device.
  $effect(() => {
    if (getStarted.ready && getStarted.steps.length) getStarted.record();
  });
</script>
