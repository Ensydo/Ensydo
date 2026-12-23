import { execFileSync } from 'node:child_process';
import { expect, type Page } from '@playwright/test';
import { accountApi, sharingApi } from '@ensydo/client';
import {
  createItem,
  createList,
  inviteToList,
  joinList,
  registerIdentity,
  toBase64,
  trustContact,
  type SyncEngine,
  type UserInfo,
} from '@ensydo/kernel';
import { sodium } from '@ensydo/kernel/sodium';
import {
  addTask,
  emailOf,
  memberAction,
  setUp,
  syncNow,
  tasks,
  test,
  workerMasterKey,
} from './helpers';
import { nodeClient, nodeDevice } from './seed';

/**
 * The identity reset (M51bVT2d): identity keys are derived with `ensyiden` now, the server forgot
 * every public key (migration 037) and the shares sealed to them, and each app registers its new
 * key. Shared lists made with the old keys keep working without anyone sharing them again: the
 * member still reads the list, and gets the next key version once the owner removes someone.
 */

const instance = Number(process.env.TEST_INSTANCE ?? 0);

/** The rows of a query on the e2e server's database (`$1`… from `params`). */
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
      '@ensydo/web',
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

/** The identity key pair apps derived before the reset (label `todoiden`), for the setup only. */
async function oldIdentity(masterKey: Uint8Array) {
  const s = await sodium();
  const seed = s.crypto_kdf_derive_from_key(s.crypto_box_SEEDBYTES, 3, 'todoiden', masterKey);
  const kp = s.crypto_box_seed_keypair(seed);
  return { publicKey: await toBase64(kp.publicKey), secretKey: kp.privateKey };
}

test('after the identity reset a shared list keeps working, and its next key reaches the member', async ({
  browser,
  baseURL,
}) => {
  test.slow(); // three users, a device each in Node, several syncs
  const stamp = Date.now();
  const names = [`e2e-idr-ann-${stamp}`, `e2e-idr-bob-${stamp}`, `e2e-idr-cy-${stamp}`];
  const pages: Page[] = [];
  for (const name of names) {
    const page = await (await browser.newContext()).newPage();
    await setUp(page, name);
    pages.push(page);
  }
  const [ann, bob] = pages as [Page, Page, Page];
  const ids: string[] = [];
  for (const page of pages)
    ids.push(((await (await page.request.get('/api/me')).json()) as { id: string }).id);
  // Their apps are closed while the world from before the reset is made.
  for (const page of pages) await page.goto('about:blank');
  const users = `(${ids.map((_, i) => `$${i + 1}`).join(', ')})`;

  // Before the reset: everyone's key is the old one, and their apps noted keys with no generation.
  db(`delete from user_keys where user_id in ${users}`, ...ids);
  const masterKey = await workerMasterKey();
  const old = await oldIdentity(masterKey);
  const engines: SyncEngine[] = [];
  for (const [i, page] of pages.entries()) {
    const e = await nodeDevice(page.request, baseURL!, ids[i]!, masterKey, (e) => {
      // The kernel's engine's test hooks (ensydo-wasm `bind/sync.rs`): the key and the generation
      // (1, none named) of an app from before the reset.
      const given = e as unknown as {
        giveIdentity(keys: { publicKey: string; secretKey: Uint8Array }): void;
        giveIdentityEpoch(epoch: number): void;
      };
      given.giveIdentity(old);
      given.giveIdentityEpoch(1);
    });
    await registerIdentity(accountApi(nodeClient(page.request, baseURL!)), e);
    engines.push(e);
  }
  const annE = engines[0]!;
  const list = await createList(annE, { name: 'Trip', order: 'a0' });
  await createItem(annE, list, { title: 'Book the ferry', order: 'a0' });
  await annE.sync();
  const annApi = sharingApi(nodeClient(ann.request, baseURL!));
  for (const i of [1, 2]) {
    const user: UserInfo = {
      id: ids[i]!,
      email: emailOf(names[i]!),
      publicKey: old.publicKey,
      // The post-quantum key (oy3ABmLw) came after the reset; the test's users share one master key.
      kemPublicKey: (await engines[i]!.kemIdentity()).kemPublicKey,
    };
    await trustContact(annE, user, false);
    const trip = { id: list, name: 'Trip' };
    await inviteToList({ engine: annE, api: annApi, me: ids[0]! }, [], trip, user);
    const theirs = accountApi(nodeClient(pages[i]!.request, baseURL!));
    const share = (await theirs.getShares()).find((s) => s.kind === 'invite' && s.spaceId === list);
    await joinList(theirs, engines[i]!, share!, false);
    await engines[i]!.sync();
  }

  // The reset (migration 037): no public keys, nothing sealed to them but invitations.
  db(`delete from user_keys where user_id in ${users}`, ...ids);
  db(
    `delete from space_shares where kind in ('key', 'profile')
      and (from_user in ${users} or to_user in ${users})`,
    ...ids,
  );

  // Bob's and Ann's apps start again, with the new keys; Cy's doesn't (she has no key yet).
  const trip = (page: Page) => page.getByTestId('list').filter({ hasText: 'Trip' });
  for (const page of [bob, ann]) {
    await page.goto('/');
    await trip(page).click();
    await expect(tasks(page).filter({ hasText: 'Book the ferry' })).toBeVisible();
  }
  await syncNow(bob);
  await syncNow(ann);

  // Nobody's key shows as changed, and Ann removes Cy: a new key version, for Bob's new key.
  await ann.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await ann.getByRole('menuitem', { name: 'Share…' }).click();
  await expect(ann.getByTestId('member')).toHaveCount(3);
  await expect(ann.getByLabel('Their key changed since you last shared with them.')).toHaveCount(0);
  await memberAction(ann, names[2]!, `Remove ${emailOf(names[2]!)}`);
  await ann.getByTestId('remove-member-confirm').click();
  await expect(ann.getByTestId('member')).toHaveCount(2);
  await ann.keyboard.press('Escape');
  await addTask(ann, 'Pack the tent');
  await syncNow(ann);
  await syncNow(bob); // receives the new key
  await syncNow(bob);
  await expect(tasks(bob).filter({ hasText: 'Pack the tent' })).toBeVisible();
  // It went out under the new version, which Bob read: the key reached his new key.
  const keyIds = db('select distinct key_id from records where space_id = $1', list);
  expect(keyIds.map((r) => r.key_id)).toContain(`${list}:2`);
});
