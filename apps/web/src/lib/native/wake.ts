import type { WakeInfo, WakeSubscription } from '@ensydo/kernel/protocol';
import { native, type WakeState } from './bridge';
import { apiFetch, isNative } from './platform';

/** The wake subscription last sent to the server from this device (JSON). */
const SENT_KEY = 'ensydo:wake';

/** What to send the server for this state; null: no wakes (none possible, or not known yet). */
export function wakeSubscription(state: WakeState): WakeSubscription | null {
  if (state.transport === 'fcm' && state.token) return { transport: 'fcm', token: state.token };
  if (state.transport === 'unifiedpush' && state.endpoint && state.keys)
    return { transport: 'unifiedpush', endpoint: state.endpoint, keys: state.keys };
  return null;
}

/**
 * Instant sync in the Android app: registers for wakes with the transport native code picks
 * (FCM or UnifiedPush, Push.kt) and keeps the server's wake subscription for this session up to
 * date. Called after syncs (app and background runs) and when native code has a new endpoint.
 * Returns the state for Settings; null where there's nothing to do (web, older APK or server).
 */
export async function syncWake(): Promise<WakeState | null> {
  if (!isNative) return null;
  const res = await apiFetch('/api/push/wake');
  // A server from before instant sync: the 15-minute background sync only.
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`wake info: ${res.status}`);
  const info = (await res.json()) as WakeInfo;
  const state = await native.wake({ vapidKey: info.vapidKey, fcmProject: info.fcmProject });
  if (!state) return null;
  const sub = wakeSubscription(state);
  const want = sub && JSON.stringify(sub);
  // Unchanged, and the server still has it (it drops subscriptions a push service calls gone).
  if (want === localStorage.getItem(SENT_KEY) && (sub?.transport ?? null) === info.transport)
    return state;
  // Registering, not done yet: keep what the server has until the endpoint or token is known.
  if (!sub && state.transport) return state;
  const sent = sub
    ? await apiFetch('/api/push/wake', {
        method: 'PUT',
        body: JSON.stringify(sub),
        headers: { 'content-type': 'application/json' },
      })
    : await apiFetch('/api/push/wake', { method: 'DELETE' });
  if (!sent.ok) throw new Error(`wake subscription: ${sent.status}`);
  if (want) localStorage.setItem(SENT_KEY, want);
  else localStorage.removeItem(SENT_KEY);
  return state;
}

/** Logged out: the server dropped the session's subscription with it. */
export function forgetWake() {
  localStorage.removeItem(SENT_KEY);
}
