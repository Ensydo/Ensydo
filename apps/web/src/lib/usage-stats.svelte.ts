import ChartColumn from '@lucide/svelte/icons/chart-column';
import { feedback } from './feedback.svelte';
import { m } from './i18n';
import { isDesktop, isExtension, isNative } from './native/platform';
import { claimStart } from './offers';
import { apiUrl } from './report';
import * as stats from './usage-stats';

/**
 * Anonymous usage statistics in the app (pYYOGHqD; the device's part: ./usage-stats): asked once
 * per device after its first day of use, a switch in Settings › Privacy & security, a few named
 * events (./usage-note), sent at most hourly to the server's /api/usage without a session. Only
 * on servers that take them (`me.usageStats`), never in local mode or the extension.
 */
const OFFER_KEY = 'usage-stats';
const FLUSH_MS = 60 * 60_000;

function store(): stats.Store | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

class UsageStats {
  /** What this device chose (the Settings switch shows it) */
  choice = $state<stats.Choice>(store() ? stats.choice(store()!) : null);
  #flushed = 0;
  /** Asked in this start already (the offer stays up; a sync doesn't replace it) */
  #asked = false;
  /** The day `active` was noted for, so a sync doesn't read and write the days for nothing */
  #active = '';

  /** Yes or no, from the question or the switch: a no forgets the ID and the unsent days. */
  set(yes: boolean) {
    const s = store();
    if (!s) return;
    stats.choose(s, yes);
    this.choice = stats.choice(s);
    if (yes) {
      stats.note(s, 'active');
      void this.flush(true);
    }
  }

  /**
   * After a sync with a server that takes them: today counts as active, the question once it's
   * due (one offer a start: offers.ts), then what's unsent goes out, at most hourly.
   */
  afterSync(serverTakesThem: boolean) {
    const s = store();
    if (!s || isExtension || !serverTakesThem) return;
    this.choice = stats.choice(s);
    if (this.choice === 'yes') {
      const today = stats.dayOf(Date.now());
      if (this.#active !== today) {
        stats.note(s, 'active');
        this.#active = today;
      }
      void this.flush();
    } else if (!this.#asked && stats.askDue(s) && claimStart(OFFER_KEY)) {
      this.#asked = true;
      this.#ask();
    }
  }

  #ask() {
    feedback.warn({
      key: OFFER_KEY,
      tone: 'offer',
      icon: ChartColumn,
      message: m.usage_offer(),
      detail: m.usage_offer_detail(),
      action: {
        label: m.usage_offer_share(),
        run: () => {
          this.set(true);
          feedback.clear(OFFER_KEY);
          feedback.note(m.usage_offer_thanks());
        },
      },
      onclose: () => {
        this.set(false);
        feedback.note(m.usage_offer_closed());
      },
    });
  }

  async flush(now = false) {
    const s = store();
    if (!s || (!now && Date.now() - this.#flushed < FLUSH_MS)) return;
    const report = stats.pending(s, isNative ? 'android' : isDesktop ? 'desktop' : 'web');
    if (!report) return;
    this.#flushed = Date.now();
    try {
      const res = await fetch(apiUrl('/api/usage'), {
        method: 'POST',
        // No session: the statistics aren't tied to anyone.
        headers: { 'content-type': 'application/json' },
        credentials: 'omit',
        body: JSON.stringify(report),
        signal: AbortSignal.timeout(10_000),
      });
      // Sent, or refused for good (a server that stopped taking them, a bad day): done either way.
      if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429))
        stats.sent(s, report);
    } catch {
      // Offline: the next try sends it.
    }
  }
}

export const usage = new UsageStats();
