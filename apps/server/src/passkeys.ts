import { randomBytes } from 'node:crypto';
import type { PasskeyInfo, PasskeySlot } from '@ensydo/core/protocol';
import type { Sql } from './db';

/**
 * Passkeys for the app's own domain (WebAuthn, through @simplewebauthn/server in
 * routes/passkeys.ts). Each one signs in; with a `wrapped_key` it also unlocks (the client
 * encrypts the master key with its PRF output, which the server never sees).
 */

interface PasskeyRow {
  id: string;
  user_id: string;
  public_key: Buffer;
  counter: string;
  transports: string[];
  aaguid: string | null;
  backed_up: boolean;
  wrapped_key: PasskeySlot | null;
  created_at: Date;
  last_used_at: Date | null;
}

export interface StoredPasskey extends PasskeyInfo {
  userId: string;
  publicKey: Uint8Array<ArrayBuffer>;
  counter: number;
}

const toPasskey = (r: PasskeyRow): StoredPasskey => ({
  id: r.id,
  userId: r.user_id,
  publicKey: new Uint8Array(r.public_key),
  counter: Number(r.counter),
  transports: r.transports,
  aaguid: r.aaguid,
  backedUp: r.backed_up,
  key: r.wrapped_key,
  createdAt: r.created_at.toISOString(),
  lastUsedAt: r.last_used_at?.toISOString() ?? null,
});

/** What the client gets: no public key, no counter. */
export const passkeyInfo = ({
  id,
  aaguid,
  backedUp,
  transports,
  createdAt,
  lastUsedAt,
  key,
}: StoredPasskey): PasskeyInfo => ({
  id,
  aaguid,
  backedUp,
  transports,
  createdAt,
  lastUsedAt,
  key,
});

/** A user's passkeys, newest first. */
export async function listPasskeys(sql: Sql, userId: string): Promise<StoredPasskey[]> {
  const rows = await sql<PasskeyRow[]>`
    select * from passkeys where user_id = ${userId} order by created_at desc`;
  return rows.map(toPasskey);
}

export async function findPasskey(sql: Sql, id: string): Promise<StoredPasskey | undefined> {
  const [row] = await sql<PasskeyRow[]>`select * from passkeys where id = ${id}`;
  return row && toPasskey(row);
}

/** Upper bound per user: a few per device and password manager are plenty. */
export const MAX_PASSKEYS = 20;

/** Stores a new passkey; false if the user has too many or the credential exists already. */
export async function addPasskey(
  sql: Sql,
  p: {
    id: string;
    userId: string;
    publicKey: Uint8Array;
    counter: number;
    transports: string[];
    aaguid: string | null;
    backedUp: boolean;
    key: PasskeySlot | null;
  },
): Promise<boolean> {
  const rows = await sql`
    insert into passkeys (id, user_id, public_key, counter, transports, aaguid, backed_up, wrapped_key)
    select ${p.id}, ${p.userId}, ${Buffer.from(p.publicKey)}, ${p.counter}, ${p.transports},
           ${p.aaguid}, ${p.backedUp}, ${p.key ? sql.json(p.key) : null}
    where (select count(*) from passkeys where user_id = ${p.userId}) < ${MAX_PASSKEYS}
    on conflict (id) do nothing
    returning id`;
  return rows.length > 0;
}

/** After a sign-in: the authenticator's counter and when it was used. */
export async function usedPasskey(sql: Sql, id: string, counter: number, backedUp: boolean) {
  await sql`
    update passkeys set counter = ${counter}, backed_up = ${backedUp}, last_used_at = now()
    where id = ${id}`;
}

/** Sets (or clears) the slot a passkey unlocks with. False if it isn't the user's. */
export async function setPasskeyKey(
  sql: Sql,
  userId: string,
  id: string,
  key: PasskeySlot | null,
): Promise<boolean> {
  const rows = await sql`
    update passkeys set wrapped_key = ${key ? sql.json(key) : null}
    where id = ${id} and user_id = ${userId} returning id`;
  return rows.length > 0;
}

/** The user unlocked with this passkey (no server round trip proves it; the client says so). */
export async function touchPasskey(sql: Sql, userId: string, id: string): Promise<boolean> {
  const rows = await sql`
    update passkeys set last_used_at = now() where id = ${id} and user_id = ${userId}
    returning id`;
  return rows.length > 0;
}

export async function deletePasskey(sql: Sql, userId: string, id: string): Promise<boolean> {
  const rows =
    await sql`delete from passkeys where id = ${id} and user_id = ${userId} returning id`;
  return rows.length > 0;
}

/**
 * Challenges of WebAuthn ceremonies in progress, by a random flow ID the client sends back. In
 * the database (`handshakes`), so the ceremony may finish on another server instance.
 */
export class Challenges {
  constructor(
    private readonly sql: Sql,
    private readonly ttlMs = 5 * 60_000,
  ) {}

  /** A new ceremony; `userId` for registration (it must be finished by the same user). */
  async start(challenge: string, userId: string | null): Promise<string> {
    await this.sql`delete from handshakes where kind = 'passkey' and expires_at < now()`;
    const flow = randomBytes(18).toString('base64url');
    await this.sql`
      insert into handshakes (kind, id, user_id, data, expires_at)
      values ('passkey', ${flow}, ${userId}, ${this.sql.json(challenge)},
        now() + ${this.ttlMs} * interval '1 millisecond')`;
    return flow;
  }

  /** The challenge of a flow, once: undefined if unknown, expired or someone else's. */
  async take(flow: string, userId: string | null): Promise<string | undefined> {
    const [f] = await this.sql<{ data: string; user_id: string | null; live: boolean }[]>`
      delete from handshakes where kind = 'passkey' and id = ${flow}
      returning data, user_id, expires_at > now() as live`;
    if (!f?.live || f.user_id !== userId) return undefined;
    return f.data;
  }
}
