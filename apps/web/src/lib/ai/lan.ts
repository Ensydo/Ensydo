/**
 * Ask's model on a home computer, from the Android app (t0eCIQXR): the app's page is
 * https://localhost, so a plain-http request to another computer is mixed content and the WebView
 * blocks it. Such requests go through the app's LocalNetworkPlugin instead (native, private
 * addresses only, never cleartext beyond this network), and "Find on your Wi-Fi" asks it which
 * computers on the Wi-Fi answer on Ollama's and LM Studio's ports.
 */
import { randomUuid } from '@ensydo/kernel/uuid';
import { isBackground, isNative } from '../native/platform';
import { provider, type Provider } from './providers';

interface Found {
  host: string;
  port: number;
}

interface LocalNetworkPlugin {
  scan(o: { ports: number[]; timeoutMs?: number }): Promise<{
    network: 'local' | 'other' | 'none' | 'denied';
    address?: string;
    hosts: Found[];
  }>;
  request(o: {
    /** For `cancel` */
    id: string;
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  }): Promise<{ status: number; body: string }>;
  cancel(o: { id: string }): Promise<void>;
}

// Boxed: a plugin proxy answers any method, `then` too, so resolving a promise with it fails.
let native: Promise<{ plugin: LocalNetworkPlugin }> | undefined;
function plugin() {
  native ??= import('@capacitor/core').then(({ registerPlugin }) => ({
    plugin: registerPlugin<LocalNetworkPlugin>('LocalNetwork'),
  }));
  return native;
}

/** The Android app (in front): plain http goes through the native plugin */
export const lanApp = isNative && !isBackground;

/**
 * Whether `host` is on the person's own network, as far as its text says: an IP literal in a
 * private range (loopback, the private ranges, link-local, CGNAT as Tailscale uses, IPv6 ULA). A
 * name ("my-pc.local", "pc.fritz.box") passes: the app checks the address it resolves to before
 * sending anything (LanHttp.kt).
 */
export function privateHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 127 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (h.includes(':')) return h === '::1' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h);
  return true;
}

/**
 * Whether a request to `base` goes through the app's plugin: plain http from the Android app,
 * except to the phone itself (the WebView takes loopback as secure, so `fetch` reaches it).
 */
export function viaLan(base: string): boolean {
  if (!lanApp || !/^http:\/\//i.test(base)) return false;
  try {
    return !['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname);
  } catch {
    return true;
  }
}

/**
 * Plain http from the Android app: only to a computer on this network (the plugin refuses the
 * rest; this says so before Save).
 */
export function lanAllowed(base: string): boolean {
  if (!viaLan(base)) return true;
  try {
    return privateHost(new URL(base).hostname);
  } catch {
    return false;
  }
}

/** A `fetch` for plain http through the plugin: the reply as a Response, a refusal as a TypeError */
export async function lanFetch(url: string, init: RequestInit): Promise<Response> {
  const { plugin: p } = await plugin();
  const signal = init.signal;
  if (signal?.aborted) throw signal.reason;
  const id = randomUuid();
  const sent = p.request({
    id,
    url,
    method: init.method ?? 'GET',
    headers: { ...(init.headers as Record<string, string>) },
    ...(typeof init.body === 'string' ? { body: init.body } : {}),
  });
  // Aborted (Ask closed, a find that took too long): the app closes the connection, so the home
  // computer stops too
  const aborted = new Promise<never>((_, reject) => {
    signal?.addEventListener(
      'abort',
      () => {
        void p.cancel({ id }).catch(() => {});
        reject(signal.reason);
      },
      { once: true },
    );
  });
  let r: { status: number; body: string };
  try {
    r = await Promise.race([sent, aborted]);
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new TypeError(e instanceof Error ? e.message : String(e), { cause: e });
  }
  // (A Response can't carry a status outside 200–599)
  const status = r.status >= 200 && r.status <= 599 ? r.status : 502;
  // (nor a body with 204, 205 or 304)
  return new Response([204, 205, 304].includes(status) ? null : r.body, { status });
}

/** The ports a home computer's model server answers on: Ollama's, LM Studio's */
const PORTS: Record<number, Provider['id']> = { 11434: 'ollama', 1234: 'lmstudio' };

export type WifiScan =
  | { network: 'local'; found: { provider: Provider; base: string }[] }
  | { network: 'other' | 'none' | 'denied' };

/**
 * The computers on this Wi-Fi with Ollama or LM Studio, as addresses to set up (only on a tap:
 * Settings › Assist › Find on your Wi-Fi). An open port is only a candidate: AiModelSettings asks
 * each for its models before naming it.
 */
export async function scanWifi(): Promise<WifiScan> {
  const { plugin: p } = await plugin();
  const r = await p.scan({ ports: Object.keys(PORTS).map(Number) });
  if (r.network !== 'local') return { network: r.network };
  return {
    network: 'local',
    found: r.hosts.flatMap((h) => {
      const id = PORTS[h.port];
      if (!id) return [];
      const host = h.host.includes(':') ? `[${h.host}]` : h.host;
      return [{ provider: provider(id), base: `http://${host}:${h.port}/v1` }];
    }),
  };
}
