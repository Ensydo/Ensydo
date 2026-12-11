import { getInstanceInfo } from '../api';
import { DEFAULT_SERVER, isBundled, serverUrl } from '../native/platform';

/** Where /dev/meaning's `?base=` said to download from, on this device (labs without a server) */
export const BASE_OVERRIDE = 'ensydo:meaning-base';

/** The last place a server named, for a start without it (offline, or a server that's down) */
const KNOWN_BASE = 'ensydo:meaning-base-known';

/**
 * Where the model downloads from: the override, else what the server names (an app in local mode
 * asks the default server). Null: nowhere; undefined: the server couldn't be asked and never said.
 */
export async function modelBase(): Promise<string | null | undefined> {
  const store = (k: string, v?: string | null) => {
    try {
      if (v === undefined) return localStorage.getItem(k);
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch {
      // No storage: asked each time
    }
    return null;
  };
  const server = serverUrl() || (isBundled ? DEFAULT_SERVER : '');
  const given = store(BASE_OVERRIDE);
  if (given) return new URL(given, server || location.href).href;
  const info = await getInstanceInfo(server).catch(() => null);
  if (!info) return store(KNOWN_BASE) ?? undefined;
  const base = info.models ? new URL(info.models, server || location.href).href : null;
  store(KNOWN_BASE, base);
  return base;
}
