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

pub use crate::email_codes::CodePurpose;

/// `new URL('/', appUrl).href`
pub(super) fn root_link(app_url: &Url) -> String {
    app_url
        .join("/")
        .map_or_else(|_| app_url.to_string(), |u| u.to_string())
}

/// `appUrl.host`: the host, with the port when it isn't the scheme's default.
pub(super) fn host(app_url: &Url) -> String {
    let name = app_url.host_str().unwrap_or("");
    match app_url.port() {
        Some(port) => format!("{name}:{port}"),
        None => name.to_string(),
    }
}

pub(super) fn de(locale: &str) -> bool {
    locale == "de"
}

/// The subject, text and HTML of a one-time code's email: `CODE_TEXTS` of `emailCode`.
#[must_use]
pub fn email_code_mail(app_url: &Url, code: &str, purpose: CodePurpose, locale: &str) -> MailParts {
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

/// What was added to the account: `SignInAdded['added']` of `mail.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Added {
    /// A passkey.
    Passkey,
    /// An API key.
    ApiKey,
    /// An agent that paired.
    Agent,
}

/// What a sign-in notice is about: `SignInAdded` of `mail.ts`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignInAddedNotice {
    /// A passkey, an API key or an agent was added.
    pub added: Added,
    /// The coarse device name ("Firefox · Android"), when known.
    pub device: Option<String>,
    /// Whether the account signs in with a password now.
    pub password: bool,
    /// How many passkeys the account has now.
    pub passkeys: i64,
}

/// The subject, text and HTML of the "a way to sign in was added" email: `ADDED_TEXTS` of
/// `emailSignInAdded`.
#[must_use]
pub fn sign_in_added_mail(app_url: &Url, locale: &str, notice: &SignInAddedNotice) -> MailParts {
    let german = de(locale);
    let agents = matches!(notice.added, Added::ApiKey | Added::Agent);
    let link = app_url
        .join(if agents {
            "/settings/agents"
        } else {
            "/settings/privacy"
        })
        .map_or_else(|_| app_url.to_string(), |u| u.to_string());
    let host = host(app_url);

    let what = match (german, notice.added) {
        (false, Added::Passkey) => "A passkey was added to your Ensydo account",
        (false, Added::ApiKey) => "An API key was added to your Ensydo account",
        (false, Added::Agent) => "An agent was connected to your Ensydo account",
        (true, Added::Passkey) => "Deinem Ensydo-Konto wurde ein Passkey hinzugefügt",
        (true, Added::ApiKey) => "Deinem Ensydo-Konto wurde ein API-Schlüssel hinzugefügt",
        (true, Added::Agent) => "Mit deinem Ensydo-Konto wurde ein Agent verbunden",
    };
    let device = match notice.device.as_deref() {
        Some(d) if !d.is_empty() => {
            if german {
                format!(" (von {d})")
            } else {
                format!(" (from {d})")
            }
        }
        _ => String::new(),
    };
    let first = format!("{what}{device}.");

    let mut ways: Vec<String> = Vec::new();
    if notice.password {
        ways.push(
            if german {
                "deinem Passwort"
            } else {
                "your password"
            }
            .into(),
        );
    }
    if notice.passkeys != 0 {
        ways.push(match (notice.passkeys, german) {
            (1, false) => "1 passkey".into(),
            (1, true) => "1 Passkey".into(),
            (n, false) => format!("{n} passkeys"),
            (n, true) => format!("{n} Passkeys"),
        });
    }
    let ways = ways.join(", ");
    let now = if german {
        format!("Dein Konto meldet sich an mit: {ways}.")
    } else {
        format!("Your account signs in with: {ways}.")
    };

    let (subject, preview, not_you, button, footer) = match (german, agents) {
        (false, false) => (
            "A new way to sign in to your Ensydo account",
            "Check that it was you.",
            "If this wasn't you, remove it in Settings › Privacy & security, sign out your other devices there and change your password.",
            "Review sign-in methods",
            format!("Sent by Ensydo on {host} because a sign-in method was added to your account."),
        ),
        (false, true) => (
            "A new way to sign in to your Ensydo account",
            "Check that it was you.",
            "If this wasn't you, remove it in Settings › External access, sign out your other devices in Settings › Privacy & security and change your password.",
            "Review agents and API keys",
            format!("Sent by Ensydo on {host} because a sign-in method was added to your account."),
        ),
        (true, false) => (
            "Eine neue Anmeldemöglichkeit für dein Ensydo-Konto",
            "Prüfe, ob du das warst.",
            "Wenn du das nicht warst, entferne es unter Einstellungen › Datenschutz & Sicherheit, melde dort deine anderen Geräte ab und ändere dein Passwort.",
            "Anmeldemöglichkeiten ansehen",
            format!(
                "Von Ensydo auf {host}, weil deinem Konto eine Anmeldemöglichkeit hinzugefügt wurde."
            ),
        ),
        (true, true) => (
            "Eine neue Anmeldemöglichkeit für dein Ensydo-Konto",
            "Prüfe, ob du das warst.",
            "Wenn du das nicht warst, entferne es unter Einstellungen › Externer Zugriff, melde unter Einstellungen › Datenschutz & Sicherheit deine anderen Geräte ab und ändere dein Passwort.",
            "Agenten und API-Schlüssel ansehen",
            format!(
                "Von Ensydo auf {host}, weil deinem Konto eine Anmeldemöglichkeit hinzugefügt wurde."
            ),
        ),
    };

    let content = MailContent {
        lang: if german { "de" } else { "en" }.into(),
        preview: preview.into(),
        heading: subject.into(),
        paragraphs: vec![first.clone(), now.clone()],
        code: None,
        button: Some(MailButton {
            label: button.into(),
            href: link.clone(),
        }),
        notes: vec![not_you.into()],
        footer,
    };
    MailParts {
        subject: subject.into(),
        text: format!("{first}\n\n{now}\n\n{not_you}\n\n{button}: {link}"),
        html: mail_html(&content),
    }
}

/// Tells the user that a way into their account was added: `emailSignInAdded`.
///
/// # Errors
/// [`MailError`] when the message can't be built or sent.
pub async fn send_sign_in_added(
    sender: &MailSender,
    app_url: &Url,
    to: &str,
    locale: &str,
    notice: &SignInAddedNotice,
) -> Result<(), MailError> {
    let m = sign_in_added_mail(app_url, locale, notice);
    sender.send(to, &m.subject, &m.text, Some(m.html)).await
}
