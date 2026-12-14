//! Reminder emails: a port of `emailReminders` in `apps/server/src/mail.ts`, with its texts and
//! limits. One content-free email per user per call (the server can't read tasks), only to
//! confirmed addresses, within an hourly and a daily limit shared by all instances.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;
use std::time::SystemTime;

use deadpool_postgres::Pool;
use tokio::sync::Semaphore;
use tokio::task::JoinSet;
use url::Url;
use uuid::Uuid;

use super::BoxFuture;
use super::reminders::{DueReminder, ReminderMail};
use crate::data_key::DataKey;
use crate::error::ApiError;
use crate::limits::{PgCounter, SharedLimiter};
use crate::mail::{MailButton, MailContent, MailSender, mail_html};

/// mail.ts `EMAIL_CONCURRENCY`: reminder emails in flight at once.
pub const EMAIL_CONCURRENCY: usize = 8;
/// mail.ts `REMINDER_EMAILS_PER_HOUR`: reminder emails per user and hour; more reminders still
/// go by push, not by email.
pub const REMINDER_EMAILS_PER_HOUR: i32 = 20;
/// mail.ts `REMINDER_EMAILS_PER_DAY`: reminder emails per user and UTC day (Settings says so).
/// Past it, reminders are skipped for email (push still goes), not held back.
pub const REMINDER_EMAILS_PER_DAY: i32 = 50;
/// mail.ts `DAY_MS`.
const DAY_MS: i64 = 24 * 60 * 60_000;
/// The hour limiter's window.
const HOUR_MS: i64 = 60 * 60_000;

/// The text parts of one reminder email: mail.ts `TEXTS[locale]`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReminderTexts {
    /// `subject(n)`
    pub subject: String,
    /// `body(link)`
    pub body: String,
    /// `html(n, link, host)`
    pub html: MailContent,
}

/// mail.ts `TEXTS`: the subject, the plain text and the HTML content for `n` reminders (`en`,
/// and `de` for the locale `de`), linking to `link` on `host`.
#[must_use]
pub fn reminder_texts(locale: &str, n: usize, link: &str, host: &str) -> ReminderTexts {
    let one = n == 1;
    if locale == "de" {
        let heading = if one {
            "Du hast eine Erinnerung".to_owned()
        } else {
            format!("Du hast {n} Erinnerungen")
        };
        ReminderTexts {
            subject: heading.clone(),
            body: format!(
                "In deiner Ensydo-App ist eine Erinnerung fällig.\n\nÖffnen: {link}\n\n\
                 Deine Aufgaben sind Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, \
                 worum es geht. Du kannst diese E-Mails in den Einstellungen abschalten."
            ),
            html: MailContent {
                lang: "de".into(),
                preview: if one {
                    "In Ensydo ist eine Erinnerung fällig.".into()
                } else {
                    format!("In Ensydo sind {n} Erinnerungen fällig.")
                },
                heading,
                paragraphs: vec![if one {
                    "In deiner Ensydo-App ist eine Erinnerung fällig.".into()
                } else {
                    format!("In deiner Ensydo-App sind {n} Erinnerungen fällig.")
                }],
                code: None,
                button: Some(MailButton {
                    label: if one { "Aufgabe öffnen" } else { "Ensydo öffnen" }.into(),
                    href: link.into(),
                }),
                notes: vec![
                    "Deine Aufgaben sind Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, worum es geht.".into(),
                    "Du kannst diese E-Mails in den Einstellungen abschalten.".into(),
                ],
                footer: format!(
                    "Von Ensydo auf {host}, weil du Erinnerungen per E-Mail eingeschaltet hast."
                ),
            },
        }
    } else {
        let heading = if one {
            "You have a reminder".to_owned()
        } else {
            format!("You have {n} reminders")
        };
        ReminderTexts {
            subject: heading.clone(),
            body: format!(
                "A reminder is due in your Ensydo app.\n\nOpen it: {link}\n\n\
                 Your tasks are end-to-end encrypted, so this email can't say what it is about. \
                 You can turn these emails off in Settings."
            ),
            html: MailContent {
                lang: "en".into(),
                preview: if one {
                    "A reminder is due in Ensydo.".into()
                } else {
                    format!("{n} reminders are due in Ensydo.")
                },
                heading,
                paragraphs: vec![if one {
                    "A reminder is due in your Ensydo app.".into()
                } else {
                    format!("{n} reminders are due in your Ensydo app.")
                }],
                code: None,
                button: Some(MailButton {
                    label: if one { "Open the task" } else { "Open Ensydo" }.into(),
                    href: link.into(),
                }),
                notes: vec![
                    "Your tasks are end-to-end encrypted, so this email can't say what it is about.".into(),
                    "You can turn these emails off in Settings.".into(),
                ],
                footer: format!("Sent by Ensydo on {host} because you turned on reminder emails."),
            },
        }
    }
}

/// mail.ts `emailReminders`' link and count for one user's due reminders: the number of
/// distinct tokens, and the link, which opens the task for exactly one (`/?reminder=<token>&at=<ms>`,
/// the server knows only the token, which the app matches to the task) and the app otherwise.
#[must_use]
pub fn reminder_link(app_url: &Url, mine: &[DueReminder]) -> (usize, String) {
    let count = mine
        .iter()
        .map(|r| r.token.as_str())
        .collect::<BTreeSet<_>>()
        .len();
    let mut link = app_url.join("/").unwrap_or_else(|_| app_url.clone());
    link.set_query(None);
    link.set_fragment(None);
    if let (1, Some(one)) = (count, mine.first()) {
        link.query_pairs_mut()
            .append_pair("reminder", &one.token)
            .append_pair("at", &one.fire_at_ms.to_string());
    }
    (count, link.to_string())
}

/// What became of one user's email.
enum Outcome {
    Sent,
    Skipped,
    Failed,
}

/// Emails users who turned reminder emails on about their due reminders: `emailReminders`.
pub struct ReminderEmails {
    pool: Pool,
    mail: MailSender,
    app_url: Url,
    counter: PgCounter,
    data_key: Arc<DataKey>,
}

impl ReminderEmails {
    /// The emailer over the instance's mail, with the shared `counter` (main.ts passes the
    /// instances' shared one).
    #[must_use]
    pub const fn new(
        pool: Pool,
        mail: MailSender,
        app_url: Url,
        counter: PgCounter,
        data_key: Arc<DataKey>,
    ) -> Self {
        Self {
            pool,
            mail,
            app_url,
            counter,
            data_key,
        }
    }

    /// `emailReminders(sql, send, appUrl, due, counter, now)`: one email per user per call,
    /// without content. Only to confirmed addresses, and at most `REMINDER_EMAILS_PER_HOUR` per
    /// user and `REMINDER_EMAILS_PER_DAY` per user and UTC day. A failed send is logged without
    /// the address; a count of sent and skipped goes to the log, never an address.
    ///
    /// # Errors
    /// The database fails or an address can't be opened.
    pub async fn email_reminders(
        &self,
        due: &[DueReminder],
        now: SystemTime,
    ) -> Result<(), ApiError> {
        let mut by_user: BTreeMap<Uuid, Vec<DueReminder>> = BTreeMap::new();
        for r in due {
            by_user.entry(r.user_id).or_default().push(r.clone());
        }
        if by_user.is_empty() {
            return Ok(());
        }
        let per_hour = SharedLimiter::new(
            self.counter.clone(),
            "reminder-mail",
            REMINDER_EMAILS_PER_HOUR,
            HOUR_MS,
        );
        // The UTC date in the key, so the count starts over at midnight UTC whenever the first
        // email of the day went (a window may not outlive a day: PgCounter sweeps rows after one).
        let day = {
            let db = self.pool.get().await?;
            let row = db
                .query_one(
                    "select to_char($1::timestamptz at time zone 'UTC', 'YYYY-MM-DD') as day",
                    &[&now],
                )
                .await?;
            row.try_get::<_, String>("day")?
        };
        let per_day = SharedLimiter::new(
            self.counter.clone(),
            &format!("reminder-mail-day:{day}"),
            REMINDER_EMAILS_PER_DAY,
            DAY_MS,
        );
        let users: Vec<Uuid> = by_user.keys().copied().collect();
        let rows = {
            let db = self.pool.get().await?;
            db.query(
                "select id, email_enc, locale from users
                 where id = any($1) and email_reminders and email_verified
                   and email_enc is not null",
                &[&users],
            )
            .await?
        };
        let mut people = Vec::with_capacity(rows.len());
        for row in &rows {
            let id: Uuid = row.try_get("id")?;
            let sealed: Vec<u8> = row.try_get("email_enc")?;
            let locale: String = row.try_get("locale")?;
            let email = self
                .data_key
                .open_email(&sealed)
                .map_err(|e| ApiError::Internal(e.to_string()))?;
            people.push((id, email, locale));
        }
        let host = crate::mail::templates::host(&self.app_url);
        let limit = Arc::new(Semaphore::new(EMAIL_CONCURRENCY));
        let mut tasks = JoinSet::new();
        for (id, email, locale) in people {
            let mine = by_user.remove(&id).unwrap_or_default();
            let (per_hour, per_day) = (per_hour.clone(), per_day.clone());
            let (mail, app_url, host) = (self.mail.clone(), self.app_url.clone(), host.clone());
            let Ok(permit) = Arc::clone(&limit).acquire_owned().await else {
                break;
            };
            tasks.spawn(async move {
                let _permit = permit;
                // The day only counts emails the hour let through. A failing counter isn't
                // reported (TS' `pool` swallows it): the email isn't sent.
                let id = id.to_string();
                match per_hour.take(&id, 1).await {
                    Ok(true) => {}
                    Ok(false) => return Outcome::Skipped,
                    Err(_) => return Outcome::Failed,
                }
                match per_day.take(&id, 1).await {
                    Ok(true) => {}
                    Ok(false) => return Outcome::Skipped,
                    Err(_) => return Outcome::Failed,
                }
                let (count, link) = reminder_link(&app_url, &mine);
                let t = reminder_texts(&locale, count, &link, &host);
                match mail
                    .send(&email, &t.subject, &t.body, Some(mail_html(&t.html)))
                    .await
                {
                    Ok(()) => Outcome::Sent,
                    Err(err) => {
                        // Not the address: it's personal data.
                        tracing::warn!("reminder email failed: {err}");
                        Outcome::Failed
                    }
                }
            });
        }
        let (mut sent, mut skipped) = (0_usize, 0_usize);
        while let Some(done) = tasks.join_next().await {
            match done {
                Ok(Outcome::Sent) => sent += 1,
                Ok(Outcome::Skipped) => skipped += 1,
                Ok(Outcome::Failed) | Err(_) => {}
            }
        }
        // A count only, so "I get no emails" can be checked in the logs without personal data.
        if sent > 0 {
            tracing::info!("reminder emails sent: {sent}");
        }
        if skipped > 0 {
            tracing::info!("reminder emails skipped over the limit: {skipped}");
        }
        Ok(())
    }
}

impl ReminderMail for ReminderEmails {
    fn send<'a>(&'a self, due: &'a [DueReminder]) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            self.email_reminders(due, super::reminders::wall_now())
                .await
                .map_err(|e| e.to_string())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn due(token: &str, ms: i64) -> DueReminder {
        DueReminder {
            user_id: Uuid::nil(),
            token: token.into(),
            fire_at: SystemTime::UNIX_EPOCH,
            fire_at_ms: ms,
            fire_at_iso: String::new(),
        }
    }

    fn app() -> Url {
        Url::parse("https://app.example.test/some/path?x=1#frag").unwrap()
    }

    #[test]
    fn one_token_links_to_the_task() {
        let (n, link) = reminder_link(&app(), &[due("abc", 1_700_000_000_123)]);
        assert_eq!(n, 1);
        assert_eq!(
            link,
            "https://app.example.test/?reminder=abc&at=1700000000123"
        );
    }

    #[test]
    fn the_same_token_twice_is_still_one() {
        let (n, link) = reminder_link(&app(), &[due("abc", 1), due("abc", 2)]);
        assert_eq!(n, 1);
        assert_eq!(link, "https://app.example.test/?reminder=abc&at=1");
    }

    #[test]
    fn several_tokens_link_to_the_app() {
        let (n, link) = reminder_link(&app(), &[due("a", 1), due("b", 2)]);
        assert_eq!(n, 2);
        assert_eq!(link, "https://app.example.test/");
    }

    #[test]
    fn the_texts_are_ts_verbatim() {
        let en = reminder_texts("en", 1, "L", "h.test");
        assert_eq!(en.subject, "You have a reminder");
        assert_eq!(
            en.body,
            "A reminder is due in your Ensydo app.\n\nOpen it: L\n\nYour tasks are end-to-end \
             encrypted, so this email can't say what it is about. You can turn these emails off \
             in Settings."
        );
        assert_eq!(
            en.html.button.as_ref().map(|b| b.label.as_str()),
            Some("Open the task")
        );
        assert_eq!(en.html.preview, "A reminder is due in Ensydo.");
        assert_eq!(
            en.html.footer,
            "Sent by Ensydo on h.test because you turned on reminder emails."
        );
        let en3 = reminder_texts("fr", 3, "L", "h.test");
        assert_eq!(en3.subject, "You have 3 reminders");
        assert_eq!(en3.html.preview, "3 reminders are due in Ensydo.");
        assert_eq!(
            en3.html.paragraphs,
            ["3 reminders are due in your Ensydo app."]
        );
        assert_eq!(
            en3.html.button.as_ref().map(|b| b.label.as_str()),
            Some("Open Ensydo")
        );
        let de = reminder_texts("de", 1, "L", "h.test");
        assert_eq!(de.subject, "Du hast eine Erinnerung");
        assert_eq!(
            de.body,
            "In deiner Ensydo-App ist eine Erinnerung fällig.\n\nÖffnen: L\n\nDeine Aufgaben \
             sind Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, worum es \
             geht. Du kannst diese E-Mails in den Einstellungen abschalten."
        );
        assert_eq!(
            de.html.button.as_ref().map(|b| b.label.as_str()),
            Some("Aufgabe öffnen")
        );
        let de2 = reminder_texts("de", 2, "L", "h.test");
        assert_eq!(de2.subject, "Du hast 2 Erinnerungen");
        assert_eq!(de2.html.preview, "In Ensydo sind 2 Erinnerungen fällig.");
        assert_eq!(
            de2.html.footer,
            "Von Ensydo auf h.test, weil du Erinnerungen per E-Mail eingeschaltet hast."
        );
    }

    #[test]
    fn the_host_has_the_port_unless_default() {
        assert_eq!(
            crate::mail::templates::host(&Url::parse("https://a.test:8443/").unwrap()),
            "a.test:8443"
        );
        assert_eq!(
            crate::mail::templates::host(&Url::parse("https://a.test:443/").unwrap()),
            "a.test"
        );
    }
}
