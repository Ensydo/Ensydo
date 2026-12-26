import { registerPlugin } from '@capacitor/core';
import { desktop } from './desktop';
import { extension } from './extension';
import { isBackground, isExtension, isNative } from './platform';
import type { Displayed } from './snapshot';
import { recordVaultCall, type StartTimes, type VaultReplyTiming } from './vault-timing';

/**
 * The native parts of the Android app (apps/android: Store, Reminders, TodayWidget, QuickAdd),
 * the same calls from the app (Capacitor's NativePlugin.kt) and from the background page
 * (`window.EnsydoNative`, BackgroundRunner.kt).
 *
 * - The snapshot: what native code shows without the WebView (reminders, the widget, lists for
 *   quick add), written after every sync and local change (./snapshot.ts).
 * - The queue: what the user did outside the app (Done, Snooze, a widget tick, quick add),
 *   applied here and then acknowledged (./queue.ts).
 *
 * The browser extension has the same two in chrome.storage (./extension.ts): its popup shows the
 * snapshot and queues saved pages and ticks.
 */

/** An action taken outside the app, waiting to be applied. */
export type QueueEntry =
  /** `occ`: which occurrence (snapshot.ts), missing in older entries */
  | { qid: string; at: number; type: 'done'; itemId: string; occ?: string }
  /** `fireAt`: when the snoozed reminder was due (ms); older entries have none */
  | { qid: string; at: number; type: 'snooze'; itemId: string; until: number; fireAt?: number }
  /**
   * The extension's popup, on a task it just saved: another start date ("YYYY-MM-DD"), or none.
   * Older entries have `due` instead (`queuedStart`).
   */
  | {
      qid: string;
      at: number;
      type: 'edit';
      itemId: string;
      start?: string | null;
      due?: string | null;
    }
  /** The extension's popup: Undo of a task it just saved */
  | { qid: string; at: number; type: 'trash'; itemId: string }
  /** A reminder swiped away (`fireAt`: when it was due, ms): seen */
  | { qid: string; at: number; type: 'reminderSeen'; itemId: string; fireAt: number }
  /** An activity notice swiped away: what it told is seen (`[space, seq]` pairs) */
  | { qid: string; at: number; type: 'activitySeen'; marks: [string, number][] }
  | {
      qid: string;
      at: number;
      type: 'add';
      /** The task's ID, chosen by the extension's popup to edit or undo it right after */
      id?: string;
      title: string;
      /** The title is taken as it is, not read as quick add ("#tag", dates): a page's title */
      literal?: boolean;
      /** The description (quick add shows one for shared or selected text) */
      body?: string;
      /** A shared link: the title links to it */
      link?: string;
      /** 0.171.0 only: shared text, title and description made from it while `title` is empty */
      shared?: { title: string; text: string };
      /** The start date: "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm" */
      start?: string;
      /** `start`, as older queued entries have it (`queuedStart`) */
      due?: string;
      /**
       * The start date ("YYYY-MM-DD") unless the title names one: the watch's Today and
       * Upcoming pages (today, tomorrow), where a spoken "on Friday" still wins.
       */
      orStart?: string;
      list?: string;
      priority?: number;
    };

/** An activity notification on Android (ActivityNotice.kt); one per `key`. */
export interface ActivityNotice {
  key: string;
  title: string;
  body: string;
  itemId?: string;
  /** JSON `[space, seq][]` of what it tells: swiping it away queues them as seen */
  seen?: string;
  /** The catch-up summary: on a channel that doesn't alert */
  quiet?: boolean;
}

/** What a notification, the widget or quick add asked the app to show. */
export type OpenRequest =
  /** `reminderAt`: its reminder was tapped, due then (ms) */
  | { task: string; reminderAt?: number }
  | { view: 'today' }
  /** A section of Settings (the quick-add notification's question: 'notifications') */
  | { settings: string }
  /** A new task's card at the top of the Inbox (a launcher shortcut) */
  | { add: 'inbox' }
  | { draft: string; start?: string; list?: string; priority?: number };

export interface NativeStatus {
  permission?: string;
  notifications: boolean;
  exactAlarms: boolean;
  unrestricted: boolean;
  /** Exempt from "Pause app activity if unused" (Android 11+; missing before) */
  keptIfUnused?: boolean;
  /** The app's standby bucket (Android 9+) */
  bucket?: 'active' | 'working' | 'frequent' | 'rare' | 'restricted';
  next?: { at: number; title: string };
  lastRun?: { at: number; ms: number; result: string };
  fired: { at: number; shownAt: number; shown: boolean; test: boolean }[];
  queued: number;
  quickAddNotification: boolean;
  /** Instant sync; missing in older APKs */
  wake?: WakeState;
}

/** How the server wakes this app (Push.kt): the transport, and what to send the server. */
export interface WakeState {
  /** Settings: 'auto', 'fcm', 'off', or a UnifiedPush distributor's package */
  choice: string;
  /** FCM works here: Play build, Play services, the server's Firebase project */
  fcmAvailable: boolean;
  /** The Play build (with FCM code) */
  fcmBuild: boolean;
  /** UnifiedPush distributors installed */
  distributors: { id: string; name: string }[];
  transport: 'fcm' | 'unifiedpush' | null;
  /** FCM: the registration token, once known */
  token?: string;
  /** UnifiedPush: the endpoint and the device's Web Push keys, once known */
  endpoint?: string;
  keys?: { p256dh: string; auth: string };
  distributor?: { id: string; name: string };
  /** UnifiedPush registration failed: its reason */
  error?: string;
  lastWake?: { at: number; transport: string; urgency?: string };
}

interface Plugin {
  setSnapshot(o: { json: string }): Promise<void>;
  queue(): Promise<{ entries: QueueEntry[] }>;
  ack(o: { qids: string[] }): Promise<void>;
  displayed(): Promise<{ ids: (string | Displayed)[] }>;
  retract(o: { ids: string[] }): Promise<void>;
  loggedOut(): Promise<void>;
  takeOpen(): Promise<{ open?: OpenRequest }>;
  status(): Promise<NativeStatus>;
  testReminder(): Promise<void>;
  /** The keyboard for what's focused, once the window has focus (a launcher shortcut) */
  showKeyboard(): Promise<void>;
  /** Activity in a shared list (ActivityNotice.kt); one per `key`. */
  notifyActivity(o: ActivityNotice): Promise<void>;
  /** Removes activity notices (seen elsewhere); older APKs lack it */
  cancelActivity?(o: { keys: string[] }): Promise<void>;
  setQuickAddNotification(o: { on: boolean }): Promise<void>;
  requestPermission(): Promise<{ granted: boolean }>;
  openSettings(o: { what: 'notifications' | 'exactAlarms' | 'battery' | 'unused' }): Promise<void>;
  /** Registers for wakes as the server allows (Push.kt) */
  wake(o: { vapidKey: string; fcmProject: string | null }): Promise<WakeState>;
  /** Settings: 'auto', 'fcm', 'off', or a distributor's package */
  chooseWake(o: { choice: string }): Promise<WakeState>;
  /** Vault.kt (vault.ts); older APKs lack it */
  vaultSeal?(o: { plain: string; t: number }): Promise<{ sealed: string } & VaultReplyTiming>;
  vaultOpen?(o: {
    sealed: string;
    t: number;
  }): Promise<{ plain?: string; gone?: boolean } & VaultReplyTiming>;
  /** NativePlugin.startTimes (wall-clock ms); older APKs lack it */
  startTimes?(): Promise<StartTimes>;
  /** EnsydoWebView.kt; older APKs lack it */
  autofillDomain?(o: { url: string }): Promise<void>;
  /** The window's background ("#rrggbb"); older APKs lack it */
  windowColor?(o: { color: string }): Promise<void>;
  /** The store review prompt (Review.kt, Installer.kt); older APKs lack it */
  reviewInfo?(): Promise<ReviewInfo>;
  askReview?(): Promise<{ result: string }>;
  /** Play's install referrer (InstallReferrer.kt, vRcXnnYn); older APKs lack it */
  installReferrer?(): Promise<{ referrer: string | null }>;
  openStore?(): Promise<void>;
  /** A new version on Google Play (PlayUpdate.kt, YfZmPVwu); older APKs lack it */
  playUpdateInfo?(): Promise<PlayUpdateInfo>;
  startPlayUpdate?(): Promise<{ result: string }>;
  /** Ensydo Sync in the Play build (Billing.kt, H4wPz55r); older APKs lack it */
  billingProducts?(o: { ids: string[] }): Promise<{ products?: PlayOffer[]; error?: string }>;
  billingBuy?(o: {
    product: string;
    basePlan: string;
    offerId: string | null;
    accountId: string;
    oldToken: string | null;
  }): Promise<PlaySheet>;
  billingPurchases?(): Promise<{ purchases?: PlayPurchase[]; error?: string }>;
  /** Billing.kt: purchases changed with no sheet open (a pending payment went through) */
  addListener(event: 'billing', cb: (e: PlaySheet) => void): Promise<unknown>;
  addListener(event: 'queued' | 'open' | 'wake', cb: () => void): Promise<unknown>;
  /** ImeMotion.hold: the keyboard overlays the page instead of shrinking it; older APKs lack it */
  keyboardOverlay?(o: { on: boolean }): Promise<void>;
  /** ImeMotion.kt: the keyboard's motion as it starts; older APKs lack it */
  addListener(event: 'ime', cb: (e: ImeMotionEvent) => void): Promise<unknown>;
}

/** What the store review prompt needs from the APK (NativePlugin.reviewInfo) */
export interface ReviewInfo {
  /** The Play flavor (not the F-Droid one) */
  playBuild: boolean;
  /** Google Play installed it */
  fromPlay: boolean;
  /** First install (ms) */
  installedAt: number;
}

/**
 * What Google Play knows of a newer version (PlayUpdate.kt): `available`, `inProgress` (an
 * immediate update left half way: to be resumed), `none`, `unavailable` (not installed from Play,
 * the F-Droid build, an older APK, off Android) or `failed` (Play didn't answer).
 */
export interface PlayUpdateInfo {
  state: 'available' | 'inProgress' | 'none' | 'unavailable' | 'failed';
  versionCode?: number;
  /** Play allows the immediate flow for it */
  immediate?: boolean;
}

/** One of a Play product's offers (Billing.kt): a base plan's own (`offerId` null) or a special one */
export interface PlayOffer {
  product: string;
  basePlan: string;
  offerId: string | null;
  /** The offer's tags in the Play Console, e.g. `trial-10d` */
  tags: string[];
  /** Its pricing phases in order: a free trial first (micros 0), the recurring price last */
  phases: { micros: number; currency: string; formatted: string; period: string; cycles: number }[];
}

/** A subscription this Google account holds in the app (Billing.kt) */
export interface PlayPurchase {
  token: string;
  products: string[];
  state: 'purchased' | 'pending';
  acknowledged: boolean;
  /** The billing account it was bought for (Play's obfuscatedAccountId) */
  accountId: string | null;
}

/** What Play's purchase sheet came to (Billing.sheetResult) */
export interface PlaySheet {
  result: 'purchased' | 'pending' | 'cancelled' | 'owned' | 'failed';
  purchases?: PlayPurchase[];
  error?: string;
}

/** BackgroundRunner.Bridge: synchronous, strings only. */
interface Headless {
  setSnapshot(json: string): void;
  queue(): string;
  ack(qids: string): void;
  displayed(): string;
  retract(ids: string): void;
  loggedOut(): void;
  /** JSON of an ActivityNotice (ActivityNotice.kt) */
  notifyActivity?(json: string): void;
  /** JSON array of keys; older APKs lack it */
  cancelActivity?(keys: string): void;
  signedOut?(out: boolean): void;
  /** JSON of `{ vapidKey, fcmProject }` in, WakeState out; older APKs lack it */
  wake?(json: string): string;
  /** Vault.kt (vault.ts): "" on failure; older APKs lack it */
  vaultSeal?(plain: string): string;
  /** JSON `{ plain }`, `{ gone: true }` or `{ error }` */
  vaultOpen?(sealed: string): string;
  finish(result: string): void;
}

/** ImeMotion.kt's `ime`: where the keyboard's top ends (CSS px from the page's top; null: going away) */
export type ImeMotionEvent = { top: number | null; ms: number; curve: number[] };

const plugin = isNative && !isBackground ? registerPlugin<Plugin>('Native') : null;

/** The app's vaultOpen, its timing kept for the start's span (vault-timing.ts). */
async function timedOpen(p: Plugin, sealed: string) {
  const start = performance.now();
  const r = await p.vaultOpen!({ sealed, t: Date.now() });
  recordVaultCall('open', start, r);
  return r;
}
const headless = isBackground
  ? (globalThis as unknown as { EnsydoNative: Headless }).EnsydoNative
  : null;

/**
 * The background page's bridge went away under it: BackgroundRunner destroyed the WebView (the
 * run took over 90 s, or WorkManager stopped the worker) and Chromium's Java bridge then answers
 * "no such method" for every method while the page's script still runs for a moment (0.663.0:
 * `displayed is not a function`, 68RwrRTy). The run is over: nothing more is stored or reported.
 */
export class BridgeGone extends Error {
  override name = 'BridgeGone';
  constructor() {
    super('the background bridge is gone');
  }
}

/** The background bridge while it's there (`finish` is in every APK); throws BridgeGone after. */
function live(): Headless {
  if (typeof headless?.finish !== 'function') throw new BridgeGone();
  return headless;
}

export const native = {
  available: isNative || isExtension,

  async setSnapshot(snapshot: object): Promise<void> {
    if (isExtension) return extension.setSnapshot(snapshot);
    const json = JSON.stringify(snapshot);
    if (headless) live().setSnapshot(json);
    else await plugin?.setSnapshot({ json });
  },

  async queue(): Promise<QueueEntry[]> {
    if (isExtension) return extension.queue();
    if (headless) return JSON.parse(live().queue()) as QueueEntry[];
    return (await plugin?.queue())?.entries ?? [];
  },

  async ack(qids: string[]): Promise<void> {
    if (!qids.length) return;
    if (isExtension) return extension.ack(qids);
    if (headless) live().ack(JSON.stringify(qids));
    else await plugin?.ack({ qids });
  },

  /** The reminders on screen now */
  async displayed(): Promise<Displayed[]> {
    const ids: (string | Displayed)[] = headless
      ? (JSON.parse(live().displayed()) as (string | Displayed)[])
      : ((await plugin?.displayed())?.ids ?? []);
    return ids.map((d) => (typeof d === 'string' ? { id: d } : d));
  },

  async retract(ids: string[]): Promise<void> {
    if (!ids.length) return;
    if (headless) live().retract(JSON.stringify(ids));
    else await plugin?.retract({ ids });
  },

  async loggedOut(): Promise<void> {
    if (isExtension) return extension.loggedOut();
    if (desktop) return desktop.loggedOut?.();
    if (headless) live().loggedOut();
    else await plugin?.loggedOut();
  },

  /** A notification about others' activity in a shared list; one per `key`. */
  async notifyActivity(o: ActivityNotice) {
    // An older APK has no such call in its background bridge.
    if (headless) live().notifyActivity?.(JSON.stringify(o));
    else await plugin?.notifyActivity(o);
  },

  /** Removes activity notices seen on another device (not in older APKs). */
  async cancelActivity(keys: string[]) {
    if (!keys.length) return;
    if (headless) live().cancelActivity?.(JSON.stringify(keys));
    else await plugin?.cancelActivity?.({ keys }).catch(() => undefined);
  },

  /** The background run's sync was refused, or worked again (Watchdog.kt tells the user). */
  signedOut(out: boolean) {
    if (headless) live().signedOut?.(out);
  },

  /**
   * Registers for wakes (instant sync) as the server allows; null in APKs without it (a live
   * update of the web code runs on older native code).
   */
  async wake(o: { vapidKey: string; fcmProject: string | null }): Promise<WakeState | null> {
    if (headless) {
      const bridge = live();
      if (!bridge.wake) return null;
      const state = JSON.parse(bridge.wake(JSON.stringify(o))) as Partial<WakeState>;
      return 'transport' in state ? (state as WakeState) : null;
    }
    if (!plugin) return null;
    try {
      return await plugin.wake(o);
    } catch (err) {
      // "not implemented" in an older APK
      console.warn('wake:', err instanceof Error ? err.message : err);
      return null;
    }
  },

  /**
   * Whether payments may be offered here (docs/decisions.md): on the web
   * and in the extension, and in APKs that say they aren't the Play build. The Play build, and an
   * APK too old to say, only shows a plan's status: no prices, no links to pay.
   */
  async sellsPlans(): Promise<boolean> {
    if (!isNative) return true;
    if (!plugin) return false;
    try {
      const wake = (await plugin.status()).wake;
      return wake ? !wake.fcmBuild : false;
    } catch {
      return false;
    }
  },

  /**
   * The Play build's facts for the store review prompt (review-prompt.ts): null on the web, the
   * desktop, in the background run and in APKs from an older version.
   */
  async reviewInfo(): Promise<ReviewInfo | null> {
    if (!plugin?.reviewInfo) return null;
    try {
      return await plugin.reviewInfo();
    } catch {
      // "not implemented" in an older APK
      return null;
    }
  },

  /**
   * The `referrer` of the Play link the app was installed from (InstallReferrer.kt, read once and
   * kept there), or null: none, the F-Droid build, off Android, an older APK, or no answer.
   */
  async installReferrer(): Promise<string | null> {
    if (!plugin?.installReferrer) return null;
    try {
      return (await plugin.installReferrer()).referrer;
    } catch {
      return null;
    }
  },

  /** Asks Google Play for its review card (Review.kt; Play decides whether it shows). */
  async askReview(): Promise<void> {
    await plugin?.askReview?.().catch(() => undefined);
  },

  /**
   * Ensydo Sync in the Play build (Billing.kt): the native side of lib/store/google-play.ts. Null
   * off Android and in APKs too old to have it.
   */
  get playBilling():
    | (Pick<Required<Plugin>, 'billingProducts' | 'billingBuy' | 'billingPurchases'> & {
        onUpdate(cb: () => void): void;
      })
    | null {
    const p = plugin;
    if (!p?.billingProducts || !p.billingBuy || !p.billingPurchases) return null;
    return {
      billingProducts: (o) => p.billingProducts!(o),
      billingBuy: (o) => p.billingBuy!(o),
      billingPurchases: () => p.billingPurchases!(),
      onUpdate: (cb) => void p.addListener('billing', cb).catch(() => undefined),
    };
  },

  /** What Google Play knows of a newer version (play-update.ts); never throws. */
  async playUpdateInfo(): Promise<PlayUpdateInfo> {
    if (!plugin?.playUpdateInfo) return { state: 'unavailable' };
    try {
      return await plugin.playUpdateInfo();
    } catch {
      return { state: 'failed' };
    }
  },

  /**
   * Play's immediate "Update available" screen (PlayUpdate.kt): "started", "none", "unavailable"
   * or "failed". Never throws.
   */
  async startPlayUpdate(): Promise<string> {
    if (!plugin?.startPlayUpdate) return 'unavailable';
    return (await plugin.startPlayUpdate().catch(() => null))?.result ?? 'failed';
  },

  /** Opens the app's page in the Play Store (Settings › About, the Play build). */
  async openStore(): Promise<void> {
    await plugin?.openStore?.();
  },

  /**
   * Wraps a value with this phone's Keystore key (Vault.kt, vault.ts), or on the desktop the OS
   * keyring's. Null when it can't (the web, an APK from an older version, a Keystore failure, a
   * Linux desktop without a keyring): the value stays as it is.
   */
  async vaultSeal(plain: string): Promise<string | null> {
    if (desktop) return desktop.vaultSeal(plain).catch(() => null);
    // Gone: throws, so vault.ts stores nothing rather than the plain value.
    if (headless) return live().vaultSeal?.(plain) || null;
    if (!plugin) return null;
    try {
      const start = performance.now();
      const r = await plugin.vaultSeal!({ plain, t: Date.now() });
      recordVaultCall('seal', start, r);
      return r.sealed;
    } catch (err) {
      // "not implemented" in an older APK
      console.warn('vault:', err instanceof Error ? err.message : err);
      return null;
    }
  },

  /** When the app's process and activity started (vault-timing.ts); null where it can't say. */
  async startTimes(): Promise<StartTimes | null> {
    return (await plugin?.startTimes?.().catch(() => null)) ?? null;
  },

  /** Opens what vaultSeal wrapped: null when this phone's key can't (another phone); throws on failures. */
  async vaultOpen(sealed: string): Promise<string | null> {
    const bridge = headless && live();
    const r: { plain?: string; gone?: boolean; error?: string } = desktop
      ? await desktop.vaultOpen(sealed)
      : bridge
        ? bridge.vaultOpen
          ? (JSON.parse(bridge.vaultOpen(sealed)) as { plain?: string; gone?: boolean })
          : { error: 'no vault in this APK' }
        : plugin
          ? await timedOpen(plugin, sealed)
          : { error: 'no vault here' };
    if (r.gone) return null;
    if (typeof r.plain !== 'string') throw new Error(`vault: ${r.error ?? 'no answer'}`);
    return r.plain;
  },

  /**
   * The server the login and unlock screens are for: Android's autofill hears its domain instead
   * of the app's https://localhost (EnsydoWebView.kt), so password managers offer what was saved on
   * the server's website. Does nothing in APKs from an older version.
   */
  autofillDomain(url: string) {
    plugin?.autofillDomain?.({ url }).catch(() => {});
  },

  /**
   * The page's background, which the window under it takes too: it shows below the page while
   * the keyboard rises (NativePlugin.windowColor). Does nothing in APKs from an older version.
   */
  windowColor(color: string) {
    plugin?.windowColor?.({ color }).catch(() => {});
  },

  /** The background page is done (the WebView is destroyed after this). */
  finish(result: string) {
    if (isExtension) extension.finish(result);
    // Gone: native code has already stopped waiting.
    if (typeof headless?.finish === 'function') headless.finish(result);
  },

  plugin,
};
