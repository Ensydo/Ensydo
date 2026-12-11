import type { ApiKeyInfo } from './protocol';
import type { SyncEngine } from './sync/engine';

/**
 * Account API keys (docs/decisions.md): a key logs in as this user, for scripts, and
 * opens all their lists. The client makes it (keys.ts `newApiKey`); the server keeps what it
 * can't open. Shown once.
 */

/** The server calls the API key flows make (packages/client implements them). */
export interface ApiKeysApi {
  list(): Promise<ApiKeyInfo[]>;
  create(key: {
    id: string;
    auth: string;
    sealed: { nonce: string; ciphertext: string };
    name: { nonce: string; ciphertext: string };
  }): Promise<void>;
  revoke(id: string): Promise<void>;
}

/** One of the user's API keys, its name opened. */
export interface ApiKey {
  id: string;
  /** null if it doesn't open here (made under another master key) */
  name: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

/** Most characters in a key's name. */
export const API_KEY_NAME_MAX = 100;

/** Makes a key: returns it (show it once: it can't be had again) and its ID. */
export async function addApiKey(
  engine: SyncEngine,
  api: ApiKeysApi,
  name: string,
): Promise<{ id: string; apiKey: string }> {
  const { apiKey, ...key } = await engine.newApiKey(name.trim().slice(0, API_KEY_NAME_MAX));
  await api.create(key);
  return { id: key.id, apiKey };
}

/** The user's keys with their names, oldest first. */
export async function apiKeys(engine: SyncEngine, api: ApiKeysApi): Promise<ApiKey[]> {
  return Promise.all(
    (await api.list()).map(async (k) => ({ ...k, name: await engine.apiKeyName(k.id, k.name) })),
  );
}
