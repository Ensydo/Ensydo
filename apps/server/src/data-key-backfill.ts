/**
 * The data key at startup (NtgnrkXe): the check that the database's rows are under this key, and
 * the keying of trial hashes from before it (trial.ts). Both need the key, so they run in the
 * server (and the admin CLI), not as SQL. Under an advisory lock: several instances starting at
 * once do it once. data-key.ts has the key itself.
 *
 * The backfill that sealed the plain columns from before 049 went with them (053, XpGwjpXA): 053
 * refuses to run while a value is still only plain. Feedback's (054, 36Kzcpu8) is the same kind:
 * `backfillFeedback` at every start and every minute (`startDataKeySweep`, what an instance of the
 * previous release writes during the deploy), until a later release drops the plain columns.
 */
import { DataKey, sealFeedback, sealFeedbackText, useDataKey } from './data-key';
import { exclusive, LOCKS, type Sql } from './db';
import { keyLegacyTrialHashes } from './trial';

export class DataKeyMismatch extends Error {}

/**
 * Stores the key's check value on the first start; throws DataKeyMismatch if the database has
 * another key's (a start with the wrong ENSYDO_DATA_KEY would write rows nobody can read).
 */
export async function checkDataKey(sql: Sql, key: DataKey): Promise<'stored' | 'ok'> {
  const check = key.check();
  const [inserted] = await sql`
    insert into data_key_check (key_id, check_value) values (${key.id}, ${check})
    on conflict (key_id) do nothing returning key_id`;
  if (inserted) return 'stored';
  const [row] = await sql<{ check_value: Buffer }[]>`
    select check_value from data_key_check where key_id = ${key.id}`;
  if (!row!.check_value.equals(check))
    throw new DataKeyMismatch(
      'ENSYDO_DATA_KEY is not the key this database was started with: its rows are sealed with ' +
        'another one. Set the key it had (from your password manager); a new key makes every ' +
        'account unreachable.',
    );
  return 'ok';
}

/** The plain feedback columns of 043 that the backfill seals. */
const FEEDBACK_PLAIN = [
  'feedback_messages.body',
  'feedback_messages.error',
  'feedback_messages.screenshot',
  'feedback_threads.device',
  'feedback_threads.draft',
] as const;

/** Rows per round (a screenshot, up to 2 MB, is read one row at a time). */
const BATCH = 50;

/**
 * Seals what feedback rows from before 054 (or from an instance of the previous release) hold only
 * in plain. The plain values of messages and device info stay until a later release drops them, so
 * a rollback still shows them; a plain draft moves (this release never writes one, so it's newer
 * than any sealed draft). Only the columns that are still there: the release that drops them must
 * be able to roll back to this one. Returns how many rows it sealed per table (only those with any).
 */
export async function backfillFeedback(sql: Sql): Promise<Record<string, number>> {
  const left = new Set(
    (
      await sql<{ col: string }[]>`
        select table_name || '.' || column_name as col from information_schema.columns
        where table_schema = current_schema()
          and table_name || '.' || column_name in ${sql([...FEEDBACK_PLAIN])}`
    ).map((r) => r.col),
  );
  const filled: Record<string, number> = {};
  const batches = async <T>(
    table: string,
    read: () => Promise<readonly T[]>,
    write: (row: T) => Promise<unknown>,
  ) => {
    // A row that can't be sealed is logged (without its contents) and left: the server must still
    // start. A round that seals nothing ends the loop (only such rows are left).
    for (;;) {
      const rows = await read();
      let done = 0;
      for (const row of rows) {
        try {
          await write(row);
          done++;
        } catch (err) {
          console.error(`data key: a ${table} row stays unsealed: ${(err as Error).message}`);
        }
      }
      if (done) filled[table] = (filled[table] ?? 0) + done;
      if (rows.length < BATCH || done === 0) return;
    }
  };

  if (FEEDBACK_PLAIN.slice(0, 3).every((c) => left.has(c)))
    await batches(
      'feedback_messages',
      () => sql<{ id: string; body: string | null; error: string | null; shot: boolean }[]>`
      select id,
        case when body_enc is null then body end as body,
        case when error_enc is null then error end as error,
        screenshot is not null and screenshot_enc is null as shot
      from feedback_messages
      where (body is not null and body_enc is null) or (error is not null and error_enc is null)
        or (screenshot is not null and screenshot_enc is null)
      limit ${BATCH}`,
      async (m) => {
        const [shot] = m.shot
          ? await sql<{ screenshot: Buffer | null }[]>`
            select screenshot from feedback_messages where id = ${m.id}`
          : [];
        await sql`
      update feedback_messages set
        body_enc = coalesce(body_enc, ${sealFeedbackText('body', m.id, m.body)}),
        error_enc = coalesce(error_enc, ${sealFeedbackText('error', m.id, m.error)}),
        screenshot_enc = coalesce(screenshot_enc,
          ${shot?.screenshot ? sealFeedback('screenshot', m.id, shot.screenshot) : null})
      where id = ${m.id}`;
      },
    );
  if (left.has('feedback_threads.device') && left.has('feedback_threads.draft'))
    await batches(
      'feedback_threads',
      () => sql<{ id: string; device: string | null; draft: string | null }[]>`
      select id, case when device_enc is null then device::text end as device, draft
      from feedback_threads
      where (device is not null and device_enc is null) or draft is not null
      limit ${BATCH}`,
      (t) => sql`
      update feedback_threads set
        device_enc = coalesce(device_enc, ${sealFeedbackText('device', t.id, t.device)}),
        draft_enc = case when draft is null then draft_enc
          else ${sealFeedbackText('draft', t.id, t.draft)} end,
        draft = null
      where id = ${t.id} and draft is not distinct from ${t.draft}`,
    );
  return filled;
}

const sealedLine = (filled: Record<string, number>) =>
  `data key: sealed ${Object.entries(filled)
    .map(([t, n]) => `${n} ${t}`)
    .join(', ')}`;

/** The check, then the trial hashes and the feedback, once across instances; logs what it did. */
export async function prepareDataKey(sql: Sql, key: DataKey): Promise<void> {
  if ((await checkDataKey(sql, key)) === 'stored') console.log('data key: check value stored');
  // Only once it's the database's key: the process seals and looks up with it from now on.
  useDataKey(key);
  // Waits for another instance's instead of skipping it: trial checks need the rows keyed.
  const conn = await sql.reserve();
  try {
    await conn`select pg_advisory_lock(${LOCKS.dataKeyBackfill})`;
    const trials = await keyLegacyTrialHashes(sql);
    if (trials) console.log(`data key: keyed ${trials} trial_emails`);
    const filled = await backfillFeedback(sql);
    if (Object.keys(filled).length) console.log(sealedLine(filled));
  } finally {
    await conn`select pg_advisory_unlock(${LOCKS.dataKeyBackfill})`.catch(() => {});
    conn.release();
  }
}

/** Seals the feedback an older instance wrote meanwhile, every minute. Returns a stop function. */
export function startDataKeySweep(sql: Sql, everyMs = 60_000): () => void {
  const timer = setInterval(() => {
    void exclusive(sql, LOCKS.dataKeyBackfill, () => backfillFeedback(sql))
      .then((filled) => {
        if (filled && Object.keys(filled).length) console.log(sealedLine(filled));
      })
      .catch((err: unknown) => console.error('data key backfill failed:', (err as Error).message));
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
