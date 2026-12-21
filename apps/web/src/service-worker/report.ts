/// <reference lib="webworker" />
// Errors of the service worker, handed to the open pages, which report them like their own
// (../lib/report.ts: only with Send diagnostics on, which the worker can't read). Redacted, each
// message once per worker start. With no page open they're dropped.
import { redact } from '@ensydo/kernel/redact';
import { ready } from '@ensydo/kernel/ready';
import { isNetworkFailure } from '../lib/network-failure';
import type { WorkerReport } from '../lib/worker-report';

declare const self: ServiceWorkerGlobalScope;

const MAX_PER_START = 20;
const seen = new Set<string>();

/** After the kernel loaded (redact runs on it); not at all when it couldn't load. */
export function reportError(where: string, err: unknown) {
  void ready.then(
    () => send(where, err),
    () => {},
  );
}

function send(where: string, err: unknown) {
  try {
    const e = err instanceof Error ? err : null;
    const message = redact(e ? `${e.name}: ${e.message}` : String(err)).slice(0, 2000);
    const key = `${where} ${message}`;
    if (seen.has(key) || seen.size >= MAX_PER_START) return;
    seen.add(key);
    const report: WorkerReport = {
      type: 'error-report',
      where: `sw ${where}`.slice(0, 100),
      level: isNetworkFailure(err) ? 'warn' : 'error',
      message,
      ...(e?.stack ? { stack: redact(e.stack).slice(0, 4000) } : {}),
    };
    void self.clients
      .matchAll({ type: 'window' })
      .then((pages) => pages[0]?.postMessage(report))
      .catch(() => {});
  } catch {
    // Reporting must never break the worker.
  }
}

/** Reports uncaught errors and unhandled rejections of the worker. */
export function reportUncaught() {
  self.addEventListener('error', (event) => reportError('uncaught', event.error ?? event.message));
  self.addEventListener('unhandledrejection', (event) => reportError('unhandled', event.reason));
}
