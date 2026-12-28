import { PersistedState } from 'runed';
import type { ProviderId } from './providers';

/** Its localStorage key (app.svelte.ts empties it at logout without loading this) */
const CONSENT_KEY = 'ensydo:ai-consent';

/**
 * Ask's model on this device (Settings › Assist; cNWkU9Bm): which provider, its address and model.
 * The key isn't here: it's sealed in the AI database (store.ts). Per device, as decided for the
 * AI plan (RDDu4kBq): another device sets up its own. Emptied at logout, with the key.
 */
export interface ModelChoice {
  provider: ProviderId;
  base: string;
  model: string;
}

export const modelChoice = new PersistedState<ModelChoice | null>('ensydo:ai-model', null);

/** A place this device agreed to send tasks to: when, and the shared lists it was told go too */
export interface Consent {
  at: string;
  shared: string[];
}

/**
 * Where this device agreed to send tasks: `<provider> <origin>` → its consent. The consent part
 * shows before the first request to a place not in it, and again when a shared list it didn't
 * name would go too (the decision: the consent names them). Emptied at logout (app.svelte.ts).
 */
export const aiConsent = new PersistedState<Record<string, Consent>>(CONSENT_KEY, {});

/** Whether a request with `shared` lists needs asking first */
export const needsConsent = (given: Consent | undefined, shared: string[]): boolean =>
  !given || !Array.isArray(given.shared) || shared.some((id) => !given.shared.includes(id));

/** A place as consent and keys know it: the provider and the address's origin */
export const consentKey = (provider: ProviderId, base: string): string => {
  let origin = base;
  try {
    origin = new URL(base).origin;
  } catch {
    // (kept as typed)
  }
  return `${provider} ${origin}`;
};
