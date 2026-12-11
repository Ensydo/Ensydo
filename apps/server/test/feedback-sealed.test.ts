import { randomBytes, randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { openFeedback, openFeedbackText } from '../src/data-key';
import { backfillFeedback, startDataKeySweep } from '../src/data-key-backfill';
import { migrate, migrationFiles, type Sql } from '../src/db';
import {
  answerFeedback,
  createFeedback,
  feedbackFor,
  feedbackInbox,
  feedbackScreenshot,
  feedbackThread,
  setFeedbackDraft,
} from '../src/feedback';
import { TEST_DATABASE_URL } from './env';
import { setupApp } from './helpers';

/*
 * In-app feedback at rest (054, 36Kzcpu8): what people write, the error, the screenshot, the
 * device info and the reply drafts are stored sealed with the data key; the inbox, the sender's
 * view and the screenshot route read them through the server as before.
 */

const { sql } = setupApp();

const TEXT = 'The board puts my task "Steuererklärung" back.';
const ERROR = 'Upload failed: 502 · attachments';
const DEVICE = { version: '0.650.0', platform: 'Android 16', language: 'de', errors: [ERROR] };
const DRAFT = 'Danke, wir schauen es uns an!';
const PNG = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'binary'), randomBytes(64)]);

/** True if any of `needles` shows up anywhere in the value, as UTF-8 bytes or as text. */
const shows = (value: unknown, ...needles: (string | Buffer)[]) => {
  const hay = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value ?? null));
  return needles.some((n) => hay.includes(typeof n === 'string' ? Buffer.from(n) : n));
};

async function sendOne(db: Sql) {
  const thread = randomUUID();
  const keyHash = randomBytes(32);
  expect(
    await createFeedback(
      db,
      {
        id: thread,
        keyHash,
        userId: null,
        email: null,
        locale: 'de',
        mode: 'local',
        device: DEVICE,
      },
      { text: TEXT, error: ERROR, screenshot: { type: 'image/png', data: PNG } },
    ),
  ).toBe(true);
  return { thread, keyHash };
}

describe('feedback at rest', () => {
  it('stores no plain text, error, screenshot, device info or draft; the server still reads them', async () => {
    const { thread, keyHash } = await sendOne(sql);
    const answer = randomUUID();
    expect(await answerFeedback(sql, thread, keyHash, { id: answer, text: 'Still there.' })).toBe(
      true,
    );
    expect(await setFeedbackDraft(sql, thread, DRAFT, (await anyUser())!)).toBe(true);

    // The rows: the plain columns stay empty, the sealed ones show nothing of what was written.
    const messages = await sql<Record<string, unknown>[]>`
      select * from feedback_messages where thread_id = ${thread}`;
    expect(messages).toHaveLength(2);
    for (const m of messages) {
      expect(m).toMatchObject({ body: null, error: null, screenshot: null });
      expect(m.body_enc).toBeInstanceOf(Buffer);
      expect(shows(m, TEXT, 'Still there', ERROR, PNG.subarray(8), 'Steuer')).toBe(false);
    }
    const [t] = await sql<Record<string, unknown>[]>`
      select * from feedback_threads where id = ${thread}`;
    expect(t).toMatchObject({ device: null, draft: null });
    expect(shows(t, DRAFT, 'Danke', 'Android', '0.650.0')).toBe(false);

    // Through the server as before: the inbox, the thread, the screenshot, the sender's view.
    const item = (await feedbackInbox(sql)).find((i) => i.id === thread)!;
    expect(item).toMatchObject({ preview: 'Still there.', draft: true });
    const admin = (await feedbackThread(sql, thread))!;
    expect(admin.device).toEqual(DEVICE);
    expect(admin.draft).toMatchObject({ text: DRAFT });
    expect(admin.messages).toEqual([
      expect.objectContaining({ text: TEXT, error: ERROR, screenshot: true }),
      expect.objectContaining({ id: answer, text: 'Still there.', error: null, screenshot: false }),
    ]);
    const first = admin.messages[0]!.id;
    expect(await feedbackScreenshot(sql, thread, first)).toEqual({ type: 'image/png', data: PNG });
    const [mine] = await feedbackFor(sql, keyHash);
    expect(mine!.messages.map((m) => [m.text, m.error, m.screenshot])).toEqual([
      [TEXT, true, true],
      ['Still there.', false, false],
    ]);

    // A sealed value is bound to its message: moved to another one, it doesn't open.
    const moved = messages.find((m) => m.id === first)!.body_enc as Buffer;
    expect(openFeedbackText('body', first, moved)).toBe(TEXT);
    expect(() => openFeedbackText('body', answer, moved)).toThrow();
    expect(() => openFeedback('error', first, moved)).toThrow();

    // Thrown away: no sealed draft left.
    await setFeedbackDraft(sql, thread, null, (await anyUser())!);
    const [after] =
      await sql`select draft_enc, draft_by from feedback_threads where id = ${thread}`;
    expect(after).toEqual({ draft_enc: null, draft_by: null });
  });

  it('seals what the release before wrote, keeps its plain values for a rollback, and stops at a drop', async () => {
    const schema = `feedback_054_${process.pid}`;
    await sql.unsafe(`drop schema if exists ${schema} cascade; create schema ${schema}`);
    const db = postgres(TEST_DATABASE_URL, {
      onnotice: () => {},
      connection: { search_path: schema },
    });
    const dir = mkdtempSync(join(tmpdir(), 'ensydo-054-'));
    try {
      // The release before 054, with the rows it wrote (the way its feedback.ts wrote them).
      const from = fileURLToPath(new URL('../migrations/', import.meta.url));
      for (const f of await migrationFiles())
        if (parseInt(f, 10) < 54) copyFileSync(join(from, f), join(dir, f));
      await migrate(db as never, pathToFileURL(dir + '/'), () => {});
      const thread = randomUUID();
      const message = randomUUID();
      const bare = randomUUID();
      await db`insert into feedback_threads (id, key_hash, locale, mode, device, draft)
        values (${thread}, ${randomBytes(32)}, 'de', 'synced', ${db.json(DEVICE)}, ${DRAFT})`;
      await db`insert into feedback_messages (id, thread_id, team, body, error, screenshot, screenshot_type, created_at)
        values (${message}, ${thread}, false, ${TEXT}, ${ERROR}, ${PNG}, 'image/png', now() - interval '1 minute'),
          (${bare}, ${thread}, true, 'Thanks!', null, null, null, now())`;

      await migrate(db as never, undefined, () => {});
      const asDb = db as unknown as Sql;
      // Before the seal, the server shows nothing of them (it reads only the sealed columns)...
      expect((await feedbackThread(asDb, thread))!.messages[0]!.text).toBe('');
      expect(await backfillFeedback(asDb)).toEqual({ feedback_messages: 2, feedback_threads: 1 });
      // ...after it, everything as it was written.
      const seen = (await feedbackThread(asDb, thread))!;
      expect(seen.device).toEqual(DEVICE);
      expect(seen.draft).toMatchObject({ text: DRAFT });
      expect(seen.messages).toEqual([
        expect.objectContaining({ id: message, text: TEXT, error: ERROR, screenshot: true }),
        expect.objectContaining({ id: bare, text: 'Thanks!', error: null, screenshot: false }),
      ]);
      expect(await feedbackScreenshot(asDb, thread, message)).toEqual({
        type: 'image/png',
        data: PNG,
      });
      // The plain values stay for a rollback to the release before (which reads only those); the
      // draft moves, so a later plain one can only be the release before's.
      const [m] =
        await db`select body, error, screenshot from feedback_messages where id = ${message}`;
      expect(m).toEqual({ body: TEXT, error: ERROR, screenshot: PNG });
      const [t] = await db`select device, draft from feedback_threads where id = ${thread}`;
      expect(t).toEqual({ device: DEVICE, draft: null });
      // Nothing left: a second run seals nothing.
      expect(await backfillFeedback(asDb)).toEqual({});

      // An instance of the release before drafts during the deploy: its draft wins, sealed.
      await db`update feedback_threads set draft = 'Newer' where id = ${thread}`;
      expect(await backfillFeedback(asDb)).toEqual({ feedback_threads: 1 });
      expect((await feedbackThread(asDb, thread))!.draft).toMatchObject({ text: 'Newer' });

      // The sweep seals what an instance of the release before writes meanwhile, until stopped.
      const late = randomUUID();
      await db`insert into feedback_messages (id, thread_id, team, body)
        values (${late}, ${thread}, false, 'Late')`;
      const stop = startDataKeySweep(asDb, 20);
      try {
        await expect
          .poll(
            async () =>
              (await db`select body_enc from feedback_messages where id = ${late}`)[0]!.body_enc,
          )
          .toBeInstanceOf(Buffer);
      } finally {
        stop();
      }
      expect((await feedbackThread(asDb, thread))!.messages.at(-1)!.text).toBe('Late');

      // The release that drops the plain columns can roll back to this one: its start still runs.
      await db.unsafe(`alter table feedback_messages drop column body, drop column error,
        drop column screenshot; alter table feedback_threads drop column device, drop column draft`);
      expect(await backfillFeedback(asDb)).toEqual({});
      expect((await feedbackThread(asDb, thread))!.messages[0]!.text).toBe(TEXT);
    } finally {
      await db.end();
      await sql.unsafe(`drop schema ${schema} cascade`);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

async function anyUser(): Promise<string | undefined> {
  const [u] = await sql<{ id: string }[]>`insert into users default values returning id`;
  return u?.id;
}
