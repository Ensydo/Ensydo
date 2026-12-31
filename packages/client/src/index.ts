import type {
  AccountApi,
  AgentInfo,
  AgentsApi,
  ApiKeyInfo,
  AgentKeysApi,
  ApiKeysApi,
  KeysResponse,
  MembersResponse,
  SharesResponse,
  ShareRequestApi,
  SharingApi,
  ViewLinkInfo,
  ViewLinksApi,
} from '@ensydo/kernel';
import { checkedLoginParams, PARAMS_BEFORE } from '@ensydo/kernel';
import type { GroupsApi } from '@ensydo/kernel/groups';
import type { GroupsResponse } from '@ensydo/kernel/protocol-groups';
import {
  SYNC_PROTOCOL,
  type LoginParams,
  type MemberRole,
  type PendingInviteResult,
} from '@ensydo/kernel/protocol';
import type { AppType } from './api-types';
import { hc } from 'hono/client';

/** The API's types (api-types.ts); no code of its own. */
export type Client = ReturnType<typeof hc<AppType>>;

/** The server's API as a typed client; `fetch` adds what the platform needs (token, timeout). */
export function createClient(base: string, fetchFn?: typeof fetch): Client {
  return hc<AppType>(base, fetchFn ? { fetch: fetchFn } : {});
}

export class UnauthorizedError extends Error {}

/** Network failures (offline, server down) as opposed to HTTP errors. */
export class NetworkError extends Error {
  override name = 'NetworkError';
}

/** The server answered with a status the caller doesn't handle. */
export class ApiError extends Error {
  constructor(
    message: string,
    /** The HTTP status, when the error is about one answer */
    readonly status?: number,
  ) {
    super(message);
  }
}

/**
 * The change (adding a sign-in method, replacing the key blob) needs the user to prove who they
 * are first: their password, a passkey or their login (POST /session/reauth/…), then try again.
 */
export class ReauthRequiredError extends Error {
  override name = 'ReauthRequiredError';
}

/** The `error` code of a JSON error answer, without using up the body. */
const errorCode = async (res: { clone(): { json(): Promise<unknown> } }) =>
  (
    (await res
      .clone()
      .json()
      .catch(() => null)) as { error?: string } | null
  )?.error;

/**
 * Awaits a request: 401 and network or server failures become errors, other statuses stay. A
 * wrong password is a 401 too (`invalid_credentials`), but the session is fine: the caller
 * handles that one.
 */
export async function call<T extends { status: number; clone(): { json(): Promise<unknown> } }>(
  p: Promise<T>,
): Promise<T> {
  let res: T;
  try {
    res = await p;
  } catch (err) {
    if (err instanceof NetworkError || err instanceof UnauthorizedError) throw err;
    throw new NetworkError(err instanceof Error ? err.message : String(err));
  }
  if (res.status === 401 && (await errorCode(res)) !== 'invalid_credentials')
    throw new UnauthorizedError();
  if (res.status >= 500) throw new NetworkError(`HTTP ${res.status}`);
  if (res.status === 403 && (await errorCode(res)) === 'reauth_required')
    throw new ReauthRequiredError('Sign in again first');
  return res;
}

/** The calls the account flows in core (`account.ts`) make, on the typed client. */
/** The server's login parameters were refused: weaker than any app ever derived with. */
export class WeakLoginParamsError extends Error {
  override name = 'WeakLoginParamsError';
}

/**
 * What a password account's login keys are derived with (POST /api/auth/password/params), asked
 * before login. A server without the route (404, from before the route existed) has LOGIN_KDF for
 * everyone. Throws NetworkError, ApiError (429 and other refusals) and WeakLoginParamsError: a
 * server can't make the client hash the password cheaper than LOGIN_KDF.
 */
export async function loginParams(client: Client, email: string): Promise<LoginParams> {
  const res = await call(client.api.auth.password.params.$post({ json: { email } }));
  const status: number = res.status;
  if (status === 404) return PARAMS_BEFORE;
  if (status !== 200) throw new ApiError((await errorCode(res)) ?? `HTTP ${status}`, status);
  const params = checkedLoginParams(await res.json());
  if (!params) throw new WeakLoginParamsError('unusable login parameters');
  return params;
}

export function accountApi(client: Client): AccountApi & ShareRequestApi {
  return {
    async getKeys(): Promise<KeysResponse | null> {
      const res = await call(client.api.keys.$get());
      if (res.status === 404) return null;
      const body = await res.json();
      return 'blob' in body ? body : null;
    },
    async putKeys(blob, rev) {
      const res = await call(client.api.keys.$put({ json: { blob, rev } }));
      if (res.status === 409) return null;
      if (!res.ok) throw new ApiError(`Saving keys failed: HTTP ${res.status}`);
      const body = await res.json();
      return 'rev' in body ? body.rev : null;
    },
    async getSessionKey() {
      const res = await call(client.api.session.key.$get());
      if (res.status === 404) return null;
      const body = await res.json();
      return 'key' in body ? body.key : null;
    },
    async putSessionKey(key) {
      const res = await call(client.api.session.key.$put({ json: { key } }));
      if (!res.ok) throw new ApiError(`Saving the session key failed: HTTP ${res.status}`);
    },
    async putIdentity(keys) {
      const res = await call(
        client.api.identity.$put({ json: { ...keys, protocol: SYNC_PROTOCOL } }),
      );
      if (!res.ok) throw new ApiError(`identity: ${res.status}`);
    },
    async getShares() {
      const res = await call(client.api.shares.$get());
      if (!res.ok) throw new ApiError(`shares: HTTP ${res.status}`);
      return ((await res.json()) as SharesResponse).shares;
    },
    async getSharesAndRequests() {
      const res = await call(client.api.shares.$get());
      if (!res.ok) throw new ApiError(`shares: HTTP ${res.status}`);
      return (await res.json()) as SharesResponse;
    },
    async answerShareRequest(id, answer) {
      const res: { ok: boolean; status: number } = await call(
        client.api.shares.requests[':id'][':answer'].$post({ param: { id, answer } }),
      );
      if (res.status === 404) return false;
      if (!res.ok) throw new ApiError(`${answer} request: ${res.status}`);
      return true;
    },
    async acceptShare(id) {
      const res: { ok: boolean; status: number } = await call(
        client.api.shares[':id'].accept.$post({ param: { id } }),
      );
      if (res.status === 404) return false;
      if (!res.ok) throw new ApiError(`accept: ${res.status}`);
      return true;
    },
    async declineShare(id) {
      const res: { ok: boolean; status: number } = await call(
        client.api.shares[':id'].$delete({ param: { id } }),
      );
      if (!res.ok && res.status !== 404) throw new ApiError(`decline: ${res.status}`);
    },
  };
}

/** The calls the sharing flows in core (`nesting.ts`) make, on the typed client. */
export function sharingApi(client: Client): SharingApi {
  const { getShares, acceptShare, declineShare } = accountApi(client);
  return {
    getShares,
    acceptShare,
    declineShare,
    async members(spaceId) {
      const res = await call(client.api.spaces[':id'].members.$get({ param: { id: spaceId } }));
      if (!res.ok) throw new ApiError(`members: HTTP ${res.status}`, res.status);
      return (await res.json()) as MembersResponse;
    },
    async shareKey(spaceId, req) {
      const res = await call(
        client.api.spaces[':id'].shares.$post({ param: { id: spaceId }, json: req }),
      );
      if (!res.ok) throw new ApiError(`share: HTTP ${res.status}`);
    },
    async removeMember(spaceId, userId) {
      const res = await call(
        client.api.spaces[':id'].members[':user'].$delete({ param: { id: spaceId, user: userId } }),
      );
      if (!res.ok) throw new ApiError(`remove member: HTTP ${res.status}`, res.status);
    },
    async checkOwner(spaceId, userId) {
      const res = await call(
        client.api.spaces[':id'].owner.$get({ param: { id: spaceId }, query: { to: userId } }),
      );
      const status: number = res.status;
      // 404, 405: a server from before the check.
      if (!res.ok && status !== 404 && status !== 405)
        throw new ApiError(`check owner: HTTP ${status}`, status);
    },
    async makeOwner(spaceId, userId, version) {
      const res = await call(
        client.api.spaces[':id'].owner.$post({
          param: { id: spaceId },
          json: { protocol: SYNC_PROTOCOL, to: userId, version },
        }),
      );
      if (!res.ok) throw new ApiError(`make owner: HTTP ${res.status}`, res.status);
    },
    async setRole(spaceId, userId, role) {
      const res = await call(
        client.api.spaces[':id'].members[':user'].$put({
          param: { id: spaceId, user: userId },
          json: { role },
        }),
      );
      if (!res.ok) throw new ApiError(`set role: HTTP ${res.status}`, res.status);
    },
    async rekeyed(spaceId, seen) {
      const res = await call(
        client.api.spaces[':id'].rekey.$delete({ param: { id: spaceId }, query: { seen } }),
      );
      // 404: cleared already (another device), or a newer mark that the next sync brings.
      const status: number = res.status;
      if (!res.ok && status !== 404) throw new ApiError(`rekeyed: HTTP ${status}`);
    },
    async linkGroup(spaceId, group, role) {
      const res = await call(
        client.api.spaces[':id'].groups.$post({ param: { id: spaceId }, json: { group, role } }),
      );
      if (!res.ok) throw new ApiError(`share with group: HTTP ${res.status}`, res.status);
      return linkedRole(res);
    },
  };
}

/** What a group may do in a list just shared with it: nothing said (204) by an older server. */
async function linkedRole(res: {
  status: number;
  json(): Promise<unknown>;
}): Promise<MemberRole | null> {
  if (res.status === 204) return null;
  return ((await res.json()) as { role?: MemberRole }).role ?? null;
}

/** The calls core's API key flows (`api-keys.ts`) make, on the typed client. */
export function apiKeysApi(client: Client): ApiKeysApi {
  return {
    async list() {
      const res = await call(client.api['api-keys'].$get());
      if (!res.ok) throw new ApiError(`api keys: HTTP ${res.status}`);
      return ((await res.json()) as { keys: ApiKeyInfo[] }).keys;
    },
    async create(key) {
      const res = await call(client.api['api-keys'].$post({ json: key }));
      if (res.status === 409) throw new ApiError('too_many_api_keys');
      if (!res.ok) throw new ApiError(`new api key: HTTP ${res.status}`);
    },
    async revoke(id) {
      const res = await call(client.api['api-keys'][':id'].$delete({ param: { id } }));
      const status: number = res.status;
      if (status !== 204 && status !== 404) throw new ApiError(`revoke api key: HTTP ${status}`);
    },
  };
}

/** The calls core's agent key flows (`agents.ts` `addAgentKey`, `agentKeys`) make. */
export function agentKeysApi(client: Client): AgentKeysApi {
  const keys = client.api.agents[':id'].keys;
  return {
    async list(agentId) {
      const res = await call(keys.$get({ param: { id: agentId } }));
      if (!res.ok) throw new ApiError(`agent keys: HTTP ${res.status}`);
      return ((await res.json()) as { keys: ApiKeyInfo[] }).keys;
    },
    async create(agentId, key) {
      const res = await call(keys.$post({ param: { id: agentId }, json: key }));
      if (res.status === 409) throw new ApiError('too_many_api_keys');
      if (!res.ok) throw new ApiError(`new agent key: HTTP ${res.status}`);
    },
    async revoke(agentId, keyId) {
      const res = await call(
        client.api.agents[':id'].keys[':key'].$delete({ param: { id: agentId, key: keyId } }),
      );
      const status: number = res.status;
      if (status !== 204 && status !== 404) throw new ApiError(`revoke agent key: HTTP ${status}`);
    },
  };
}

/** The calls core's agent flows (`agents.ts`) make, on the typed client. */
export function agentsApi(client: Client): AgentsApi {
  const param = (id: string) => ({ param: { id } });
  return {
    async list() {
      const res = await call(client.api.agents.$get());
      if (!res.ok) throw new ApiError(`agents: HTTP ${res.status}`);
      return ((await res.json()) as { agents: AgentInfo[] }).agents;
    },
    async create(keys) {
      const res = await call(client.api.agents.$post({ json: keys }));
      if (res.status === 409) throw new ApiError('too_many_agents');
      if (!res.ok) throw new ApiError(`new agent: HTTP ${res.status}`);
      return ((await res.json()) as { id: string }).id;
    },
    async pair(agentId, auth, sealed) {
      const res = await call(
        client.api.agents[':id'].pairing.$post({ ...param(agentId), json: { auth, sealed } }),
      );
      if (!res.ok) throw new ApiError(`pairing: HTTP ${res.status}`);
      return ((await res.json()) as { expiresAt: string }).expiresAt;
    },
    async cancelPairing(agentId) {
      await call(client.api.agents[':id'].pairing.$delete(param(agentId)));
    },
    async signOut(agentId, sessionId) {
      const res = await call(
        sessionId === undefined
          ? client.api.agents[':id'].sessions.$delete(param(agentId))
          : client.api.agents[':id'].sessions[':session'].$delete({
              param: { id: agentId, session: sessionId },
            }),
      );
      const status: number = res.status;
      if (status !== 204 && status !== 404) throw new ApiError(`sign out agent: HTTP ${status}`);
    },
    async remove(agentId) {
      const res = await call(client.api.agents[':id'].$delete(param(agentId)));
      const status: number = res.status;
      if (status !== 204 && status !== 404) throw new ApiError(`remove agent: HTTP ${status}`);
    },
  };
}

/** The calls core's read-only link flows (`view-links.ts`) make, on the typed client. */
export function viewLinksApi(client: Client): ViewLinksApi {
  const param = (id: string) => ({ param: { id } });
  return {
    async get(spaceId) {
      const res = await call(client.api.spaces[':id'].link.$get(param(spaceId)));
      if (!res.ok) throw new ApiError(`link: HTTP ${res.status}`);
      return ((await res.json()) as { link: ViewLinkInfo | null }).link;
    },
    async create(spaceId, json) {
      const res = await call(client.api.spaces[':id'].link.$post({ ...param(spaceId), json }));
      if (!res.ok) throw new ApiError(`new link: HTTP ${res.status}`);
    },
    async update(spaceId, json) {
      const res = await call(client.api.spaces[':id'].link.$put({ ...param(spaceId), json }));
      const status: number = res.status;
      if (status === 404) return false;
      if (!res.ok) throw new ApiError(`link: HTTP ${status}`);
      return true;
    },
    async remove(spaceId) {
      const res = await call(client.api.spaces[':id'].link.$delete(param(spaceId)));
      const status: number = res.status;
      if (status !== 204 && status !== 404) throw new ApiError(`turn off link: HTTP ${status}`);
    },
  };
}

/** The calls core's group flows (`groups.ts`) make, on the typed client. */
export function groupsApi(client: Client): GroupsApi {
  const ok = (what: string, res: { ok: boolean; status: number }) => {
    if (!res.ok) throw new ApiError(`${what}: HTTP ${res.status}`, res.status);
  };
  return {
    async list() {
      const res = await call(client.api.groups.$get());
      ok('groups', res);
      return (await res.json()) as GroupsResponse;
    },
    async create(id, sealed) {
      ok('new group', await call(client.api.groups.$post({ json: { id, sealed } })));
    },
    async rename(id, names) {
      ok(
        'rename group',
        await call(client.api.groups[':id'].names.$put({ param: { id }, json: { names } })),
      );
    },
    async invite(id, json) {
      ok(
        'group invite',
        await call(client.api.groups[':id'].invites.$post({ param: { id }, json })),
      );
    },
    async dropInvite(id) {
      const res = await call(client.api.groups.invites[':id'].$delete({ param: { id } }));
      const status: number = res.status;
      if (!res.ok && status !== 404)
        throw new ApiError(`drop group invite: HTTP ${status}`, status);
    },
    async acceptInvite(id) {
      const res = await call(client.api.groups.invites[':id'].accept.$post({ param: { id } }));
      const status: number = res.status;
      if (status === 404) return false;
      ok('accept group invite', res);
      return true;
    },
    async remove(id, user) {
      ok(
        'leave group',
        await call(client.api.groups[':id'].members[':user'].$delete({ param: { id, user } })),
      );
    },
    async makeOwner(id, to) {
      ok(
        'group owner',
        await call(client.api.groups[':id'].owner.$post({ param: { id }, json: { to } })),
      );
    },
    async end(id) {
      ok('end group', await call(client.api.groups[':id'].$delete({ param: { id } })));
    },
    async link(spaceId, group, role) {
      const res = await call(
        client.api.spaces[':id'].groups.$post({ param: { id: spaceId }, json: { group, role } }),
      );
      ok('share with group', res);
      return linkedRole(res);
    },
    async setRole(spaceId, group, role) {
      ok(
        'group role',
        await call(
          client.api.spaces[':id'].groups[':group'].$put({
            param: { id: spaceId, group },
            json: { role },
          }),
        ),
      );
    },
    async unlink(spaceId, group) {
      ok(
        'unshare from group',
        await call(
          client.api.spaces[':id'].groups[':group'].$delete({ param: { id: spaceId, group } }),
        ),
      );
    },
    async invitePending(id, email, locale) {
      const res = await call(
        client.api.groups[':id'].pending.$post({ param: { id }, json: { email, locale } }),
      );
      const status: number = res.status;
      if (res.ok) return (await res.json()) as PendingInviteResult;
      // The server's reason (`no_mail`, `email_unconfirmed`, `already_member`, `group_full`, …)
      const { error } = ((await res.json().catch(() => null)) ?? {}) as { error?: string };
      if (error === 'no_mail') return null;
      throw new ApiError(error ?? `group pending invite: HTTP ${status}`, status);
    },
    async withdrawPending(id, pending) {
      const res = await call(
        client.api.groups[':id'].pending[':pending'].$delete({ param: { id, pending } }),
      );
      const status: number = res.status;
      if (!res.ok && status !== 404)
        throw new ApiError(`withdraw group pending: HTTP ${status}`, status);
    },
  };
}
