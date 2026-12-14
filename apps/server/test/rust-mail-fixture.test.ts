/**
 * The emails the Rust server sends (`crates/ensydo-server/src/mail.rs`) as TS renders them: the
 * Rust server's templates and its HTML (`mailHtml`) must come out byte for byte the same, so
 * `crates/ensydo-server/fixtures/mails.json` holds what `emailCode` and `emailHaveAccount` send
 * through a capturing sender, and the Rust tests compare. After changing a template or
 * mail-html.ts: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-mail` here, then `pnpm format`.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  emailChanged,
  emailCode,
  emailFeedbackReply,
  emailHaveAccount,
  emailInvitation,
  emailJoinInvitation,
  emailNewFeedback,
  emailPasswordReset,
  emailShareJoin,
  emailShareNotice,
  emailSignInAdded,
  emailTwoStepChanged,
  type MailSender,
} from '../src/mail';
import { MAIL_ICON_PNG } from '../src/mail-icon';

const FILE = new URL('../../../crates/ensydo-server/fixtures/mails.json', import.meta.url);
const APP_URL = 'https://app.example.test/';
const TO = 'person@example.test';
const FROM = 'friend@example.test';
const JOIN_LINK = 'https://app.example.test/join#token=abc';
const FEEDBACK_LINK = 'https://app.example.test/settings/feedback';
const LONG = `${'Thanks for the report, we looked at it. '.repeat(5)}\n\n\nSecond paragraph.`;

interface Mail {
  name: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

async function render(name: string, run: (send: MailSender) => Promise<void>): Promise<Mail> {
  let mail: Mail | undefined;
  await run(async (to, subject, text, html) => {
    mail = { name, to, subject, text, html: html ?? '' };
  });
  if (!mail) throw new Error(`${name}: nothing was sent`);
  return mail;
}

const SIGN_IN_ADDED = [
  ['passkey', 'en', 'Firefox · Android', true, 2],
  ['passkey', 'en', 'Firefox · Android', false, 1],
  ['api_key', 'de', 'Firefox · Android', true, 0],
  ['agent', 'de', null, true, 1],
  ['agent', 'en', null, false, 3],
] as const;

function renderSignInAdded([
  kind,
  locale,
  device,
  password,
  passkeys,
]: (typeof SIGN_IN_ADDED)[number]) {
  const name = `sign_in_added ${kind} ${locale} ${device ? 'device' : 'nodevice'} ${password ? 'password' : 'nopassword'} ${passkeys}`;
  return render(name, (send) =>
    emailSignInAdded(send, new URL(APP_URL), TO, locale, {
      added: { kind },
      device,
      methods: { password, passkeys },
    }),
  );
}

async function fixture() {
  const url = new URL(APP_URL);
  return {
    appUrl: APP_URL,
    iconSha256: createHash('sha256').update(Buffer.from(MAIL_ICON_PNG, 'base64')).digest('hex'),
    mails: [
      await render('email_code signup en', (s) => emailCode(s, url, TO, '012345', 'signup', 'en')),
      await render('email_code signup de', (s) => emailCode(s, url, TO, '012345', 'signup', 'de')),
      await render('email_have_account en', (s) => emailHaveAccount(s, url, TO, 'en')),
      await render('email_have_account de', (s) => emailHaveAccount(s, url, TO, 'de')),
      ...(await Promise.all(
        (['list', 'group', 'watch'] as const).flatMap((what) =>
          (['en', 'de'] as const).map((locale) =>
            render(`email_invitation ${what} ${locale}`, (s) =>
              emailInvitation(s, url, { to: TO, locale, from: FROM, what }),
            ),
          ),
        ),
      )),
      ...(await Promise.all(
        (['list', 'group'] as const).flatMap((what) =>
          (['en', 'de'] as const).flatMap((locale) => [
            render(`email_share_join ${what} ${locale}`, (s) =>
              emailShareJoin(s, url, { to: TO, from: FROM, link: JOIN_LINK, locale, what }),
            ),
            render(`email_share_notice ${what} ${locale}`, (s) =>
              emailShareNotice(s, url, { to: TO, from: FROM, locale, what }),
            ),
          ]),
        ),
      )),
      ...(await Promise.all(SIGN_IN_ADDED.map(renderSignInAdded))),
      await render('new_feedback en', (s) =>
        emailNewFeedback(s, url, { email: TO, locale: 'en' }, FEEDBACK_LINK),
      ),
      await render('new_feedback de', (s) =>
        emailNewFeedback(s, url, { email: TO, locale: 'de' }, FEEDBACK_LINK),
      ),
      await render('feedback_reply en', (s) =>
        emailFeedbackReply(s, url, {
          to: TO,
          locale: 'en',
          text: 'Thanks!\n\nIt is fixed in 1.2.',
        }),
      ),
      await render('feedback_reply de', (s) =>
        emailFeedbackReply(s, url, {
          to: TO,
          locale: 'de-AT',
          text: 'Danke!\n\nEs ist in 1.2 behoben.',
        }),
      ),
      await render('feedback_reply long', (s) =>
        emailFeedbackReply(s, url, { to: TO, locale: 'en', text: LONG }),
      ),
      await render('join_invitation en', (s) =>
        emailJoinInvitation(s, url, {
          to: TO,
          from: 'Ann',
          link: JOIN_LINK,
          locale: 'en',
          android: false,
        }),
      ),
      await render('join_invitation de android', (s) =>
        emailJoinInvitation(s, url, {
          to: TO,
          from: 'Ann',
          link: JOIN_LINK,
          locale: 'de',
          android: true,
        }),
      ),
      await render('two_step_changed on en device', (s) =>
        emailTwoStepChanged(s, url, TO, 'en', true, 'Firefox · Android'),
      ),
      await render('two_step_changed off en nodevice', (s) =>
        emailTwoStepChanged(s, url, TO, 'en', false, null),
      ),
      await render('two_step_changed on de device', (s) =>
        emailTwoStepChanged(s, url, TO, 'de', true, 'Firefox · Android'),
      ),
      await render('two_step_changed off de nodevice', (s) =>
        emailTwoStepChanged(s, url, TO, 'de', false, ''),
      ),
      await render('password_reset en', (s) =>
        emailPasswordReset(s, url, 'per son+x@example.test', 'tok/en=1&x y', 'en'),
      ),
      await render('password_reset de', (s) =>
        emailPasswordReset(s, url, 'per son+x@example.test', 'tok/en=1&x y', 'de'),
      ),
      await render('email_changed en', (s) =>
        emailChanged(s, url, TO, 'new.address@example.test', 'en'),
      ),
      await render('email_changed de', (s) =>
        emailChanged(s, url, TO, 'new.address@example.test', 'de'),
      ),
    ],
  };
}

describe('the Rust server’s emails', () => {
  it('are what TS renders', async () => {
    const expected = await fixture();
    if (process.env.UPDATE_RUST_FIXTURES)
      writeFileSync(FILE, `${JSON.stringify(expected, null, 2)}\n`);
    expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(expected);
  });
});
