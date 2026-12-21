import type { Me } from '@ensydo/kernel';
import { isExtension } from './native/platform';
import { setErrorReports } from './report';
import type { Running } from './telemetry-otel';
import { setSpanSink } from './telemetry-span';

/**
 * Telemetry of this client (traces of page loads and API calls, web vitals; errors go through
 * ./report to the server's log, which ends up there too, and follow the same switch),
 * sent through the server's /api/telemetry. Only runs where the server collects it and the user
 * wants it (`me.telemetry`); the OpenTelemetry SDK is loaded only then. Never content or keys:
 * URLs go without their query, errors with message and stack only.
 *
 * Never in the browser extension, whatever the account's setting: its store listings declare no
 * diagnostics (apps/extension/store/privacy.md; Firefox's data_collection_permissions).
 */

let running: Promise<Running | null> | null = null;
let userId: string | null = null;

/** Starts or stops telemetry to match the logged-in user's setting (null: logged out). */
export function syncTelemetry(me: Pick<Me, 'id' | 'telemetry'> | null) {
  const want = !isExtension && !!me?.telemetry?.available && !!me.telemetry.on;
  if (want && running && userId === me!.id) return;
  stopTelemetry();
  if (!want) return;
  setErrorReports(true);
  userId = me!.id;
  const started = (running = import('./telemetry-otel')
    .then(({ start }) => start(me!.id))
    .catch((err: unknown) => {
      console.warn('telemetry off:', err);
      return null;
    }));
  void started.then((t) => {
    if (t && running === started) setSpanSink(t.span);
  });
}

export function stopTelemetry() {
  const was = running;
  running = null;
  userId = null;
  setSpanSink(null);
  setErrorReports(false);
  void was?.then((t) => t?.stop());
}
