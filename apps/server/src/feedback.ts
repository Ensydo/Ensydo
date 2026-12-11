import type {
  FeedbackAdminThread,
  FeedbackDevice,
  FeedbackInboxItem,
  FeedbackInboxStatus,
  FeedbackThreadInfo,
} from '@ensydo/core/protocol';
import { createHash, randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import type { User } from './auth';
import {
  openEmail,
  openFeedback,
  openFeedbackText,
  sealEmailOrNull,
  sealFeedback,
  sealFeedbackText,
} from './data-key';
import type { Sql } from './db';

/**
 * In-app feedback (migration 043, routes/feedback.ts): threads people start from the app's Send
 * feedback, and the team's replies. Anyone may send, signed in or not: the sender's device keeps
 * a random reply key, the server its SHA-256, and only that key reads the thread's replies. Only
 * admins and the agents they allow read the inbox; agents only draft, an admin sends.
 *
 * What people write (text, error, screenshot, device info) and the reply drafts are stored sealed
 * with the data key (054, 36Kzcpu8: `*_enc`); this code never names the plain columns of 043, which
 * only rows from before hold until a later release drops them (data-key-backfill.ts seals those).
 */

/** A thread goes this long after its last message (the sheet's privacy line says 180 days). */
export const FEEDBACK_KEEP_DAYS = 180;
/** The inbox's preview of the sender's latest message */
const PREVIEW_CHARS = 200;

export const feedbackKeyHash = (key: string) => createHash('sha256').update(key).digest();

export interface FeedbackMessageIn {
  text: string;
  error?: string;
  screenshot?: { type: string; data: Buffer };
}

/** Who may see Admin › Feedback: an admin, or an agent of one that was allowed. */
export type FeedbackAccess = 'admin' | 'drafts' | null;

export async function feedbackAccess(
  sql: Sql,
  user: User,
  apiKeyId: string | null,
): Promise<FeedbackAccess> {
  // A key signs in as its person, but never gets feedback.
  if (apiKeyId) return null;
  if (user.admin && !user.agentOf) return 'admin';
  if (!user.agentOf) return null;
  const [row] = await sql`
    select 1 from users a join users o on o.id = a.owner_id
    where a.id = ${user.id} and a.feedback_drafts and o.role = 'admin' and o.blocked_at is null`;
  return row ? 'drafts' : null;
}

/** Threads without a message for FEEDBACK_KEEP_DAYS, gone with their messages. */
export async function purgeFeedback(sql: Sql) {
  await sql`delete from feedback_threads
    where last_message_at < now() - ${FEEDBACK_KEEP_DAYS} * interval '1 day'`;
}

const insertMessage = (
  sql: Sql | postgres.TransactionSql,
  threadId: string,
  msg: FeedbackMessageIn & { id?: string; team: boolean; by?: string },
) => {
  const id = msg.id ?? randomUUID();
  return sql`
  insert into feedback_messages
    (id, thread_id, team, body_enc, error_enc, screenshot_enc, screenshot_type, sent_by)
  values (${id}, ${threadId}, ${msg.team}, ${sealFeedbackText('body', id, msg.text)},
    ${sealFeedbackText('error', id, msg.error)},
    ${msg.screenshot ? sealFeedback('screenshot', id, msg.screenshot.data) : null},
    ${msg.screenshot?.type ?? null}, ${msg.by ?? null})
  on conflict (id) do nothing
  returning id`;
};

/** A message's text from its sealed column ('' while a row from an older release waits for the seal). */
const bodyOf = (id: string, sealed: Buffer | null) => openFeedbackText('body', id, sealed) ?? '';

/**
 * A new thread with its first message. Sent again with the same id (the outbox tried twice): no
 * second one. 'taken' when that id belongs to another key. True when it's new.
 */
export async function createFeedback(
  sql: Sql,
  thread: {
    id: string;
    keyHash: Buffer;
    userId: string | null;
    email: string | null;
    locale: string;
    mode: 'local' | 'synced';
    device: FeedbackDevice | null;
  },
  msg: FeedbackMessageIn,
): Promise<boolean | 'taken'> {
  return sql.begin(async (tx) => {
    const made = await tx`
      insert into feedback_threads (id, key_hash, user_id, email_enc, locale, mode, device_enc)
      values (${thread.id}, ${thread.keyHash}, ${thread.userId}, ${sealEmailOrNull(thread.email)},
        ${thread.locale}, ${thread.mode},
        ${sealFeedbackText('device', thread.id, thread.device && JSON.stringify(thread.device))})
      on conflict (id) do nothing
      returning id`;
    if (!made.length) {
      const [had] = await tx<{ key_hash: Buffer }[]>`
        select key_hash from feedback_threads where id = ${thread.id}`;
      return had?.key_hash.equals(thread.keyHash) ? false : 'taken';
    }
    await insertMessage(tx, thread.id, { ...msg, team: false });
    return true;
  });
}

/**
 * The sender answers in their thread: it waits for us again (a closed or fixed one opens
 * again). False if the thread isn't theirs (or is gone).
 */
export async function answerFeedback(
  sql: Sql,
  threadId: string,
  keyHash: Buffer,
  msg: FeedbackMessageIn & { id: string },
): Promise<boolean> {
  return sql.begin(async (tx) => {
    const [thread] = await tx`
      select 1 from feedback_threads where id = ${threadId} and key_hash = ${keyHash} for update`;
    if (!thread) return false;
    const added = await insertMessage(tx, threadId, { ...msg, team: false });
    if (added.length)
      await tx`update feedback_threads set status = 'open', last_message_at = now()
        where id = ${threadId}`;
    return true;
  });
}

/** The sender's threads (by their key), as they see them. */
export async function feedbackFor(sql: Sql, keyHash: Buffer): Promise<FeedbackThreadInfo[]> {
  const threads = await sql<
    { id: string; status: string; fixed_in: string | null; created_at: Date }[]
  >`
    select id, status, fixed_in, created_at from feedback_threads where key_hash = ${keyHash}
    order by created_at desc`;
  if (!threads.length) return [];
  const messages = await sql<
    {
      id: string;
      thread_id: string;
      team: boolean;
      body_enc: Buffer | null;
      created_at: Date;
      screenshot: boolean;
      error: boolean;
    }[]
  >`
    select id, thread_id, team, body_enc, created_at, screenshot_enc is not null as screenshot,
      error_enc is not null as error
    from feedback_messages where thread_id in ${sql(threads.map((t) => t.id))}
    order by created_at, id`;
  return threads.map((r) => {
    const mine = messages.filter((m) => m.thread_id === r.id);
    const answered = mine.some((m) => m.team);
    return {
      id: r.id,
      // Closed shows as what the sender last saw happen.
      status: r.status === 'fixed' ? 'fixed' : answered ? 'replied' : 'sent',
      fixedIn: r.status === 'fixed' ? r.fixed_in : null,
      createdAt: r.created_at.toISOString(),
      messages: mine.map((m) => ({
        id: m.id,
        team: m.team,
        text: bodyOf(m.id, m.body_enc),
        at: m.created_at.toISOString(),
        screenshot: m.screenshot,
        error: m.error,
      })),
    };
  });
}

function inboxStatus(status: string, answered: boolean): FeedbackInboxStatus {
  if (status === 'open') return answered ? 'waiting' : 'new';
  return status as FeedbackInboxStatus;
}

/** Admin › Feedback: every thread, newest message first. */
export async function feedbackInbox(sql: Sql): Promise<FeedbackInboxItem[]> {
  const rows = await sql<
    {
      id: string;
      status: string;
      fixed_in: string | null;
      locale: string;
      mode: 'local' | 'synced';
      created_at: Date;
      last_message_at: Date;
      answered: boolean;
      latest_id: string | null;
      latest_body: Buffer | null;
      draft: boolean;
    }[]
  >`
    select t.id, t.status, t.fixed_in, t.locale, t.mode, t.created_at, t.last_message_at,
      t.draft_enc is not null as draft,
      exists (select 1 from feedback_messages m where m.thread_id = t.id and m.team) as answered,
      latest.id as latest_id, latest.body_enc as latest_body
    from feedback_threads t
    left join lateral (select m.id, m.body_enc from feedback_messages m
        where m.thread_id = t.id and not m.team order by m.created_at desc, m.id desc limit 1)
      latest on true
    order by t.last_message_at desc`;
  return rows.map((r) => ({
    id: r.id,
    status: inboxStatus(r.status, r.answered),
    fixedIn: r.fixed_in,
    locale: r.locale,
    mode: r.mode,
    createdAt: r.created_at.toISOString(),
    lastMessageAt: r.last_message_at.toISOString(),
    preview: r.latest_id
      ? Array.from(bodyOf(r.latest_id, r.latest_body)).slice(0, PREVIEW_CHARS).join('')
      : '',
    draft: r.draft,
  }));
}

/** How many threads are new (never answered, open): the dot on Admin › Feedback. */
export async function newFeedbackCount(sql: Sql): Promise<number> {
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n from feedback_threads t
    where t.status = 'open'
      and not exists (select 1 from feedback_messages m where m.thread_id = t.id and m.team)`;
  return row?.n ?? 0;
}

/** One thread for the inbox; undefined if it's gone. */
export async function feedbackThread(
  sql: Sql,
  id: string,
): Promise<FeedbackAdminThread | undefined> {
  const [t] = await sql<
    {
      id: string;
      status: string;
      fixed_in: string | null;
      locale: string;
      mode: 'local' | 'synced';
      device_enc: Buffer | null;
      created_at: Date;
      last_message_at: Date;
      typed: Buffer | null;
      account: Buffer | null;
      draft_enc: Buffer | null;
      draft_by: string | null;
      draft_at: Date | null;
    }[]
  >`
    select t.id, t.status, t.fixed_in, t.locale, t.mode, t.device_enc, t.created_at,
      t.last_message_at, t.email_enc as typed, u.email_enc as account, t.draft_enc, t.draft_by,
      t.draft_at
    from feedback_threads t left join users u on u.id = t.user_id
    where t.id = ${id}`;
  if (!t) return undefined;
  const messages = await sql<
    {
      id: string;
      team: boolean;
      body_enc: Buffer | null;
      created_at: Date;
      error_enc: Buffer | null;
      screenshot: boolean;
    }[]
  >`
    select id, team, body_enc, created_at, error_enc, screenshot_enc is not null as screenshot
    from feedback_messages where thread_id = ${id} order by created_at, id`;
  const device = openFeedbackText('device', t.id, t.device_enc);
  const draft = openFeedbackText('draft', t.id, t.draft_enc);
  return {
    id: t.id,
    status: inboxStatus(
      t.status,
      messages.some((m) => m.team),
    ),
    fixedIn: t.fixed_in,
    locale: t.locale,
    mode: t.mode,
    createdAt: t.created_at.toISOString(),
    lastMessageAt: t.last_message_at.toISOString(),
    email: t.account
      ? { address: openEmail(t.account)!, account: true }
      : t.typed
        ? { address: openEmail(t.typed)!, account: false }
        : null,
    device: device === null ? null : (JSON.parse(device) as FeedbackDevice),
    messages: messages.map((m) => ({
      id: m.id,
      team: m.team,
      text: bodyOf(m.id, m.body_enc),
      at: m.created_at.toISOString(),
      error: openFeedbackText('error', m.id, m.error_enc),
      screenshot: m.screenshot,
    })),
    draft:
      draft !== null
        ? { text: draft, by: t.draft_by, at: (t.draft_at ?? t.last_message_at).toISOString() }
        : null,
  };
}

export async function feedbackScreenshot(
  sql: Sql,
  threadId: string,
  messageId: string,
): Promise<{ type: string; data: Buffer } | undefined> {
  const [row] = await sql<{ screenshot_enc: Buffer | null; screenshot_type: string | null }[]>`
    select screenshot_enc, screenshot_type from feedback_messages
    where id = ${messageId} and thread_id = ${threadId}`;
  if (!row?.screenshot_enc || !row.screenshot_type) return undefined;
  return {
    type: row.screenshot_type,
    data: openFeedback('screenshot', messageId, row.screenshot_enc),
  };
}

/** An agent's (or an admin's) reply draft; null text throws it away. False if the thread is gone. */
export async function setFeedbackDraft(
  sql: Sql,
  id: string,
  text: string | null,
  by: string,
): Promise<boolean> {
  const rows = await sql`
    update feedback_threads
    set draft_enc = ${sealFeedbackText('draft', id, text)}, draft_by = ${text === null ? null : by},
      draft_at = ${text === null ? null : sql`now()`}
    where id = ${id} returning id`;
  return rows.length > 0;
}

/**
 * An admin's reply, as "Ensydo team": the draft goes, a fixed thread stays fixed. Where the
 * reply can be emailed to (the account's address, or the one typed in), or undefined if the
 * thread is gone.
 */
export async function replyFeedback(
  sql: Sql,
  id: string,
  text: string,
  by: string,
): Promise<{ email: string | null; locale: string } | undefined> {
  return sql.begin(async (tx) => {
    const [t] = await tx<{ email_enc: Buffer | null; locale: string }[]>`
      select coalesce(u.email_enc, t.email_enc) as email_enc, t.locale
      from feedback_threads t left join users u on u.id = t.user_id
      where t.id = ${id} for update of t`;
    if (!t) return undefined;
    await insertMessage(tx, id, { text, team: true, by });
    await tx`update feedback_threads
      set status = case when status = 'fixed' then 'fixed' else 'replied' end,
        last_message_at = now(), draft_enc = null, draft_by = null, draft_at = null
      where id = ${id}`;
    return { email: openEmail(t.email_enc), locale: t.locale };
  });
}

/** Mark fixed in a version, close, or open again. False if the thread is gone. */
export async function setFeedbackStatus(
  sql: Sql,
  id: string,
  status: 'fixed' | 'closed' | 'open',
  version?: string,
): Promise<boolean> {
  const rows = await sql`
    update feedback_threads
    set status = ${status}, fixed_in = ${status === 'fixed' ? (version ?? null) : sql`fixed_in`}
    where id = ${id} returning id`;
  return rows.length > 0;
}

/** Where a new thread's notice goes: the admins with an address, in their language. */
export async function feedbackAdmins(sql: Sql): Promise<{ email: string; locale: string }[]> {
  const rows = await sql<{ email_enc: Buffer; locale: string }[]>`
    select email_enc, locale from users
    where role = 'admin' and owner_id is null and blocked_at is null and email_enc is not null`;
  return rows.map((r) => ({ email: openEmail(r.email_enc)!, locale: r.locale }));
}
