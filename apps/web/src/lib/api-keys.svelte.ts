import {
  addAgentKey,
  addApiKey,
  agentKeys as listAgentKeys,
  apiKeys as listApiKeys,
  type ApiKey,
} from '@ensydo/kernel';
import * as api from './api';
import { app } from './app.svelte';
import { isBundled, serverUrl } from './native/platform';

/**
 * The user's API keys (docs/decisions.md): log in as the user, for scripts. Made
 * here (the key seals the master key), shown once; the server only keeps what it can't open.
 * Settings → External access.
 */
/** What ApiKeyList shows and does: the user's own keys, or one agent's ([`AgentKeys`]). */
export interface KeyStore {
  list: ApiKey[] | null;
  load(): Promise<ApiKey[]>;
  /** What to show once for a new key: the login command, or the key itself */
  command(key: string): string;
  add(name: string): Promise<string>;
  revoke(id: string): Promise<void>;
}

class ApiKeys implements KeyStore {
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

/**
 * One agent's keys (docs/decisions/agent-keys-let-each-session-sign-in-as-the-agent.md): each
 * machine that logs in with one gets a login of its own as the agent. Made here (the key seals
 * the agent's pairing), shown once; the agent's name for it is sealed with its key.
 */
export class AgentKeys implements KeyStore {
  list = $state<ApiKey[] | null>(null);

  constructor(readonly agentId: string) {}

  async load(): Promise<ApiKey[]> {
    this.list = await listAgentKeys(app.engine!, api.agentKeys, this.agentId);
    return this.list;
  }

  /** The key itself: it goes into the machine's secrets (ENSYDO_API_KEY), not a command line. */
  command(key: string): string {
    return key;
  }

  /** The `ensydo login` command each machine runs, the key from ENSYDO_API_KEY or stdin. */
  login(): string {
    const server = isBundled ? serverUrl() : location.origin;
    return `ensydo login ${server} --key -`;
  }

  async add(name: string): Promise<string> {
    const me = app.me!;
    const { agentKey } = await addAgentKey(
      app.engine!,
      api.agentKeys,
      this.agentId,
      { id: me.id, email: me.email },
      name,
    );
    await this.load();
    return agentKey;
  }

  async revoke(id: string) {
    await api.agentKeys.revoke(this.agentId, id);
    await this.load();
  }
}
