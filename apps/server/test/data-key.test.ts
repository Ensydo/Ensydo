import { randomBytes, randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { createAgent } from '../src/agents';
import { migrate, migrationFiles } from '../src/db';
import { createPasswordUser, findPasswordUser } from '../src/auth';
import { ConfigError, loadConfig } from '../src/config';
import {
  DataKey,
  DataKeyError,
  emailLookup,
  lookupEmail,
  openEmail,
  openTotpSecret,
  parseDataKey,
  sealEmail,
} from '../src/data-key';
import { checkDataKey, DataKeyMismatch } from '../src/data-key-backfill';
import { replaceEmail } from '../src/email-change';
import { createEmailCode } from '../src/email-codes';
import { createFeedback, feedbackThread } from '../src/feedback';
import { createInvitation } from '../src/invitations';
import {
  keyLegacyTrialHashes,
  legacyTrialEmailHash,
  trialEmailHash,
  trialOpen,
} from '../src/trial';
import { startSetup } from '../src/two-step';
import { TEST_DATA_KEY, TEST_DATABASE_URL, testDataKey } from './env';
import { adminCli, setupApp } from './helpers';

const { sql } = setupApp();

let n = 0;
const address = () => `Key${++n}-${Date.now()}@Example.test`;

describe('the data key', () => {
  it('takes 32 bytes of base64, standard or URL-safe, and nothing else', () => {
    const bytes = randomBytes(32);
    const a = parseDataKey(bytes.toString('base64'));
    const b = parseDataKey(` ${bytes.toString('base64url')}\n`);
    expect(a.lookup('email', 'x').equals(b.lookup('email', 'x'))).toBe(true);
    expect(() => parseDataKey(randomBytes(16).toString('base64'))).toThrow(DataKeyError);
    expect(() => parseDataKey('not a key!')).toThrow(DataKeyError);
    expect(() => parseDataKey('')).toThrow(DataKeyError);
  });

  it('opens only what it sealed, in the same context', () => {
    const key = new DataKey(randomBytes(32));
    const sealed = key.seal('email', 'anna@example.org');
    expect(sealed[0]).toBe(key.id);
    expect(sealed.includes(Buffer.from('anna'))).toBe(false);
    expect(key.openText('email', sealed)).toBe('anna@example.org');
    // Random IVs: the same address twice doesn't look the same.
    expect(key.seal('email', 'anna@example.org').equals(sealed)).toBe(false);
    expect(() => key.open('totp:someone', sealed)).toThrow();
    expect(() => new DataKey(randomBytes(32)).open('email', sealed)).toThrow();
    const changed = Buffer.from(sealed);
    changed[20]! ^= 1;
    expect(() => key.open('email', changed)).toThrow();
  });

  it('looks addresses up the same however they are written, and differently per key', () => {
    expect(lookupEmail('  Anna@Example.ORG ')).toBe('anna@example.org');
    expect(emailLookup('Anna@Example.org').equals(emailLookup('anna@example.org'))).toBe(true);
    const other = new DataKey(randomBytes(32));
    expect(other.lookup('email', 'anna@example.org').equals(emailLookup('anna@example.org'))).toBe(
      false,
    );
    // Each kind of value has its own domain: an address's lookup isn't its login ID's.
    expect(testDataKey.lookup('email', 'a').equals(testDataKey.lookup('sub', 'a'))).toBe(false);
  });

  it('is required: the server refuses to start without one, and says how to make one', () => {
    const base = {
      DATABASE_URL: 'postgres://x',
      ENSYDO_APP_URL: 'https://app.example',
      ENSYDO_PASSWORD_LOGIN: 'true',
    };
    expect(() => loadConfig(base)).toThrow(ConfigError);
    expect(() => loadConfig(base)).toThrow(/ENSYDO_DATA_KEY is not set.*openssl rand -base64 32/);
    expect(() => loadConfig({ ...base, ENSYDO_DATA_KEY: 'short' })).toThrow(/ENSYDO_DATA_KEY/);
    const key = randomBytes(32).toString('base64');
    expect(loadConfig({ ...base, ENSYDO_DATA_KEY: key }).dataKey).toBeInstanceOf(DataKey);
  });
});

describe('the admin CLI', () => {
  it('migrates without the key: a deploy step that runs before the server', async () => {
    const run = await adminCli(['migrate'], { env: { ENSYDO_DATA_KEY: '' } });
    expect(run.code).toBe(0);
  });
});

describe('the check value', () => {
  it('is stored on the first start; another key refuses to start', async () => {
    await sql`delete from data_key_check`;
    expect(await checkDataKey(sql, testDataKey)).toBe('stored');
    expect(await checkDataKey(sql, testDataKey)).toBe('ok');
    const [row] = await sql<{ check_value: Buffer }[]>`select check_value from data_key_check`;
    // Not the key.
    expect(row!.check_value.includes(Buffer.from(TEST_DATA_KEY, 'base64'))).toBe(false);
    await expect(checkDataKey(sql, new DataKey(randomBytes(32)))).rejects.toThrow(DataKeyMismatch);
  });

  it('stops the admin CLI with another key', async () => {
    await checkDataKey(sql, testDataKey);
    const other = randomBytes(32).toString('base64');
    const run = await adminCli(['formats'], { env: { ENSYDO_DATA_KEY: other } });
    expect(run.code).toBe(1);
    expect(run.stderr).toMatch(/not the key this database was started with/);
    const none = await adminCli(['formats'], { env: { ENSYDO_DATA_KEY: '' } });
    expect(none.code).toBe(1);
    expect(none.stderr).toMatch(/ENSYDO_DATA_KEY is not set/);
  });
});

describe('after the plain columns (053)', () => {
  it('keys the trials started before (the unkeyed hash), and still refuses a second one', async () => {
    const trial = { days: 14, keepDays: 7, filesBytes: 1, dailyCap: 0 };
    const email = address();
    const id = await createPasswordUser(sql, email.toLowerCase(), 'hash', null, true);
    // A person, not an admin (admins sync free: no trial).
    await sql`update users set role = 'user' where id = ${id!}`;
    await sql`insert into trial_emails (email_hash, started_at) values (${legacyTrialEmailHash(email)}, now())`;
    // A trial of an account deleted since: its address is known to nobody now.
    const gone = address();
    await sql`insert into trial_emails (email_hash, started_at) values (${legacyTrialEmailHash(gone)}, now())`;
    expect(await keyLegacyTrialHashes(sql)).toBeGreaterThanOrEqual(2);
    expect(await keyLegacyTrialHashes(sql)).toBe(0);

    // No unkeyed hash is left: anyone could work one out from an address.
    for (const e of [email, gone])
      expect(
        await sql`select 1 from trial_emails where email_hash = ${legacyTrialEmailHash(e)}`,
      ).toEqual([]);
    // An account's address has the row this release writes, which the release before finds too.
    expect(
      await sql`select 1 from trial_emails where email_hash = ${trialEmailHash(email)}`,
    ).toHaveLength(1);
    expect(await trialOpen(sql, trial, id!)).toBe(false);
    // The deleted account's address signing up again gets no second trial either.
    const again = await createPasswordUser(sql, gone.toLowerCase(), 'hash', null, true);
    expect(await trialOpen(sql, trial, again!)).toBe(false);
    const fresh = await createPasswordUser(sql, address().toLowerCase(), 'hash', null, true);
    expect(await trialOpen(sql, trial, fresh!)).toBe(true);
  });

  it('keeps one row when an address has a keyed trial row and one from before', async () => {
    const email = address();
    const id = await createPasswordUser(sql, email.toLowerCase(), 'hash', null, true);
    await sql`
      insert into trial_emails (email_hash, started_at)
      values (${legacyTrialEmailHash(email)}, now() - interval '30 days'),
        (${trialEmailHash(email)}, now())`;
    expect(id).toBeDefined();
    await keyLegacyTrialHashes(sql);
    expect(
      await sql`
        select 1 from trial_emails
        where email_hash in ${sql([trialEmailHash(email), legacyTrialEmailHash(email)])}`,
    ).toHaveLength(1);
  });

  it('writes only sealed and keyed values, no login IDs', async () => {
    const email = address().toLowerCase();
    const id = await createPasswordUser(sql, email, 'hash', null, true);
    const [row] = await sql<
      { oidc_issuer: string | null; oidc_sub_hmac: Buffer | null; email_enc: Buffer }[]
    >`select oidc_issuer, oidc_sub_hmac, email_enc from users where id = ${id!}`;
    expect(row).toMatchObject({ oidc_issuer: null, oidc_sub_hmac: null });
    expect(openEmail(row!.email_enc)).toBe(email);
    expect((await findPasswordUser(sql, email))?.id).toBe(id);
    // A second account with the address is refused, however it's written.
    expect(await createPasswordUser(sql, email, 'hash', null)).toBeUndefined();
    await expect(
      sql`insert into users (email_hmac) values (${emailLookup(email)})`,
    ).rejects.toThrow(/users_email_hmac_one/);

    // An agent: no address, no login ID.
    const agent = await createAgent(sql, id!, { publicKey: 'pk', kemPublicKey: 'kem' });
    const [a] = await sql<{ oidc_issuer: string | null; oidc_sub_hmac: Buffer | null }[]>`
      select oidc_issuer, oidc_sub_hmac from users where id = ${agent}`;
    expect(a).toEqual({ oidc_issuer: null, oidc_sub_hmac: null });

    // The plain columns are gone, and the linked logins of single sign-on with them.
    expect(
      await sql`
        select table_name, column_name from information_schema.columns
        where table_schema = current_schema() and (table_name, column_name) in (
          ('users', 'email'), ('users', 'oidc_sub'), ('invitations', 'email'),
          ('pending_shares', 'email'), ('email_codes', 'email'), ('feedback_threads', 'email'),
          ('totp_factors', 'secret'), ('user_identities', 'id'))`,
    ).toEqual([]);
    await createInvitation(sql, { email: address(), by: id!, name: null });
    await createEmailCode(sql, 'confirm', email, id!);
    const thread = randomUUID();
    await createFeedback(
      sql,
      {
        id: thread,
        keyHash: randomBytes(32),
        userId: id!,
        email,
        locale: 'en',
        mode: 'local',
        device: null,
      },
      { text: 'hi' },
    );
    expect((await feedbackThread(sql, thread))?.email).toMatchObject({ address: email });
    // A two-step secret: sealed for its account only.
    const secret = await startSetup(sql, id!);
    const [totp] = await sql<{ secret_enc: Buffer }[]>`
      select secret_enc from totp_factors where user_id = ${id!}`;
    expect(openTotpSecret(id!, totp!.secret_enc)).toEqual(Buffer.from(secret!));
  });

  it("the release before still signs up an address this release's account moved away from", async () => {
    // 052's rows: a password account with its login ID, which 052's sign-up keys by too.
    const sub = (login: string) => testDataKey.lookup('sub', login);
    const before = address().toLowerCase();
    const [old] = await sql<{ id: string }[]>`
      insert into users (oidc_issuer, oidc_sub_hmac, email_enc, email_hmac, email_verified)
      values ('password', ${sub(before)}, ${sealEmail(before)}, ${emailLookup(before)}, true)
      returning id`;
    const after = address().toLowerCase();
    expect(await replaceEmail(sql, old!.id, after, { passwordHash: 'hash', kdf: null }, true)).toBe(
      true,
    );
    // After a rollback to 052, someone signs up with the old address as 052 does.
    const [signedUp] = await sql<{ id: string }[]>`
      insert into users (oidc_issuer, oidc_sub_hmac, password_hash, email_enc, email_hmac)
      values ('password', ${sub(before)}, 'hash', ${sealEmail(before)}, ${emailLookup(before)})
      on conflict (email_hmac) do nothing returning id`;
    expect(signedUp).toBeDefined();
  });

  it('052 keeps one account per address: the password one keeps the lookup', async () => {
    const schema = `data_key_052_${process.pid}`;
    await sql.unsafe(`drop schema if exists ${schema} cascade; create schema ${schema}`);
    const db = postgres(TEST_DATABASE_URL, {
      onnotice: () => {},
      connection: { search_path: schema },
    });
    const dir = mkdtempSync(join(tmpdir(), 'ensydo-052-'));
    try {
      const from = fileURLToPath(new URL('../migrations/', import.meta.url));
      for (const f of await migrationFiles())
        if (parseInt(f, 10) < 52) copyFileSync(join(from, f), join(dir, f));
      await migrate(db as never, pathToFileURL(dir + '/'), () => {});
      const email = address().toLowerCase();
      const same = (issuer: string, age: string) => db<{ id: string }[]>`
        insert into users (oidc_issuer, oidc_sub, email_enc, email_hmac, oidc_sub_hmac, created_at)
        values (${issuer}, ${randomUUID()}, ${sealEmail(email)}, ${emailLookup(email)},
          ${randomBytes(33)}, now() - ${age}::interval) returning id`;
      const [old] = await same('https://id.example', '2 years');
      const [other] = await same('https://other.example', '1 year');
      const [pw] = await same('password', '1 day');
      await migrate(db as never, undefined, () => {});
      const rows = await db<{ id: string; email_hmac: Buffer | null; email_enc: Buffer }[]>`
        select id, email_hmac, email_enc from users`;
      const by = new Map(rows.map((r) => [r.id, r]));
      expect(by.get(pw!.id)!.email_hmac).toEqual(emailLookup(email));
      for (const r of [old, other]) {
        expect(by.get(r!.id)!.email_hmac).toBeNull();
        expect(openEmail(by.get(r!.id)!.email_enc)).toBe(email);
      }
    } finally {
      await db.end();
      await sql.unsafe(`drop schema ${schema} cascade`);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
