import { addApiKey, apiKeys as listApiKeys, type ApiKey } from '@ensydo/core';
import * as api from './api';
import { app } from './app.svelte';
import { isBundled, serverUrl } from './native/platform';

/**
 * The user's API keys (docs/decisions.md): log in as the user, for scripts. Made
 * here (the key seals the master key), shown once; the server only keeps what it can't open.
 * Settings → External access.
 */
class ApiKeys {
  /** The user's keys; null until loaded */
  list = $state<ApiKey[] | null>(null);

  async load(): Promise<ApiKey[]> {
    this.list = await listApiKeys(app.engine!, api.apiKeys);
    return this.list;
  }

  /** The command to log in with a key. */
  command(key: string): string {
    const server = isBundled ? serverUrl() : location.origin;
    return `ensydo login ${server} --key ${key}`;
  }

  /** A new key: the key itself, to show once. */
  async add(name: string): Promise<string> {
    const { apiKey } = await addApiKey(app.engine!, api.apiKeys, name);
    await this.load();
    return apiKey;
  }

  async revoke(id: string) {
    await api.apiKeys.revoke(id);
    await this.load();
  }
}

export const apiKeys = new ApiKeys();
