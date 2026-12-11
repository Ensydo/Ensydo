import { vValidator } from '@hono/valibot-validator';
import type { TwoStepInfo, TwoStepSetup } from '@ensydo/core/protocol';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import * as v from 'valibot';
import { coarseUserAgent } from '@ensydo/core';
import { emailTwoStepChanged } from '../mail';
import { withEmails } from '../data-key';
import { LoginThrottle } from '../passwords';
import {
  base32,
  confirmSetup,
  otpauthUri,
  renewBackupCodes,
  startSetup,
  turnOff,
  twoStepState,
} from '../two-step';
import type { RouteContext } from './context';

export const TwoStepCodeSchema = v.pipe(v.string(), v.maxLength(32));

/**
 * Settings › Two-step sign-in (nLGOWYoo): set up with an authenticator app, new backup codes,
 * turn off. For password accounts only (it's asked after the password). Every change needs a
 * fresh sign-in (requireRecentAuth): a borrowed browser alone can't turn it off. The login's
 * second step is POST /auth/two-step (routes/auth.ts). Turning it on or off is mailed to a
 * confirmed address (decision 3 A), so a change nobody meant is seen.
 */
export function twoStepRoutes({
  config,
  sql,
  mail,
  counter,
  requireUser,
  requireHuman,
  requireRecentAuth,
}: RouteContext) {
  /** Wrong setup codes per user, like the password checks */
  const throttle = new LoginThrottle(counter, 'two-step-setup');
  const host = config.appUrl.hostname;
  const issuer = host === 'app.ensydo.com' ? 'Ensydo' : `Ensydo (${host})`;
  const passwordOnly = async (c: { var: { user: { hasPassword: boolean } } }) =>
    c.var.user.hasPassword;
  /** Not awaited: a failure is only logged (without the address). */
  const tell = (userId: string, on: boolean, userAgent: string | undefined) => {
    if (!mail) return;
    void (async () => {
      const [user] = withEmails(
        await sql<{ email: Buffer | null; locale: string }[]>`
          select email_enc as email, locale from users where id = ${userId} and email_verified`,
      );
      if (!user?.email) return;
      const device = userAgent ? coarseUserAgent(userAgent, false) : null;
      await emailTwoStepChanged(mail, config.appUrl, user.email, user.locale, on, device);
    })().catch((err: unknown) =>
      console.warn('two-step notice email failed:', (err as Error).message),
    );
  };
  return new Hono()
    .get('/two-step', requireUser, requireHuman, async (c) =>
      c.json<TwoStepInfo>(await twoStepState(sql, c.var.user.id), 200),
    )
    .post('/two-step/setup', requireUser, requireHuman, requireRecentAuth, async (c) => {
      if (!(await passwordOnly(c))) return c.json({ error: 'no_password' }, 400);
      const secret = await startSetup(sql, c.var.user.id);
      if (!secret) return c.json({ error: 'already_on' }, 409);
      return c.json<TwoStepSetup>(
        {
          secret: base32(secret),
          uri: otpauthUri(secret, c.var.user.email ?? c.var.user.id, issuer),
        },
        200,
      );
    })
    .post(
      '/two-step/confirm',
      requireUser,
      requireHuman,
      requireRecentAuth,
      bodyLimit({ maxSize: 1024 }),
      vValidator('json', v.object({ code: TwoStepCodeSchema })),
      async (c) => {
        const key = c.var.user.id;
        if (!(await throttle.take(key))) return c.json({ error: 'too_many_attempts' }, 429);
        const codes = await confirmSetup(sql, c.var.user.id, c.req.valid('json').code);
        if (!codes) return c.json({ error: 'wrong_code' }, 400);
        await throttle.succeed(key);
        tell(c.var.user.id, true, c.req.header('user-agent'));
        return c.json({ codes }, 200);
      },
    )
    .post('/two-step/backup-codes', requireUser, requireHuman, requireRecentAuth, async (c) => {
      const codes = await renewBackupCodes(sql, c.var.user.id);
      return codes ? c.json({ codes }, 200) : c.json({ error: 'not_on' }, 409);
    })
    .delete('/two-step', requireUser, requireHuman, requireRecentAuth, async (c) => {
      const was = (await twoStepState(sql, c.var.user.id)).on;
      await turnOff(sql, c.var.user.id);
      if (was) tell(c.var.user.id, false, c.req.header('user-agent'));
      return c.body(null, 204);
    });
}
