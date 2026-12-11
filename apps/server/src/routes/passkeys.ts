import { vValidator } from '@hono/valibot-validator';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import {
  PasskeySlotSchema,
  type PasskeyInfo,
  type PasskeyLoginResponse,
  type PasskeyOptions,
} from '@ensydo/core/protocol';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import * as v from 'valibot';
import { createSession, fromExtension, markAuthed } from '../auth';
import { ANDROID_PACKAGE, apkOrigin } from '../config';
import { SharedLimiter } from '../limits';
import {
  addPasskey,
  Challenges,
  deletePasskey,
  findPasskey,
  listPasskeys,
  passkeyInfo,
  setPasskeyKey,
  touchPasskey,
  usedPasskey,
} from '../passkeys';
import { LoginThrottle } from '../passwords';
import { sessionAnswer, signInAdded } from './auth';
import type { RouteContext } from './context';

const IdSchema = v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{1,1400}$/));
const FlowSchema = v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{24}$/));
/** A credential as @simplewebauthn/browser serialises it; the library checks the rest. */
const CredentialSchema = v.looseObject({
  id: IdSchema,
  rawId: IdSchema,
  type: v.literal('public-key'),
  response: v.looseObject({ clientDataJSON: v.string() }),
  clientExtensionResults: v.looseObject({}),
});

/**
 * Passkeys on the app's own domain (WebAuthn): sign-in without a password, and,
 * where the authenticator has the PRF extension, unlocking too (docs/architecture.md, "Passkeys").
 * Every ceremony requires user verification: PRF (hmac-secret) gives different outputs with and
 * without it, so mixing them would make a passkey's unlock key unreliable.
 */
export function passkeyRoutes({
  config,
  sql,
  secure,
  counter,
  requireUser,
  requireHuman,
  requireRecentAuth,
  clientIp,
  mail,
}: RouteContext) {
  const rpID = config.passkeyRpId ?? config.appUrl.hostname;
  const origins = [
    config.appUrl.origin,
    ...config.passkeyOrigins,
    ...config.androidCertFingerprints.map(apkOrigin),
  ];
  const challenges = new Challenges(sql);
  /** Failed passkey sign-ins per address. */
  const failures = new LoginThrottle(counter, 'passkey-failure', 30, 15 * 60_000);
  /**
   * Sign-in challenges per address: each one is a row in `handshakes` for 5 minutes, which one
   * client shouldn't be able to pile up.
   */
  const optionsPerIp = new SharedLimiter(counter, 'passkey-options', 30, 60_000);
  const authOptions = () =>
    generateAuthenticationOptions({ rpID, userVerification: 'required', timeout: 5 * 60_000 });

  return (
    new Hono()
      // Digital Asset Links, read by Android at /.well-known/assetlinks.json (static.ts): the
      // app may use this domain's passkeys (Credential Manager), like the web app.
      .get('/assetlinks.json', (c) =>
        c.json(
          config.androidCertFingerprints.length
            ? [
                {
                  // Passkeys, and App Links (another device's QR code opens the app).
                  relation: [
                    'delegate_permission/common.get_login_creds',
                    'delegate_permission/common.handle_all_urls',
                  ],
                  target: {
                    namespace: 'android_app',
                    package_name: ANDROID_PACKAGE,
                    sha256_cert_fingerprints: config.androidCertFingerprints,
                  },
                },
              ]
            : [],
        ),
      )

      .get('/passkeys', requireUser, async (c) =>
        c.json<PasskeyInfo[]>((await listPasskeys(sql, c.var.user.id)).map(passkeyInfo)),
      )

      // Registration, step 1: options for navigator.credentials.create(). A new passkey signs in
      // for good, so the session must have proven its user just now (requireRecentAuth).
      .post('/passkeys/options', requireUser, requireHuman, requireRecentAuth, async (c) => {
        const user = c.var.user;
        const existing = await listPasskeys(sql, user.id);
        const options = await generateRegistrationOptions({
          rpName: 'Ensydo',
          rpID,
          userName: user.email ?? 'ensydo',
          userDisplayName: user.email ?? '',
          // The user handle: the same for all of a user's passkeys, so authenticators keep one
          // passkey per account and replace it rather than piling up.
          userID: Buffer.from(user.id.replace(/-/g, ''), 'hex'),
          attestationType: 'none',
          excludeCredentials: existing.map((p) => ({ id: p.id, transports: p.transports })),
          authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
          // EdDSA, ES256, RS256: not the library's experimental ML-DSA default.
          supportedAlgorithmIDs: [-8, -7, -257],
          timeout: 5 * 60_000,
        });
        return c.json<PasskeyOptions<typeof options>>({
          flow: await challenges.start(options.challenge, user.id),
          options,
        });
      })

      // Registration, step 2: the authenticator's answer, and the master key wrapped with its
      // PRF output if it gave one already (otherwise PUT /passkeys/:id/key follows).
      .post(
        '/passkeys',
        requireUser,
        requireHuman,
        requireRecentAuth,
        bodyLimit({ maxSize: 32 * 1024 }),
        vValidator(
          'json',
          v.object({
            flow: FlowSchema,
            credential: CredentialSchema,
            key: v.nullish(PasskeySlotSchema),
          }),
        ),
        async (c) => {
          const { flow, credential, key } = c.req.valid('json');
          const challenge = await challenges.take(flow, c.var.user.id);
          if (!challenge) return c.json({ error: 'expired' }, 400);
          let result;
          try {
            result = await verifyRegistrationResponse({
              response: credential as unknown as RegistrationResponseJSON,
              expectedChallenge: challenge,
              expectedOrigin: origins,
              expectedRPID: rpID,
              requireUserVerification: true,
            });
          } catch (err) {
            console.warn('passkey registration failed:', (err as Error).message);
            return c.json({ error: 'invalid' }, 400);
          }
          if (!result.verified) return c.json({ error: 'invalid' }, 400);
          const info = result.registrationInfo;
          const added = await addPasskey(sql, {
            id: info.credential.id,
            userId: c.var.user.id,
            publicKey: info.credential.publicKey,
            counter: info.credential.counter,
            transports: info.credential.transports ?? [],
            aaguid: info.aaguid,
            backedUp: info.credentialBackedUp,
            key: key ?? null,
          });
          if (!added) return c.json({ error: 'conflict' }, 409);
          signInAdded(
            sql,
            mail,
            config.appUrl,
            c.var.user.id,
            { kind: 'passkey' },
            c.req.header('user-agent'),
          );
          const stored = await findPasskey(sql, info.credential.id);
          return c.json<PasskeyInfo>(passkeyInfo(stored!), 201);
        },
      )

      // The master key wrapped with the passkey's PRF output (after registration, or to make
      // an older passkey unlock).
      .put(
        '/passkeys/:id/key',
        requireUser,
        requireHuman,
        bodyLimit({ maxSize: 4096 }),
        vValidator('param', v.object({ id: IdSchema })),
        vValidator('json', v.object({ key: PasskeySlotSchema })),
        async (c) => {
          const ok = await setPasskeyKey(
            sql,
            c.var.user.id,
            c.req.valid('param').id,
            c.req.valid('json').key,
          );
          return ok ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
        },
      )

      // The app was unlocked with this passkey (shown as "last used").
      .post(
        '/passkeys/:id/used',
        requireUser,
        vValidator('param', v.object({ id: IdSchema })),
        async (c) => {
          const ok = await touchPasskey(sql, c.var.user.id, c.req.valid('param').id);
          return ok ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
        },
      )

      .delete(
        '/passkeys/:id',
        requireUser,
        requireHuman,
        vValidator('param', v.object({ id: IdSchema })),
        async (c) => {
          const ok = await deletePasskey(sql, c.var.user.id, c.req.valid('param').id);
          return ok ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
        },
      )

      // Re-authentication with one of the user's own passkeys (before adding a sign-in method or
      // replacing the key blob): step 1, a challenge bound to this user.
      .post('/session/reauth/passkey/options', requireUser, requireHuman, async (c) => {
        const ip = clientIp(c) ?? 'unknown';
        if ((await failures.blocked(ip)) || !(await optionsPerIp.take(ip)))
          return c.json({ error: 'too_many_attempts' }, 429);
        const mine = await listPasskeys(sql, c.var.user.id);
        if (!mine.length) return c.json({ error: 'no_passkey' }, 400);
        const options = await generateAuthenticationOptions({
          rpID,
          userVerification: 'required',
          timeout: 5 * 60_000,
          allowCredentials: mine.map((p) => ({ id: p.id, transports: p.transports })),
        });
        return c.json<PasskeyOptions<typeof options>>({
          flow: await challenges.start(options.challenge, c.var.user.id),
          options,
        });
      })

      // Step 2: the signed challenge, from one of the user's passkeys; the session counts as
      // freshly signed in (REAUTH_MS).
      .post(
        '/session/reauth/passkey',
        requireUser,
        requireHuman,
        bodyLimit({ maxSize: 32 * 1024 }),
        vValidator('json', v.object({ flow: FlowSchema, credential: CredentialSchema })),
        async (c) => {
          const { flow, credential } = c.req.valid('json');
          const ip = clientIp(c) ?? 'unknown';
          if (await failures.blocked(ip)) return c.json({ error: 'too_many_attempts' }, 429);
          const challenge = await challenges.take(flow, c.var.user.id);
          if (!challenge) return c.json({ error: 'expired' }, 400);
          const passkey = await findPasskey(sql, credential.id);
          if (!passkey || passkey.userId !== c.var.user.id) {
            await failures.fail(ip);
            return c.json({ error: 'invalid' }, 401);
          }
          let result;
          try {
            result = await verifyAuthenticationResponse({
              response: credential as unknown as AuthenticationResponseJSON,
              expectedChallenge: challenge,
              expectedOrigin: origins,
              expectedRPID: rpID,
              credential: {
                id: passkey.id,
                publicKey: passkey.publicKey,
                counter: passkey.counter,
                transports: passkey.transports,
              },
              requireUserVerification: true,
            });
          } catch (err) {
            console.warn('passkey re-authentication failed:', (err as Error).message);
            result = undefined;
          }
          if (!result?.verified) {
            await failures.fail(ip);
            return c.json({ error: 'invalid' }, 401);
          }
          await failures.succeed(ip);
          const info = result.authenticationInfo;
          await usedPasskey(sql, passkey.id, info.newCounter, info.credentialBackedUp);
          await markAuthed(sql, c.var.sessionId);
          return c.body(null, 204);
        },
      )

      // Sign-in, step 1: a challenge for navigator.credentials.get() (discoverable: any of the
      // user's passkeys, picked in the browser's dialog or autofill).
      .post('/auth/passkey/options', async (c) => {
        const ip = clientIp(c) ?? 'unknown';
        if ((await failures.blocked(ip)) || !(await optionsPerIp.take(ip)))
          return c.json({ error: 'too_many_attempts' }, 429);
        const options = await authOptions();
        return c.json<PasskeyOptions<typeof options>>({
          flow: await challenges.start(options.challenge, null),
          options,
        });
      })

      // Sign-in, step 2: the signed challenge. Answers with the session and the passkey, whose
      // slot the client opens with the PRF output from the same request.
      .post(
        '/auth/passkey',
        bodyLimit({ maxSize: 32 * 1024 }),
        vValidator(
          'json',
          v.object({
            flow: FlowSchema,
            credential: CredentialSchema,
            app: v.optional(v.boolean()),
          }),
        ),
        async (c) => {
          const { flow, credential, app } = c.req.valid('json');
          const ip = clientIp(c) ?? 'unknown';
          if (await failures.blocked(ip)) return c.json({ error: 'too_many_attempts' }, 429);
          const challenge = await challenges.take(flow, null);
          if (!challenge) return c.json({ error: 'expired' }, 400);
          const passkey = await findPasskey(sql, credential.id);
          if (!passkey) {
            await failures.fail(ip);
            // The browser may still offer a passkey whose account or entry is gone. Whose it
            // was tells an orphan (registered, never stored) from a deleted account.
            const handle = (credential.response as { userHandle?: unknown }).userHandle;
            const hex =
              typeof handle === 'string' && /^[A-Za-z0-9_-]{22}$/.test(handle)
                ? Buffer.from(handle, 'base64url').toString('hex')
                : null;
            const [known] = hex
              ? await sql<{ n: number }[]>`
                  select count(p.id)::int as n from users u left join passkeys p on p.user_id = u.id
                  where u.id = ${hex.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5')}
                  group by u.id`
              : [];
            console.warn(
              `passkey sign-in: unknown credential (id ${credential.id.length} chars,`,
              known ? `user exists with ${known.n} passkeys)` : 'no such user)',
            );
            return c.json({ error: 'unknown_passkey' }, 401);
          }
          let result;
          try {
            result = await verifyAuthenticationResponse({
              response: credential as unknown as AuthenticationResponseJSON,
              expectedChallenge: challenge,
              expectedOrigin: origins,
              expectedRPID: rpID,
              credential: {
                id: passkey.id,
                publicKey: passkey.publicKey,
                counter: passkey.counter,
                transports: passkey.transports,
              },
              requireUserVerification: true,
            });
          } catch (err) {
            console.warn('passkey sign-in failed:', (err as Error).message);
            result = undefined;
          }
          if (!result?.verified) {
            await failures.fail(ip);
            return c.json({ error: 'invalid' }, 401);
          }
          await failures.succeed(ip);
          const info = result.authenticationInfo;
          await usedPasskey(sql, passkey.id, info.newCounter, info.credentialBackedUp);
          const token = await createSession(
            sql,
            passkey.userId,
            c.req.header('user-agent') ?? null,
            fromExtension(c.req.header('origin')),
          );
          return c.json<PasskeyLoginResponse>({
            ...sessionAnswer(c, token, app, secure),
            passkey: passkeyInfo({ ...passkey, lastUsedAt: new Date().toISOString() }),
          });
        },
      )
  );
}
