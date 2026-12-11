import nodemailer from 'nodemailer';
import { formatMoney } from '@ensydo/core';
import type { MailConfig } from './config';
import { withEmails } from './data-key';
import type { Sql } from './db';
import type { CodePurpose } from './email-codes';
import { MemoryCounter, SharedLimiter, type Counter } from './limits';
import { MAIL_ICON_CID, mailHtml, type MailContent } from './mail-html';
import { MAIL_ICON_PNG } from './mail-icon';
import { pool } from './pool';
import type { DueReminder } from './push';

/** Reminder emails in flight at once. */
export const EMAIL_CONCURRENCY = 8;

/** Sends one email: plain text, and an HTML part (mailHtml) when given. */
export type MailSender = (
  to: string,
  subject: string,
  text: string,
  html?: string,
) => Promise<void>;

/**
 * nodemailer waits 2 min to connect and 10 min on a silent socket; reminder emails run in the
 * reminder scheduler's tick, so a down SMTP server must fail fast. A URL's own query wins.
 */
const SMTP_TIMEOUTS = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 30_000 };

/** Through the instance's SMTP server (see MailConfig). */
export function smtpSender({ transport: options, from, replyTo }: MailConfig): MailSender {
  const transport = nodemailer.createTransport(
    typeof options === 'string'
      ? { ...SMTP_TIMEOUTS, url: options }
      : { ...SMTP_TIMEOUTS, ...options },
  );
  const icon = {
    filename: 'ensydo.png',
    content: Buffer.from(MAIL_ICON_PNG, 'base64'),
    contentType: 'image/png',
    cid: MAIL_ICON_CID,
    contentDisposition: 'inline' as const,
  };
  return async (to, subject, text, html) => {
    await transport.sendMail({
      from,
      ...(replyTo ? { replyTo } : {}),
      to,
      subject,
      text,
      ...(html ? { html, attachments: [icon] } : {}),
    });
  };
}

const TEXTS = {
  en: {
    subject: (n: number) => (n === 1 ? 'You have a reminder' : `You have ${n} reminders`),
    body: (link: string) =>
      `A reminder is due in your Ensydo app.\n\nOpen it: ${link}\n\n` +
      `Your tasks are end-to-end encrypted, so this email can't say what it is about. ` +
      `You can turn these emails off in Settings.`,
    html: (n: number, link: string, host: string): MailContent => ({
      lang: 'en',
      preview: n === 1 ? 'A reminder is due in Ensydo.' : `${n} reminders are due in Ensydo.`,
      heading: n === 1 ? 'You have a reminder' : `You have ${n} reminders`,
      paragraphs: [
        n === 1
          ? 'A reminder is due in your Ensydo app.'
          : `${n} reminders are due in your Ensydo app.`,
      ],
      button: { label: n === 1 ? 'Open the task' : 'Open Ensydo', href: link },
      notes: [
        `Your tasks are end-to-end encrypted, so this email can't say what it is about.`,
        `You can turn these emails off in Settings.`,
      ],
      footer: `Sent by Ensydo on ${host} because you turned on reminder emails.`,
    }),
  },
  de: {
    subject: (n: number) => (n === 1 ? 'Du hast eine Erinnerung' : `Du hast ${n} Erinnerungen`),
    body: (link: string) =>
      `In deiner Ensydo-App ist eine Erinnerung fällig.\n\nÖffnen: ${link}\n\n` +
      `Deine Aufgaben sind Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, ` +
      `worum es geht. Du kannst diese E-Mails in den Einstellungen abschalten.`,
    html: (n: number, link: string, host: string): MailContent => ({
      lang: 'de',
      preview:
        n === 1
          ? 'In Ensydo ist eine Erinnerung fällig.'
          : `In Ensydo sind ${n} Erinnerungen fällig.`,
      heading: n === 1 ? 'Du hast eine Erinnerung' : `Du hast ${n} Erinnerungen`,
      paragraphs: [
        n === 1
          ? 'In deiner Ensydo-App ist eine Erinnerung fällig.'
          : `In deiner Ensydo-App sind ${n} Erinnerungen fällig.`,
      ],
      button: { label: n === 1 ? 'Aufgabe öffnen' : 'Ensydo öffnen', href: link },
      notes: [
        `Deine Aufgaben sind Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, worum es geht.`,
        `Du kannst diese E-Mails in den Einstellungen abschalten.`,
      ],
      footer: `Von Ensydo auf ${host}, weil du Erinnerungen per E-Mail eingeschaltet hast.`,
    }),
  },
};

/** Reminder emails per user and hour; more reminders still go by push, not by email. */
export const REMINDER_EMAILS_PER_HOUR = 20;
/**
 * Reminder emails per user and UTC day (Settings says so). Past it, reminders are skipped for
 * email (push still goes), not held back: the next day starts over.
 */
export const REMINDER_EMAILS_PER_DAY = 50;
const DAY_MS = 24 * 60 * 60_000;
const reminderMailCount = new MemoryCounter();

/**
 * Emails users who turned reminder emails on about their due reminders: one email per user per
 * call, without content (the server can't read tasks). The link opens the task (one reminder)
 * or the app. Only to confirmed addresses (anyone can sign up with someone else's and have the
 * server mail it every tick), and at most REMINDER_EMAILS_PER_HOUR per user and
 * REMINDER_EMAILS_PER_DAY per user and UTC day (`counter`: the instances' shared one in main.ts).
 */
export async function emailReminders(
  sql: Sql,
  send: MailSender,
  appUrl: URL,
  due: Pick<DueReminder, 'user_id' | 'token' | 'fire_at'>[],
  counter: Counter = reminderMailCount,
  now = new Date(),
) {
  const perHour = new SharedLimiter(
    counter,
    'reminder-mail',
    REMINDER_EMAILS_PER_HOUR,
    60 * 60_000,
  );
  // The UTC date in the key, so the count starts over at midnight UTC whenever the first email
  // of the day went (a window may not outlive a day: PgCounter sweeps rows after one).
  const perDay = new SharedLimiter(
    counter,
    `reminder-mail-day:${now.toISOString().slice(0, 10)}`,
    REMINDER_EMAILS_PER_DAY,
    DAY_MS,
  );
  const byUser = new Map<string, typeof due>();
  for (const r of due) {
    const mine = byUser.get(r.user_id);
    if (mine) mine.push(r);
    else byUser.set(r.user_id, [r]);
  }
  const users = [...byUser.keys()];
  if (users.length === 0) return;
  const rows = withEmails(
    await sql<{ id: string; email: Buffer; locale: string }[]>`
      select id, email_enc as email, locale from users
      where id in ${sql(users)} and email_reminders and email_verified and email_enc is not null`,
  ) as { id: string; email: string; locale: string }[];
  let sent = 0;
  let skipped = 0;
  const sends = rows.map((u) => async () => {
    // The day only counts emails the hour let through.
    if (!(await perHour.take(u.id)) || !(await perDay.take(u.id))) {
      skipped++;
      return;
    }
    const mine = byUser.get(u.id)!;
    const count = new Set(mine.map((r) => r.token)).size;
    // One reminder: straight to the task. The server knows only its token, which the app
    // matches to the task. Several: the app.
    const one = count === 1 ? mine[0]! : null;
    const link = new URL('/', appUrl);
    if (one)
      link.search = new URLSearchParams({
        reminder: one.token,
        at: String(+one.fire_at),
      }).toString();
    const t = u.locale === 'de' ? TEXTS.de : TEXTS.en;
    try {
      await send(
        u.email,
        t.subject(count),
        t.body(link.href),
        mailHtml(t.html(count, link.href, appUrl.host)),
      );
      sent++;
    } catch (err) {
      // Not the address: it's personal data.
      console.warn('reminder email failed:', (err as Error).message);
    }
  });
  await pool(sends, EMAIL_CONCURRENCY);
  // A count only, so "I get no emails" can be checked in the logs without personal data.
  if (sent > 0) console.info(`reminder emails sent: ${sent}`);
  if (skipped > 0) console.info(`reminder emails skipped over the limit: ${skipped}`);
}

const RESET_TEXTS = {
  en: {
    subject: 'Reset your password',
    body: (link: string) =>
      `Someone (hopefully you) asked to reset the password of your Ensydo account.\n\n` +
      `Set a new password: ${link}\n\n` +
      `The link works once, for an hour. Have your recovery key ready: without it, your tasks can't be opened again, by anyone. ` +
      `If you didn't ask for this, ignore this email; your password stays as it is.`,
    html: (link: string, host: string): MailContent => ({
      lang: 'en',
      preview: 'Set a new password for your Ensydo account.',
      heading: 'Reset your password',
      paragraphs: [`Someone (hopefully you) asked to reset the password of your Ensydo account.`],
      button: { label: 'Set a new password', href: link },
      notes: [
        `The link works once, for an hour. Have your recovery key ready: without it, your tasks can't be opened again, by anyone.`,
        `If you didn't ask for this, ignore this email; your password stays as it is.`,
      ],
      footer: `Sent by Ensydo on ${host} because a password reset was asked for this address.`,
    }),
  },
  de: {
    subject: 'Passwort zurücksetzen',
    body: (link: string) =>
      `Jemand (hoffentlich du) möchte das Passwort deines Ensydo-Kontos zurücksetzen.\n\n` +
      `Neues Passwort festlegen: ${link}\n\n` +
      `Der Link funktioniert einmal, eine Stunde lang. Halte deinen Wiederherstellungsschlüssel ` +
      `bereit: Ohne ihn kann niemand deine Aufgaben je wieder öffnen. Wenn du das nicht warst, ignoriere diese E-Mail; ` +
      `dein Passwort bleibt, wie es ist.`,
    html: (link: string, host: string): MailContent => ({
      lang: 'de',
      preview: 'Lege ein neues Passwort für dein Ensydo-Konto fest.',
      heading: 'Passwort zurücksetzen',
      paragraphs: [
        `Jemand (hoffentlich du) möchte das Passwort deines Ensydo-Kontos zurücksetzen.`,
      ],
      button: { label: 'Neues Passwort festlegen', href: link },
      notes: [
        `Der Link funktioniert einmal, eine Stunde lang. Halte deinen Wiederherstellungsschlüssel bereit: Ohne ihn kann niemand deine Aufgaben je wieder öffnen.`,
        `Wenn du das nicht warst, ignoriere diese E-Mail; dein Passwort bleibt, wie es ist.`,
      ],
      footer: `Von Ensydo auf ${host}, weil für diese Adresse ein neues Passwort angefragt wurde.`,
    }),
  },
};

/**
 * Emails a password reset link. The token and email go in the fragment, so they never reach
 * a server's logs or another site as a referrer.
 */
export async function emailPasswordReset(
  send: MailSender,
  appUrl: URL,
  email: string,
  token: string,
  locale: string,
) {
  const link = new URL('/reset-password', appUrl);
  link.hash = new URLSearchParams({ token, email }).toString();
  const t = locale === 'de' ? RESET_TEXTS.de : RESET_TEXTS.en;
  await send(email, t.subject, t.body(link.href), mailHtml(t.html(link.href, appUrl.host)));
}

const INVITE_TEXTS = {
  en: {
    subject: (from: string) => `${from} invited you to a list`,
    body: (from: string, link: string) =>
      `${from} invited you to a shared list in your Ensydo app.\n\nOpen it to accept: ${link}\n\n` +
      `Lists are end-to-end encrypted, so this email can't say which one.`,
    html: (from: string, link: string, host: string): MailContent => ({
      lang: 'en',
      preview: `Open Ensydo to accept the invitation.`,
      heading: `${from} invited you to a list`,
      paragraphs: [`${from} wants to share a list with you in your Ensydo app.`],
      button: { label: 'Open Ensydo to accept', href: link },
      notes: [`Lists are end-to-end encrypted, so this email can't say which one.`],
      footer: `Sent by Ensydo on ${host} because someone shared a list with you.`,
    }),
  },
  de: {
    subject: (from: string) => `${from} hat dich zu einer Liste eingeladen`,
    body: (from: string, link: string) =>
      `${from} hat dich zu einer geteilten Liste in deiner Ensydo-App eingeladen.\n\n` +
      `Öffne sie, um anzunehmen: ${link}\n\n` +
      `Listen sind Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, welche.`,
    html: (from: string, link: string, host: string): MailContent => ({
      lang: 'de',
      preview: `Öffne Ensydo, um die Einladung anzunehmen.`,
      heading: `${from} hat dich zu einer Liste eingeladen`,
      paragraphs: [`${from} möchte eine Liste in deiner Ensydo-App mit dir teilen.`],
      button: { label: 'Ensydo öffnen und annehmen', href: link },
      notes: [
        `Listen sind Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, welche.`,
      ],
      footer: `Von Ensydo auf ${host}, weil jemand eine Liste mit dir geteilt hat.`,
    }),
  },
};

/** (6p0xZrPZ) An invitation to only watch: someone else's routine, read only */
const WATCH_INVITE_TEXTS = {
  en: {
    subject: (from: string) => `${from} invited you to watch`,
    body: (from: string, link: string) =>
      `${from} wants you to watch how they're doing, in your Ensydo app. ` +
      `You see it and its check-ins; you can't check in or change it.\n\nOpen it to accept: ${link}\n\n` +
      `It's end-to-end encrypted, so this email can't say what it is.`,
    html: (from: string, link: string, host: string): MailContent => ({
      lang: 'en',
      preview: `Open Ensydo to accept the invitation.`,
      heading: `${from} invited you to watch`,
      paragraphs: [
        `${from} wants you to watch how they're doing, in your Ensydo app.`,
        `You see it and its check-ins; you can't check in or change it.`,
      ],
      button: { label: 'Open Ensydo to accept', href: link },
      notes: [`It's end-to-end encrypted, so this email can't say what it is.`],
      footer: `Sent by Ensydo on ${host} because someone shared something with you.`,
    }),
  },
  de: {
    subject: (from: string) => `${from} lädt dich zum Zuschauen ein`,
    body: (from: string, link: string) =>
      `${from} möchte, dass du in deiner Ensydo-App siehst, wie es läuft. ` +
      `Du siehst es und die Check-ins, kannst aber nicht einchecken oder es ändern.\n\n` +
      `Öffne Ensydo, um anzunehmen: ${link}\n\n` +
      `Es ist Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, was es ist.`,
    html: (from: string, link: string, host: string): MailContent => ({
      lang: 'de',
      preview: `Öffne Ensydo, um die Einladung anzunehmen.`,
      heading: `${from} lädt dich zum Zuschauen ein`,
      paragraphs: [
        `${from} möchte, dass du in deiner Ensydo-App siehst, wie es läuft.`,
        `Du siehst es und die Check-ins, kannst aber nicht einchecken oder es ändern.`,
      ],
      button: { label: 'Ensydo öffnen und annehmen', href: link },
      notes: [
        `Es ist Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, was es ist.`,
      ],
      footer: `Von Ensydo auf ${host}, weil jemand etwas mit dir geteilt hat.`,
    }),
  },
};

const GROUP_INVITE_TEXTS = {
  en: {
    subject: (from: string) => `${from} invited you to a group`,
    body: (from: string, link: string) =>
      `${from} wants to add you to a group in your Ensydo app, to share lists with.\n\nOpen it to accept: ${link}\n\n` +
      `Groups are end-to-end encrypted, so this email can't say which one.`,
    html: (from: string, link: string, host: string): MailContent => ({
      lang: 'en',
      preview: `Open Ensydo to accept the invitation.`,
      heading: `${from} invited you to a group`,
      paragraphs: [`${from} wants to add you to a group in your Ensydo app, to share lists with.`],
      button: { label: 'Open Ensydo to accept', href: link },
      notes: [`Groups are end-to-end encrypted, so this email can't say which one.`],
      footer: `Sent by Ensydo on ${host} because someone invited you to a group.`,
    }),
  },
  de: {
    subject: (from: string) => `${from} hat dich zu einer Gruppe eingeladen`,
    body: (from: string, link: string) =>
      `${from} möchte dich in deiner Ensydo-App zu einer Gruppe hinzufügen, um Listen mit dir zu teilen.\n\n` +
      `Öffne Ensydo, um anzunehmen: ${link}\n\n` +
      `Gruppen sind Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, welche.`,
    html: (from: string, link: string, host: string): MailContent => ({
      lang: 'de',
      preview: `Öffne Ensydo, um die Einladung anzunehmen.`,
      heading: `${from} hat dich zu einer Gruppe eingeladen`,
      paragraphs: [
        `${from} möchte dich in deiner Ensydo-App zu einer Gruppe hinzufügen, um Listen mit dir zu teilen.`,
      ],
      button: { label: 'Ensydo öffnen und annehmen', href: link },
      notes: [
        `Gruppen sind Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, welche.`,
      ],
      footer: `Von Ensydo auf ${host}, weil jemand dich zu einer Gruppe eingeladen hat.`,
    }),
  },
};

/**
 * Tells a user that someone invited them to a list, or to a group, `what: 'group'` (gpdH6hma).
 * Without the name: the server can't read it. `locale` is the recipient's (users.locale).
 */
export async function emailInvitation(
  send: MailSender,
  appUrl: URL,
  invite: { to: string; locale: string; from: string; what?: 'list' | 'group' | 'watch' },
) {
  const sets =
    invite.what === 'group'
      ? GROUP_INVITE_TEXTS
      : invite.what === 'watch'
        ? WATCH_INVITE_TEXTS
        : INVITE_TEXTS;
  const t = invite.locale === 'de' ? sets.de : sets.en;
  const link = new URL('/', appUrl).href;
  await send(
    invite.to,
    t.subject(invite.from),
    t.body(invite.from, link),
    mailHtml(t.html(invite.from, link, appUrl.host)),
  );
}

const CODE_TEXTS = {
  en: {
    subject: (code: string) => `${code} is your Ensydo code`,
    why: {
      signup: 'to create your Ensydo account',
      change: 'to move your Ensydo account to this address',
      confirm: 'to confirm this address for your Ensydo account',
    },
    body: (code: string, why: string) =>
      `Your code ${why}:\n\n${code}\n\nType it where you asked for it. It works for 15 minutes. ` +
      `If you didn't ask for it, ignore this email: nothing happens without the code.`,
    html: (code: string, why: string, host: string): MailContent => ({
      lang: 'en',
      preview: `Your code ${why}.`,
      heading: 'Your Ensydo code',
      paragraphs: [`Your code ${why}. Type it where you asked for it.`],
      code,
      notes: [
        `It works for 15 minutes.`,
        `If you didn't ask for it, ignore this email: nothing happens without the code.`,
      ],
      footer: `Sent by Ensydo on ${host} because someone typed this address.`,
    }),
  },
  de: {
    subject: (code: string) => `${code} ist dein Ensydo-Code`,
    why: {
      signup: 'für dein neues Ensydo-Konto',
      change: 'für den Umzug deines Ensydo-Kontos auf diese Adresse',
      confirm: 'zum Bestätigen dieser Adresse für dein Ensydo-Konto',
    },
    body: (code: string, why: string) =>
      `Dein Code ${why}:\n\n${code}\n\nGib ihn dort ein, wo du ihn angefordert hast. Er gilt 15 ` +
      `Minuten. Wenn du ihn nicht angefordert hast, ignoriere diese E-Mail: ohne den Code passiert nichts.`,
    html: (code: string, why: string, host: string): MailContent => ({
      lang: 'de',
      preview: `Dein Code ${why}.`,
      heading: 'Dein Ensydo-Code',
      paragraphs: [`Dein Code ${why}. Gib ihn dort ein, wo du ihn angefordert hast.`],
      code,
      notes: [
        `Er gilt 15 Minuten.`,
        `Wenn du ihn nicht angefordert hast, ignoriere diese E-Mail: ohne den Code passiert nichts.`,
      ],
      footer: `Von Ensydo auf ${host}, weil jemand diese Adresse eingegeben hat.`,
    }),
  },
};

/** Mails a one-time code that proves the address (nLGOWYoo, email-codes.ts). */
export async function emailCode(
  send: MailSender,
  appUrl: URL,
  email: string,
  code: string,
  purpose: CodePurpose,
  locale: string,
) {
  const t = locale === 'de' ? CODE_TEXTS.de : CODE_TEXTS.en;
  const why = t.why[purpose];
  await send(email, t.subject(code), t.body(code, why), mailHtml(t.html(code, why, appUrl.host)));
}

const HAVE_ACCOUNT_TEXTS = {
  en: {
    subject: 'You already have an Ensydo account',
    body: (link: string) =>
      `Someone tried to create an Ensydo account with this address, but it already has one. ` +
      `Sign in instead; if you forgot the password, "Forgot password?" on the sign-in page sends ` +
      `a link to reset it.\n\n${link}\n\nIf it wasn't you, ignore this email.`,
    html: (link: string, host: string): MailContent => ({
      lang: 'en',
      preview: 'Sign in instead: this address already has an account.',
      heading: 'You already have an account',
      paragraphs: [
        `Someone tried to create an Ensydo account with this address, but it already has one. Sign in instead; if you forgot the password, "Forgot password?" on the sign-in page sends a link to reset it.`,
      ],
      button: { label: 'Sign in', href: link },
      notes: [`If it wasn't you, ignore this email.`],
      footer: `Sent by Ensydo on ${host} because this address was used to sign up.`,
    }),
  },
  de: {
    subject: 'Du hast schon ein Ensydo-Konto',
    body: (link: string) =>
      `Jemand wollte mit dieser Adresse ein Ensydo-Konto anlegen, aber sie hat schon eines. Melde ` +
      `dich stattdessen an; hast du das Passwort vergessen, schickt „Passwort vergessen?" auf der ` +
      `Anmeldeseite einen Link zum Zurücksetzen.\n\n${link}\n\nWarst du das nicht, ignoriere ` +
      `diese E-Mail.`,
    html: (link: string, host: string): MailContent => ({
      lang: 'de',
      preview: 'Melde dich stattdessen an: diese Adresse hat schon ein Konto.',
      heading: 'Du hast schon ein Konto',
      paragraphs: [
        `Jemand wollte mit dieser Adresse ein Ensydo-Konto anlegen, aber sie hat schon eines. Melde dich stattdessen an; hast du das Passwort vergessen, schickt „Passwort vergessen?" auf der Anmeldeseite einen Link zum Zurücksetzen.`,
      ],
      button: { label: 'Anmelden', href: link },
      notes: [`Warst du das nicht, ignoriere diese E-Mail.`],
      footer: `Von Ensydo auf ${host}, weil sich jemand mit dieser Adresse anmelden wollte.`,
    }),
  },
};

/** Sign-up with an address that has an account: this instead of a code (no enumeration). */
export async function emailHaveAccount(
  send: MailSender,
  appUrl: URL,
  email: string,
  locale: string,
) {
  const link = new URL('/', appUrl).href;
  const t = locale === 'de' ? HAVE_ACCOUNT_TEXTS.de : HAVE_ACCOUNT_TEXTS.en;
  await send(email, t.subject, t.body(link), mailHtml(t.html(link, appUrl.host)));
}

const CHANGED_TEXTS = {
  en: {
    subject: 'Your Ensydo email was changed',
    body: (to: string, link: string) =>
      `Your Ensydo account signs in with ${to} now, not with this address. It was changed with ` +
      `the account's password and a code sent to ${to}.\n\nIf that wasn't you, ask the ` +
      `server's admin.\n\n${link}`,
    html: (to: string, link: string, host: string): MailContent => ({
      lang: 'en',
      preview: `Your account signs in with ${to} now.`,
      heading: 'Your email was changed',
      paragraphs: [
        `Your Ensydo account signs in with ${to} now, not with this address. It was changed with the account's password and a code sent to ${to}.`,
      ],
      button: { label: 'Open Ensydo', href: link },
      notes: [`If that wasn't you, ask the server's admin.`],
      footer: `Sent by Ensydo on ${host} to the address your account had until now.`,
    }),
  },
  de: {
    subject: 'Deine Ensydo-E-Mail-Adresse wurde geändert',
    body: (to: string, link: string) =>
      `Dein Ensydo-Konto meldet sich jetzt mit ${to} an, nicht mehr mit dieser Adresse. Geändert ` +
      `wurde das mit dem Passwort des Kontos und einem Code, der an ${to} ging.\n\nWarst du das ` +
      `nicht, wende dich an den Admin des Servers.\n\n${link}`,
    html: (to: string, link: string, host: string): MailContent => ({
      lang: 'de',
      preview: `Dein Konto meldet sich jetzt mit ${to} an.`,
      heading: 'Deine E-Mail-Adresse wurde geändert',
      paragraphs: [
        `Dein Ensydo-Konto meldet sich jetzt mit ${to} an, nicht mehr mit dieser Adresse. Geändert wurde das mit dem Passwort des Kontos und einem Code, der an ${to} ging.`,
      ],
      button: { label: 'Ensydo öffnen', href: link },
      notes: [`Warst du das nicht, wende dich an den Admin des Servers.`],
      footer: `Von Ensydo auf ${host} an die Adresse, die dein Konto bisher hatte.`,
    }),
  },
};

/** Tells the account's old address that it moved to `to` (nLGOWYoo). */
export async function emailChanged(
  send: MailSender,
  appUrl: URL,
  email: string,
  to: string,
  locale: string,
) {
  const link = new URL('/', appUrl).href;
  const t = locale === 'de' ? CHANGED_TEXTS.de : CHANGED_TEXTS.en;
  await send(email, t.subject, t.body(to, link), mailHtml(t.html(to, link, appUrl.host)));
}

const JOIN_TEXTS = {
  en: {
    subject: (from: string) => `${from} invited you to Ensydo`,
    body: (from: string, host: string, link: string) =>
      `${from} invited you to Ensydo on ${host}: end-to-end encrypted tasks you can share.\n\n` +
      `Create your account: ${link}\n\n` +
      `The link works once, for 14 days, with any email address. If you didn't expect this, ` +
      `ignore this email: nothing happens without the link.`,
    html: (from: string, host: string, link: string): MailContent => ({
      lang: 'en',
      preview: `End-to-end encrypted tasks you can share. Create your account.`,
      heading: `${from} invited you to Ensydo`,
      paragraphs: [
        `Ensydo is a task app for you and the people you share lists with. ` +
          `Everything is end-to-end encrypted: not even the server's admin can read your tasks.`,
        `${from} invited you to join on ${host}.`,
      ],
      button: { label: 'Create your account', href: link },
      notes: [
        `The link works once, for 14 days, with any email address.`,
        `If you didn't expect this, ignore this email: nothing happens without the link.`,
      ],
      footer: `Sent by Ensydo on ${host} on behalf of ${from}.`,
    }),
  },
  de: {
    subject: (from: string) => `${from} hat dich zu Ensydo eingeladen`,
    body: (from: string, host: string, link: string) =>
      `${from} hat dich zu Ensydo auf ${host} eingeladen: Ende-zu-Ende-verschlüsselte Aufgaben, ` +
      `die du teilen kannst.\n\nKonto erstellen: ${link}\n\n` +
      `Der Link funktioniert einmal, 14 Tage lang, mit jeder E-Mail-Adresse. Wenn du damit nicht ` +
      `gerechnet hast, ignoriere diese E-Mail: Ohne den Link passiert nichts.`,
    html: (from: string, host: string, link: string): MailContent => ({
      lang: 'de',
      preview: `Ende-zu-Ende-verschlüsselte Aufgaben, die du teilen kannst. Erstelle dein Konto.`,
      heading: `${from} hat dich zu Ensydo eingeladen`,
      paragraphs: [
        `Ensydo ist eine Aufgaben-App für dich und die Menschen, mit denen du Listen teilst. ` +
          `Alles ist Ende-zu-Ende-verschlüsselt: Nicht einmal der Admin des Servers kann deine ` +
          `Aufgaben lesen.`,
        `${from} lädt dich ein, auf ${host} mitzumachen.`,
      ],
      button: { label: 'Konto erstellen', href: link },
      notes: [
        `Der Link funktioniert einmal, 14 Tage lang, mit jeder E-Mail-Adresse.`,
        `Wenn du damit nicht gerechnet hast, ignoriere diese E-Mail: Ohne den Link passiert nichts.`,
      ],
      footer: `Von Ensydo auf ${host}, im Auftrag von ${from}.`,
    }),
  },
};

const SHARE_JOIN_TEXTS = {
  en: {
    subject: (from: string) => `${from} wants to share a list with you`,
    body: (from: string, host: string, link: string) =>
      `${from} wants to share a list with you in Ensydo on ${host}: end-to-end encrypted tasks ` +
      `you can share.\n\nCreate your account with this email address, and the list is ` +
      `there for you to accept: ${link}\n\n` +
      `The link works for 14 days. Lists are end-to-end encrypted, so this email can't say ` +
      `which one. If you didn't expect this, ignore this email: nothing happens without the link.`,
    html: (from: string, host: string, link: string): MailContent => ({
      lang: 'en',
      preview: `Create your account and the list is there for you to accept.`,
      heading: `${from} wants to share a list with you`,
      paragraphs: [
        `Ensydo is a task app for you and the people you share lists with. ` +
          `Everything is end-to-end encrypted: not even the server's admin can read your tasks.`,
        `Create your account on ${host} with this email address, and the list is there for you ` +
          `to accept.`,
      ],
      button: { label: 'Create your account', href: link },
      notes: [
        `The link works for 14 days.`,
        `Lists are end-to-end encrypted, so this email can't say which one.`,
        `If you didn't expect this, ignore this email: nothing happens without the link.`,
      ],
      footer: `Sent by Ensydo on ${host} on behalf of ${from}.`,
    }),
  },
  de: {
    subject: (from: string) => `${from} möchte eine Liste mit dir teilen`,
    body: (from: string, host: string, link: string) =>
      `${from} möchte in Ensydo auf ${host} eine Liste mit dir teilen: Ende-zu-Ende-` +
      `verschlüsselte Aufgaben, die du teilen kannst.\n\nErstelle dein Konto mit dieser ` +
      `E-Mail-Adresse, dann wartet die Liste darauf, dass du sie annimmst: ${link}\n\n` +
      `Der Link funktioniert 14 Tage lang. Listen sind Ende-zu-Ende-verschlüsselt, deshalb kann ` +
      `diese E-Mail nicht sagen, welche. Wenn du damit nicht gerechnet hast, ignoriere diese ` +
      `E-Mail: Ohne den Link passiert nichts.`,
    html: (from: string, host: string, link: string): MailContent => ({
      lang: 'de',
      preview: `Erstelle dein Konto, dann wartet die Liste darauf, dass du sie annimmst.`,
      heading: `${from} möchte eine Liste mit dir teilen`,
      paragraphs: [
        `Ensydo ist eine Aufgaben-App für dich und die Menschen, mit denen du Listen teilst. ` +
          `Alles ist Ende-zu-Ende-verschlüsselt: Nicht einmal der Admin des Servers kann deine ` +
          `Aufgaben lesen.`,
        `Erstelle dein Konto auf ${host} mit dieser E-Mail-Adresse, dann wartet die Liste ` +
          `darauf, dass du sie annimmst.`,
      ],
      button: { label: 'Konto erstellen', href: link },
      notes: [
        `Der Link funktioniert 14 Tage lang.`,
        `Listen sind Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, welche.`,
        `Wenn du damit nicht gerechnet hast, ignoriere diese E-Mail: Ohne den Link passiert nichts.`,
      ],
      footer: `Von Ensydo auf ${host}, im Auftrag von ${from}.`,
    }),
  },
};

const GROUP_JOIN_TEXTS = {
  en: {
    subject: (from: string) => `${from} wants to add you to a group`,
    body: (from: string, host: string, link: string) =>
      `${from} wants to add you to a group in Ensydo on ${host}: end-to-end encrypted tasks ` +
      `you can share.\n\nCreate your account with this email address, and then the group waits ` +
      `for you to accept: ${link}\n\n` +
      `The link works for 14 days. Groups are end-to-end encrypted, so this email can't say ` +
      `which one. If you didn't expect this, ignore this email: nothing happens without the link.`,
    html: (from: string, host: string, link: string): MailContent => ({
      lang: 'en',
      preview: `Create your account and then the group waits for you to accept.`,
      heading: `${from} wants to add you to a group`,
      paragraphs: [
        `Ensydo is a task app for you and the people you share lists with. ` +
          `Everything is end-to-end encrypted: not even the server's admin can read your tasks.`,
        `Create your account on ${host} with this email address, and then the group waits for ` +
          `you to accept.`,
      ],
      button: { label: 'Create your account', href: link },
      notes: [
        `The link works for 14 days.`,
        `Groups are end-to-end encrypted, so this email can't say which one.`,
        `If you didn't expect this, ignore this email: nothing happens without the link.`,
      ],
      footer: `Sent by Ensydo on ${host} on behalf of ${from}.`,
    }),
  },
  de: {
    subject: (from: string) => `${from} möchte dich zu einer Gruppe hinzufügen`,
    body: (from: string, host: string, link: string) =>
      `${from} möchte dich in Ensydo auf ${host} zu einer Gruppe hinzufügen: Ende-zu-Ende-` +
      `verschlüsselte Aufgaben, die du teilen kannst.\n\nErstelle dein Konto mit dieser ` +
      `E-Mail-Adresse, dann wartet die Gruppe darauf, dass du sie annimmst: ${link}\n\n` +
      `Der Link funktioniert 14 Tage lang. Gruppen sind Ende-zu-Ende-verschlüsselt, deshalb kann ` +
      `diese E-Mail nicht sagen, welche. Wenn du damit nicht gerechnet hast, ignoriere diese ` +
      `E-Mail: Ohne den Link passiert nichts.`,
    html: (from: string, host: string, link: string): MailContent => ({
      lang: 'de',
      preview: `Erstelle dein Konto, dann wartet die Gruppe darauf, dass du sie annimmst.`,
      heading: `${from} möchte dich zu einer Gruppe hinzufügen`,
      paragraphs: [
        `Ensydo ist eine Aufgaben-App für dich und die Menschen, mit denen du Listen teilst. ` +
          `Alles ist Ende-zu-Ende-verschlüsselt: Nicht einmal der Admin des Servers kann deine ` +
          `Aufgaben lesen.`,
        `Erstelle dein Konto auf ${host} mit dieser E-Mail-Adresse, dann wartet die Gruppe ` +
          `darauf, dass du sie annimmst.`,
      ],
      button: { label: 'Konto erstellen', href: link },
      notes: [
        `Der Link funktioniert 14 Tage lang.`,
        `Gruppen sind Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, welche.`,
        `Wenn du damit nicht gerechnet hast, ignoriere diese E-Mail: Ohne den Link passiert nichts.`,
      ],
      footer: `Von Ensydo auf ${host}, im Auftrag von ${from}.`,
    }),
  },
};

/**
 * A pending share's email to an address without an account (pending-shares.ts): a sign-up link
 * (`/join#token=`, the join page fills in the address). Only the inviter's address and this
 * server's name go in: nothing the inviter typed. Or to a group, `what: 'group'` (gpdH6hma).
 */
export async function emailShareJoin(
  send: MailSender,
  appUrl: URL,
  invite: { to: string; from: string; link: string; locale: string; what?: 'list' | 'group' },
) {
  const sets = invite.what === 'group' ? GROUP_JOIN_TEXTS : SHARE_JOIN_TEXTS;
  const t = invite.locale === 'de' ? sets.de : sets.en;
  await send(
    invite.to,
    t.subject(invite.from),
    t.body(invite.from, appUrl.host, invite.link),
    mailHtml(t.html(invite.from, appUrl.host, invite.link)),
  );
}

/**
 * A pending share's notice to an account whose address isn't confirmed (audit 04-02): no link.
 * Anyone can sign up with someone else's address, so a confirmation link here, sent because a
 * person they know shared something, would confirm the address for whoever signed up with it.
 * The address is confirmed only with a code the account asks for itself (QTz8rUC7).
 */
const SHARE_NOTICE_TEXTS = {
  en: {
    subject: (from: string) => `${from} wants to share a list with you: confirm your email`,
    body: (from: string) =>
      `${from} wants to share a list with you in your Ensydo app. People can share lists with ` +
      `you once your email is confirmed: open Ensydo and confirm your email in Settings.\n\n` +
      `If you don't have an Ensydo account, ignore this email.`,
    html: (from: string, host: string): MailContent => ({
      lang: 'en',
      preview: 'Confirm your email so people can share lists with you.',
      heading: `${from} wants to share a list with you`,
      paragraphs: [
        `People can share lists with you once your email is confirmed: open Ensydo and confirm your email in Settings.`,
      ],
      notes: [`If you don't have an Ensydo account, ignore this email.`],
      footer: `Sent by Ensydo on ${host} because someone wants to share a list with you.`,
    }),
  },
  de: {
    subject: (from: string) =>
      `${from} möchte eine Liste mit dir teilen: Bestätige deine E-Mail-Adresse`,
    body: (from: string) =>
      `${from} möchte eine Liste in deiner Ensydo-App mit dir teilen. Andere können Listen mit ` +
      `dir teilen, sobald deine E-Mail-Adresse bestätigt ist: Öffne Ensydo und bestätige deine ` +
      `E-Mail-Adresse in den Einstellungen.\n\nWenn du kein Ensydo-Konto hast, ignoriere diese E-Mail.`,
    html: (from: string, host: string): MailContent => ({
      lang: 'de',
      preview: 'Bestätige deine E-Mail-Adresse, damit andere Listen mit dir teilen können.',
      heading: `${from} möchte eine Liste mit dir teilen`,
      paragraphs: [
        `Andere können Listen mit dir teilen, sobald deine E-Mail-Adresse bestätigt ist: Öffne Ensydo und bestätige deine E-Mail-Adresse in den Einstellungen.`,
      ],
      notes: [`Wenn du kein Ensydo-Konto hast, ignoriere diese E-Mail.`],
      footer: `Von Ensydo auf ${host}, weil jemand eine Liste mit dir teilen möchte.`,
    }),
  },
};

const GROUP_NOTICE_TEXTS = {
  en: {
    subject: (from: string) => `${from} wants to add you to a group: confirm your email`,
    body: (from: string) =>
      `${from} wants to add you to a group in your Ensydo app. People can add you to groups once ` +
      `your email is confirmed: open Ensydo and confirm your email in Settings.\n\n` +
      `If you don't have an Ensydo account, ignore this email.`,
    html: (from: string, host: string): MailContent => ({
      lang: 'en',
      preview: 'Confirm your email so people can add you to groups.',
      heading: `${from} wants to add you to a group`,
      paragraphs: [
        `People can add you to groups once your email is confirmed: open Ensydo and confirm your email in Settings.`,
      ],
      notes: [`If you don't have an Ensydo account, ignore this email.`],
      footer: `Sent by Ensydo on ${host} because someone wants to add you to a group.`,
    }),
  },
  de: {
    subject: (from: string) =>
      `${from} möchte dich zu einer Gruppe hinzufügen: Bestätige deine E-Mail-Adresse`,
    body: (from: string) =>
      `${from} möchte dich in deiner Ensydo-App zu einer Gruppe hinzufügen. Andere können dich zu ` +
      `Gruppen hinzufügen, sobald deine E-Mail-Adresse bestätigt ist: Öffne Ensydo und bestätige ` +
      `deine E-Mail-Adresse in den Einstellungen.\n\nWenn du kein Ensydo-Konto hast, ignoriere diese E-Mail.`,
    html: (from: string, host: string): MailContent => ({
      lang: 'de',
      preview: 'Bestätige deine E-Mail-Adresse, damit andere dich zu Gruppen hinzufügen können.',
      heading: `${from} möchte dich zu einer Gruppe hinzufügen`,
      paragraphs: [
        `Andere können dich zu Gruppen hinzufügen, sobald deine E-Mail-Adresse bestätigt ist: Öffne Ensydo und bestätige deine E-Mail-Adresse in den Einstellungen.`,
      ],
      notes: [`Wenn du kein Ensydo-Konto hast, ignoriere diese E-Mail.`],
      footer: `Von Ensydo auf ${host}, weil jemand dich zu einer Gruppe hinzufügen möchte.`,
    }),
  },
};

/** A pending share's email to an account whose address isn't confirmed: who wants to share, no link. Or a group, `what: 'group'` (gpdH6hma). */
export async function emailShareNotice(
  send: MailSender,
  appUrl: URL,
  invite: { to: string; from: string; locale: string; what?: 'list' | 'group' },
) {
  const sets = invite.what === 'group' ? GROUP_NOTICE_TEXTS : SHARE_NOTICE_TEXTS;
  const t = invite.locale === 'de' ? sets.de : sets.en;
  await send(
    invite.to,
    t.subject(invite.from),
    t.body(invite.from),
    mailHtml(t.html(invite.from, appUrl.host)),
  );
}

/** The Android app's download page (routes/android), for a join invitation when it's offered */
const JOIN_ANDROID = {
  en: (page: string) => `On Android? Create your account first, then get the app: ${page}`,
  de: (page: string) => `Auf Android? Erstelle zuerst dein Konto, dann hol dir die App: ${page}`,
};

/**
 * Emails an admin's invitation to create an account (invitations.ts); `from` is the inviter. With
 * `android` (the server offers the app, ANDROID_RELEASES), it says where to get the app.
 */
export async function emailJoinInvitation(
  send: MailSender,
  appUrl: URL,
  invite: { to: string; from: string; link: string; locale: string; android?: boolean },
) {
  const lang = invite.locale === 'de' ? 'de' : 'en';
  const t = JOIN_TEXTS[lang];
  const android = invite.android ? JOIN_ANDROID[lang](new URL('/android', appUrl).href) : undefined;
  const html = t.html(invite.from, appUrl.host, invite.link);
  if (android) html.notes.unshift(android);
  await send(
    invite.to,
    t.subject(invite.from),
    t.body(invite.from, appUrl.host, invite.link) + (android ? `\n\n${android}` : ''),
    mailHtml(html),
  );
}

/** What a sign-in notice is about (emailSignInAdded). */
export interface SignInAdded {
  /** A passkey, an API key, or an agent that paired */
  added: { kind: 'passkey' } | { kind: 'api_key' } | { kind: 'agent' };
  /** The coarse device name ("Firefox · Android"), when known */
  device: string | null;
  /** How the account signs in now */
  methods: { password: boolean; passkeys: number };
}

const ADDED_TEXTS = {
  en: {
    subject: 'A new way to sign in to your Ensydo account',
    what: (n: SignInAdded) =>
      n.added.kind === 'passkey'
        ? `A passkey was added to your Ensydo account`
        : n.added.kind === 'api_key'
          ? `An API key was added to your Ensydo account`
          : `An agent was connected to your Ensydo account`,
    device: (d: string) => ` (from ${d})`,
    now: (m: SignInAdded['methods']) =>
      `Your account signs in with: ${[
        ...(m.password ? ['your password'] : []),
        ...(m.passkeys ? [m.passkeys === 1 ? '1 passkey' : `${m.passkeys} passkeys`] : []),
      ].join(', ')}.`,
    notYou: `If this wasn't you, remove it in Settings › Privacy & security, sign out your other devices there and change your password.`,
    notYouAgents: `If this wasn't you, remove it in Settings › External access, sign out your other devices in Settings › Privacy & security and change your password.`,
    button: 'Review sign-in methods',
    buttonAgents: 'Review agents and API keys',
    preview: 'Check that it was you.',
    footer: (host: string) =>
      `Sent by Ensydo on ${host} because a sign-in method was added to your account.`,
  },
  de: {
    subject: 'Eine neue Anmeldemöglichkeit für dein Ensydo-Konto',
    what: (n: SignInAdded) =>
      n.added.kind === 'passkey'
        ? `Deinem Ensydo-Konto wurde ein Passkey hinzugefügt`
        : n.added.kind === 'api_key'
          ? `Deinem Ensydo-Konto wurde ein API-Schlüssel hinzugefügt`
          : `Mit deinem Ensydo-Konto wurde ein Agent verbunden`,
    device: (d: string) => ` (von ${d})`,
    now: (m: SignInAdded['methods']) =>
      `Dein Konto meldet sich an mit: ${[
        ...(m.password ? ['deinem Passwort'] : []),
        ...(m.passkeys ? [m.passkeys === 1 ? '1 Passkey' : `${m.passkeys} Passkeys`] : []),
      ].join(', ')}.`,
    notYou: `Wenn du das nicht warst, entferne es unter Einstellungen › Datenschutz & Sicherheit, melde dort deine anderen Geräte ab und ändere dein Passwort.`,
    notYouAgents: `Wenn du das nicht warst, entferne es unter Einstellungen › Externer Zugriff, melde unter Einstellungen › Datenschutz & Sicherheit deine anderen Geräte ab und ändere dein Passwort.`,
    button: 'Anmeldemöglichkeiten ansehen',
    buttonAgents: 'Agenten und API-Schlüssel ansehen',
    preview: 'Prüfe, ob du das warst.',
    footer: (host: string) =>
      `Von Ensydo auf ${host}, weil deinem Konto eine Anmeldemöglichkeit hinzugefügt wurde.`,
  },
};

/**
 * Tells the user that a way into their account was added: a passkey, a linked login, an API key
 * or a paired agent.
 */
export async function emailSignInAdded(
  send: MailSender,
  appUrl: URL,
  email: string,
  locale: string,
  notice: SignInAdded,
) {
  const lang = locale === 'de' ? 'de' : 'en';
  const t = ADDED_TEXTS[lang];
  const agents = notice.added.kind === 'api_key' || notice.added.kind === 'agent';
  const link = new URL(agents ? '/settings/agents' : '/settings/privacy', appUrl).href;
  const [notYou, button] = agents ? [t.notYouAgents, t.buttonAgents] : [t.notYou, t.button];
  const first = `${t.what(notice)}${notice.device ? t.device(notice.device) : ''}.`;
  const now = t.now(notice.methods);
  await send(
    email,
    t.subject,
    `${first}\n\n${now}\n\n${notYou}\n\n${button}: ${link}`,
    mailHtml({
      lang,
      preview: t.preview,
      heading: t.subject,
      paragraphs: [first, now],
      button: { label: button, href: link },
      notes: [notYou],
      footer: t.footer(appUrl.host),
    }),
  );
}

const TWO_STEP_TEXTS = {
  en: {
    subject: (on: boolean) =>
      on
        ? 'Two-factor authentication is on for your Ensydo account'
        : 'Two-factor authentication was turned off',
    what: (on: boolean, device: string | null) =>
      (on
        ? 'Two-factor authentication was turned on for your Ensydo account: signing in with your password now also asks for a code from your authenticator app'
        : 'Two-factor authentication was turned off for your Ensydo account: your password alone signs in again') +
      (device ? ` (from ${device}).` : '.'),
    notYou: `If this wasn't you, sign out your other devices in Settings › Privacy & security and change your password.`,
    button: 'Review sign-in methods',
    preview: 'Check that it was you.',
    footer: (host: string) => `Sent by Ensydo on ${host} because your account's sign-in changed.`,
  },
  de: {
    subject: (on: boolean) =>
      on
        ? 'Die Zwei-Faktor-Authentifizierung ist für dein Ensydo-Konto an'
        : 'Die Zwei-Faktor-Authentifizierung wurde ausgeschaltet',
    what: (on: boolean, device: string | null) =>
      (on
        ? 'Für dein Ensydo-Konto wurde die Zwei-Faktor-Authentifizierung eingeschaltet: Die Anmeldung mit deinem Passwort fragt jetzt auch nach einem Code aus deiner Authenticator-App'
        : 'Für dein Ensydo-Konto wurde die Zwei-Faktor-Authentifizierung ausgeschaltet: Dein Passwort allein meldet wieder an') +
      (device ? ` (von ${device}).` : '.'),
    notYou: `Wenn du das nicht warst, melde unter Einstellungen › Datenschutz & Sicherheit deine anderen Geräte ab und ändere dein Passwort.`,
    button: 'Anmeldemöglichkeiten ansehen',
    preview: 'Prüfe, ob du das warst.',
    footer: (host: string) =>
      `Von Ensydo auf ${host}, weil sich die Anmeldung deines Kontos geändert hat.`,
  },
};

/** Tells the user that two-step sign-in was turned on or off (nLGOWYoo, decision 3 A). */
export async function emailTwoStepChanged(
  send: MailSender,
  appUrl: URL,
  email: string,
  locale: string,
  on: boolean,
  device: string | null,
) {
  const lang = locale === 'de' ? 'de' : 'en';
  const t = TWO_STEP_TEXTS[lang];
  const link = new URL('/settings/privacy', appUrl).href;
  const what = t.what(on, device);
  await send(
    email,
    t.subject(on),
    `${what}\n\n${t.notYou}\n\n${t.button}: ${link}`,
    mailHtml({
      lang,
      preview: t.preview,
      heading: t.subject(on),
      paragraphs: [what],
      button: { label: t.button, href: link },
      notes: [t.notYou],
      footer: t.footer(appUrl.host),
    }),
  );
}

const NEW_FEEDBACK_TEXTS = {
  en: {
    subject: 'New feedback in Ensydo',
    body: (link: string) =>
      `Someone sent feedback from the app. Read and answer it in Admin › Feedback:\n${link}`,
    html: (host: string, link: string): MailContent => ({
      lang: 'en',
      preview: 'Read it in Admin › Feedback.',
      heading: 'New feedback',
      paragraphs: ['Someone sent feedback from the app.'],
      button: { label: 'Open the inbox', href: link },
      notes: ['The message is only in the inbox, not in this email.'],
      footer: `Sent by Ensydo on ${host} to its admins.`,
    }),
  },
  de: {
    subject: 'Neues Feedback in Ensydo',
    body: (link: string) =>
      `Jemand hat Feedback aus der App geschickt. Lies und beantworte es unter Admin › Feedback:\n${link}`,
    html: (host: string, link: string): MailContent => ({
      lang: 'de',
      preview: 'Lies es unter Admin › Feedback.',
      heading: 'Neues Feedback',
      paragraphs: ['Jemand hat Feedback aus der App geschickt.'],
      button: { label: 'Posteingang öffnen', href: link },
      notes: ['Die Nachricht steht nur im Posteingang, nicht in dieser E-Mail.'],
      footer: `Von Ensydo auf ${host} an seine Admins.`,
    }),
  },
};

/**
 * Tells an admin that a new feedback thread came in (routes/feedback.ts): only a link to the
 * inbox, never the message.
 */
export async function emailNewFeedback(
  send: MailSender,
  appUrl: URL,
  admin: { email: string; locale: string },
  link: string,
) {
  const t = admin.locale === 'de' ? NEW_FEEDBACK_TEXTS.de : NEW_FEEDBACK_TEXTS.en;
  await send(admin.email, t.subject, t.body(link), mailHtml(t.html(appUrl.host, link)));
}

const FEEDBACK_REPLY_TEXTS = {
  en: {
    subject: 'The Ensydo team answered your feedback',
    where: 'To answer, open Ensydo: Settings › Feedback.',
    html: (host: string, text: string): MailContent => ({
      lang: 'en',
      preview: text.slice(0, 120),
      heading: 'The Ensydo team answered your feedback',
      paragraphs: text.split(/\n{2,}/),
      notes: ['To answer, open Ensydo: Settings › Feedback.'],
      footer: `Sent by Ensydo on ${host} because you sent feedback from the app.`,
    }),
  },
  de: {
    subject: 'Das Ensydo-Team hat auf dein Feedback geantwortet',
    where: 'Zum Antworten öffne Ensydo: Einstellungen › Feedback.',
    html: (host: string, text: string): MailContent => ({
      lang: 'de',
      preview: text.slice(0, 120),
      heading: 'Das Ensydo-Team hat auf dein Feedback geantwortet',
      paragraphs: text.split(/\n{2,}/),
      notes: ['Zum Antworten öffne Ensydo: Einstellungen › Feedback.'],
      footer: `Von Ensydo auf ${host}, weil du Feedback aus der App geschickt hast.`,
    }),
  },
};

/** The team's reply to someone's feedback, to the address they have (account or typed in). */
export async function emailFeedbackReply(
  send: MailSender,
  appUrl: URL,
  reply: { to: string; locale: string; text: string },
) {
  const t = reply.locale.startsWith('de') ? FEEDBACK_REPLY_TEXTS.de : FEEDBACK_REPLY_TEXTS.en;
  await send(
    reply.to,
    t.subject,
    `${reply.text}\n\n${t.where}`,
    mailHtml(t.html(appUrl.host, reply.text)),
  );
}

/** The trial's mails (trial.ts): when it starts, three days before its end, on its end, the day before the server copy goes. */
export type TrialMail = 'welcome' | 'ending' | 'ended' | 'deleting';

interface TrialFacts {
  /** The trial's last moment */
  until: Date;
  /** When the server copy goes, if no plan is chosen by then */
  deletes: Date;
  prices: { id: 'month' | 'year'; amount: number; currency: string }[];
}

/** "1 December": the server doesn't know the person's time zone, so the date is UTC's. */
const trialDay = (d: Date, lang: 'en' | 'de') =>
  new Intl.DateTimeFormat(lang === 'de' ? 'de-DE' : 'en-GB', {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(d);

const money = (p: TrialFacts['prices'][number], lang: 'en' | 'de') =>
  formatMoney(p.amount, p.currency, lang === 'de' ? 'de-DE' : 'en-GB');

/** "4 € a month or 40 € a year" (empty without prices) */
function priceLine(prices: TrialFacts['prices'], lang: 'en' | 'de'): string {
  const month = prices.find((p) => p.id === 'month');
  const year = prices.find((p) => p.id === 'year');
  const parts = [
    month && (lang === 'de' ? `${money(month, lang)} im Monat` : `${money(month, lang)} a month`),
    year && (lang === 'de' ? `${money(year, lang)} im Jahr` : `${money(year, lang)} a year`),
  ].filter(Boolean);
  return parts.join(lang === 'de' ? ' oder ' : ' or ');
}

interface TrialText {
  subject: string;
  preview: string;
  paragraphs: string[];
  notes: string[];
}

const TRIAL_TEXTS: Record<
  'en' | 'de',
  (kind: TrialMail, until: string, deletes: string, prices: string) => TrialText
> = {
  en: (kind, until, deletes, prices) =>
    ({
      welcome: {
        subject: 'Welcome to Ensydo Sync',
        preview: `Your tasks sync between your devices, free until ${until}.`,
        paragraphs: [
          `Your tasks now sync between your devices, free until ${until}.`,
          'To add your phone or another computer, open Ensydo there and log in with this email.',
        ],
        notes: [
          `Already sure? You can choose a plan now${prices ? `, ${prices}` : ''}. It starts when your free days end, so you lose none of them.`,
        ],
      },
      ending: {
        subject: `Your free sync ends on ${until}`,
        preview: 'Choose a plan to keep your devices in sync.',
        paragraphs: [
          `Your free days of Ensydo Sync end on ${until}. To keep your devices in sync, choose a plan${prices ? `: ${prices}` : ''}.`,
        ],
        notes: [
          `If you don't, your tasks stay on your devices. Sync pauses, and the copy on our server is deleted on ${deletes}.`,
        ],
      },
      ended: {
        subject: 'Sync is paused; your tasks are safe on your devices',
        preview: `The copy on our server is deleted on ${deletes} unless you choose a plan.`,
        paragraphs: [
          'Your free days of Ensydo Sync are over, so your devices no longer sync. Your tasks stay on each of them, and changes stay on the device they were made on.',
          `Choose a plan${prices ? ` (${prices})` : ''} and they sync again, with everything changed meanwhile.`,
        ],
        notes: [`Without a plan, the copy on our server is deleted on ${deletes}.`],
      },
      deleting: {
        subject: 'Your tasks leave our server tomorrow',
        preview: 'Choose a plan today to keep the copy on the server.',
        paragraphs: [
          `Your free sync ended on ${until}. Tomorrow, ${deletes}, the copy of your lists on our server is deleted.`,
          `Your tasks stay on your devices either way. With a plan${prices ? ` (${prices})` : ''} they sync again, and the server's copy comes back from them.`,
        ],
        notes: ['This is the last email about your free trial.'],
      },
    })[kind],
  de: (kind, until, deletes, prices) =>
    ({
      welcome: {
        subject: 'Willkommen bei Ensydo Sync',
        preview: `Deine Aufgaben synchronisieren sich zwischen deinen Geräten, kostenlos bis ${until}.`,
        paragraphs: [
          `Deine Aufgaben synchronisieren sich jetzt zwischen deinen Geräten, kostenlos bis ${until}.`,
          'Um dein Handy oder einen anderen Computer hinzuzufügen, öffne Ensydo dort und melde dich mit dieser E-Mail-Adresse an.',
        ],
        notes: [
          `Schon überzeugt? Du kannst jetzt schon einen Tarif wählen${prices ? `, ${prices}` : ''}. Er beginnt erst, wenn deine kostenlosen Tage enden, du verlierst also keinen.`,
        ],
      },
      ending: {
        subject: `Deine kostenlose Synchronisierung endet am ${until}`,
        preview: 'Wähle einen Tarif, damit deine Geräte synchron bleiben.',
        paragraphs: [
          `Deine kostenlosen Tage von Ensydo Sync enden am ${until}. Damit deine Geräte synchron bleiben, wähle einen Tarif${prices ? `: ${prices}` : ''}.`,
        ],
        notes: [
          `Wenn nicht, bleiben deine Aufgaben auf deinen Geräten. Die Synchronisierung pausiert, und die Kopie auf unserem Server wird am ${deletes} gelöscht.`,
        ],
      },
      ended: {
        subject: 'Die Synchronisierung pausiert; deine Aufgaben sind auf deinen Geräten sicher',
        preview: `Die Kopie auf unserem Server wird am ${deletes} gelöscht, wenn du keinen Tarif wählst.`,
        paragraphs: [
          'Deine kostenlosen Tage von Ensydo Sync sind vorbei, deine Geräte synchronisieren sich nicht mehr. Deine Aufgaben bleiben auf jedem von ihnen, und Änderungen bleiben auf dem Gerät, auf dem sie gemacht wurden.',
          `Wähle einen Tarif${prices ? ` (${prices})` : ''}, und sie synchronisieren sich wieder, mit allem, was sich inzwischen geändert hat.`,
        ],
        notes: [`Ohne Tarif wird die Kopie auf unserem Server am ${deletes} gelöscht.`],
      },
      deleting: {
        subject: 'Deine Aufgaben verlassen morgen unseren Server',
        preview: 'Wähle heute einen Tarif, damit die Kopie auf dem Server bleibt.',
        paragraphs: [
          `Deine kostenlose Synchronisierung endete am ${until}. Morgen, am ${deletes}, wird die Kopie deiner Listen auf unserem Server gelöscht.`,
          `Deine Aufgaben bleiben so oder so auf deinen Geräten. Mit einem Tarif${prices ? ` (${prices})` : ''} synchronisieren sie sich wieder, und die Kopie auf dem Server kommt von ihnen zurück.`,
        ],
        notes: ['Das ist die letzte E-Mail zu deinem kostenlosen Test.'],
      },
    })[kind],
};

/**
 * A mail of the person's own free trial (trial.ts): facts about it and one link to Settings › Plan
 * on the web, where a plan is chosen on every platform (Google Play allows pointing to other ways
 * to pay by email). No other advertising (§7 UWG needs consent for that). `locale`: users.locale.
 */
export async function emailTrial(
  send: MailSender,
  appUrl: URL,
  email: string,
  locale: string,
  kind: TrialMail,
  facts: TrialFacts,
) {
  const lang = locale === 'de' ? 'de' : 'en';
  const t = TRIAL_TEXTS[lang](
    kind,
    trialDay(facts.until, lang),
    trialDay(facts.deletes, lang),
    priceLine(facts.prices, lang),
  );
  const link = new URL('/settings/plan', appUrl).href;
  const button = lang === 'de' ? 'Tarif wählen' : 'Choose a plan';
  const footer =
    lang === 'de'
      ? `Von Ensydo auf ${appUrl.host}, zu deinem kostenlosen Test von Ensydo Sync.`
      : `Sent by Ensydo on ${appUrl.host} about your free trial of Ensydo Sync.`;
  await send(
    email,
    t.subject,
    [...t.paragraphs, ...t.notes, `${button}: ${link}`].join('\n\n'),
    mailHtml({
      lang,
      preview: t.preview,
      heading: t.subject,
      paragraphs: t.paragraphs,
      button: { label: button, href: link },
      notes: t.notes,
      footer,
    }),
  );
}
