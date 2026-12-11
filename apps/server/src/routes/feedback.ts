import { vValidator } from '@hono/valibot-validator';
import {
  FeedbackAnswerSchema,
  FeedbackDraftSchema,
  FeedbackRepliesSchema,
  FeedbackReplySchema,
  FeedbackStatusSchema,
  NewFeedbackSchema,
  UuidSchema,
  type FeedbackAdminThread,
  type FeedbackInboxItem,
  type FeedbackThreadInfo,
} from '@ensydo/core/protocol';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import * as v from 'valibot';
import type { User } from '../auth';
import { largeBody } from '../body-limit';
import {
  answerFeedback,
  createFeedback,
  feedbackAccess,
  feedbackAdmins,
  feedbackFor,
  feedbackInbox,
  feedbackKeyHash,
  feedbackScreenshot,
  feedbackThread,
  purgeFeedback,
  replyFeedback,
  setFeedbackDraft,
  setFeedbackStatus,
  type FeedbackAccess,
  type FeedbackMessageIn,
} from '../feedback';
import { RateLimiter } from '../limits';
import { DEFAULT_LIMITS } from '../quotas';
import { emailFeedbackReply, emailNewFeedback } from '../mail';
import { idParams, type RouteContext } from './context';

/** A message's body: the text, an error and a screenshot of 2 MB (base64: 4/3 of it) */
export const FEEDBACK_BODY_LIMIT = 3 * 1024 * 1024;
/** Asking for replies: at app start and every 6 hours, and when Your feedback opens */
const READS_PER_HOUR = 60;
const HOUR_MS = 60 * 60_000;

/** The paths anyone may call from any page (no cookies): the sender's side */
export const isOpenFeedbackPath = (path: string) =>
  path === '/api/feedback' ||
  path === '/api/feedback/replies' ||
  /^\/api\/feedback\/threads\/[^/]+$/.test(path);

const IdParam = v.object({ id: UuidSchema });
const ShotParam = v.object({ id: UuidSchema, message: UuidSchema });

function messageIn(body: {
  text: string;
  error?: string;
  screenshot?: { type: string; data: string };
}): FeedbackMessageIn {
  return {
    text: body.text,
    ...(body.error ? { error: body.error } : {}),
    ...(body.screenshot
      ? {
          screenshot: {
            type: body.screenshot.type,
            data: Buffer.from(body.screenshot.data, 'base64'),
          },
        }
      : {}),
  };
}

/**
 * In-app feedback (feedback.ts). The sender's side is open to anyone on a server that takes
 * feedback (ENSYDO_FEEDBACK), from any origin and without cookies: the apps of every server and
 * local mode send here. The server keeps no IP address: the limits count in this process' memory
 * only. The inbox (`/feedback/admin`) is for admins and the agents they allowed (feedbackAccess);
 * sending a reply, marking fixed and closing are for admins themselves, never for an agent or an
 * API key (agents only draft).
 */
export function feedbackRoutes({
  config,
  sql,
  mail,
  requireUser,
  currentSession,
  clientIp,
  telemetry,
}: RouteContext) {
  // Messages per address and hour (new threads and answers), in memory only: no IP is stored.
  const sends = new RateLimiter(
    config.limits?.feedbackSends ?? DEFAULT_LIMITS.feedbackSends,
    HOUR_MS,
  );
  const reads = new RateLimiter(READS_PER_HOUR, HOUR_MS);
  const off = () => !config.feedback;
  const inbox = new URL('/settings/feedback', config.appUrl).href;

  /** After requireUser: the inbox's readers (admins and allowed agents). */
  const requireReader = createMiddleware<{
    Variables: { user: User; apiKeyId: string | null; feedback: FeedbackAccess };
  }>(async (c, next) => {
    if (off()) return c.json({ error: 'not_found' }, 404);
    const access = await feedbackAccess(sql, c.var.user, c.var.apiKeyId);
    if (!access) return c.json({ error: 'not_allowed' }, 403);
    c.set('feedback', access);
    await next();
  });
  /** After requireReader: an admin, signed in themselves */
  const requireSender = createMiddleware<{ Variables: { feedback: FeedbackAccess } }>(
    async (c, next) => {
      if (c.var.feedback !== 'admin') return c.json({ error: 'not_allowed' }, 403);
      await next();
    },
  );

  // Feedback lives in the database, never in telemetry: no span of these requests is kept, for
  // anyone (the sender's, the admin's, an agent's), whatever their diagnostics choice.
  const untraced = createMiddleware(async (_c, next) => {
    telemetry?.honourOptOut({ telemetry: false });
    await next();
  });

  return (
    new Hono()
      .use('/feedback/*', untraced)
      .post(
        '/feedback',
        largeBody(FEEDBACK_BODY_LIMIT),
        vValidator('json', NewFeedbackSchema),
        async (c) => {
          if (off()) return c.json({ error: 'not_found' }, 404);
          if (!sends.take(clientIp(c) ?? 'unknown')) return c.json({ error: 'too_many' }, 429);
          const body = c.req.valid('json');
          // Signed in on this server: the account goes along (its email for the reply). Only a
          // person's own session: an agent or an API key sending feedback is nobody's feedback.
          const found = await currentSession(c);
          const user =
            found && !found.session.user.agentOf && !found.session.apiKeyId
              ? found.session.user
              : null;
          const made = await createFeedback(
            sql,
            {
              id: body.id,
              keyHash: feedbackKeyHash(body.key),
              userId: user?.id ?? null,
              email: user ? null : (body.email ?? null),
              locale: body.locale,
              mode: body.mode,
              device: body.device ?? null,
            },
            messageIn(body),
          );
          if (made === 'taken') return c.json({ error: 'conflict' }, 409);
          if (made) {
            void purgeFeedback(sql).catch((err: unknown) =>
              console.warn('feedback purge failed:', (err as Error).message),
            );
            if (mail)
              void feedbackAdmins(sql)
                .then((admins) =>
                  Promise.all(admins.map((a) => emailNewFeedback(mail, config.appUrl, a, inbox))),
                )
                .catch((err: unknown) =>
                  console.warn('feedback notice failed:', (err as Error).message),
                );
          }
          return c.json({ id: body.id }, made ? 201 : 200);
        },
      )
      .post(
        '/feedback/threads/:id',
        largeBody(FEEDBACK_BODY_LIMIT),
        idParams(IdParam),
        vValidator('json', FeedbackAnswerSchema),
        async (c) => {
          if (off()) return c.json({ error: 'not_found' }, 404);
          if (!sends.take(clientIp(c) ?? 'unknown')) return c.json({ error: 'too_many' }, 429);
          const body = c.req.valid('json');
          const ok = await answerFeedback(sql, c.req.valid('param').id, feedbackKeyHash(body.key), {
            ...messageIn(body),
            id: body.messageId,
          });
          return ok ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
        },
      )
      // The key in the body, not the URL: URLs end up in logs.
      .post('/feedback/replies', vValidator('json', FeedbackRepliesSchema), async (c) => {
        if (off()) return c.json({ error: 'not_found' }, 404);
        if (!reads.take(clientIp(c) ?? 'unknown')) return c.json({ error: 'too_many' }, 429);
        c.header('cache-control', 'no-store');
        return c.json<{ threads: FeedbackThreadInfo[] }>(
          { threads: await feedbackFor(sql, feedbackKeyHash(c.req.valid('json').key)) },
          200,
        );
      })

      // Admin › Feedback, and the CLI's `ensydo feedback`.
      .get('/feedback/admin', requireUser, requireReader, async (c) => {
        c.header('cache-control', 'no-store');
        return c.json<{ items: FeedbackInboxItem[] }>({ items: await feedbackInbox(sql) }, 200);
      })
      .get('/feedback/admin/:id', requireUser, requireReader, idParams(IdParam), async (c) => {
        const thread = await feedbackThread(sql, c.req.valid('param').id);
        if (!thread) return c.json({ error: 'not_found' }, 404);
        c.header('cache-control', 'no-store');
        return c.json<FeedbackAdminThread>(thread, 200);
      })
      .get(
        '/feedback/admin/:id/screenshot/:message',
        requireUser,
        requireReader,
        idParams(ShotParam),
        async (c) => {
          const { id, message } = c.req.valid('param');
          const shot = await feedbackScreenshot(sql, id, message);
          if (!shot) return c.json({ error: 'not_found' }, 404);
          return c.body(new Uint8Array(shot.data), 200, {
            'content-type': shot.type,
            'cache-control': 'private, no-store',
            // A picture someone sent: never run as anything else.
            'content-security-policy': "default-src 'none'; sandbox",
            'x-content-type-options': 'nosniff',
          });
        },
      )
      // Agents draft (and admins, when they edit a draft before sending it).
      .put(
        '/feedback/admin/:id/draft',
        requireUser,
        requireReader,
        idParams(IdParam),
        vValidator('json', FeedbackDraftSchema),
        async (c) => {
          const ok = await setFeedbackDraft(
            sql,
            c.req.valid('param').id,
            c.req.valid('json').text,
            c.var.user.id,
          );
          return ok ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
        },
      )
      .delete(
        '/feedback/admin/:id/draft',
        requireUser,
        requireReader,
        idParams(IdParam),
        async (c) => {
          const ok = await setFeedbackDraft(sql, c.req.valid('param').id, null, c.var.user.id);
          return ok ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
        },
      )
      // Only an admin sends, as "Ensydo team".
      .post(
        '/feedback/admin/:id/reply',
        requireUser,
        requireReader,
        requireSender,
        idParams(IdParam),
        vValidator('json', FeedbackReplySchema),
        async (c) => {
          const { text } = c.req.valid('json');
          const to = await replyFeedback(sql, c.req.valid('param').id, text, c.var.user.id);
          if (!to) return c.json({ error: 'not_found' }, 404);
          if (mail && to.email)
            void emailFeedbackReply(mail, config.appUrl, {
              to: to.email,
              locale: to.locale,
              text,
            }).catch((err: unknown) =>
              // Not the address: it's personal data.
              console.warn('feedback reply email failed:', (err as Error).message),
            );
          return c.body(null, 204);
        },
      )
      .post(
        '/feedback/admin/:id/status',
        requireUser,
        requireReader,
        requireSender,
        idParams(IdParam),
        vValidator('json', FeedbackStatusSchema),
        async (c) => {
          const body = c.req.valid('json');
          const ok = await setFeedbackStatus(
            sql,
            c.req.valid('param').id,
            body.status,
            body.status === 'fixed' ? body.version : undefined,
          );
          return ok ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
        },
      )
  );
}
