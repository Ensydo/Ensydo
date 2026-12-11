import { createHash } from 'node:crypto';
import { metrics } from '@opentelemetry/api';
import type { TrialPlatform, TrialEntry } from '@ensydo/core/protocol';
import { personAccount, planOf, trialOnly, type Billing } from './billing';
import type { BillingConfig, FilesConfig, TrialConfig } from './config';
import { dataKey, openEmail, withEmails } from './data-key';
import { exclusive, LOCKS, type Sql } from './db';
import { deleteStoredFiles } from './files';
import { emailTrial, type MailSender, type TrialMail } from './mail';

/**
 * The free trial of Ensydo Sync (T0GEFYhj, tkyAb8oM; docs/decisions/the-sync-trial.md):
 * a new account that starts syncing through the sync flow gets TRIAL_DAYS of free sync (a `trial`
 * grant), once per email address. Its mails (welcome, three days before the end, the last day,
 * the day before the server copy goes) and the deletion of the server copy TRIAL_KEEP_DAYS after
 * a trial that ended without a plan are the trial sweep's (startTrialSweep).
 */

const DAY_MS = 24 * 60 * 60_000;
/** The mail before the end goes this long before it (day 11 of 14) */
export const ENDING_MAIL_MS = 3 * DAY_MS;
/** The last reminder goes this long before the server copy is deleted */
export const DELETING_MAIL_MS = DAY_MS;

/**
 * Throwaway mail services (temporary inboxes anyone can read): no trial for them, they can still
 * pay. The best known, not a complete list: a trial is cheap (the cost model, tkyAb8oM), the list
 * only stops the laziest way round "one trial per address".
 */
const THROWAWAY = new Set([
  '10minutemail.com',
  '10minutemail.net',
  '20minutemail.com',
  'anonbox.net',
  'burnermail.io',
  'byom.de',
  'discard.email',
  'dispostable.com',
  'dropmail.me',
  'einrot.com',
  'emailondeck.com',
  'fakeinbox.com',
  'fakemail.net',
  'getairmail.com',
  'getnada.com',
  'guerrillamail.biz',
  'guerrillamail.com',
  'guerrillamail.de',
  'guerrillamail.info',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamailblock.com',
  'harakirimail.com',
  'inboxkitten.com',
  'jetable.org',
  'mail-temp.com',
  'mailcatch.com',
  'maildrop.cc',
  'mailinator.com',
  'mailinator.net',
  'mailnesia.com',
  'mailpoof.com',
  'mintemail.com',
  'mohmal.com',
  'moakt.com',
  'mytemp.email',
  'nada.email',
  'sharklasers.com',
  'spam4.me',
  'spambog.com',
  'spamgourmet.com',
  'temp-mail.io',
  'temp-mail.org',
  'tempail.com',
  'tempmail.com',
  'tempmail.net',
  'tempmailo.com',
  'tempr.email',
  'throwawaymail.com',
  'trashmail.com',
  'trashmail.de',
  'trashmail.net',
  'wegwerfmail.de',
  'wegwerfmail.net',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
]);

/**
 * The address as one person's: lower case, without a `+tag` (most providers deliver
 * `anna+2@` to `anna@`), and without Gmail's dots (which it ignores). So `Anna.B+1@gmail.com`
 * and `annab@gmail.com` share one trial.
 */
export function normalEmail(email: string): string {
  const at = email.trim().toLowerCase().lastIndexOf('@');
  const lower = email.trim().toLowerCase();
  if (at < 1) return lower;
  let local = lower.slice(0, at).split('+')[0]!;
  let domain = lower.slice(at + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return `${local}@${domain}`;
}

/**
 * What trial_emails keeps of an address: not the address itself, but its HMAC with the data key
 * (hex, with the key's ID first).
 */
export const trialEmailHash = (email: string) =>
  dataKey().lookup('trial', normalEmail(email)).toString('hex');

/**
 * What trial_emails kept before the data key: an unkeyed SHA-256 (hex), which anyone with a list
 * of addresses could match. keyLegacyTrialHashes turns those rows into keyed ones.
 */
export const legacyTrialEmailHash = (email: string) =>
  createHash('sha256')
    .update(`ensydo-trial:${normalEmail(email)}`)
    .digest('hex');

/**
 * A row from before the data key whose address isn't any account's now (a deleted account's):
 * the HMAC of its old hash, as the address itself isn't known.
 */
const keyedLegacyHash = (legacy: string) =>
  dataKey().lookup('trial-sha256', legacy).toString('hex');

/** Both forms an address's trial row can have. */
const trialHashes = (email: string) => [
  trialEmailHash(email),
  keyedLegacyHash(legacyTrialEmailHash(email)),
];

/**
 * Turns trial_emails rows from before the data key (unkeyed, 64 hex digits; keyed ones have the
 * key's ID first) into keyed ones, at start (prepareDataKey), so a dump holds no hash anyone could
 * work out from an address (NWWMJxDP). An address that is an account's now gets the row this
 * release writes for it, which the release before 052 recognises too; the others (deleted
 * accounts) get keyedLegacyHash, which that release doesn't: after a rollback such an address
 * could have a second trial, the price of not keeping a hash anyone can check. Returns how many.
 */
export async function keyLegacyTrialHashes(sql: Sql): Promise<number> {
  const legacy = await sql<{ email_hash: string }[]>`
    select email_hash from trial_emails where length(email_hash) = 64`;
  if (!legacy.length) return 0;
  const left = new Set(legacy.map((r) => r.email_hash));
  const known = new Map<string, string>();
  const users = await sql<{ email_enc: Buffer }[]>`
    select email_enc from users where email_enc is not null`;
  for (const { email_enc } of users) {
    const email = openEmail(email_enc)!;
    const old = legacyTrialEmailHash(email);
    if (left.has(old)) known.set(old, trialEmailHash(email));
  }
  let keyed = 0;
  for (const old of left) {
    const hash = known.get(old) ?? keyedLegacyHash(old);
    // The address has a keyed row already: the old one goes. An instance of the release before
    // inserting it just now fails the update: the next start tries again.
    try {
      await sql`
        update trial_emails set email_hash = ${hash}
        where email_hash = ${old}
          and not exists (select 1 from trial_emails where email_hash = ${hash})`;
      await sql`delete from trial_emails where email_hash = ${old}`;
      keyed++;
    } catch (err) {
      console.error(`data key: a trial row stays unkeyed: ${(err as Error).message}`);
    }
  }
  return keyed;
}

/** A throwaway mail service's address (subdomains too). */
export function isThrowaway(email: string): boolean {
  const domain = email.trim().toLowerCase().split('@').at(-1) ?? '';
  const parts = domain.split('.');
  for (let i = 0; i < parts.length - 1; i++)
    if (THROWAWAY.has(parts.slice(i).join('.'))) return true;
  return false;
}

/**
 * Why no trial:
 * - `off`: this server gives none (TRIAL_DAYS 0)
 * - `has_plan`: the account has or had a plan, free sync or a trial
 * - `used`: a trial was started with this address before (another account, or a deleted one)
 * - `unverified`: the address isn't confirmed (or there's none)
 * - `throwaway`: a throwaway mail service
 * - `cap`: the server's new trials for today are used up (TRIAL_DAILY_CAP)
 * - `no_account`: an agent, or no such user
 */
export type NoTrial =
  'off' | 'has_plan' | 'used' | 'unverified' | 'throwaway' | 'cap' | 'no_account';

/** Had anything that synced, or a trial: no (second) trial then. */
const hadPlan = (b: Billing) => b.subscriptions.length > 0 || b.grants.length > 0;

const meter = () => metrics.getMeter('ensydo-billing');
/** Funnel counts (Z2BjxUrE): aggregates only, by platform and entry point, never who. */
function count(name: string, attributes: Record<string, string> = {}) {
  meter().createCounter(`ensydo.trial.${name}`).add(1, attributes);
}

export interface Started {
  until: Date;
  grantId: string;
}

/**
 * Starts a person's trial: a `trial` grant until TRIAL_DAYS from now, and the address's hash so it
 * gets no second one. Everything checked under one lock, so the daily cap and the address hold
 * against two starts at once.
 */
/**
 * Whether the account could start its free trial now (GET /api/me's `trialOpen`, so the app offers
 * it only then): the checks startTrial makes, read-only. The daily cap isn't asked: a start it
 * refuses falls back to the plan.
 */
export async function trialOpen(sql: Sql, trial: TrialConfig, userId: string): Promise<boolean> {
  if (trial.days <= 0) return false;
  const user = await trialUser(sql, userId);
  if (!user || user.owner_id || !user.email || !user.email_verified) return false;
  if (isThrowaway(user.email)) return false;
  if (hadPlan(await planOf(sql, userId))) return false;
  const used = await sql`
    select 1 from trial_emails where email_hash in ${sql(trialHashes(user.email))}`;
  return !used.length;
}

async function trialUser(sql: Sql, userId: string) {
  const [row] = await sql<
    { email_enc: Buffer | null; email_verified: boolean; owner_id: string | null }[]
  >`select email_enc, email_verified, owner_id from users where id = ${userId}`;
  return row && { ...row, email: openEmail(row.email_enc) };
}

export async function startTrial(
  sql: Sql,
  trial: TrialConfig,
  userId: string,
  from: { platform?: TrialPlatform; entry?: TrialEntry } = {},
  now = new Date(),
): Promise<Started | NoTrial> {
  if (trial.days <= 0) return 'off';
  const user = await trialUser(sql, userId);
  if (!user || user.owner_id) return 'no_account';
  if (!user.email || !user.email_verified) return 'unverified';
  if (isThrowaway(user.email)) return 'throwaway';
  const account = await personAccount(sql, userId);
  if (!account) return 'no_account';
  const result = await sql.begin(async (tx_) => {
    const tx = tx_ as unknown as Sql;
    await tx`select pg_advisory_xact_lock(${LOCKS.trialStart})`;
    if (hadPlan(await planOf(tx, userId))) return 'has_plan' as const;
    const hash = trialEmailHash(user.email!);
    const hashes = trialHashes(user.email!);
    if ((await tx`select 1 from trial_emails where email_hash in ${tx(hashes)}`).length)
      return 'used' as const;
    if (trial.dailyCap > 0) {
      const [today] = await tx<{ n: number }[]>`
        select count(*)::int as n from trial_emails
        where started_at > ${now}::timestamptz - interval '1 day'`;
      if (today!.n >= trial.dailyCap) return 'cap' as const;
    }
    const fresh = await tx`
      insert into trial_emails (email_hash, started_at) values (${hash}, ${now})
      on conflict do nothing returning email_hash`;
    if (!fresh.length) return 'used' as const;
    const until = new Date(now.getTime() + trial.days * DAY_MS);
    const [grant] = await tx<{ id: string }[]>`
      insert into grants (account_id, kind, until, created_at)
      values (${account}, 'trial', ${until}, ${now}) returning id`;
    return { until, grantId: grant!.id };
  });
  if (typeof result === 'string') count('refused', { reason: result });
  else count('started', { platform: from.platform ?? 'unknown', entry: from.entry ?? 'unknown' });
  return result;
}

/** When the server copy of a trial that ended without a plan is deleted. */
export const copyDeletedAt = (until: Date, trial: TrialConfig) =>
  new Date(until.getTime() + trial.keepDays * DAY_MS);

/**
 * Deletes the server copy of a person's lists (a trial that ended without a plan): the records
 * and attachments of the lists they own that nobody else is in (their own agents don't count).
 * The lists themselves stay, empty, with `reset_seq`: their devices start over and push what they
 * have again once there's a plan (sync.ts pull). Personal and profile spaces stay (keys,
 * settings, the name others see). Lists shared with others stay with their members. Returns the
 * lists emptied.
 */
export async function deleteServerCopy(
  sql: Sql,
  files: FilesConfig | undefined,
  userId: string,
): Promise<number> {
  const spaces = await sql<{ id: string }[]>`
    select s.id from spaces s
    join space_members m on m.space_id = s.id and m.role = 'owner' and m.user_id = ${userId}
    where s.kind = 'list' and not exists (
      select 1 from space_members o join users u on u.id = o.user_id
      where o.space_id = s.id and coalesce(u.owner_id, u.id) <> ${userId})`;
  let emptied = 0;
  for (const { id } of spaces) {
    const gone = await sql.begin(async (tx_) => {
      const tx = tx_ as unknown as Sql;
      // A plan that arrived meanwhile wins: checked under the billing account's lock, which
      // payments (applySubscription) and free sync (setFreePlan) take too.
      await tx`select id from billing_accounts where person_id = ${userId} for update`;
      if (!trialOnly(await planOf(tx, userId))) return null;
      // The space's row next, as pushes lock it: no push lands between the mark and the delete.
      // The mark is one past every seq handed out, so every cursor from before is below it, and
      // the next push's seqs are above it. Emptied before (a round that failed partway) and
      // nothing pushed since: no new mark, or its devices would start over twice.
      const [row] = await tx<{ seq: string; reset_seq: string | null }[]>`
        select seq, reset_seq from spaces where id = ${id} for update`;
      if (row?.reset_seq == null || Number(row.seq) > Number(row.reset_seq))
        await tx`update spaces set seq = seq + 1, reset_seq = seq + 1 where id = ${id}`;
      // Tombstones stay: a device that missed a purge mustn't bring the record back.
      await tx`delete from records where space_id = ${id} and ciphertext is not null`;
      return tx<{ id: string }[]>`delete from files where space_id = ${id} returning id`;
    });
    if (!gone) break;
    if (files && gone.length)
      await deleteStoredFiles(
        files,
        id,
        gone.map((f) => f.id),
      );
    emptied++;
  }
  return emptied;
}

interface TrialRow {
  grant_id: string;
  user_id: string;
  until: Date;
  email: string | null;
  email_verified: boolean;
  locale: string;
  steps: string[];
}

/**
 * One round of the trial sweep: the mails that are due and the server copies to delete. A step is
 * marked before it's done, so it happens at most once (a mail lost to a failing SMTP server isn't
 * sent again; a deletion that fails is tried again next round, as it only marks `deleted` after).
 * No mail after a plan was chosen (paid, also during the trial, or free sync given).
 */
export async function sweepTrials(
  sql: Sql,
  billing: BillingConfig,
  opts: { mail?: MailSender; appUrl: URL; files?: FilesConfig },
  now = new Date(),
): Promise<{ mails: number; deleted: number }> {
  const { trial } = billing;
  const keep = trial.keepDays * DAY_MS;
  const sealed = await sql<(Omit<TrialRow, 'email'> & { email: Buffer | null })[]>`
    select g.id as grant_id, u.id as user_id, g.until, u.email_enc as email, u.email_verified,
      u.locale,
      coalesce((select array_agg(step) from trial_steps t where t.grant_id = g.id), '{}') as steps
    from grants g
    join billing_accounts a on a.id = g.account_id
    join users u on u.id = a.person_id
    where g.kind = 'trial' and g.until is not null
      and g.until < ${now}::timestamptz + ${ENDING_MAIL_MS} * interval '1 millisecond'
      and not exists (
        select 1 from trial_steps t where t.grant_id = g.id and t.step in ('deleted', 'chosen'))`;
  const rows: TrialRow[] = withEmails(sealed);
  let mails = 0;
  let deleted = 0;
  const t = now.getTime();
  for (const r of rows) {
    // One person's failure (a store error) doesn't hold up everyone after them.
    try {
      const done = await sweepOne(r);
      mails += done.mails;
      deleted += done.deleted;
    } catch (err) {
      console.error('trial sweep: one trial failed', err);
    }
  }
  return { mails, deleted };

  async function sweepOne(r: TrialRow): Promise<{ mails: number; deleted: number }> {
    let mails = 0;
    let deleted = 0;
    const mark = async (step: string) =>
      (
        await sql`
          insert into trial_steps (grant_id, step, done_at) values (${r.grant_id}, ${step}, ${now})
          on conflict do nothing returning step`
      ).length > 0;
    // A plan chosen (paid, or free sync given): no more mails, no deletion, for good: a plan that
    // ends later pauses sync as any plan does, the server copy stays.
    if (!trialOnly(await planOf(sql, r.user_id), t)) {
      await mark('chosen');
      return { mails, deleted };
    }
    const end = r.until.getTime();
    const deletes = end + keep;
    const send = async (kind: TrialMail) => {
      if (!(await mark(kind))) return;
      if (kind === 'ended') count('lapsed');
      if (!opts.mail || !r.email || !r.email_verified) return;
      await emailTrial(opts.mail, opts.appUrl, r.email, r.locale, kind, {
        until: r.until,
        deletes: new Date(deletes),
        prices: billing.prices,
      })
        .then(() => mails++)
        .catch((err: unknown) => console.error(`trial mail (${kind}) failed`, err));
    };
    if (t >= deletes) {
      if (!r.steps.includes('ended')) await mark('ended').then((m) => m && count('lapsed'));
      await deleteServerCopy(sql, opts.files, r.user_id);
      // A plan that came while it ran stopped it (deleteServerCopy): nothing more to do then.
      if (!trialOnly(await planOf(sql, r.user_id), Date.now())) {
        await mark('chosen');
        return { mails, deleted };
      }
      await mark('deleted');
      count('copy_deleted');
      deleted++;
    } else if (t >= deletes - DELETING_MAIL_MS && keep > DELETING_MAIL_MS) {
      if (!r.steps.includes('deleting')) await send('deleting');
    } else if (t >= end) {
      if (!r.steps.includes('ended')) await send('ended');
    } else if (t >= end - ENDING_MAIL_MS) {
      if (!r.steps.includes('ending')) await send('ending');
    }
    return { mails, deleted };
  }
}

/** The trial's welcome mail, once (the trial route). */
export async function welcomeMail(
  sql: Sql,
  billing: BillingConfig,
  mail: MailSender | undefined,
  appUrl: URL,
  userId: string,
  started: Started,
): Promise<void> {
  const fresh = await sql`
    insert into trial_steps (grant_id, step) values (${started.grantId}, 'welcome')
    on conflict do nothing returning step`;
  if (!fresh.length || !mail) return;
  const [user] = await sql<{ email_enc: Buffer | null; locale: string }[]>`
    select email_enc, locale from users where id = ${userId}`;
  const email = openEmail(user?.email_enc);
  if (!user || !email) return;
  await emailTrial(mail, appUrl, email, user.locale, 'welcome', {
    until: started.until,
    deletes: copyDeletedAt(started.until, billing.trial),
    prices: billing.prices,
  });
}

/** Runs the sweep every hour (one process at a time). Returns a stop function. */
export function startTrialSweep(
  sql: Sql,
  billing: BillingConfig,
  opts: { mail?: MailSender; appUrl: URL; files?: FilesConfig },
): () => void {
  const run = () =>
    void exclusive(sql, LOCKS.trialSweep, () => sweepTrials(sql, billing, opts))
      .then((r) => r?.deleted && console.log(`deleted the server copy of ${r.deleted} trial(s)`))
      .catch((err: unknown) => console.error('trial sweep failed', err));
  const timer = setInterval(run, 60 * 60_000);
  run();
  return () => clearInterval(timer);
}
