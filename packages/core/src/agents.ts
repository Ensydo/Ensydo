import { fromBase64, toBase64 } from './encoding';
import {
  agentRecordId,
  deriveIdentity,
  deriveKemIdentity,
  generateKey,
  newAgentKey,
  newAgentPairing,
  openApiKeyName,
  openAgentPairing,
  type AgentPairingPayload,
  type SealedKey,
} from './keys';
import { setFields } from './merge';
import { removeFromList, type Sharer } from './nesting';
import { API_KEY_NAME_MAX, type ApiKey } from './api-keys';
import type { AgentInfo, ApiKeyInfo } from './protocol';
import { PAYLOAD_SCHEMA, type AgentPayload } from './schema';
import type { SyncEngine } from './sync/engine';
import { currentDate } from './host';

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
export async function newAgentKeys(): Promise<{
  masterKey: Uint8Array;
  publicKey: string;
  kemPublicKey: string;
}> {
  const masterKey = await generateKey();
  const [{ publicKey }, { kemPublicKey }] = await Promise.all([
    deriveIdentity(masterKey),
    deriveKemIdentity(masterKey),
  ]);
  return { masterKey, publicKey, kemPublicKey };
}

/** Keeps an agent (or a new name for it) in the user's personal space. */
export async function saveAgent(
  engine: SyncEngine,
  agentId: string,
  name: string,
  masterKey?: Uint8Array,
): Promise<void> {
  const id = await agentRecordId(engine, agentId);
  const next = engine.editClock();
  const key = masterKey && (await toBase64(masterKey));
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (cur) => {
    if (cur?.type === 'agent') return setFields(cur, { name, deletedAt: null }, next);
    if (!key) throw new Error(`No key for agent ${agentId}`);
    return {
      type: 'agent',
      schema: PAYLOAD_SCHEMA,
      t: next(''),
      fields: { agentId, name, key },
    } as AgentPayload;
  });
}

/** The agent's record, unless it's unknown here or was removed. */
export async function getAgent(engine: SyncEngine, agentId: string): Promise<AgentRecord | null> {
  const r = await engine.personalRecord(await agentRecordId(engine, agentId));
  if (r?.payload?.type !== 'agent' || r.payload.fields.deletedAt) return null;
  const f = r.payload.fields;
  return { agentId: f.agentId, name: f.name, masterKey: await fromBase64(f.key) };
}

/** After the server deleted the agent: its record is marked removed (its key isn't needed). */
export async function forgetAgent(engine: SyncEngine, agentId: string): Promise<void> {
  const id = await agentRecordId(engine, agentId);
  if ((await engine.personalRecord(id))?.payload?.type !== 'agent') return;
  const next = engine.editClock();
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (cur) => {
    if (cur?.type !== 'agent') throw new Error('No agent');
    return setFields(cur, { deletedAt: currentDate().toISOString() }, next);
  });
}

/** What a pairing or an agent key hands the agent: its key and name, and its owner's keys. */
async function pairingPayload(
  engine: SyncEngine,
  agentId: string,
  owner: { id: string; email: string | null },
): Promise<AgentPairingPayload> {
  const agent = await getAgent(engine, agentId);
  if (!agent) throw new Error(`Unknown agent ${agentId}`);
  return {
    v: 1,
    agentId,
    masterKey: await toBase64(agent.masterKey),
    name: agent.name,
    owner: {
      ...owner,
      publicKey: (await engine.identity()).publicKey,
      kemPublicKey: (await engine.kemIdentity()).kemPublicKey,
    },
  };
}

/**
 * A one-time code for the agent (see keys.ts `newAgentPairing`): `code` for the agent's machine,
 * `auth` and `sealed` for POST /api/agents/:id/pairing. Carries the owner's ID, email and public
 * key, so the agent pins its owner.
 */
export async function agentPairing(
  engine: SyncEngine,
  agentId: string,
  owner: { id: string; email: string | null },
): Promise<{ code: string; auth: string; sealed: SealedKey }> {
  return newAgentPairing(await pairingPayload(engine, agentId, owner));
}

/** The server calls the agent key flows make (packages/client implements them). */
export interface AgentKeysApi {
  list(agentId: string): Promise<ApiKeyInfo[]>;
  create(
    agentId: string,
    key: { id: string; auth: string; sealed: SealedKey; name: SealedKey },
  ): Promise<void>;
  revoke(agentId: string, keyId: string): Promise<void>;
}

/**
 * Makes a key for the agent (docs/decisions/agent-keys-let-each-session-sign-in-as-the-agent.md):
 * each machine it's used on logs in as the agent with a session of its own. It carries what a
 * pairing does (keys.ts `newAgentKey`). Returns it (show it once: it can't be had again) and its ID.
 */
export async function addAgentKey(
  engine: SyncEngine,
  api: AgentKeysApi,
  agentId: string,
  owner: { id: string; email: string | null },
  name: string,
): Promise<{ id: string; agentKey: string }> {
  const payload = await pairingPayload(engine, agentId, owner);
  const { agentKey, ...key } = await newAgentKey(payload, name.trim().slice(0, API_KEY_NAME_MAX));
  await api.create(agentId, key);
  return { id: key.id, agentKey };
}

/** The agent's keys with their names (opened with its master key), oldest first. */
export async function agentKeys(
  engine: SyncEngine,
  api: AgentKeysApi,
  agentId: string,
): Promise<ApiKey[]> {
  const agent = await getAgent(engine, agentId);
  if (!agent) throw new Error(`Unknown agent ${agentId}`);
  return Promise.all(
    (await api.list(agentId)).map(async (k) => ({
      ...k,
      name: await openApiKeyName(agent.masterKey, k.id, k.name),
    })),
  );
}

/**
 * Opens a pairing on the agent's machine. Throws WrongAgentCodeError unless it was sealed with
 * this code for `agentId`. The caller then registers the key's identity (PUT /api/identity),
 * which the server refuses (409) unless it's the agent's: so a server can't slip in its own key.
 */
export async function openPairing(
  code: string,
  agentId: string,
  sealed: SealedKey,
): Promise<AgentPairingPayload & { key: Uint8Array }> {
  const payload = await openAgentPairing(code, agentId, sealed);
  return { ...payload, key: await fromBase64(payload.masterKey) };
}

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
export async function addAgent(engine: SyncEngine, api: AgentsApi, name: string): Promise<string> {
  const { masterKey, ...keys } = await newAgentKeys();
  const agentId = await api.create(keys);
  await saveAgent(engine, agentId, name, masterKey);
  return agentId;
}

/** A new one-time code for the agent: show `code` (with the server) to whoever sets it up. */
export async function connectAgent(
  engine: SyncEngine,
  api: AgentsApi,
  agentId: string,
  owner: { id: string; email: string | null },
): Promise<{ code: string; expiresAt: string }> {
  const { code, auth, sealed } = await agentPairing(engine, agentId, owner);
  return { code, expiresAt: await api.pair(agentId, auth, sealed) };
}

/**
 * Removes an agent: out of every list it's in first (each this user owns gets a new key, like
 * after removing a member, so it can't read what's written later even with a copy of its keys),
 * then its account. `lists` are this user's lists (core's view); only its owner adds an agent,
 * so they're all.
 */
export async function removeAgent(
  s: Sharer,
  api: AgentsApi,
  lists: Parameters<typeof removeFromList>[1],
  agentId: string,
): Promise<void> {
  const spaces = await s.engine.spaces();
  for (const space of spaces) {
    if (space.kind !== 'list' || space.role === 'viewer' || space.members < 2) continue;
    await removeFromList(s, lists, { id: space.id }, agentId);
  }
  await api.remove(agentId);
  await forgetAgent(s.engine, agentId);
}
