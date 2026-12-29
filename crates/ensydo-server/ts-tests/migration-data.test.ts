import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { migrate, migrationFiles } from './db';
import { TEST_DATABASE_URL } from './env';

/*
 * Data must never be lost (AGENTS.md): for every migration N, a fresh schema gets migrations
 * 1..N-1, the rows below (only the tables and columns that exist at that version), then N. Every
 * row and every column value from before must still be there afterwards.
 *
 * A new migration that adds a table or a column: add rows/values for it to SEED, or the coverage
 * test fails. A migration that rewrites data on purpose: assert what it must produce in CHECKS.
 */

type Row = Record<string, unknown>;
type Snapshot = Map<string, Row[]>;

/** Data losses of v0 (format resets, accepted then, docs/decisions.md). Never add to this. */
const ACCEPTED_LOSS: Record<number, string[]> = {
  2: ['records', 'key_blobs'],
  3: ['records'],
  6: ['users.password_hash'],
};

/**
 * Columns a migration drops that held no value anywhere, checked before (the migration
 * refuses to run otherwise). Before it runs, every seeded row must have null there.
 */
const ALL_NULL_DROPS: Record<number, string[]> = {
  32: ['reminders.space_id', 'reminders.item_id'], // task jYtSILhM
};

/**
 * Columns a migration drops on purpose although they hold values, so the server keeps less about
 * who does what (a leaked dump shows who is in which list now, nothing derivable, no history).
 * Each is a decision with a task; the rest of its table must stay, and nothing may take its place
 * (CHECKS). Never data the users wrote.
 */
const PRIVACY_DROPS: Record<number, string[]> = {
  35: ['records.updated_at'], // the same timestamp on every record of a push
  36: ['files.created_by'], // files count for the list's owner, no uploader kept
  // The addresses of expired confirmation links, unread since codes replaced them (XpGwjpXA)
  53: ['email_verifications.email'],
};

/**
 * Plain columns a migration drops whose values live on in a sealed or keyed column of the same row
 * (the data key, 049; the migration refuses while a value is only plain). Before it runs, every
 * seeded row with a value there must have its counterpart; that one stays as it was.
 */
const SEALED_DROPS: Record<number, Record<string, string>> = {
  // XpGwjpXA, after a prod dump (40wiMasA)
  53: {
    'users.email': 'email_enc',
    'users.oidc_sub': 'oidc_sub_hmac',
    'invitations.email': 'email_enc',
    'pending_shares.email': 'email_enc',
    'email_codes.email': 'email_hmac',
    'feedback_threads.email': 'email_enc',
    'totp_factors.secret': 'secret_enc',
  },
};

/**
 * Tables of removed features a migration drops that held no row anywhere, checked before
 * (the migration refuses to run otherwise; their seeded rows end with `_until`).
 */
const EMPTY_TABLE_DROPS: Record<number, string[]> = {
  53: ['user_identities'], // single sign-on's linked logins, removed (jcboXspv)
};

/**
 * Rows a migration deletes on purpose that nobody wrote and that come back by themselves, by
 * table: the public keys every app registers again and the shares sealed to them, which their
 * senders send again (037, the identity reset, task M51bVT2d); the shares sealed as v1 boxes,
 * which new apps can't open and their senders send again (059, post-quantum keys, oy3ABmLw), and
 * those an old server took while instances changed over, with the device links holding the master
 * key in a v1 box (061, dpTOg0QI). Every other row stays.
 */
const REDERIVED_DELETES: Record<number, Record<string, (row: Row, before: Snapshot) => boolean>> = {
  37: {
    user_keys: () => true,
    space_shares: (r) => r.kind === 'key' || r.kind === 'profile',
  },
  59: {
    space_shares: (r) => r.kind === 'key' || r.kind === 'profile',
  },
  61: {
    space_shares: (r, before) => (r.kind === 'key' || r.kind === 'profile') && v1Share(r, before),
    handshakes: (r) => r.kind === 'link' && typeof r.data === 'string',
  },
};

/**
 * Boxes (`sealed`) a migration empties on purpose, by table, keeping their rows: the v1 ones, sealed
 * to X25519 alone, which a database copy shouldn't hold and today's apps can't open; invitations
 * are sent again, group names renamed (061, dpTOg0QI). Every other value stays.
 */
const BOX_CLEARS: Record<number, Record<string, (row: Row, before: Snapshot) => boolean>> = {
  61: {
    space_shares: (r, before) => r.kind === 'invite' && v1Share(r, before),
    group_members: (r) => isV1(r.sealed),
    group_invites: (r) => isV1(r.sealed),
  },
};

/** A share box v2's shape (oy3ABmLw; migration 061): base64 of 0x02 and at least 1163 bytes. */
const isV1 = (sealed: unknown) =>
  !(typeof sealed === 'string' && /^A[g-v]/.test(sealed) && sealed.length >= 1552);

/** A share is v1 by its shape, or when it's older than its recipient's post-quantum key (061). */
const v1Share = (r: Row, before: Snapshot) =>
  isV1(r.sealed) ||
  !before
    .get('user_keys')!
    .some(
      (k) =>
        k.user_id === r.to_user &&
        k.kem_at !== null &&
        Date.parse(k.kem_at as string) <= Date.parse(r.created_at as string),
    );

/** What a migration that writes data must produce, given the tables before and after it. */
const CHECKS: Record<number, (before: Snapshot, after: Snapshot) => void> = {
  // Every user gets a personal space they own.
  2: (before, after) => {
    for (const { id } of before.get('users')!) {
      expect(after.get('spaces')).toContainEqual(expect.objectContaining({ id, kind: 'personal' }));
      expect(after.get('space_members')).toContainEqual(
        expect.objectContaining({ space_id: id, user_id: id, role: 'owner' }),
      );
    }
  },
  // The oldest person is the admin; agents never are.
  25: (_, after) => {
    const admins = after.get('users')!.filter((u) => u.role === 'admin');
    expect(admins.map((u) => u.id)).toEqual([U1]);
  },
  // Every space's seq counter starts at its highest seq, so clients' cursors keep working.
  35: (before, after) => {
    const top = new Map<string, number>();
    for (const r of before.get('records')!) {
      const space = r.space_id as string;
      top.set(space, Math.max(top.get(space) ?? 0, Number(r.seq)));
    }
    expect(top.size).toBeGreaterThan(1);
    for (const s of after.get('spaces')!)
      expect(Number(s.seq), String(s.id)).toBe(top.get(s.id as string) ?? 0);
  },
  // Every space's records with content and their bytes, counted.
  65: (before, after) => {
    const want = new Map<string, { records: number; bytes: number }>();
    for (const r of before.get('records')!) {
      if (r.ciphertext === null) continue;
      const space = r.space_id as string;
      const n = want.get(space) ?? { records: 0, bytes: 0 };
      // Snapshots render bytea as \x<hex>.
      n.records += 1;
      n.bytes += (String(r.ciphertext).length - 2) / 2;
      want.set(space, n);
    }
    expect(want.size).toBeGreaterThan(1);
    const got = new Map(
      after
        .get('space_usage')!
        .map((u) => [u.space_id as string, { records: Number(u.records), bytes: Number(u.bytes) }]),
    );
    expect(got).toEqual(want);
  },
  // Every space's records without content, counted beside the ones with it.
  66: (before, after) => {
    const want = new Map(
      before
        .get('space_usage')!
        .map((u) => [
          u.space_id as string,
          { records: Number(u.records), bytes: Number(u.bytes), markers: 0 },
        ]),
    );
    let markers = 0;
    for (const r of before.get('records')!) {
      if (r.ciphertext !== null) continue;
      const space = r.space_id as string;
      const n = want.get(space) ?? { records: 0, bytes: 0, markers: 0 };
      n.markers += 1;
      markers += 1;
      want.set(space, n);
    }
    expect(markers).toBeGreaterThan(0);
    const got = new Map(
      after
        .get('space_usage')!
        .map((u) => [
          u.space_id as string,
          { records: Number(u.records), bytes: Number(u.bytes), markers: Number(u.markers) },
        ]),
    );
    expect(got).toEqual(want);
  },
  // Addresses known before count as verified.
  14: (_, after) => {
    for (const user of after.get('users')!)
      expect(user.email_verified, String(user.id)).toBe(user.email !== null);
  },
  // No public key is left, nor anything sealed to one; invitations stay, as everything else.
  37: (before, after) => {
    expect(before.get('user_keys')!.length).toBeGreaterThan(0);
    expect(new Set(before.get('space_shares')!.map((r) => r.kind))).toEqual(
      new Set(['invite', 'key', 'profile']),
    );
    expect(after.get('user_keys')).toEqual([]);
    expect(after.get('space_shares')!.map((r) => r.kind)).toEqual(['invite']);
  },
  // Keys stay, with no KEM key yet; of the shares (v1 boxes) only the invitations stay.
  59: (before, after) => {
    expect(new Set(before.get('space_shares')!.map((r) => r.kind))).toEqual(
      new Set(['invite', 'key', 'profile']),
    );
    expect(new Set(after.get('space_shares')!.map((r) => r.kind))).toEqual(new Set(['invite']));
    expect(after.get('user_keys')!.length).toBe(before.get('user_keys')!.length);
    for (const k of after.get('user_keys')!) expect(k.kem_public_key).toBeNull();
  },
  // No v1 box is left (dpTOg0QI): invitations and group names keep their rows with an empty box,
  // v1 key and profile shares and device links go. v2 boxes stay, and so do accepted lists: who
  // is in them and their records, keys included.
  61: (before, after) => {
    const shares = after.get('space_shares')!;
    expect(
      shares
        .filter((r) => r.kind === 'invite')
        .map((r) => r.sealed)
        .sort(),
    ).toEqual(['', '', '', V2]);
    expect(shares.filter((r) => r.kind !== 'invite').map((r) => [r.kind, r.sealed])).toEqual([
      ['key', V2],
    ]);
    expect(
      after
        .get('group_members')!
        .map((r) => r.sealed)
        .sort(),
    ).toEqual(['', V2]);
    expect(after.get('group_invites')!.map((r) => r.sealed)).toEqual(['']);
    expect(
      after
        .get('handshakes')!
        .map((r) => r.id)
        .sort(),
    ).toEqual(['flow', 'hash', 'link-v2']);
    expect(sorted(after.get('space_members')!)).toEqual(sorted(before.get('space_members')!));
    expect(sorted(after.get('records')!)).toEqual(sorted(before.get('records')!));
  },
  // Every plan moves to its person's billing account: a free one as a grant, a paid one as a
  // subscription. The plans stay until a later migration drops them.
  44: (before, after) => {
    const plans = before.get('plans')!;
    expect(new Set(plans.map((p) => p.plan))).toEqual(new Set(['year', 'free']));
    const accounts = after.get('billing_accounts')!;
    for (const p of plans) {
      const account = accounts.find((a) => a.person_id === p.user_id);
      expect(account, String(p.user_id)).toMatchObject({ kind: 'person' });
      if (p.plan === 'free')
        expect(after.get('grants')).toContainEqual(
          expect.objectContaining({
            account_id: account!.id,
            kind: 'free',
            until: p.until,
            given_by: p.given_by,
          }),
        );
      else
        expect(after.get('subscriptions')).toContainEqual(
          expect.objectContaining({
            account_id: account!.id,
            provider: p.provider,
            external_id: p.subscription_id,
            customer_id: p.customer_id,
            price_id: p.plan,
            status: p.status,
            period_end: p.until,
          }),
        );
    }
  },
  // Password hashes from before count as made with todo's labels (cli.js old-labels): only new
  // ones are marked, and nobody's apps count as on the new protocol yet.
  39: (before, after) => {
    expect(before.get('users')!.some((u) => u.password_hash)).toBe(true);
    for (const u of after.get('users')!) {
      expect(u.password_labels, String(u.id)).toBeNull();
      expect(u.reminders_protocol, String(u.id)).toBeNull();
    }
    for (const se of after.get('sessions')!) expect(se.sync_protocol).toBeNull();
  },
  // Files keep everything but the uploader, and nothing new says who it was.
  36: (before, after) => {
    expect(before.get('files')!.some((f) => f.created_by !== null)).toBe(true);
    for (const f of after.get('files')!)
      expect(Object.keys(f).sort()).toEqual(['created_at', 'id', 'item_id', 'size', 'space_id']);
  },
};

const U1 = '00000000-0000-4000-8000-000000000001'; // OIDC, linked identity, passkeys
const U2 = '00000000-0000-4000-8000-000000000002'; // password
const U3 = '00000000-0000-4000-8000-000000000003'; // OIDC without an email
const U4 = '00000000-0000-4000-8000-000000000004'; // an agent of U1
const U5 = '00000000-0000-4000-8000-000000000005'; // OIDC with U2's address (052's dedupe)
const L1 = '00000000-0000-4000-8000-0000000000a1'; // list shared with U2
const L2 = '00000000-0000-4000-8000-0000000000a2'; // deleted list
const L3 = '00000000-0000-4000-8000-0000000000a3'; // list whose owner said its key version
const P1 = '00000000-0000-4000-8000-0000000000b1'; // U1's profile
const S1 = '00000000-0000-4000-8000-0000000000c1';
const BA1 = '00000000-0000-4000-8000-0000000000d1'; // U1's billing account
const BA2 = '00000000-0000-4000-8000-0000000000d2'; // a team
const SUB1 = '00000000-0000-4000-8000-0000000000d3';
const G1 = '00000000-0000-4000-8000-0000000000d4';
const S2 = '00000000-0000-4000-8000-0000000000c2';
const S3 = '00000000-0000-4000-8000-0000000000c3';
const K1 = '00000000-0000-4000-8000-0000000000f1';
const GR1 = '00000000-0000-4000-8000-0000000000e7'; // a group of U1's (057)
const GI1 = '00000000-0000-4000-8000-0000000000e8'; // its invitation to U3
const R = (n: number) => `00000000-0000-4000-8000-0000000000d${n}`;
const bytes = (s: string) => Buffer.from(s);
const at = '2026-10-01T12:00:00Z';
/** Shaped like a share box v2 (oy3ABmLw): 0x02 in base64, then as long as an X-Wing one. */
const V2 = 'Ag' + 'x'.repeat(1550);

/**
 * Rows in insert order. `_since`: the first version where the row is valid (default 1); `_until`:
 * the migration it must be gone before (only for rows an ALL_NULL_DROPS or EMPTY_TABLE_DROPS
 * migration refuses).
 */
const SEED: [table: string, rows: Row[]][] = [
  [
    'users',
    [
      {
        id: U1,
        oidc_issuer: 'https://id.example',
        oidc_sub: 'sub-1',
        email: 'one@example.com',
        // 049: the data key's columns (sealed and keyed values; the tests needn't decrypt them)
        email_enc: bytes('sealed one'),
        email_hmac: bytes('hmac one'),
        oidc_sub_hmac: bytes('sub hmac 1'),
        email_reminders: true,
        locale: 'de',
        oidc_picture: 'https://id.example/one.png',
        telemetry: true,
        email_verified: true,
        role: 'admin',
        reminders_protocol: 4,
        // 063: the campaign of the link the app was opened with (Aq2zw1u5)
        signup_ref: 'site-hero',
      },
      {
        id: U2,
        oidc_issuer: 'password',
        oidc_sub: 'two@example.com',
        email: 'two@example.com',
        email_enc: bytes('sealed two'),
        email_hmac: bytes('hmac two'),
        oidc_sub_hmac: bytes('sub hmac 2'),
        password_hash: '$argon2id$v=19$m=65536,t=3,p=1$c2FsdA$aGFzaA',
        login_kdf: { alg: 'argon2id13', opslimit: 3, memlimit: 268435456 },
        telemetry: false,
        email_verified: false,
        blocked_at: at,
      },
      {
        id: U3,
        oidc_issuer: 'https://id.example',
        oidc_sub: 'sub-3',
        email: null,
        oidc_sub_hmac: bytes('sub hmac 3'),
      },
      // An agent (020): owned by U1, no login of its own
      {
        id: U4,
        oidc_issuer: 'agent',
        oidc_sub: U4,
        email: null,
        oidc_sub_hmac: bytes('sub hmac 4'),
        owner_id: U1,
        feedback_drafts: true,
      },
      // A single sign-on account with U2's address: sealed, but 052 gave the lookup to U2 only
      // (053 must still run).
      {
        id: U5,
        oidc_issuer: 'https://id.example',
        oidc_sub: 'sub-5',
        email: 'two@example.com',
        email_enc: bytes('sealed two again'),
        oidc_sub_hmac: bytes('sub hmac 5'),
        _since: 52,
      },
    ],
  ],
  [
    'api_keys',
    [
      {
        id: K1,
        user_id: U2,
        auth_hash: 'a'.repeat(64),
        sealed: { nonce: 'bm9uY2U=', ciphertext: 'c2VhbGVk' },
        name: { nonce: 'bm9uY2U=', ciphertext: 'bmFtZQ==' },
        created_at: at,
        last_used_at: at,
        _since: 29,
      },
    ],
  ],
  [
    'sessions',
    [
      {
        token_hash: bytes('token-1'),
        user_id: U1,
        expires_at: '2027-01-01T00:00:00Z',
        id: S1,
        user_agent: 'Mozilla/5.0 (Android 16)',
        last_seen_at: at,
        local_key: bytes('local-key'),
        oidc_profile: { name: 'One', picture: 'https://id.example/one.png' },
        authed_at: at,
        sync_protocol: 4,
      },
      { token_hash: bytes('token-2'), user_id: U2, expires_at: '2027-01-01T00:00:00Z', id: S2 },
      {
        token_hash: bytes('token-3'),
        user_id: U2,
        expires_at: '2027-01-01T00:00:00Z',
        id: S3,
        api_key_id: K1,
      },
    ],
  ],
  [
    'key_blobs',
    [
      { user_id: U1, blob: { v: 2, wrapped: 'abc', salt: 'def' }, rev: 3 },
      { user_id: U2, blob: { v: 2, wrapped: 'ghi', salt: 'jkl' } },
    ],
  ],
  [
    'spaces',
    [
      { id: U1, kind: 'personal' },
      { id: U2, kind: 'personal' },
      { id: U3, kind: 'personal' },
      { id: L1, kind: 'list', rekey_at: at, old_key: 1 },
      { id: L2, kind: 'list', deleted_at: at, reset_seq: 7 },
      { id: P1, kind: 'profile', _since: 9 },
      { id: L3, kind: 'list', key_version: 3, _since: 68 },
    ],
  ],
  [
    'space_members',
    [
      { space_id: U1, user_id: U1, role: 'owner' },
      { space_id: U2, user_id: U2, role: 'owner' },
      { space_id: U3, user_id: U3, role: 'owner' },
      { space_id: L1, user_id: U1, role: 'owner' },
      { space_id: L1, user_id: U2, role: 'editor' },
      { space_id: P1, user_id: U1, role: 'owner', _since: 9 },
      { space_id: P1, user_id: U2, role: 'viewer', _since: 9 },
      // In L1 through a group only (057, gpdH6hma)
      { space_id: L1, user_id: U5, role: 'editor', direct: false, _since: 57 },
    ],
  ],
  // Groups (057, gpdH6hma)
  ['groups', [{ id: GR1, owner_id: U1, created_at: at, _since: 57 }]],
  [
    'group_members',
    [
      { group_id: GR1, user_id: U1, sealed: 'sealed-name-1', sealed_by: U1, _since: 57 },
      // Renamed since post-quantum keys (059): a v2 box
      { group_id: GR1, user_id: U5, sealed: V2, sealed_by: U1, _since: 57 },
    ],
  ],
  [
    'group_invites',
    [{ id: GI1, group_id: GR1, from_user: U1, to_user: U3, sealed: 'sealed-gi', _since: 57 }],
  ],
  ['space_groups', [{ space_id: L1, group_id: GR1, added_by: U1, created_at: at, _since: 57 }]],
  ['space_member_groups', [{ space_id: L1, user_id: U5, group_id: GR1, _since: 57 }]],
  ['space_group_optouts', [{ space_id: L1, user_id: U2, group_id: GR1, _since: 57 }]],
  [
    'records',
    [
      { user_id: U1, space_id: U1, id: R(1), key_id: 'k1', seq: 1, ciphertext: bytes('ct-1') },
      { user_id: U2, space_id: L1, id: R(2), key_id: 'k2', seq: 2, ciphertext: bytes('ct-2') },
      // A tombstone
      { user_id: U1, space_id: L1, id: R(3), key_id: null, seq: 3, ciphertext: null, _since: 3 },
      {
        user_id: U1,
        space_id: P1,
        id: R(4),
        key_id: 'k3',
        seq: 4,
        ciphertext: bytes('ct-4'),
        _since: 9,
      },
      // A key record pushed create-only
      {
        user_id: U1,
        space_id: U1,
        id: R(5),
        key_id: 'master',
        seq: 5,
        ciphertext: bytes('ct-5'),
        fixed: true,
        _since: 21,
      },
      // In the trash since `at` (056, 5iguuKMi)
      {
        user_id: U2,
        space_id: L1,
        id: R(6),
        key_id: 'k2',
        seq: 6,
        ciphertext: bytes('ct-6'),
        trashed_at: at,
        _since: 56,
      },
      // Under an ID another list's record had (064, jMXPnj9q)
      {
        space_id: L1,
        id: R(7),
        key_id: 'k2',
        seq: 7,
        ciphertext: bytes('ct-7'),
        shadowed: true,
        _since: 64,
      },
    ],
  ],
  // Records and bytes per space (065, Sv7ZqwDn): the trigger keeps the seeded spaces' rows; this
  // one is a space without records.
  ['space_usage', [{ space_id: U2, records: 0, bytes: 0, _since: 65 }]],
  ['server_keys', [{ name: 'vapid', value: '{"publicKey":"pub","privateKey":"priv"}' }]],
  [
    'push_subscriptions',
    [{ endpoint: 'https://push.example/1', session_id: S1, user_id: U1, p256dh: 'p', auth: 'a' }],
  ],
  [
    'reminders',
    [
      // Old builds' rows (task IDs): gone before 032 dropped the columns.
      { user_id: U1, space_id: U1, item_id: R(1), fire_at: '2026-11-01T08:00:00Z', _until: 32 },
      { user_id: U2, space_id: L1, item_id: R(2), fire_at: at, sent_at: at, _until: 32 },
      { user_id: U1, token: 'f'.repeat(32), fire_at: '2026-11-02T08:00:00Z', _since: 27 },
      { user_id: U2, token: 'e'.repeat(32), fire_at: at, sent_at: at, _since: 27 },
    ],
  ],
  [
    'user_keys',
    [
      { user_id: U1, public_key: 'pk-1' },
      { user_id: U2, public_key: 'pk-2' },
      { user_id: U3, public_key: 'pk-3', kem_public_key: 'kem-3', kem_at: at, _since: 59 },
      { user_id: U5, public_key: 'pk-5', kem_public_key: 'kem-5', kem_at: at, _since: 59 },
    ],
  ],
  [
    'space_shares',
    [
      {
        space_id: L1,
        from_user: U1,
        to_user: U3,
        kind: 'invite',
        sealed: 'sealed-invite',
        // To watch (060, 6p0xZrPZ)
        role: 'viewer',
      },
      { space_id: L1, from_user: U1, to_user: U2, kind: 'key', sealed: 'sealed-key' },
      { space_id: P1, from_user: U1, to_user: U2, kind: 'profile', sealed: 'sealed-p', _since: 9 },
      // Bundled with a group invitation (057, gpdH6hma)
      {
        space_id: L2,
        from_user: U1,
        to_user: U3,
        kind: 'invite',
        sealed: 'sealed-gi-list',
        group_id: GR1,
        group_invite_id: GI1,
        _since: 57,
      },
      // Share box v2 (059, oy3ABmLw), to someone with a post-quantum key
      { space_id: L2, from_user: U1, to_user: U5, kind: 'invite', sealed: V2, _since: 59 },
      { space_id: L1, from_user: U1, to_user: U5, kind: 'key', sealed: V2, _since: 59 },
      // Shaped like one, to someone without: a v1 box whose random nonce starts with 0x02
      { space_id: L1, from_user: U1, to_user: U2, kind: 'invite', sealed: V2, _since: 59 },
    ],
  ],
  [
    'files',
    [
      { space_id: L1, id: R(5), item_id: R(2), created_by: U2, size: 1234 },
      { space_id: U1, id: R(6), item_id: R(1), created_by: null, size: 99 },
    ],
  ],
  ['password_resets', [{ token_hash: bytes('reset'), user_id: U2, expires_at: at }]],
  [
    'email_verifications',
    [{ token_hash: bytes('verify'), user_id: U2, expires_at: at, email: 'b@example.test' }],
  ],
  [
    'totp_factors',
    [
      {
        user_id: U2,
        secret: bytes('totp'),
        secret_enc: bytes('sealed totp'),
        confirmed_at: at,
        last_step: 1,
      },
    ],
  ],
  ['totp_backup_codes', [{ user_id: U2, code_hash: bytes('backup') }]],
  ['totp_challenges', [{ token_hash: bytes('challenge'), user_id: U2, expires_at: at }]],
  [
    'email_codes',
    [
      {
        purpose: 'change',
        email: 'new@example.test',
        email_hmac: bytes('hmac new test'),
        user_id: U2,
        code_hash: bytes('email code'),
        expires_at: at,
      },
    ],
  ],
  [
    'app_codes',
    [{ code_hash: bytes('code'), token_sealed: bytes('sealed'), challenge: 'c', expires_at: at }],
  ],
  [
    'join_handles',
    [{ handle_hash: bytes('handle'), token_sealed: bytes('sealed'), expires_at: at }],
  ],
  [
    'last_pushes',
    [
      {
        slot: bytes('slot'),
        push: bytes('push'),
        record_ids: [L1],
        seqs: [3],
        month: '2026-07-01',
      },
    ],
  ],
  [
    'handshakes',
    [
      { kind: 'passkey', id: 'flow', user_id: null, data: 'challenge', expires_at: at },
      {
        kind: 'pairing',
        id: 'hash',
        user_id: U1,
        agent_id: U2,
        data: { nonce: 'n', ciphertext: 'c' },
        expires_at: at,
      },
      // A device link's master key, sealed to an X25519 key (v1) and to an X-Wing one (059)
      { kind: 'link', id: 'link-v1', user_id: U1, data: 'sealed-mk', expires_at: at },
      {
        kind: 'link',
        id: 'link-v2',
        user_id: U1,
        data: { key: 'kem-pk', sealed: 'sealed-mk' },
        expires_at: at,
        _since: 59,
      },
    ],
  ],
  [
    'wake_subscriptions',
    [
      {
        session_id: S1,
        user_id: U1,
        transport: 'unifiedpush',
        endpoint: 'https://up.example/1',
        p256dh: 'p',
        auth: 'a',
      },
      { session_id: S3, user_id: U2, transport: 'fcm', endpoint: 'fcm-token' },
    ],
  ],
  [
    'passkeys',
    [
      {
        id: 'cred-1',
        user_id: U1,
        public_key: bytes('cose'),
        counter: 5,
        transports: ['internal', 'hybrid'],
        aaguid: 'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4',
        backed_up: true,
        wrapped_key: { nonce: 'n', ciphertext: 'c' },
        last_used_at: at,
      },
      { id: 'cred-2', user_id: U1, public_key: bytes('cose-2') },
    ],
  ],
  [
    'user_identities',
    [
      {
        user_id: U1,
        issuer: 'https://other.example',
        sub: 'other-1',
        email: 'one@other.example',
        sub_hmac: bytes('sub hmac other'),
        email_enc: bytes('sealed other'),
        _until: 53,
      },
    ],
  ],
  ['rate_limits', [{ key: bytes('limit'), count: 3, since: at }]],
  [
    'invitations',
    [
      {
        id: '00000000-0000-4000-8000-0000000000f1',
        token_hash: bytes('invite'),
        email: 'two@example.com',
        email_enc: bytes('sealed two'),
        email_hmac: bytes('hmac two'),
        invited_by: U1,
        inviter_name: 'One',
        created_at: at,
        expires_at: '2026-10-15T12:00:00Z',
        used_by: U2,
        used_at: at,
        free_plan: true,
      },
    ],
  ],
  [
    'view_links',
    [
      {
        id: '00000000-0000-4000-8000-0000000000f3',
        space_id: L1,
        owner_id: U1,
        token_hash: bytes('view'),
        sealed: 'c2VhbGVk',
        expires_at: '2026-10-15T12:00:00Z',
        opens: 4,
        last_opened_at: at,
        created_at: at,
        _since: 38,
      },
    ],
  ],
  [
    'feedback_threads',
    [
      {
        id: '00000000-0000-4000-8000-0000000000e1',
        key_hash: bytes('reply key hash'),
        user_id: U1,
        email: 'typed@example.com',
        email_enc: bytes('sealed typed'),
        status: 'fixed',
        fixed_in: '1.15',
        locale: 'de',
        mode: 'synced',
        device: { version: '0.650.0', platform: 'Android 16', language: 'de', errors: [] },
        device_enc: bytes('sealed device'),
        draft: 'Danke!',
        draft_enc: bytes('sealed draft'),
        draft_by: U4,
        draft_at: at,
        created_at: at,
        last_message_at: at,
        _since: 43,
      },
    ],
  ],
  [
    'feedback_messages',
    [
      {
        id: '00000000-0000-4000-8000-0000000000e2',
        thread_id: '00000000-0000-4000-8000-0000000000e1',
        team: false,
        body: 'The board puts tasks back.',
        error: 'Upload failed: 502',
        screenshot: bytes('png'),
        screenshot_type: 'image/png',
        body_enc: bytes('sealed body'),
        error_enc: bytes('sealed error'),
        screenshot_enc: bytes('sealed png'),
        sent_by: U1,
        created_at: at,
        _since: 43,
      },
    ],
  ],
  [
    'pending_shares',
    [
      {
        id: '00000000-0000-4000-8000-0000000000f2',
        space_id: L1,
        from_user: U1,
        email: 'new@example.com',
        email_enc: bytes('sealed new'),
        email_hmac: bytes('hmac new'),
        via: 'email',
        token_hash: bytes('pending'),
        created_at: at,
        expires_at: '2026-10-15T12:00:00Z',
        _since: 33,
      },
      {
        id: '00000000-0000-4000-8000-0000000000f3',
        space_id: L1,
        from_user: U1,
        email: 'asked@example.com',
        email_enc: bytes('sealed asked'),
        email_hmac: bytes('hmac asked'),
        via: 'admin',
        created_at: at,
        expires_at: '2026-10-15T12:00:00Z',
        accepted_at: at,
        accepted_by: U1,
        declined_at: at,
        _since: 48,
      },
      {
        // For a group (058, gpdH6hma)
        id: '00000000-0000-4000-8000-0000000000f4',
        space_id: null,
        group_id: GR1,
        from_user: U1,
        email_enc: bytes('sealed grouped'),
        email_hmac: bytes('hmac grouped'),
        via: 'email',
        created_at: at,
        expires_at: '2026-10-15T12:00:00Z',
        _since: 58,
      },
    ],
  ],
  [
    'plans',
    [
      {
        user_id: U1,
        plan: 'year',
        status: 'active',
        until: '2027-10-01T12:00:00Z',
        since: null,
        provider: 'sandbox',
        customer_id: 'cus_1',
        subscription_id: 'sub_1',
        given_by: null,
        updated_at: at,
        _since: 30,
      },
      {
        user_id: U2,
        plan: 'free',
        status: 'active',
        until: null,
        since: at,
        provider: null,
        customer_id: null,
        subscription_id: null,
        given_by: U1,
        updated_at: at,
        _since: 30,
      },
    ],
  ],
  [
    'billing_accounts',
    [
      { id: BA1, kind: 'person', person_id: U1, name: null, created_at: at, _since: 44 },
      { id: BA2, kind: 'team', person_id: null, name: 'Family', created_at: at, _since: 44 },
    ],
  ],
  [
    'billing_members',
    [
      { account_id: BA2, user_id: U2, role: 'owner', seat: true, created_at: at, _since: 44 },
      { account_id: BA2, user_id: U3, role: 'member', seat: false, created_at: at, _since: 44 },
    ],
  ],
  [
    'subscriptions',
    [
      {
        id: SUB1,
        account_id: BA1,
        provider: 'paddle',
        external_id: 'sub_01',
        customer_id: 'ctm_01',
        price_id: 'year',
        status: 'past_due',
        period_end: '2027-10-01T12:00:00Z',
        cancel_at_period_end: true,
        past_due_since: at,
        provider_updated_at: at,
        created_at: at,
        updated_at: at,
        _since: 44,
      },
      {
        id: '00000000-0000-4000-8000-0000000000b4',
        account_id: BA2,
        provider: 'google_play',
        external_id: 'play-token-1',
        customer_id: null,
        price_id: 'month',
        status: 'canceled',
        period_end: '2027-10-01T12:00:00Z',
        cancel_at_period_end: false,
        past_due_since: null,
        provider_updated_at: at,
        refund_due: true,
        previous_ids: ['play-token-0'],
        voided_at: at,
        created_at: at,
        updated_at: at,
        _since: 47,
      },
    ],
  ],
  [
    'grants',
    [
      {
        id: G1,
        account_id: BA2,
        kind: 'trial',
        tier: 'sync',
        until: '2027-01-01T00:00:00Z',
        given_by: U1,
        created_at: at,
        _since: 44,
      },
    ],
  ],
  [
    'billing_events',
    [
      {
        provider: 'sandbox',
        event_id: 'evt_1',
        user_id: U1,
        kind: 'paid',
        received_at: at,
        _since: 30,
      },
      {
        provider: 'paddle',
        event_id: 'evt_2',
        user_id: U1,
        kind: 'subscription.updated',
        received_at: at,
        subscription_id: SUB1,
        occurred_at: at,
        _since: 44,
      },
      {
        provider: 'creem',
        event_id: 'evt_3',
        user_id: U1,
        kind: 'subscription.paid',
        received_at: at,
        subscription_id: SUB1,
        occurred_at: at,
        payload: { event: { id: 'evt_3' }, fetched: { id: 'sub_1' } },
        _since: 47,
      },
    ],
  ],
  ['trial_emails', [{ email_hash: 'a1b2c3', started_at: at, _since: 46 }]],
  [
    'data_key_check',
    [
      { key_id: 1, check_value: bytes('check'), created_at: at, _since: 48 },
      // A key that was changed for another one
      {
        key_id: 2,
        check_value: bytes(''),
        retired_check: bytes('check 2'),
        retired_at: at,
        created_at: at,
        _since: 67,
      },
    ],
  ],
  ['data_key_lookups', [{ seq: 1, key_id: 1, lookup_enc: bytes('sealed lookup key'), _since: 67 }]],
  ['trial_steps', [{ grant_id: G1, step: 'ending', done_at: at, _since: 46 }]],
  ['deleted_members', [{ space_id: L1, user_id: U3, deleted_at: at, _since: 26 }]],
  ['sync_epoch', [{ one: true, epoch: '00000000-0000-4000-8000-0000000000e1', created_at: at }]],
  [
    'usage_events',
    [
      {
        day: '2026-10-01',
        device: '00000000-0000-4000-8000-0000000000f1',
        event: 'calendar',
        platform: 'web',
        _since: 62,
      },
    ],
  ],
];

const files = await migrationFiles();
const version = (file: string) => parseInt(file, 10);
const dirs: string[] = [];
const sqls: postgres.Sql[] = [];
const admin = postgres(TEST_DATABASE_URL, { onnotice: () => {} });
afterAll(async () => {
  await Promise.all(sqls.map((s) => s.end()));
  await admin.end();
  dirs.forEach((d) => rmSync(d, { recursive: true, force: true }));
});

/** A directory with the first `count` migrations. */
function migrationsUpTo(count: number): URL {
  const dir = mkdtempSync(join(tmpdir(), 'ensydo-migration-data-'));
  dirs.push(dir);
  const from = fileURLToPath(new URL('../migrations/', import.meta.url));
  for (const f of files.slice(0, count)) copyFileSync(join(from, f), join(dir, f));
  return pathToFileURL(dir + '/');
}

/** A fresh schema with the first `count` migrations applied. */
async function schemaAt(count: number) {
  const schema = `migration_data_${process.pid}_${count}`;
  await admin.unsafe(`drop schema if exists ${schema} cascade; create schema ${schema}`);
  const sql = postgres(TEST_DATABASE_URL, {
    onnotice: () => {},
    connection: { search_path: schema },
    // Each test's pool lets its connections go once it's idle: kept until the file ends, they took
    // ~80 of the database's 100, and with the e2e servers next to it on the runners the last
    // tests waited for one until they timed out (c5Y1ok9u, after two more migrations).
    idle_timeout: 1,
  });
  sqls.push(sql);
  await migrate(sql as never, migrationsUpTo(count), () => {});
  return { sql, schema };
}

async function columns(sql: postgres.Sql, schema: string): Promise<Map<string, Set<string>>> {
  const rows = await sql<{ table_name: string; column_name: string }[]>`
    select table_name, column_name from information_schema.columns
    where table_schema = ${schema} and table_name <> 'schema_migrations'`;
  const tables = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!tables.has(r.table_name)) tables.set(r.table_name, new Set());
    tables.get(r.table_name)!.add(r.column_name);
  }
  return tables;
}

/** Inserts SEED's rows that fit `at` (a version), with only the columns the tables have. */
async function seed(sql: postgres.Sql, schema: string, at: number) {
  const tables = await columns(sql, schema);
  const unseeded = [...tables.keys()].filter((t) => !SEED.some(([name]) => name === t));
  expect(unseeded, 'tables without rows in SEED').toEqual([]);
  for (const [table, rows] of SEED) {
    const cols = tables.get(table);
    if (!cols) continue;
    for (const row of rows) {
      if (((row._since as number | undefined) ?? 1) > at) continue;
      if (((row._until as number | undefined) ?? Infinity) <= at + 1) continue;
      const keep = Object.keys(row).filter((c) => cols.has(c));
      const values = Object.fromEntries(
        keep.map((c) => {
          const v = row[c];
          return [
            c,
            v && typeof v === 'object' && !Buffer.isBuffer(v) && !Array.isArray(v)
              ? sql.json(v as postgres.JSONValue)
              : v,
          ];
        }),
      );
      await sql`insert into ${sql(table)} ${sql(values as Row & object, keep)}`;
    }
  }
}

/** Every table's rows as JSON (as Postgres renders them), sorted. */
async function snapshot(sql: postgres.Sql, schema: string): Promise<Snapshot> {
  const result: Snapshot = new Map();
  for (const table of (await columns(sql, schema)).keys()) {
    const rows = await sql<{ row: Row }[]>`select to_jsonb(t) as row from ${sql(table)} t`;
    result.set(
      table,
      rows.map((r) => r.row),
    );
  }
  return result;
}

const sorted = (rows: Row[]) => rows.map((r) => JSON.stringify(r)).sort();
const pick = (row: Row, cols: string[]) => Object.fromEntries(cols.map((c) => [c, row[c]]));

describe('migrations keep the data', () => {
  it('SEED covers every table and column of the latest schema', async () => {
    const { sql, schema } = await schemaAt(files.length);
    await seed(sql, schema, version(files.at(-1)!));
    // A value in every column, so dropping or rewriting one shows.
    const empty: string[] = [];
    for (const [table, rows] of await snapshot(sql, schema)) {
      for (const col of Object.keys(rows[0]!))
        if (rows.every((r) => r[col] === null)) empty.push(`${table}.${col}`);
    }
    expect(empty, 'columns with no value in SEED').toEqual([]);
  });

  it('accepts losses only from v0', () => {
    expect(Object.keys(ACCEPTED_LOSS).map(Number)).toEqual([2, 3, 6]);
  });

  it('deletes rows on purpose only as decided: re-derivable ones, at the identity reset', () => {
    expect(
      Object.fromEntries(
        Object.entries(REDERIVED_DELETES).map(([n, tables]) => [n, Object.keys(tables)]),
      ),
    ).toEqual({
      37: ['user_keys', 'space_shares'],
      59: ['space_shares'],
      61: ['space_shares', 'handshakes'],
    });
  });

  it('empties boxes on purpose only as decided: v1 ones, after post-quantum keys', () => {
    expect(
      Object.fromEntries(Object.entries(BOX_CLEARS).map(([n, tables]) => [n, Object.keys(tables)])),
    ).toEqual({ 61: ['space_shares', 'group_members', 'group_invites'] });
  });

  it('drops values on purpose only as decided, single columns, never a whole table', () => {
    expect(PRIVACY_DROPS).toEqual({
      35: ['records.updated_at'],
      36: ['files.created_by'],
      53: ['email_verifications.email'],
    });
  });

  it('drops whole tables only when they were empty, of removed features', () => {
    expect(EMPTY_TABLE_DROPS).toEqual({ 53: ['user_identities'] });
  });

  it.each(files.slice(1).map((f, i) => [f, i + 1] as const))('%s', async (file, count) => {
    const { sql, schema } = await schemaAt(count);
    await seed(sql, schema, version(files[count - 1]!));
    const before = await snapshot(sql, schema);
    expect(await migrate(sql as never, migrationsUpTo(count + 1), () => {})).toEqual([file]);
    const after = await snapshot(sql, schema);

    const allNull = ALL_NULL_DROPS[version(file)] ?? [];
    for (const col of allNull) {
      const [table, column] = col.split('.') as [string, string];
      expect(before.get(table)!.length, `${table} rows`).toBeGreaterThan(0);
      for (const row of before.get(table)!) expect(row[column], col).toBeNull();
    }
    const sealed = SEALED_DROPS[version(file)] ?? {};
    for (const [col, kept] of Object.entries(sealed)) {
      const [table, column] = col.split('.') as [string, string];
      const rows = before.get(table)!.filter((r) => r[column] !== null);
      expect(rows.length, `${col} values`).toBeGreaterThan(0);
      for (const row of rows) expect(row[kept], `${table}.${kept} of a ${column}`).not.toBeNull();
    }
    const emptied = EMPTY_TABLE_DROPS[version(file)] ?? [];
    for (const table of emptied) {
      expect(before.get(table), `${table} rows`).toEqual([]);
      expect(after.has(table), `${table} dropped`).toBe(false);
    }
    const accepted = [
      ...(ACCEPTED_LOSS[version(file)] ?? []),
      ...allNull,
      ...(PRIVACY_DROPS[version(file)] ?? []),
      ...Object.keys(sealed),
      ...emptied,
    ];
    for (const [table, all] of before) {
      if (accepted.includes(table)) continue;
      expect(after.has(table), `${table} still exists`).toBe(true);
      const gone = REDERIVED_DELETES[version(file)]?.[table];
      const cleared = BOX_CLEARS[version(file)]?.[table];
      const rows = (gone ? all.filter((r) => !gone(r, before)) : all).map((r) =>
        cleared?.(r, before) ? { ...r, sealed: '' } : r,
      );
      const cols = Object.keys(all[0] ?? {}).filter((c) => !accepted.includes(`${table}.${c}`));
      const now = after.get(table)!;
      expect(now.length, `${table} rows`).toBe(rows.length);
      expect(sorted(now.map((r) => pick(r, cols))), table).toEqual(
        sorted(rows.map((r) => pick(r, cols))),
      );
    }
    CHECKS[version(file)]?.(before, after);
    await admin.unsafe(`drop schema ${schema} cascade`);
  });
});

describe('035 counts seqs per space', () => {
  const at35 = files.findIndex((f) => version(f) === 35);

  it('can run again, and never moves a counter back', async () => {
    const { sql, schema } = await schemaAt(at35 + 1);
    await sql`insert into spaces (id, kind, seq) values (${L1}, 'list', 9)`;
    await sql`insert into records (space_id, id, key_id, seq, ciphertext)
      values (${L1}, ${R(1)}, 'k', 4, ${bytes('ct')})`;
    const text = readFileSync(new URL(`../migrations/${files[at35]}`, import.meta.url), 'utf8');
    await sql.unsafe(text);
    expect(await sql`select id, seq::int from spaces`).toEqual([{ id: L1, seq: 9 }]);
    await admin.unsafe(`drop schema ${schema} cascade`);
  });
});

describe('070 marks the lists from before 061', () => {
  const at70 = files.findIndex((f) => version(f) === 70);

  it('by when they were made, and nothing else', async () => {
    const { sql, schema } = await schemaAt(at70);
    // As on a server that has run for a while: its migrations came one release after the other.
    await sql`update schema_migrations set applied_at = '2026-11-15T10:00:00Z' where version = 37`;
    await sql`update schema_migrations set applied_at = '2026-12-04T10:00:00Z' where version = 61`;
    const [before37, before61, at61, later] = [R(1), R(2), R(3), R(4)];
    const made = [
      [before37, 'list', '2026-11-15T09:59:59Z'],
      [before61, 'list', '2026-11-15T10:00:00Z'],
      [at61, 'list', '2026-12-04T10:00:00Z'],
      [later, 'list', '2026-12-20T10:00:00Z'],
      [U1, 'personal', '2026-11-01T10:00:00Z'],
      [P1, 'profile', '2026-11-01T10:00:00Z'],
    ] as const;
    for (const [id, kind, created_at] of made)
      await sql`insert into spaces (id, kind, created_at, key_version)
        values (${id}, ${kind}, ${created_at}, 2)`;
    const rows = async () =>
      sorted(await sql`select id, kind, created_at, key_version from spaces`);
    const before = await rows();
    await migrate(sql as never, migrationsUpTo(at70 + 1), () => {});
    expect(await rows()).toEqual(before);
    const marks = await sql`select id, old_key from spaces where old_key is not null order by id`;
    expect([...marks]).toEqual([
      { id: before37, old_key: 1 },
      { id: before61, old_key: 2 },
    ]);
    await admin.unsafe(`drop schema ${schema} cascade`);
  });

  it('marks nothing on a new server', async () => {
    const { sql, schema } = await schemaAt(files.length);
    await sql`insert into spaces (id, kind) values (${L1}, 'list')`;
    expect([...(await sql`select old_key from spaces`)]).toEqual([{ old_key: null }]);
    await admin.unsafe(`drop schema ${schema} cascade`);
  });
});

describe('032 drops the reminder IDs only when they are all null', () => {
  const at32 = files.findIndex((f) => version(f) === 32);

  it('refuses while a row still holds a task ID', async () => {
    const { sql, schema } = await schemaAt(at32);
    await sql`insert into users (id, oidc_issuer, oidc_sub) values (${U1}, 'iss', 'sub')`;
    await sql`insert into reminders (user_id, space_id, item_id, fire_at)
      values (${U1}, ${U1}, ${R(1)}, ${at})`;
    await expect(migrate(sql as never, migrationsUpTo(at32 + 1), () => {})).rejects.toThrow(
      /still holds task IDs/,
    );
    expect((await sql`select item_id from reminders`).map((r) => r.item_id)).toEqual([R(1)]);
    await admin.unsafe(`drop schema ${schema} cascade`);
  });

  it('can run again', async () => {
    const { sql, schema } = await schemaAt(at32 + 1);
    await sql`insert into users (id, oidc_issuer, oidc_sub) values (${U1}, 'iss', 'sub')`;
    await sql`insert into reminders (user_id, token, fire_at) values (${U1}, ${'a'.repeat(32)}, ${at})`;
    const text = readFileSync(new URL(`../migrations/${files[at32]}`, import.meta.url), 'utf8');
    await sql.unsafe(text);
    expect(await sql`select user_id, token from reminders`).toEqual([
      { user_id: U1, token: 'a'.repeat(32) },
    ]);
    await admin.unsafe(`drop schema ${schema} cascade`);
  });
});

describe('053 drops the plain values only once they are sealed', () => {
  const at53 = files.findIndex((f) => version(f) === 53);
  const run = (sql: postgres.Sql) => migrate(sql as never, migrationsUpTo(at53 + 1), () => {});

  const unsealed = /not sealed with the data key/;
  it.each([
    [
      'an address',
      `insert into users (id, oidc_issuer, email) values ('${U1}', 'password', 'a@b')`,
      unsealed,
    ],
    [
      'a login ID',
      `insert into users (id, oidc_issuer, oidc_sub, email_enc)
       values ('${U1}', 'password', 'a@b', '\\x01')`,
      unsealed,
    ],
    [
      'an invitation',
      `insert into invitations (token_hash, email, email_hmac, expires_at)
       values ('\\x01', 'a@b', '\\x01', now())`,
      unsealed,
    ],
    [
      'a pending share',
      `insert into users (id, oidc_issuer, email_enc) values ('${U1}', 'password', '\\x01');
       insert into spaces (id, kind) values ('${L1}', 'list');
       insert into pending_shares (space_id, from_user, email, email_enc, via, expires_at)
       values ('${L1}', '${U1}', 'a@b', '\\x01', 'admin', now())`,
      unsealed,
    ],
    [
      'an email code',
      `insert into email_codes (purpose, email, code_hash, expires_at)
       values ('confirm', 'a@b', '\\x01', now())`,
      unsealed,
    ],
    [
      'feedback',
      `insert into feedback_threads (id, key_hash, email, locale, mode)
       values ('${R(1)}', '\\x01', 'a@b', 'en', 'local')`,
      unsealed,
    ],
    [
      'a two-step secret',
      `insert into users (id, oidc_issuer, email_enc) values ('${U1}', 'password', '\\x01');
       insert into totp_factors (user_id, secret) values ('${U1}', '\\x01')`,
      unsealed,
    ],
    [
      'a linked single sign-on login',
      `insert into users (id, oidc_issuer, email_enc) values ('${U1}', 'password', '\\x01');
       insert into user_identities (user_id, issuer, sub) values ('${U1}', 'iss', 'sub')`,
      /user_identities still holds/,
    ],
  ])('refuses while %s is only plain', async (_, rows, message) => {
    const { sql, schema } = await schemaAt(at53);
    await sql.unsafe(rows);
    await expect(run(sql)).rejects.toThrow(message);
    // Nothing dropped.
    expect(
      await sql`select 1 from information_schema.columns
        where table_schema = ${schema} and table_name = 'users' and column_name = 'email'`,
    ).toHaveLength(1);
    await admin.unsafe(`drop schema ${schema} cascade`);
  });
});
