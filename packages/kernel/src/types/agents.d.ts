import { type AgentPairingPayload, type SealedKey } from './keys';
import { removeFromList, type Sharer } from './nesting';
import { type ApiKey } from './api-keys';
import type { AgentInfo, ApiKeyInfo } from './protocol';
import type { SyncEngine } from './sync/engine';
/**
 * Agents (docs/decisions.md): identities owned by a person, with no login of their
 * own. The person's client makes an agent's master key and keeps it in an `agent` record in their
 * personal space, so the agent can be paired (again) with a one-time code at any time.
 */
/** One of the user's agents, as kept in their personal space. */
export interface AgentRecord {
  agentId: string;
  name: string;
  masterKey: Uint8Array;
}
/** A new agent's master key and the identity public keys derived from it (for POST /api/agents). */
export declare function newAgentKeys(): Promise<{
  masterKey: Uint8Array;
  publicKey: string;
  kemPublicKey: string;
}>;
/** Keeps an agent (or a new name for it) in the user's personal space. */
export declare function saveAgent(
  engine: SyncEngine,
  agentId: string,
  name: string,
  masterKey?: Uint8Array,
): Promise<void>;
/** The agent's record, unless it's unknown here or was removed. */
export declare function getAgent(engine: SyncEngine, agentId: string): Promise<AgentRecord | null>;
/** After the server deleted the agent: its record is marked removed (its key isn't needed). */
export declare function forgetAgent(engine: SyncEngine, agentId: string): Promise<void>;
/**
 * A one-time code for the agent (see keys.ts `newAgentPairing`): `code` for the agent's machine,
 * `auth` and `sealed` for POST /api/agents/:id/pairing. Carries the owner's ID, email and public
 * key, so the agent pins its owner.
 */
export declare function agentPairing(
  engine: SyncEngine,
  agentId: string,
  owner: {
    id: string;
    email: string | null;
  },
): Promise<{
  code: string;
  auth: string;
  sealed: SealedKey;
}>;
/** The server calls the agent key flows make (packages/client implements them). */
export interface AgentKeysApi {
  list(agentId: string): Promise<ApiKeyInfo[]>;
  create(
    agentId: string,
    key: {
      id: string;
      auth: string;
      sealed: SealedKey;
      name: SealedKey;
    },
  ): Promise<void>;
  revoke(agentId: string, keyId: string): Promise<void>;
}
/**
 * Makes a key for the agent (docs/decisions/agent-keys-let-each-session-sign-in-as-the-agent.md):
 * each machine it's used on logs in as the agent with a session of its own. It carries what a
 * pairing does (keys.ts `newAgentKey`). Returns it (show it once: it can't be had again) and its ID.
 */
export declare function addAgentKey(
  engine: SyncEngine,
  api: AgentKeysApi,
  agentId: string,
  owner: {
    id: string;
    email: string | null;
  },
  name: string,
): Promise<{
  id: string;
  agentKey: string;
}>;
/** The agent's keys with their names (opened with its master key), oldest first. */
export declare function agentKeys(
  engine: SyncEngine,
  api: AgentKeysApi,
  agentId: string,
): Promise<ApiKey[]>;
/**
 * Opens a pairing on the agent's machine. Throws WrongAgentCodeError unless it was sealed with
 * this code for `agentId`. The caller then registers the key's identity (PUT /api/identity),
 * which the server refuses (409) unless it's the agent's: so a server can't slip in its own key.
 */
export declare function openPairing(
  code: string,
  agentId: string,
  sealed: SealedKey,
): Promise<
  AgentPairingPayload & {
    key: Uint8Array;
  }
>;
/** The server calls the agent flows make (packages/client implements them on the typed client). */
export interface AgentsApi {
  list(): Promise<AgentInfo[]>;
  /** Registers a new agent by its public keys; returns its user ID. */
  create(keys: { publicKey: string; kemPublicKey: string }): Promise<string>;
  /** Opens a pairing code (replaces an open one); returns when it expires (ISO). */
  pair(agentId: string, auth: string, sealed: SealedKey): Promise<string>;
  cancelPairing(agentId: string): Promise<void>;
  /** Ends the agent's sessions, or only `sessionId` (one machine). */
  signOut(agentId: string, sessionId?: string): Promise<void>;
  remove(agentId: string): Promise<void>;
}
/** Makes an agent: its keys, its account on the server, and its record here. Returns its ID. */
export declare function addAgent(engine: SyncEngine, api: AgentsApi, name: string): Promise<string>;
/** A new one-time code for the agent: show `code` (with the server) to whoever sets it up. */
export declare function connectAgent(
  engine: SyncEngine,
  api: AgentsApi,
  agentId: string,
  owner: {
    id: string;
    email: string | null;
  },
): Promise<{
  code: string;
  expiresAt: string;
}>;
/**
 * Removes an agent: out of every list it's in first (each this user owns gets a new key, like
 * after removing a member, so it can't read what's written later even with a copy of its keys),
 * then its account. `lists` are this user's lists (core's view); only its owner adds an agent,
 * so they're all.
 */
export declare function removeAgent(
  s: Sharer,
  api: AgentsApi,
  lists: Parameters<typeof removeFromList>[1],
  agentId: string,
): Promise<void>;
