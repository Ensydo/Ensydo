/**
 * Admin commands, run next to the server (same DATABASE_URL):
 *
 *   node dist/cli.js set-password <email>    password from stdin
 *   node dist/cli.js invite <email> [--free] prints an invitation link (and doesn't email it);
 *                                            --free: the account comes with free sync
 *   node dist/cli.js set-plan <email> free [<until YYYY-MM-DD>] | none
 *                                            free sync for good or until a date, or none
 *   node dist/cli.js set-plan --all free     every person's account now: before turning billing on
 *   node dist/cli.js set-role <email> admin|user
 *   node dist/cli.js block <email>           ends their sessions, refuses logins; unblock undoes it
 *   node dist/cli.js delete-user <email>     deletes the account (shared lists go to a member)
 *   node dist/cli.js formats                 records per record format and space owner
 *   node dist/cli.js legacy-ids              records still under unkeyed derived IDs
 *   node dist/cli.js old-labels              accounts still holding data under todo's crypto labels
 *   node dist/cli.js new-epoch               after restoring a dump that kept sync_epoch
 *   node dist/cli.js migrate                 migrate, as a deploy step (after a dump)
 *
 * They migrate only a fresh database; with migrations pending they ask to start the server first
 * (or to run `migrate`). `migrate` is for MIGRATE_ON_START=false, where several server instances
 * leave migrations to the deploy, which dumps the database first.
 *
 * set-password resets a forgotten password or creates the account (the admin vouches for the
 * email) and ends the user's sessions, API keys and agents' sessions (like a reset by email,
 * which also removes passkeys: here they stay);
 * the user unlocks once with their recovery key, which moves the data to the new password.
 * invite, set-role and block do what the app's Admin menu does, without an admin signed in (the
 * first admin, an instance without SMTP). delete-user does what Admin › People does:
 * the account, its agents and what only they had go; shared lists they own pass to the member
 * who's been in them longest. formats shows whether records in an old format are left before a release drops one (docs/decisions.md).
 * legacy-ids counts the records devices haven't moved to keyed IDs yet, per space kind
 * (docs/architecture/records.md, "Derived IDs").
 * set-plan gives family and friends free sync on a server with billing (BILLING; without it
 * everything syncs anyway); `none` takes a free plan away, a paid one stays the provider's.
 * new-epoch starts a new sync epoch: every device pulls everything again and pushes what the
 * restored database lacks (docs/architecture.md, "Sync epoch"; dumps without `sync_epoch`'s data don't need it).
 */
import { deriveLoginKeys, LOGIN_KDF } from '@ensydo/core';
import { deleteAccount } from './accounts';
import { ConfigError, databaseCaOf, dataKeyOf, loadFilesConfig } from './config';
import { emailLookup } from './data-key';
import { DataKeyMismatch, prepareDataKey } from './data-key-backfill';
import {
  createPasswordUser,
  findPasswordUser,
  markEmailVerified,
  revokeWaysIn,
  setPassword,
} from './auth';
import { connect, migrate, MigrationError, pendingMigrations, type Sql } from './db';
import { appEnv, type Env } from './env';
import { removeFreePlan, setFreePlan } from './billing';
import { createInvitation, joinLink, updateAccount } from './invitations';
import { hashPassword, MIN_PASSWORD_LENGTH } from './passwords';
import { oldLabels, oldLabelsDone } from './old-labels';
import { legacyIds, recordFormats, renewSyncEpoch } from './sync';

/** What a command reads and writes: the process's in cli.ts, the test's own in the tests. */
export interface CliIo {
  env: Env;
  /** One line to stdout. */
  out(line: string): void;
  /** One line to stderr. */
  err(line: string): void;
  /** The password for set-password (stdin, without its trailing newline). */
  password(): Promise<string>;
}

/** A command's refusal: its message goes to stderr and the process exits with 1. */
class CliError extends Error {}

function fail(message: string): never {
  throw new CliError(message);
}

/**
 * Migrates only a fresh database: an existing one with pending migrations waits for the server,
 * which a deployment starts only after a dump.
 */
async function ready(sql: Sql): Promise<void> {
  const pending = await pendingMigrations(sql);
  if (pending.length)
    fail(
      `The database needs migrations (${pending.join(', ')}): back it up, then start the server or run \`cli.js migrate\`.`,
    );
  await migrate(sql);
}

const WITH_EMAIL = ['set-password', 'invite', 'block', 'unblock', 'delete-user'];
const USAGE = [
  'usage: cli.js set-password <email>  (password on stdin)',
  '       cli.js invite <email> [--free]',
  '       cli.js set-plan <email> free [<until YYYY-MM-DD>] | none',
  '       cli.js set-plan --all free',
  '       cli.js set-role <email> admin|user',
  '       cli.js block <email> | unblock <email>',
  '       cli.js delete-user <email>',
  '       cli.js formats',
  '       cli.js legacy-ids',
  '       cli.js old-labels',
  '       cli.js new-epoch',
  '       cli.js migrate',
].join('\n');

/** Runs one admin command (`args` without node and the script); resolves to the exit code. */
export async function runCli(args: string[], io: CliIo): Promise<number> {
  try {
    await dispatch(args, io);
    return 0;
  } catch (err) {
    if (!(err instanceof CliError)) throw err;
    io.err(err.message);
    return 1;
  }
}

async function dispatch(args: string[], io: CliIo): Promise<void> {
  const [command, rawEmail, role, until] = args;
  const untilOk = !until || /^\d{4}-\d{2}-\d{2}$/.test(until);
  if (!(
    command === 'formats' ||
    command === 'legacy-ids' ||
    command === 'old-labels' ||
    command === 'new-epoch' ||
    command === 'migrate' ||
    (WITH_EMAIL.includes(command ?? '') && rawEmail) ||
    (command === 'set-role' && rawEmail && (role === 'admin' || role === 'user')) ||
    (command === 'set-plan' && rawEmail && (role === 'none' || role === 'free') && untilOk) ||
    (command === 'invite' && rawEmail && (!role || role === '--free'))
  ))
    fail(USAGE);
  const databaseUrl = io.env.DATABASE_URL;
  if (!databaseUrl) fail('DATABASE_URL is not set');
  const email = (rawEmail ?? '').trim().toLowerCase();
  let password = '';
  if (command === 'set-password') {
    password = await io.password();
    if (password.length < MIN_PASSWORD_LENGTH)
      fail(`The password needs at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  const appUrl = appEnv(io.env).env.APP_URL;
  if (command === 'invite' && !appUrl) fail('APP_URL is not set (the link needs it)');
  // The same key as the server's (DATA_KEY): every command but `migrate` reads or writes addresses.
  let key;
  if (command !== 'migrate') {
    try {
      key = dataKeyOf(appEnv(io.env).env);
    } catch (err) {
      if (err instanceof ConfigError) fail(err.message);
      throw err;
    }
  }

  let ca;
  try {
    ca = databaseCaOf(appEnv(io.env).env);
  } catch (err) {
    if (err instanceof ConfigError) fail(err.message);
    throw err;
  }
  const sql = connect(databaseUrl, ca);
  try {
    if (command === 'migrate') {
      try {
        const applied = await migrate(sql);
        io.out(
          applied.length ? `applied migrations: ${applied.join(', ')}` : 'No migrations to apply.',
        );
      } catch (err) {
        if (err instanceof MigrationError) fail(err.message);
        throw err;
      }
      return;
    }
    await ready(sql);
    try {
      await prepareDataKey(sql, key!);
    } catch (err) {
      if (err instanceof DataKeyMismatch) fail(err.message);
      throw err;
    }
    switch (command) {
      case 'formats':
        return await formats(sql, io);
      case 'legacy-ids':
        return await legacy(sql, io);
      case 'old-labels':
        return await labels(sql, io);
      case 'new-epoch':
        io.out(`New sync epoch ${await renewSyncEpoch(sql)}: devices pull everything again.`);
        return;
      case 'invite': {
        const freePlan = role === '--free';
        const { token } = await createInvitation(sql, { email, by: null, name: null, freePlan });
        io.out(
          `Invitation for ${email}${freePlan ? ' with free sync' : ''}, works once for 14 days:\n${joinLink(new URL(appUrl!), token)}`,
        );
        return;
      }
      case 'delete-user':
        return await deleteUser(sql, io, email);
      case 'set-plan':
        return await setPlan(sql, io, { all: rawEmail === '--all', email, role: role!, until });
      case 'set-role':
      case 'block':
      case 'unblock':
        return await changeAccount(sql, io, command, email, role);
      case 'set-password':
        return await setPasswordCommand(sql, io, email, password);
      default:
        throw new Error(`cli.js: no handler for ${command}`);
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function formats(sql: Sql, io: CliIo): Promise<void> {
  const rows = await recordFormats(sql);
  for (const row of rows)
    io.out(`${row.email ?? '(no owner)'}\tformat ${row.format}\t${row.records} records`);
  if (!rows.length) io.out('No records.');
}

async function legacy(sql: Sql, io: CliIo): Promise<void> {
  const rows = await legacyIds(sql);
  for (const row of rows)
    io.out(
      `${row.kind}\t${row.live} records\t${row.tombstones} tombstones\tin ${row.spaces} spaces`,
    );
  if (!rows.length) io.out('No records under unkeyed IDs.');
  else if (rows.some((r) => r.kind === 'list'))
    io.out('(In lists, moved copies and completed occurrences have unkeyed IDs on purpose.)');
}

async function labels(sql: Sql, io: CliIo): Promise<void> {
  const rows = await oldLabels(sql);
  let pending = 0;
  for (const row of rows) {
    const items = [
      row.passphraseOld &&
        `passphrase slot ${row.passphraseLogin ? '(login)' : '(type the passphrase once)'}`,
      row.recoveryOld && 'recovery slot',
      row.passwordOld && 'password hash',
      row.passkeysOld > 0 && `${row.passkeysOld} passkeys`,
      row.personalOld > 0 && `${row.personalOld} personal records`,
      row.listsOld > 0 && `${row.listsOld} list records`,
      row.remindersOld && 'reminders',
      row.sessionsOld > 0 &&
        `${row.sessionsOld} sessions (last seen ${row.sessionsLastSeen?.toISOString().slice(0, 10)})`,
    ].filter(Boolean);
    const done = oldLabelsDone(row);
    if (!done) pending++;
    io.out(
      `${row.email ?? row.id}\t${row.kind}\t${done && !items.length ? 'done' : items.join(', ')}`,
    );
  }
  io.out(`${pending} of ${rows.length} accounts still on todo's labels.`);
}

async function deleteUser(sql: Sql, io: CliIo, email: string): Promise<void> {
  const rows = await sql<{ id: string }[]>`
    select id from users where email_hmac = ${emailLookup(email)} and owner_id is null order by created_at`;
  if (!rows.length) fail(`No account with the email ${email}.`);
  if (rows.length > 1)
    fail(`${rows.length} accounts have the email ${email}: delete them in Admin › People.`);
  const deleted = await deleteAccount(sql, loadFilesConfig(io.env), rows[0]!.id);
  if (deleted === 'last_admin') fail(`${email} is the only admin: make someone else admin first.`);
  if (typeof deleted === 'string') fail(`No account with the email ${email}.`);
  const handed = Object.keys(deleted.handedOver).length;
  io.out(
    `Deleted the account ${email}.` +
      (handed ? ` ${handed} shared list(s) went to another member.` : ''),
  );
}

async function setPlan(
  sql: Sql,
  io: CliIo,
  { all, email, role, until }: { all: boolean; email: string; role: string; until?: string },
): Promise<void> {
  if (all && role !== 'free') fail('set-plan --all only gives free plans.');
  const rows = all
    ? await sql<{ id: string }[]>`
        select id from users u where owner_id is null and not exists (
          select 1 from billing_accounts a
          where a.person_id = u.id and (exists (select 1 from grants g
            where g.account_id = a.id and g.kind = 'free')
            or exists (select 1 from subscriptions s where s.account_id = a.id)))`
    : await sql<{ id: string }[]>`
        select id from users where email_hmac = ${emailLookup(email)} and owner_id is null`;
  if (!rows.length)
    fail(all ? 'Every account has a plan already.' : `No account with the email ${email}.`);
  const end = until ? new Date(`${until}T23:59:59Z`) : null;
  for (const row of rows) {
    if (role === 'none') await removeFreePlan(sql, row.id);
    else await setFreePlan(sql, row.id, null, end);
  }
  const who = all ? `${rows.length} account(s)` : email;
  io.out(
    role === 'none'
      ? `${who} has no free plan now.`
      : `${who} ${all ? 'have' : 'has'} free sync ${until ? `until ${until}` : 'for good'}.`,
  );
}

async function changeAccount(
  sql: Sql,
  io: CliIo,
  command: 'set-role' | 'block' | 'unblock',
  email: string,
  role?: string,
): Promise<void> {
  // People only (agents have no email).
  const rows = await sql<{ id: string }[]>`
    select id from users where email_hmac = ${emailLookup(email)} and owner_id is null`;
  if (!rows.length) fail(`No account with the email ${email}.`);
  const change =
    command === 'set-role' ? { admin: role === 'admin' } : { blocked: command === 'block' };
  for (const row of rows) {
    const error = await updateAccount(sql, '', row.id, change);
    if (error === 'last_admin') fail(`${email} is the only admin: make someone else admin first.`);
    if (error === 'blocked') fail(`${email} is blocked: unblock them first.`);
    if (error) fail(`Not changed: ${error}`);
  }
  const done = {
    'set-role': `${email} is ${role === 'admin' ? 'an admin' : 'no admin'} now.`,
    block: `${email} is blocked: signed out everywhere, logins refused.`,
    unblock: `${email} can sign in again.`,
  };
  io.out(done[command]);
}

async function setPasswordCommand(
  sql: Sql,
  io: CliIo,
  email: string,
  password: string,
): Promise<void> {
  // The server only ever sees the key derived from the password, like from the app: with 64 MiB
  // (LOGIN_KDF), which every app derives with, and the first login from a new one moves it to
  // DEFAULT_KDF (VlX9EYBc).
  const hash = await hashPassword((await deriveLoginKeys(email, password, LOGIN_KDF)).authKey);
  const user = await findPasswordUser(sql, email);
  if (user) {
    await setPassword(sql, user.id, hash, null);
    // Passkeys stay: the admin vouches for the person, and with the data not opened here a
    // passkey may be their only way to it besides the recovery key.
    const { apiKeys, agents } = await revokeWaysIn(sql, user.id, false);
    await markEmailVerified(sql, user.id);
    const went = [
      ...(apiKeys ? [`${apiKeys} API key(s) revoked`] : []),
      ...(agents ? [`${agents} agent(s) signed out`] : []),
    ];
    io.out(
      `Password set for ${email}; their sessions were ended${went.length ? `, ${went.join(', ')}` : ''}. They unlock their data once with their recovery key.`,
    );
  } else {
    await createPasswordUser(sql, email, hash, null, true);
    io.out(`Created the account ${email}.`);
  }
}
