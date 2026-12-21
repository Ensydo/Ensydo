/** Users, records and shared lists for the API suite, all through the API. */
import { randomUUID } from 'node:crypto';
import type { PullResponse, PushResponse } from '@ensydo/kernel/protocol';
import { expect } from 'vitest';
import { Client } from './client';

export type User = Client & { id: string; publicKey: string };

/**
 * A new account (`name`, a fresh one by default) with a made-up public key (the server doesn't
 * look inside); `identity` also registers it, as the apps do before sharing.
 */
export async function user(
  { name = `user-${randomUUID()}`, base, identity = false } = {} as {
    name?: string;
    base?: string;
    identity?: boolean;
  },
): Promise<User> {
  const c = new Client(base);
  await c.login(name);
  const me = await c.me();
  const publicKey =
    Buffer.from(randomUUID().replace(/-/g, '')).toString('base64').slice(0, 43) + '=';
  const u = Object.assign(c, { id: me.id, publicKey });
  if (identity) await registerIdentity(u);
  return u;
}

export async function registerIdentity(u: User) {
  expect((await u.json('/api/identity', 'PUT', { publicKey: u.publicKey })).status).toBe(204);
}

/** Opaque to the server, but starting with the record format (3), as every record does. */
export const sealed = (s: string) => Buffer.from([3, ...Buffer.from(s)]).toString('base64');
/** A list key sealed for a member: share box v2's first byte, then whatever */
export const shareBox = Buffer.from([
  2,
  ...Buffer.from('a list key, sealed for the recipient'),
]).toString('base64');

export const rec = (
  space: string,
  id: string,
  data = 'opaque',
  base_seq = 0,
  key_id = `${space}:1`,
) => ({
  space_id: space,
  id,
  key_id,
  ciphertext: sealed(data),
  base_seq,
});

export const push = (c: Client, records: unknown[]) =>
  c.json('/api/sync/push', 'POST', { records });
export const pushRecords = async (c: Client, records: unknown[]) => {
  const res = await push(c, records);
  expect(res.status).toBe(200);
  return (await res.json()) as PushResponse;
};
export const pushRaw = async (c: Client, body: unknown) => {
  const res = await c.json('/api/sync/push', 'POST', body);
  expect(res.status).toBe(200);
  return (await res.json()) as PushResponse;
};
export const pullRecords = async (c: Client, cursors: Record<string, number> = {}) => {
  const res = await c.json('/api/sync/pull', 'POST', { cursors });
  expect(res.status).toBe(200);
  return (await res.json()) as PullResponse;
};

/**
 * Makes `member` a member of `owner`'s `list` as the apps do: both register their keys, the owner
 * invites, the member accepts; then the role, when it isn't the invitation's editor.
 */
export async function addMember(
  owner: User,
  member: User,
  list: string,
  role: 'editor' | 'viewer' = 'editor',
) {
  for (const u of [owner, member])
    expect((await u.json('/api/identity', 'PUT', { publicKey: u.publicKey })).status).toBe(204);
  const invite = await owner.json(`/api/spaces/${list}/shares`, 'POST', {
    to: member.id,
    kind: 'invite',
    sealed: shareBox,
  });
  expect(invite.status).toBe(204);
  const { shares } = await member.get<{ shares: { id: string; spaceId: string }[] }>('/api/shares');
  const share = shares.find((s) => s.spaceId === list)!;
  expect((await member.request(`/api/shares/${share.id}/accept`, { method: 'POST' })).status).toBe(
    204,
  );
  if (role !== 'editor')
    expect(
      (await owner.json(`/api/spaces/${list}/members/${member.id}`, 'PUT', { role })).status,
    ).toBe(204);
}

/** Reads server-sent events from `res` until one named `name` arrives; false after `ms`. */
export async function sawEvent(res: Response, name: string, ms = 3000): Promise<boolean> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let text = '';
  const deadline = Date.now() + ms;
  try {
    while (Date.now() < deadline) {
      const chunk = await Promise.race([
        reader.read(),
        new Promise<null>((r) => setTimeout(() => r(null), deadline - Date.now())),
      ]);
      if (!chunk || chunk.done) break;
      text += decoder.decode(chunk.value);
      if (text.includes(`event: ${name}`)) return true;
    }
    return false;
  } finally {
    await reader.cancel();
  }
}
