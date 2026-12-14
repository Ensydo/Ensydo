//! The emails the sign-up route sends, with their en and de texts: `emailCode` and
//! `emailHaveAccount` of `apps/server/src/mail.ts` (`CODE_TEXTS`, `HAVE_ACCOUNT_TEXTS`).
//!
//! `*_mail` builds what is sent, `(subject, text, html)`, without sending; `send_*` sends it.

use url::Url;

use super::html::{MailButton, MailContent, mail_html};
use super::{MailError, MailSender};

/// What an email is made of: the subject, the plain text and the HTML part.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MailParts {
    /// `subject`
    pub subject: String,
    /// The plain-text part.
    pub text: String,
    /// The HTML part (`mailHtml`).
    pub html: String,
}

/// What a one-time code proves: `CodePurpose` (`email-codes.ts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CodePurpose {
    /// A new account.
    Signup,
    /// Moving the account to this address.
    Change,
    /// Confirming this address.
    Confirm,
}

/// `new URL('/', appUrl).href`
fn root_link(app_url: &Url) -> String {
    app_url.join("/").map_or_else(|_| app_url.to_string(), |u| u.to_string())
}

/// `appUrl.host`: the host, with the port when it isn't the scheme's default.
fn host(app_url: &Url) -> String {
    let name = app_url.host_str().unwrap_or("");
    match app_url.port() {
        Some(port) => format!("{name}:{port}"),
        None => name.to_string(),
    }
}

fn de(locale: &str) -> bool {
    locale == "de"
}

/// The subject, text and HTML of a one-time code's email: `CODE_TEXTS` of `emailCode`.
#[must_use]
pub fn email_code_mail(
    app_url: &Url,
    code: &str,
    purpose: CodePurpose,
    locale: &str,
) -> MailParts {
    let host = host(app_url);
    if de(locale) {
        let why = match purpose {
            CodePurpose::Signup => "für dein neues Ensydo-Konto",
            CodePurpose::Change => "für den Umzug deines Ensydo-Kontos auf diese Adresse",
            CodePurpose::Confirm => "zum Bestätigen dieser Adresse für dein Ensydo-Konto",
        };
        let content = MailContent {
            lang: "de".into(),
            preview: format!("Dein Code {why}."),
            heading: "Dein Ensydo-Code".into(),
            paragraphs: vec![format!(
                "Dein Code {why}. Gib ihn dort ein, wo du ihn angefordert hast."
            )],
            code: Some(code.to_string()),
            button: None,
            notes: vec![
                "Er gilt 15 Minuten.".into(),
                "Wenn du ihn nicht angefordert hast, ignoriere diese E-Mail: ohne den Code passiert nichts.".into(),
            ],
            footer: format!("Von Ensydo auf {host}, weil jemand diese Adresse eingegeben hat."),
        };
        MailParts {
            subject: format!("{code} ist dein Ensydo-Code"),
            text: format!(
                "Dein Code {why}:\n\n{code}\n\nGib ihn dort ein, wo du ihn angefordert hast. Er gilt 15 \
                 Minuten. Wenn du ihn nicht angefordert hast, ignoriere diese E-Mail: ohne den Code passiert nichts."
            ),
            html: mail_html(&content),
        }
    } else {
        let why = match purpose {
            CodePurpose::Signup => "to create your Ensydo account",
            CodePurpose::Change => "to move your Ensydo account to this address",
            CodePurpose::Confirm => "to confirm this address for your Ensydo account",
        };
        let content = MailContent {
            lang: "en".into(),
            preview: format!("Your code {why}."),
            heading: "Your Ensydo code".into(),
            paragraphs: vec![format!("Your code {why}. Type it where you asked for it.")],
            code: Some(code.to_string()),
            button: None,
            notes: vec![
                "It works for 15 minutes.".into(),
                "If you didn't ask for it, ignore this email: nothing happens without the code."
                    .into(),
            ],
            footer: format!("Sent by Ensydo on {host} because someone typed this address."),
        };
        MailParts {
            subject: format!("{code} is your Ensydo code"),
            text: format!(
                "Your code {why}:\n\n{code}\n\nType it where you asked for it. It works for 15 minutes. \
                 If you didn't ask for it, ignore this email: nothing happens without the code."
            ),
            html: mail_html(&content),
        }
    }
}

/// Mails a one-time code that proves the address: `emailCode`.
///
/// # Errors
/// [`MailError`] when the message can't be built or sent.
pub async fn send_email_code(
    sender: &MailSender,
    app_url: &Url,
    email: &str,
    code: &str,
    purpose: CodePurpose,
    locale: &str,
) -> Result<(), MailError> {
    let m = email_code_mail(app_url, code, purpose, locale);
    sender.send(email, &m.subject, &m.text, Some(m.html)).await
}

/// The subject, text and HTML of the "you already have an account" email: `HAVE_ACCOUNT_TEXTS`
/// of `emailHaveAccount`.
#[must_use]
pub fn email_have_account_mail(app_url: &Url, locale: &str) -> MailParts {
    let link = root_link(app_url);
    let host = host(app_url);
    if de(locale) {
        let content = MailContent {
            lang: "de".into(),
            preview: "Melde dich stattdessen an: diese Adresse hat schon ein Konto.".into(),
            heading: "Du hast schon ein Konto".into(),
            paragraphs: vec!["Jemand wollte mit dieser Adresse ein Ensydo-Konto anlegen, aber sie hat schon eines. Melde dich stattdessen an; hast du das Passwort vergessen, schickt „Passwort vergessen?\" auf der Anmeldeseite einen Link zum Zurücksetzen.".into()],
            code: None,
            button: Some(MailButton { label: "Anmelden".into(), href: link.clone() }),
            notes: vec!["Warst du das nicht, ignoriere diese E-Mail.".into()],
            footer: format!(
                "Von Ensydo auf {host}, weil sich jemand mit dieser Adresse anmelden wollte."
            ),
        };
        MailParts {
            subject: "Du hast schon ein Ensydo-Konto".into(),
            text: format!(
                "Jemand wollte mit dieser Adresse ein Ensydo-Konto anlegen, aber sie hat schon eines. Melde \
                 dich stattdessen an; hast du das Passwort vergessen, schickt „Passwort vergessen?\" auf der \
                 Anmeldeseite einen Link zum Zurücksetzen.\n\n{link}\n\nWarst du das nicht, ignoriere \
                 diese E-Mail."
            ),
            html: mail_html(&content),
        }
    } else {
        let content = MailContent {
            lang: "en".into(),
            preview: "Sign in instead: this address already has an account.".into(),
            heading: "You already have an account".into(),
            paragraphs: vec!["Someone tried to create an Ensydo account with this address, but it already has one. Sign in instead; if you forgot the password, \"Forgot password?\" on the sign-in page sends a link to reset it.".into()],
            code: None,
            button: Some(MailButton { label: "Sign in".into(), href: link.clone() }),
            notes: vec!["If it wasn't you, ignore this email.".into()],
            footer: format!("Sent by Ensydo on {host} because this address was used to sign up."),
        };
        MailParts {
            subject: "You already have an Ensydo account".into(),
            text: format!(
                "Someone tried to create an Ensydo account with this address, but it already has one. \
                 Sign in instead; if you forgot the password, \"Forgot password?\" on the sign-in page sends \
                 a link to reset it.\n\n{link}\n\nIf it wasn't you, ignore this email."
            ),
            html: mail_html(&content),
        }
    }
}

/// Sign-up with an address that has an account: this instead of a code (no enumeration):
/// `emailHaveAccount`.
///
/// # Errors
/// [`MailError`] when the message can't be built or sent.
pub async fn send_email_have_account(
    sender: &MailSender,
    app_url: &Url,
    email: &str,
    locale: &str,
) -> Result<(), MailError> {
    let m = email_have_account_mail(app_url, locale);
    sender.send(email, &m.subject, &m.text, Some(m.html)).await
}
