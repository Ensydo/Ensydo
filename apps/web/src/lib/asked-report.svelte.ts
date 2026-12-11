import { version } from '$app/env';
import { bannerWhere, buildReport, type AskedReport, type ReportSource } from './asked-report';
import { setReportOffer } from './asked-report-hook';
import { flushReports, mayAsk, maySendUnasked, noteAsked, queueReport } from './asked-report-queue';
import { isDesktop, isExtension, isNative } from './native/platform';
import { apiUrl, wanted } from './report';

/**
 * "Something went wrong. Send a report?" (https://app.ensydo.com/t/8hkzzCvi): the crash toast,
 * uncaught errors and problem banners `offer` their error here; while the person may be asked
 * (./asked-report-queue `mayAsk`), it becomes `pending`, which the prompt shows with "What's in
 * it" (the report itself). Nothing leaves the device unless they press Send.
 */

const PATH = '/api/problem-reports';

function session(): Storage | undefined {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
}

function local(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** The synced "ask for reports" (app/synced-settings `askReports`), from its copy on the device */
function askReports(): boolean {
  try {
    return localStorage.getItem('ensydo:ask-reports') !== 'false';
  } catch {
    return true;
  }
}

/** The synced "Always send crash reports" (`alwaysReports`, pYYOGHqD), from its copy on the device */
function alwaysReports(): boolean {
  try {
    return localStorage.getItem('ensydo:always-reports') === 'true';
  } catch {
    return false;
  }
}

const send = (reports: AskedReport[]) =>
  fetch(apiUrl(PATH), {
    method: 'POST',
    // No session token: a report isn't tied to anyone, and works without an account.
    headers: { 'content-type': 'application/json' },
    credentials: 'omit',
    body: JSON.stringify({ reports }),
    signal: AbortSignal.timeout(10_000),
  });

let flushing = Promise.resolve();

/** Sends the reports said yes to that are still waiting. Never throws. */
export function flushAskedReports(): Promise<void> {
  // One at a time, across tabs too (a yes and coming online at once would send it twice).
  const flush = () => flushReports(send, local());
  flushing = flushing.then(() =>
    globalThis.navigator?.locks
      ? navigator.locks.request('ensydo:asked-report-queue', flush)
      : flush(),
  );
  return flushing;
}

/** Whether the report is about a problem banner (else a crash or an uncaught error); all are offered on the bottom toast */
export const onBanner = (report: AskedReport | null) => report?.source === 'banner';

class AskedReports {
  /** The report the prompt asks about, or none: the bottom toast (CrashToast) offers Send report */
  pending = $state.raw<AskedReport | null>(null);
  /** "Send a report?" is open (AskedReportSheet): what's in it, Send, Not now */
  sheet = $state(false);

  /**
   * Something went wrong: asks for a report of it, if that may be asked now. `err` is what was
   * thrown (none for a banner). Never throws.
   */
  offer(source: ReportSource, where: string, err?: unknown) {
    try {
      // The extension sends nothing (its store listings declare no diagnostics; ./telemetry).
      // One question at a time: while the sheet is open, later errors wait their turn (a pending
      // one without the sheet is replaced: its toast or banner may be gone).
      if (isExtension || this.sheet) return;
      const report = buildReport(source, where, err, {
        version,
        platform: isNative ? 'android' : isDesktop ? 'desktop' : 'web',
        pathname: location.pathname,
        now: Date.now(),
        uptime: performance.now(),
      });
      const state = { diagnostics: wanted(), askReports: askReports(), always: alwaysReports() };
      // Always send crash reports: the same report, sent without the question.
      if (maySendUnasked(report.kind, state, session())) {
        noteAsked(report.kind, session());
        queueReport(report, local());
        void flushAskedReports();
        return;
      }
      if (!mayAsk(report.kind, state, session())) return;
      noteAsked(report.kind, session());
      this.pending = report;
    } catch {
      // Asking must never break the app.
    }
  }

  /** The banner with this key went: its offer goes too (not while the sheet asks about it). */
  withdraw(key: string) {
    if (!this.sheet && onBanner(this.pending) && this.pending!.where === bannerWhere(key))
      this.pending = null;
  }

  /** Send report on the toast or the banner: the sheet shows what's in it first. */
  open() {
    if (this.pending) this.sheet = true;
  }

  /** Send: queued, then sent (now, or once online). Returns whether there was one. */
  send(): boolean {
    const report = this.pending;
    this.pending = null;
    this.sheet = false;
    if (!report) return false;
    queueReport(report, local());
    void flushAskedReports();
    return true;
  }

  /**
   * Not now (or the toast or banner closed): nothing is sent; this kind isn't asked again this
   * session. `from`: only if the pending one is shown there (closing a banner leaves the
   * toast's offer).
   */
  dismiss(from?: 'toast' | 'banner') {
    if (from && onBanner(this.pending) !== (from === 'banner')) return;
    this.pending = null;
    this.sheet = false;
  }
}

export const askedReports = new AskedReports();
setReportOffer(
  (source, where, err) => askedReports.offer(source, where, err),
  (key) => askedReports.withdraw(key),
);

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void flushAskedReports());
  void flushAskedReports();
}
