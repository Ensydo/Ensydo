/**
 * Who may call each API route (RtOuA4pZ). `test/route-policy.test.ts` calls every route as every
 * kind of caller and checks the answer against this table; a route that isn't in it, or an entry
 * no route matches, fails that test. Add a new route here in the same change.
 *
 * - `public`: anyone, signed in or not; `why` says why that's safe (a token in the path or body,
 *   a signature, a sign-in step, nothing per person).
 * - `signedIn`: any session: people, their agents and API-key sessions (the CLI, scripts).
 * - `human`: a person signed in themselves: never an agent, never an API-key session
 *   (`requireHuman`: managing sign-in methods, keys, agents, devices, the account, billing).
 * - `admin`: the instance's admins, signed in themselves (`requireAdmin`).
 * - `feedback`: the feedback inbox's readers: admins and the agents they allowed.
 * - `recent`: on top, the session proved its person within REAUTH_MS (`requireRecentAuth`).
 * - `scope`: what in the path the caller must have a part in; someone else's answers like an
 *   unknown one or is refused: `member` (a list the caller is a member of), `owner` (a list the
 *   caller owns), `own` (the caller's own agent, key, session, passkey, device link),
 *   `recipient` (a share offered to the caller).
 * - `cookieless`: a write the cross-site check lets through even with a session cookie
 *   (origin.ts `COOKIELESS_PATHS`), with the reason.
 *
 * Every write that rides on a session cookie is refused from another site (origin.ts), public
 * ones too (signing out from a sibling subdomain): the test checks that for every route.
 */
export type Access = 'public' | 'signedIn' | 'human' | 'admin' | 'feedback';
export type Scope = 'member' | 'owner' | 'own' | 'recipient';

export type RoutePolicy =
  | { access: 'public'; why: string; cookieless?: string }
  | { access: Exclude<Access, 'public'>; recent?: true; scope?: Scope };

const pub = (why: string): RoutePolicy => ({ access: 'public', why });
const signedIn = (scope?: Scope): RoutePolicy =>
  scope ? { access: 'signedIn', scope } : { access: 'signedIn' };
const human = (scope?: Scope): RoutePolicy =>
  scope ? { access: 'human', scope } : { access: 'human' };
const recent = (scope?: Scope): RoutePolicy =>
  scope ? { access: 'human', recent: true, scope } : { access: 'human', recent: true };
const admin: RoutePolicy = { access: 'admin' };
const feedback: RoutePolicy = { access: 'feedback' };

const SIGN_IN = 'a sign-in step: no session yet, rate-limited';
const RELEASES = 'the app downloads: public files';

/** Keyed `METHOD path` as Hono registers them (with the /api base path). */
export const ROUTE_POLICIES: Record<string, RoutePolicy> = {
  'GET /api/health': pub('the platform health check; says nothing per person or about the code'),
  'GET /api/version': signedIn(),
  'POST /api/client-errors': pub(
    'error reports from pages that may not be signed in; rate-limited',
  ),
  'POST /api/problem-reports': pub(
    'problem reports from pages that may not be signed in; rate-limited',
  ),
  'POST /api/usage': pub(
    'anonymous usage counts under a random device ID, no session read; rate-limited (pYYOGHqD)',
  ),
  'POST /api/telemetry/v1/:signal': signedIn(),

  // Signing in and up
  'GET /api/auth/methods': pub('which sign-in methods the instance offers'),
  'GET /api/instance': pub("the instance's public settings, for the sign-in page"),
  'POST /api/auth/password/signup': pub(SIGN_IN),
  'POST /api/auth/password/params': pub(SIGN_IN),
  'POST /api/auth/signup/code': pub(SIGN_IN),
  'POST /api/auth/signup/code/check': pub(SIGN_IN),
  'POST /api/auth/email/code': human(),
  'POST /api/auth/password/login': pub(SIGN_IN),
  'POST /api/auth/two-step': pub("the second sign-in step: needs the first step's ticket"),
  'POST /api/auth/password/forgot': pub(SIGN_IN),
  'POST /api/auth/password/reset/check': pub('needs the reset token from the mail'),
  'POST /api/auth/password/reset': pub('needs the reset token from the mail'),
  'POST /api/auth/password/change': human(),
  'POST /api/auth/password/strengthen': human(),
  'POST /api/auth/email/change': human(),
  'POST /api/auth/password/verify': human(),
  'POST /api/auth/invitation': pub('needs the invitation token from the mail'),
  'POST /api/auth/invitation/handle': pub(
    'needs a working invitation token; rate-limited per address',
  ),
  'POST /api/auth/invitation/claim': pub(
    'the one-time handle is the secret; rate-limited per address',
  ),
  'POST /api/auth/email/confirm': human(),
  'GET /api/auth/app-done': pub("the page the apps' sign-in ends on; shows nothing"),
  'GET /api/auth/app-callback': pub('hands a one-time code to the app; the code is the secret'),
  'POST /api/auth/app-handoff': human(),
  'POST /api/auth/app-token': {
    access: 'public',
    why: 'trades a one-time login code for a token',
    cookieless:
      "never reads the session cookie: the extension calls it with the site's cookie along",
  },
  'POST /api/auth/logout': pub('ends the session it was called with, if any'),
  'POST /api/auth/passkey/options': pub(SIGN_IN),
  'POST /api/auth/passkey': pub(SIGN_IN),
  'POST /api/auth/agent': pub('an agent redeems its pairing secret'),
  'POST /api/auth/key': pub('a script signs in with its API key'),

  // Sharing
  'PUT /api/identity': signedIn(),
  'GET /api/users': signedIn(),
  'GET /api/spaces/:id/members': signedIn('member'),
  // Owners and editors invite (docs/architecture/sharing.md, "Rights").
  'POST /api/spaces/:id/shares': signedIn('member'),
  'POST /api/spaces/:id/pending': signedIn('member'),
  'DELETE /api/spaces/:id/pending/:pending': signedIn('owner'),
  'DELETE /api/spaces/:id/members/:user': signedIn('member'),
  // The owner makes someone an editor or a viewer (6p0xZrPZ).
  'PUT /api/spaces/:id/members/:user': signedIn('owner'),
  'POST /api/spaces/:id/owner': signedIn('owner'),
  'DELETE /api/spaces/:id/rekey': signedIn('owner'),
  'GET /api/shares': signedIn(),
  'POST /api/shares/requests/:id/:answer': signedIn('recipient'),
  'POST /api/shares/:id/accept': signedIn('recipient'),
  'DELETE /api/shares/:id': signedIn('recipient'),

  // Groups (src/groups.ts): who may do what in a group is checked inside (its owner, its
  // members, the invitee); a group the caller isn't in answers like an unknown one.
  'GET /api/groups': signedIn(),
  'POST /api/groups': human(),
  'PUT /api/groups/:id/names': signedIn(),
  'POST /api/groups/:id/invites': signedIn(),
  'DELETE /api/groups/invites/:id': signedIn(),
  'POST /api/groups/invites/:id/accept': signedIn(),
  'DELETE /api/groups/:id/members/:user': signedIn(),
  'POST /api/groups/:id/owner': signedIn(),
  'DELETE /api/groups/:id': signedIn(),
  // Inviting an address to a group by email (pending-shares.ts): its owner, inside.
  'POST /api/groups/:id/pending': signedIn(),
  'DELETE /api/groups/:id/pending/:pending': signedIn(),
  'POST /api/spaces/:id/groups': signedIn(),
  'DELETE /api/spaces/:id/groups/:group': signedIn(),

  // The account
  'GET /api/me': signedIn(),
  'POST /api/profile/space': signedIn(),
  'POST /api/me/delete': human(),
  'PUT /api/me/reminder-emails': signedIn(),
  'PUT /api/me/telemetry': signedIn(),
  'GET /api/keys': signedIn(),
  'PUT /api/keys': human(),
  'GET /api/session/key': signedIn(),
  'PUT /api/session/key': signedIn(),
  'GET /api/session/recent': recent(),
  'GET /api/sessions': signedIn(),
  'DELETE /api/sessions': human(),
  'DELETE /api/sessions/:id': human('own'),

  // Passkeys
  'GET /api/assetlinks.json': pub("Android's Digital Asset Links: the app's signing key, public"),
  'GET /api/passkeys': signedIn(),
  'POST /api/passkeys/options': recent(),
  'POST /api/passkeys': recent(),
  'PUT /api/passkeys/:id/key': human('own'),
  'POST /api/passkeys/:id/used': signedIn('own'),
  'DELETE /api/passkeys/:id': human('own'),
  'POST /api/session/reauth/passkey/options': human(),
  'POST /api/session/reauth/passkey': human(),

  // Adding a device
  'POST /api/links': signedIn(),
  'GET /api/links/:id': signedIn('own'),
  'GET /api/links/:id/key': signedIn('own'),
  'PUT /api/links/:id': signedIn('own'),
  'DELETE /api/links/:id': signedIn('own'),

  // Agents and API keys
  'GET /api/agents': human(),
  'POST /api/agents': recent(),
  'DELETE /api/agents/:id': human('own'),
  'DELETE /api/agents/:id/sessions': human('own'),
  'DELETE /api/agents/:id/sessions/:session': human('own'),
  // Only admins let their agents read the feedback inbox (checked in the handler).
  'PUT /api/agents/:id/feedback': { access: 'admin', scope: 'own' },
  'POST /api/agents/:id/pairing': recent('own'),
  'DELETE /api/agents/:id/pairing': human('own'),
  'GET /api/api-keys': human(),
  'POST /api/api-keys': recent(),
  'DELETE /api/api-keys/:id': human('own'),

  // Admin
  'GET /api/admin/invitations': admin,
  'POST /api/admin/invitations': admin,
  'DELETE /api/admin/invitations/:id': admin,
  'GET /api/admin/join-requests': admin,
  'POST /api/admin/join-requests/dismiss': admin,
  'GET /api/admin/users': admin,
  'PUT /api/admin/users/:id': admin,
  'DELETE /api/admin/users/:id': { access: 'admin', recent: true },

  // Billing
  'POST /api/billing/checkout': human(),
  'POST /api/billing/verify': human(),
  'POST /api/billing/creem': pub("the provider's webhook: checked by its signature"),
  'POST /api/billing/google': pub("Google Play's notifications: checked by their token"),
  'POST /api/billing/trial': human(),
  'POST /api/billing/portal': human(),
  'POST /api/billing/sandbox/plan': pub(
    'the placeholder checkout (sandbox provider only): needs its signed ref',
  ),
  'POST /api/billing/sandbox': pub(
    'the placeholder checkout (sandbox provider only): needs its signed ref',
  ),

  // Sync: the lists are in the body; the engine skips (pull) or refuses (push) others' lists.
  'POST /api/sync/pull': signedIn(),
  'GET /api/sync/events': signedIn(),
  'POST /api/sync/push': signedIn(),
  'POST /api/sync/forget': signedIn(),

  // Notifications
  'GET /api/push/key': signedIn(),
  'GET /api/push/subscription': signedIn(),
  'PUT /api/push/subscription': signedIn(),
  'DELETE /api/push/subscription': signedIn(),
  'GET /api/push/wake': signedIn(),
  'PUT /api/push/wake': signedIn(),
  'DELETE /api/push/wake': signedIn(),
  'GET /api/reminders': signedIn(),
  'PUT /api/reminders': signedIn(),

  // Files
  'PUT /api/spaces/:space/files/:id': signedIn('member'),
  'GET /api/spaces/:space/files/:id': signedIn('member'),
  'DELETE /api/spaces/:space/files/:id': signedIn('member'),
  'POST /api/spaces/:space/files/:id/copy': signedIn('member'),
  'POST /api/files/missing': signedIn(),

  // View links
  // Members see the link (not how often it was opened); only the owner changes it.
  'GET /api/spaces/:id/link': signedIn('member'),
  'POST /api/spaces/:id/link': signedIn('owner'),
  'PUT /api/spaces/:id/link': signedIn('owner'),
  'DELETE /api/spaces/:id/link': signedIn('owner'),
  'GET /api/view/:token': pub('a read-only view link: the token is the secret'),
  'GET /api/view/:token/files/:id': pub('a read-only view link: the token is the secret'),
  'GET /api/view/:token/events': pub('a read-only view link: the token is the secret'),

  // Helpers
  'POST /api/calendar/fetch': signedIn(),
  'POST /api/link-title': signedIn(),

  // Two-step sign-in
  'GET /api/two-step': human(),
  'POST /api/two-step/setup': recent(),
  'POST /api/two-step/confirm': recent(),
  'POST /api/two-step/backup-codes': recent(),
  'DELETE /api/two-step': recent(),

  // Releases
  'GET /api/app/releases': pub(RELEASES),
  'GET /api/app/latest': pub(RELEASES),
  'GET /api/app/latest.apk': pub(RELEASES),
  'GET /api/app/latest/:platform{linux|windows|wear}': pub(RELEASES),
  'GET /api/models/:file{[0-9a-f]{64}\\.gz}': pub(
    "search by meaning's model, a public file; apps in local mode have no session; rate-limited",
  ),
  'GET /api/app/download/:tag/:name': pub(RELEASES),

  // Feedback
  'POST /api/feedback': pub('anyone may send feedback, from any page; rate-limited'),
  'POST /api/feedback/threads/:id': pub("needs the thread's reply key"),
  'POST /api/feedback/replies': pub("needs the thread's reply key"),
  'GET /api/feedback/admin': feedback,
  'GET /api/feedback/admin/:id': feedback,
  'GET /api/feedback/admin/:id/screenshot/:message': feedback,
  'PUT /api/feedback/admin/:id/draft': feedback,
  'DELETE /api/feedback/admin/:id/draft': feedback,
  'POST /api/feedback/admin/:id/reply': { access: 'admin' },
  'POST /api/feedback/admin/:id/status': { access: 'admin' },
};
