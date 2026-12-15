import { execFileSync } from 'node:child_process';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import {
  createItem,
  createList,
  deriveOldIdKey,
  deriveOldLoginKeys,
  encryptJson,
  generateKey,
  generateRecoveryKey,
  hashId,
  keyBlob,
  markRead,
  OLD_AAD,
  OLD_LABELS,
  recoveryWrappingKey,
  seal,
  setFollow,
  settingsRecordId,
  toBase64,
  updateSettings,
  type LocalRecord,
  type SyncEngine,
} from '@ensydo/core';
import { apiSignUp, haveAccount, ownAddress, tasks, test } from './helpers';
import { nodeDevice } from './seed';

/**
 * The crypto labels moved from todo's to Ensydo's (d5xdrCQS). An account as builds up to 0.643
 * left it (its key blob's slots sealed with todo's labels, its personal records under IDs keyed
 * with them) opens on a new device of this build with what the user types anyway: the slot is
 * sealed again with the new labels, the records move to new IDs, nothing is lost, and the server
 * has nothing left under the old ones (`cli.js old-labels` counts the same).
 */

const instance = Number(process.env.TEST_INSTANCE ?? 0);

/** The rows of a query on the e2e server's database (`$1`… from `params`); identity-reset.spec. */
function db(query: string, ...params: string[]): Record<string, unknown>[] {
  const script = [
    "import postgres from 'postgres';",
    'const sql = postgres(process.env.DATABASE_URL, { onnotice: () => {} });',
    'const [, query, ...params] = process.argv;',
    'console.log(JSON.stringify(await sql.unsafe(query, params)));',
    'await sql.end();',
  ].join(' ');
  const out = execFileSync(
    'pnpm',
    [
      '--silent',
      '--filter',
      '@ensydo/server',
      'exec',
      'node',
      '--input-type=module',
      '-e',
      script,
      query,
      ...params,
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        DATABASE_URL:
          process.env.E2E_DATABASE_URL ??
          `postgres://ensydo:ensydo@127.0.0.1:55432/ensydo_e2e${instance ? `_${instance}` : ''}`,
      },
    },
  );
  return JSON.parse(out) as Record<string, unknown>[];
}

/** Live records under derived IDs of an earlier generation in the user's personal space. */
const oldIds = (userId: string) =>
  Number(
    db(
      `select count(*)::int as n from records where space_id = $1 and ciphertext is not null
        and substr(id::text, 15, 1) = '8' and substr(id::text, 20, 1) in ('8','9','a','b','e','f')`,
      userId,
    )[0]!.n,
  );

/** An ID as keys.ts derived it up to 0.643: todo's labels and ID key, variant bits 111. */
const todoKeyed = (key: Uint8Array, label: string, input: string) =>
  hashId(key, `todo ${label} record`, input, 0xe0, 0x1f);

/** The ID builds up to 0.643 gave a personal record, or null where it has a random one. */
function todoIdOf(oldIdKey: Uint8Array, r: LocalRecord, epoch: string) {
  const p = r.payload!;
  const f = (p as { fields?: Record<string, unknown> }).fields ?? {};
  const k = (label: string, input: unknown) => todoKeyed(oldIdKey, label, String(input));
  switch (p.type) {
    case 'key':
      return k('key', `${p.spaceId}:${p.version}`);
    case 'settings':
      return k('settings', '');
    case 'contact':
      return k('contact', f.userId);
    case 'placement':
    case 'owner':
    case 'notify':
      return k(p.type, f.list);
    case 'read':
    case 'follow':
      return k(p.type, f.item);
    case 'seen':
    case 'looked':
      return k(p.type, `${f.space}:${epoch}`);
    default:
      return null;
  }
}

/**
 * Writes a few things of the user's on a device in Node (a task, its read mark and follow, the
 * settings), then puts every derived record of their personal space on the server under the ID
 * todo's labels gave it, as the old builds wrote it. Returns how many moved back.
 */
async function writeAsBefore(
  req: APIRequestContext,
  baseURL: string,
  userId: string,
  mk: Uint8Array,
) {
  const e: SyncEngine = await nodeDevice(req, baseURL, userId, mk);
  const lists = (await e.storage.bySpace(userId)).filter((r) => r.payload?.type === 'list');
  const inbox =
    lists.find((r) => r.payload?.type === 'list' && r.payload.fields.inbox)?.id ??
    (await createList(e, { name: 'Inbox', order: 'a0', inbox: true }));
  const task = await createItem(e, inbox, {
    title: 'Written before the labels moved',
    order: 'a0',
  });
  await markRead(e, task, '2026-11-14T09:00:00.000Z');
  await setFollow(e, task, true);
  await updateSettings(e, { accent: 'rose' });
  await e.sync();
  const oldIdKey = await deriveOldIdKey(mk);
  const epoch = (await e.epoch()) ?? '';
  const rows: { id: string; old: string; key_id: string; ct: string; fixed: boolean }[] = [];
  for (const r of await e.storage.bySpace(userId)) {
    if (!r.payload || r.keyId !== 'master') continue;
    const old = await todoIdOf(oldIdKey, r, epoch);
    if (!old) continue;
    const ct = await encryptJson({ spaceId: userId, id: old, keyId: r.keyId }, mk, r.payload);
    rows.push({
      id: r.id,
      old,
      key_id: r.keyId,
      ct: await toBase64(ct),
      fixed: r.payload.type === 'key',
    });
  }
  expect(rows.map((r) => r.old).length).toBeGreaterThanOrEqual(4); // key, settings, read, follow
  db(
    `with rows as (
       select x.*, row_number() over () as n
       from jsonb_to_recordset($2::text::jsonb) as x(id uuid, old uuid, key_id text, ct text, fixed boolean)),
     gone as (delete from records r using rows where r.space_id = $1 and r.id = rows.id),
     s as (update spaces set seq = seq + (select count(*) from rows) where id = $1 returning seq)
     insert into records (space_id, id, key_id, seq, ciphertext, fixed)
     select $1, rows.old, rows.key_id, s.seq - (select count(*) from rows) + rows.n,
       decode(rows.ct, 'base64'), rows.fixed
     from rows, s`,
    userId,
    JSON.stringify(rows),
  );
  return rows.length;
}

/** What a device of this build reads from the server alone: the settings and the read mark. */
async function readBack(req: APIRequestContext, baseURL: string, userId: string, mk: Uint8Array) {
  const e = await nodeDevice(req, baseURL, userId, mk);
  const settings = (await e.personalRecord(await settingsRecordId(e)))?.payload;
  const read = (await e.storage.bySpace(userId)).filter((r) => r.payload?.type === 'read');
  return {
    accent: settings?.type === 'settings' ? settings.fields.accent : undefined,
    reads: read.length,
  };
}

/** The recovery slot sealed as builds up to 0.643 did. */
async function oldRecoverySlot(mk: Uint8Array) {
  const key = await recoveryWrappingKey(await generateRecoveryKey(), OLD_LABELS.recoveryKey);
  return seal(key, mk, OLD_AAD.recovery);
}

const before = (page: Page) => tasks(page).filter({ hasText: 'Written before the labels moved' });

// @feature:account.login
test('a password account from before logs in: hash, login slot and records move, nothing lost', async ({
  browser,
  baseURL,
}) => {
  test.slow();
  const email = `e2e-labels-pw-${Date.now()}@example.test`;
  const password = 'a password from before';
  const ctx = await browser.newContext(ownAddress());
  const req = ctx.request;
  // As 0.643 made it: the server has the hash of the authKey from todo's labels, the login slot
  // is sealed with that wrapKey.
  const old = await deriveOldLoginKeys(email, password);
  const up = await apiSignUp(req, baseURL!, { email, password: old.authKey });
  expect(up.ok()).toBe(true);
  const { id } = (await (await req.get(`${baseURL}/api/me`)).json()) as { id: string };
  db(`update users set password_labels = null where id = $1`, id);
  const mk = await generateKey();
  const loginSlot = { login: true as const, ...(await seal(old.wrapKey, mk, OLD_AAD.login)) };
  const keys = await req.put(`${baseURL}/api/keys`, {
    data: { blob: keyBlob(loginSlot, await oldRecoverySlot(mk)), rev: 0 },
  });
  expect(keys.ok()).toBe(true);
  const moved = await writeAsBefore(req, baseURL!, id, mk);
  expect(oldIds(id)).toBe(moved);
  await req.post(`${baseURL}/api/auth/logout`);

  const logIn = async (page: Page) => {
    await page.goto('/');
    await haveAccount(page);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
  };
  const a = await (await browser.newContext(ownAddress())).newPage();
  await logIn(a);
  await expect(before(a)).toBeVisible({ timeout: 20_000 });
  const row = () =>
    db(
      `select u.password_labels as password, k.blob->'passphrase'->>'labels' as slot
        from users u join key_blobs k on k.user_id = u.id where u.id = $1`,
      id,
    )[0]!;
  await expect.poll(() => row(), { timeout: 15_000 }).toEqual({ password: 2, slot: '2' });
  await expect.poll(() => oldIds(id), { timeout: 15_000 }).toBe(0);
  expect(await readBack(a.request, baseURL!, id, mk)).toEqual({ accent: 'rose', reads: 1 });

  // The next login goes by the new labels alone.
  const b = await (await browser.newContext(ownAddress())).newPage();
  await logIn(b);
  await expect(before(b)).toBeVisible({ timeout: 20_000 });
});
