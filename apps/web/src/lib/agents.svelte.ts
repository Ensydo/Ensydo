import {
  addAgent,
  connectAgent,
  deriveIdentity,
  deriveKemIdentity,
  getAgent,
  removeAgent,
  saveAgent,
  type AgentInfo,
  type UserInfo,
} from '@ensydo/kernel';
import { setAgentNames } from './agent-names.svelte';
import * as api from './api';
import { app } from './app.svelte';
import { isBundled, serverUrl } from './native/platform';

/**
 * The user's agents (docs/decisions.md, "Agents"): from the server, with the names
 * kept in the user's personal space. Settings → External access and the share dialog use it.
 */

export type Agent = AgentInfo & { name: string };

class Agents {
  /** The user's agents; null until loaded */
  list = $state<Agent[] | null>(null);

  async load(): Promise<Agent[]> {
    const engine = app.engine!;
    const agents: Agent[] = [];
    for (const a of await api.agents.list()) {
      const kept = await getAgent(engine, a.id);
      agents.push({ ...a, name: kept?.name ?? '' });
    }
    this.list = agents;
    setAgentNames(Object.fromEntries(agents.map((a) => [a.id, a.name])));
    return agents;
  }

  /** The command to run on the agent's machine for a code. */
  command(code: string): string {
    const server = isBundled ? serverUrl() : location.origin;
    return `ensydo login ${server} --agent ${code}`;
  }

  async add(name: string): Promise<string> {
    const id = await addAgent(app.engine!, api.agents, name);
    app.changed();
    await this.load();
    return id;
  }

  async rename(id: string, name: string) {
    await saveAgent(app.engine!, id, name);
    app.changed();
    await this.load();
  }

  /** A new one-time code (replaces an open one). */
  async connect(id: string): Promise<{ code: string; expiresAt: string }> {
    const me = app.me!;
    const res = await connectAgent(app.engine!, api.agents, id, { id: me.id, email: me.email });
    await this.load();
    return res;
  }

  async cancel(id: string) {
    await api.agents.cancelPairing(id);
    await this.load();
  }

  /** Signs the agent out everywhere, or on one machine (`sessionId`). */
  async signOut(id: string, sessionId?: string) {
    await api.agents.signOut(id, sessionId);
    await this.load();
  }

  /** Out of every list (new keys there), then gone. */
  async remove(id: string) {
    await removeAgent(
      { engine: app.engine!, api: api.sharing, me: app.me!.id },
      api.agents,
      [],
      id,
    );
    app.changed();
    await this.load();
  }

  /**
   * An agent as a user to share a list with. Its key must be the one derived from the master key
   * kept here: the server can't swap in its own. Null if it isn't one of the user's.
   */
  async asUser(id: string): Promise<UserInfo | null> {
    const a = this.list?.find((x) => x.id === id);
    const kept = a && (await getAgent(app.engine!, id));
    if (!a || !kept || (await deriveIdentity(kept.masterKey)).publicKey !== a.publicKey)
      return null;
    // Its KEM key as derived here, not as the server says.
    const { kemPublicKey } = await deriveKemIdentity(kept.masterKey);
    return { id, email: null, publicKey: a.publicKey, kemPublicKey, agentOf: app.me!.id };
  }
}

export const agents = new Agents();
