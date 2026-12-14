//! The emails the Rust server sends, with their en and de texts: `emailCode`, `emailHaveAccount`,
//! `emailSignInAdded`, `emailNewFeedback`, `emailFeedbackReply` and `emailJoinInvitation` of
//! `apps/server/src/mail.ts`.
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
pub(crate) fn host(app_url: &Url) -> String {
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

/// The subject, text and HTML of the "new feedback" email to an admin: `NEW_FEEDBACK_TEXTS` of
/// `emailNewFeedback` (only a link to the inbox, never the message).
#[must_use]
pub fn new_feedback_mail(app_url: &Url, locale: &str, link: &str) -> MailParts {
    let host = host(app_url);
    if de(locale) {
        let content = MailContent {
            lang: "de".into(),
            preview: "Lies es unter Admin › Feedback.".into(),
            heading: "Neues Feedback".into(),
            paragraphs: vec!["Jemand hat Feedback aus der App geschickt.".into()],
            code: None,
            button: Some(MailButton {
                label: "Posteingang öffnen".into(),
                href: link.to_string(),
            }),
            notes: vec!["Die Nachricht steht nur im Posteingang, nicht in dieser E-Mail.".into()],
            footer: format!("Von Ensydo auf {host} an seine Admins."),
        };
        MailParts {
            subject: "Neues Feedback in Ensydo".into(),
            text: format!(
                "Jemand hat Feedback aus der App geschickt. Lies und beantworte es unter Admin › Feedback:\n{link}"
            ),
            html: mail_html(&content),
        }
    } else {
        let content = MailContent {
            lang: "en".into(),
            preview: "Read it in Admin › Feedback.".into(),
            heading: "New feedback".into(),
            paragraphs: vec!["Someone sent feedback from the app.".into()],
            code: None,
            button: Some(MailButton {
                label: "Open the inbox".into(),
                href: link.to_string(),
            }),
            notes: vec!["The message is only in the inbox, not in this email.".into()],
            footer: format!("Sent by Ensydo on {host} to its admins."),
        };
        MailParts {
            subject: "New feedback in Ensydo".into(),
            text: format!(
                "Someone sent feedback from the app. Read and answer it in Admin › Feedback:\n{link}"
            ),
            html: mail_html(&content),
        }
    }
}

/// Tells an admin that a new feedback thread came in (only a link to the inbox, never the
/// message): `emailNewFeedback`.
///
/// # Errors
/// [`MailError`] when the message can't be built or sent.
pub async fn send_new_feedback(
    sender: &MailSender,
    app_url: &Url,
    to: &str,
    locale: &str,
    link: &str,
) -> Result<(), MailError> {
    let m = new_feedback_mail(app_url, locale, link);
    sender.send(to, &m.subject, &m.text, Some(m.html)).await
}

/// `text.slice(0, 120)`: the first 120 UTF-16 code units.
///
/// One difference: when the cut falls inside a surrogate pair, JS keeps the lone high surrogate
/// (which can't be a Rust `String`); here that half is dropped.
fn first_120_utf16_units(text: &str) -> String {
    let mut units = 0;
    let mut out = String::new();
    for c in text.chars() {
        units += c.len_utf16();
        if units > 120 {
            break;
        }
        out.push(c);
    }
    out
}

/// `text.split(/\n{2,}/)`: splits on every run of two or more `\n`, keeping empty pieces at the
/// ends as JS does.
fn split_paragraphs(text: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut current = String::new();
    let mut rest = text;
    while let Some(i) = rest.find('\n') {
        let (before, after) = rest.split_at(i);
        let run = after.len() - after.trim_start_matches('\n').len();
        if run >= 2 {
            current.push_str(before);
            parts.push(std::mem::take(&mut current));
        } else {
            current.push_str(before);
            current.push('\n');
        }
        rest = after.get(run..).unwrap_or("");
    }
    current.push_str(rest);
    parts.push(current);
    parts
}

/// The subject, text and HTML of the team's reply to someone's feedback: `FEEDBACK_REPLY_TEXTS`
/// of `emailFeedbackReply`. German is chosen by `locale.startsWith('de')` here, not `== 'de'`.
#[must_use]
pub fn feedback_reply_mail(app_url: &Url, locale: &str, text: &str) -> MailParts {
    let host = host(app_url);
    let preview = first_120_utf16_units(text);
    let paragraphs = split_paragraphs(text);
    if locale.starts_with("de") {
        let where_ = "Zum Antworten öffne Ensydo: Einstellungen › Feedback.";
        let content = MailContent {
            lang: "de".into(),
            preview,
            heading: "Das Ensydo-Team hat auf dein Feedback geantwortet".into(),
            paragraphs,
            code: None,
            button: None,
            notes: vec![where_.into()],
            footer: format!("Von Ensydo auf {host}, weil du Feedback aus der App geschickt hast."),
        };
        MailParts {
            subject: "Das Ensydo-Team hat auf dein Feedback geantwortet".into(),
            text: format!("{text}\n\n{where_}"),
            html: mail_html(&content),
        }
    } else {
        let where_ = "To answer, open Ensydo: Settings › Feedback.";
        let content = MailContent {
            lang: "en".into(),
            preview,
            heading: "The Ensydo team answered your feedback".into(),
            paragraphs,
            code: None,
            button: None,
            notes: vec![where_.into()],
            footer: format!("Sent by Ensydo on {host} because you sent feedback from the app."),
        };
        MailParts {
            subject: "The Ensydo team answered your feedback".into(),
            text: format!("{text}\n\n{where_}"),
            html: mail_html(&content),
        }
    }
}

/// The team's reply to someone's feedback, to the address they have: `emailFeedbackReply`.
///
/// # Errors
/// [`MailError`] when the message can't be built or sent.
pub async fn send_feedback_reply(
    sender: &MailSender,
    app_url: &Url,
    to: &str,
    locale: &str,
    text: &str,
) -> Result<(), MailError> {
    let m = feedback_reply_mail(app_url, locale, text);
    sender.send(to, &m.subject, &m.text, Some(m.html)).await
}

/// The subject, text and HTML of an admin's invitation to create an account: `JOIN_TEXTS` and
/// `JOIN_ANDROID` of `emailJoinInvitation`. With `android`, the line about the app's download
/// page is the first note and ends the plain text.
#[must_use]
pub fn join_invitation_mail(
    app_url: &Url,
    from: &str,
    link: &str,
    locale: &str,
    android: bool,
) -> MailParts {
    let host = host(app_url);
    let page = app_url
        .join("/android")
        .map_or_else(|_| app_url.to_string(), |u| u.to_string());
    let (mut parts, android_line) = if de(locale) {
        let content = MailContent {
            lang: "de".into(),
            preview: "Ende-zu-Ende-verschlüsselte Aufgaben, die du teilen kannst. Erstelle dein Konto.".into(),
            heading: format!("{from} hat dich zu Ensydo eingeladen"),
            paragraphs: vec![
                "Ensydo ist eine Aufgaben-App für dich und die Menschen, mit denen du Listen teilst. Alles ist Ende-zu-Ende-verschlüsselt: Nicht einmal der Admin des Servers kann deine Aufgaben lesen.".into(),
                format!("{from} lädt dich ein, auf {host} mitzumachen."),
            ],
            code: None,
            button: Some(MailButton { label: "Konto erstellen".into(), href: link.to_string() }),
            notes: vec![
                "Der Link funktioniert einmal, 14 Tage lang, mit jeder E-Mail-Adresse.".into(),
                "Wenn du damit nicht gerechnet hast, ignoriere diese E-Mail: Ohne den Link passiert nichts.".into(),
            ],
            footer: format!("Von Ensydo auf {host}, im Auftrag von {from}."),
        };
        let text = format!(
            "{from} hat dich zu Ensydo auf {host} eingeladen: Ende-zu-Ende-verschlüsselte Aufgaben, \
             die du teilen kannst.\n\nKonto erstellen: {link}\n\n\
             Der Link funktioniert einmal, 14 Tage lang, mit jeder E-Mail-Adresse. Wenn du damit nicht \
             gerechnet hast, ignoriere diese E-Mail: Ohne den Link passiert nichts."
        );
        (
            (
                format!("{from} hat dich zu Ensydo eingeladen"),
                text,
                content,
            ),
            format!("Auf Android? Erstelle zuerst dein Konto, dann hol dir die App: {page}"),
        )
    } else {
        let content = MailContent {
            lang: "en".into(),
            preview: "End-to-end encrypted tasks you can share. Create your account.".into(),
            heading: format!("{from} invited you to Ensydo"),
            paragraphs: vec![
                "Ensydo is a task app for you and the people you share lists with. Everything is end-to-end encrypted: not even the server's admin can read your tasks.".into(),
                format!("{from} invited you to join on {host}."),
            ],
            code: None,
            button: Some(MailButton { label: "Create your account".into(), href: link.to_string() }),
            notes: vec![
                "The link works once, for 14 days, with any email address.".into(),
                "If you didn't expect this, ignore this email: nothing happens without the link.".into(),
            ],
            footer: format!("Sent by Ensydo on {host} on behalf of {from}."),
        };
        let text = format!(
            "{from} invited you to Ensydo on {host}: end-to-end encrypted tasks you can share.\n\n\
             Create your account: {link}\n\n\
             The link works once, for 14 days, with any email address. If you didn't expect this, \
             ignore this email: nothing happens without the link."
        );
        (
            (format!("{from} invited you to Ensydo"), text, content),
            format!("On Android? Create your account first, then get the app: {page}"),
        )
    };
    if android {
        parts.2.notes.insert(0, android_line.clone());
        parts.1.push_str("\n\n");
        parts.1.push_str(&android_line);
    }
    MailParts {
        subject: parts.0,
        text: parts.1,
        html: mail_html(&parts.2),
    }
}

/// Emails an admin's invitation to create an account; `from` is the inviter. With `android`, it
/// says where to get the app: `emailJoinInvitation`.
///
/// # Errors
/// [`MailError`] when the message can't be built or sent.
pub async fn send_join_invitation(
    sender: &MailSender,
    app_url: &Url,
    to: &str,
    from: &str,
    link: &str,
    locale: &str,
    android: bool,
) -> Result<(), MailError> {
    let m = join_invitation_mail(app_url, from, link, locale, android);
    sender.send(to, &m.subject, &m.text, Some(m.html)).await
}
/// The subject, text and HTML of the "two-step sign-in was turned on or off" email:
/// `TWO_STEP_TEXTS` of `emailTwoStepChanged`. An empty `device` reads as none, as in TS.
#[must_use]
pub fn two_step_changed_mail(
    app_url: &Url,
    locale: &str,
    on: bool,
    device: Option<&str>,
) -> MailParts {
    let german = de(locale);
    let link = app_url
        .join("/settings/privacy")
        .map_or_else(|_| app_url.to_string(), |u| u.to_string());
    let host = host(app_url);
    let device = device.filter(|d| !d.is_empty());

    let (subject, what, not_you, button, preview, footer) = if german {
        let base = if on {
            "Für dein Ensydo-Konto wurde die Zwei-Faktor-Authentifizierung eingeschaltet: Die Anmeldung mit deinem Passwort fragt jetzt auch nach einem Code aus deiner Authenticator-App"
        } else {
            "Für dein Ensydo-Konto wurde die Zwei-Faktor-Authentifizierung ausgeschaltet: Dein Passwort allein meldet wieder an"
        };
        (
            if on {
                "Die Zwei-Faktor-Authentifizierung ist für dein Ensydo-Konto an"
            } else {
                "Die Zwei-Faktor-Authentifizierung wurde ausgeschaltet"
            },
            device.map_or_else(|| format!("{base}."), |d| format!("{base} (von {d}).")),
            "Wenn du das nicht warst, melde unter Einstellungen › Datenschutz & Sicherheit deine anderen Geräte ab und ändere dein Passwort.",
            "Anmeldemöglichkeiten ansehen",
            "Prüfe, ob du das warst.",
            format!("Von Ensydo auf {host}, weil sich die Anmeldung deines Kontos geändert hat."),
        )
    } else {
        let base = if on {
            "Two-factor authentication was turned on for your Ensydo account: signing in with your password now also asks for a code from your authenticator app"
        } else {
            "Two-factor authentication was turned off for your Ensydo account: your password alone signs in again"
        };
        (
            if on {
                "Two-factor authentication is on for your Ensydo account"
            } else {
                "Two-factor authentication was turned off"
            },
            device.map_or_else(|| format!("{base}."), |d| format!("{base} (from {d}).")),
            "If this wasn't you, sign out your other devices in Settings › Privacy & security and change your password.",
            "Review sign-in methods",
            "Check that it was you.",
            format!("Sent by Ensydo on {host} because your account's sign-in changed."),
        )
    };

    let content = MailContent {
        lang: if german { "de" } else { "en" }.into(),
        preview: preview.into(),
        heading: subject.into(),
        paragraphs: vec![what.clone()],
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
        text: format!("{what}\n\n{not_you}\n\n{button}: {link}"),
        html: mail_html(&content),
    }
}

/// Tells the user that two-step sign-in was turned on or off: `emailTwoStepChanged`.
///
/// # Errors
/// [`MailError`] when the message can't be built or sent.
pub async fn send_two_step_changed(
    sender: &MailSender,
    app_url: &Url,
    to: &str,
    locale: &str,
    on: bool,
    device: Option<&str>,
) -> Result<(), MailError> {
    let m = two_step_changed_mail(app_url, locale, on, device);
    sender.send(to, &m.subject, &m.text, Some(m.html)).await
}

/// The subject, text and HTML of the password reset email: `RESET_TEXTS` of `emailPasswordReset`.
/// The token and email go in the link's fragment (form-encoded, as `URLSearchParams` does), so
/// they never reach a server's logs or another site as a referrer.
#[must_use]
pub fn password_reset_mail(app_url: &Url, email: &str, token: &str, locale: &str) -> MailParts {
    let german = de(locale);
    let host = host(app_url);
    let link = {
        let mut url = app_url
            .join("/reset-password")
            .unwrap_or_else(|_| app_url.clone());
        let fragment = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("token", token)
            .append_pair("email", email)
            .finish();
        url.set_fragment(Some(&fragment));
        url.to_string()
    };

    let (subject, body, content) = if german {
        let p = "Jemand (hoffentlich du) möchte das Passwort deines Ensydo-Kontos zurücksetzen.";
        let n1 = "Der Link funktioniert einmal, eine Stunde lang. Halte deinen Wiederherstellungsschlüssel bereit: Ohne ihn kann niemand deine Aufgaben je wieder öffnen.";
        let n2 =
            "Wenn du das nicht warst, ignoriere diese E-Mail; dein Passwort bleibt, wie es ist.";
        (
            "Passwort zurücksetzen",
            format!("{p}\n\nNeues Passwort festlegen: {link}\n\n{n1} {n2}"),
            MailContent {
                lang: "de".into(),
                preview: "Lege ein neues Passwort für dein Ensydo-Konto fest.".into(),
                heading: "Passwort zurücksetzen".into(),
                paragraphs: vec![p.into()],
                code: None,
                button: Some(MailButton {
                    label: "Neues Passwort festlegen".into(),
                    href: link.clone(),
                }),
                notes: vec![n1.into(), n2.into()],
                footer: format!(
                    "Von Ensydo auf {host}, weil für diese Adresse ein neues Passwort angefragt wurde."
                ),
            },
        )
    } else {
        let p = "Someone (hopefully you) asked to reset the password of your Ensydo account.";
        let n1 = "The link works once, for an hour. Have your recovery key ready: without it, your tasks can't be opened again, by anyone.";
        let n2 = "If you didn't ask for this, ignore this email; your password stays as it is.";
        (
            "Reset your password",
            format!("{p}\n\nSet a new password: {link}\n\n{n1} {n2}"),
            MailContent {
                lang: "en".into(),
                preview: "Set a new password for your Ensydo account.".into(),
                heading: "Reset your password".into(),
                paragraphs: vec![p.into()],
                code: None,
                button: Some(MailButton {
                    label: "Set a new password".into(),
                    href: link.clone(),
                }),
                notes: vec![n1.into(), n2.into()],
                footer: format!(
                    "Sent by Ensydo on {host} because a password reset was asked for this address."
                ),
            },
        )
    };
    MailParts {
        subject: subject.into(),
        text: body,
        html: mail_html(&content),
    }
}

/// Mails a password reset link: `emailPasswordReset`.
///
/// # Errors
/// [`MailError`] when the message can't be built or sent.
pub async fn send_password_reset(
    sender: &MailSender,
    app_url: &Url,
    email: &str,
    token: &str,
    locale: &str,
) -> Result<(), MailError> {
    let m = password_reset_mail(app_url, email, token, locale);
    sender.send(email, &m.subject, &m.text, Some(m.html)).await
}

/// The subject, text and HTML of the notice to an account's old address that it moved to `to`:
/// `CHANGED_TEXTS` of `emailChanged`.
#[must_use]
pub fn email_changed_mail(app_url: &Url, to: &str, locale: &str) -> MailParts {
    let link = root_link(app_url);
    let host = host(app_url);
    if de(locale) {
        let p = format!(
            "Dein Ensydo-Konto meldet sich jetzt mit {to} an, nicht mehr mit dieser Adresse. Geändert wurde das mit dem Passwort des Kontos und einem Code, der an {to} ging."
        );
        let note = "Warst du das nicht, wende dich an den Admin des Servers.";
        let content = MailContent {
            lang: "de".into(),
            preview: format!("Dein Konto meldet sich jetzt mit {to} an."),
            heading: "Deine E-Mail-Adresse wurde geändert".into(),
            paragraphs: vec![p.clone()],
            code: None,
            button: Some(MailButton {
                label: "Ensydo öffnen".into(),
                href: link.clone(),
            }),
            notes: vec![note.into()],
            footer: format!("Von Ensydo auf {host} an die Adresse, die dein Konto bisher hatte."),
        };
        MailParts {
            subject: "Deine Ensydo-E-Mail-Adresse wurde geändert".into(),
            text: format!("{p}\n\n{note}\n\n{link}"),
            html: mail_html(&content),
        }
    } else {
        let p = format!(
            "Your Ensydo account signs in with {to} now, not with this address. It was changed with the account's password and a code sent to {to}."
        );
        let note = "If that wasn't you, ask the server's admin.";
        let content = MailContent {
            lang: "en".into(),
            preview: format!("Your account signs in with {to} now."),
            heading: "Your email was changed".into(),
            paragraphs: vec![p.clone()],
            code: None,
            button: Some(MailButton {
                label: "Open Ensydo".into(),
                href: link.clone(),
            }),
            notes: vec![note.into()],
            footer: format!("Sent by Ensydo on {host} to the address your account had until now."),
        };
        MailParts {
            subject: "Your Ensydo email was changed".into(),
            text: format!("{p}\n\n{note}\n\n{link}"),
            html: mail_html(&content),
        }
    }
}

/// Tells the account's old address that it moved to `to`: `emailChanged`. `email` is the old
/// address the notice goes to.
///
/// # Errors
/// [`MailError`] when the message can't be built or sent.
pub async fn send_email_changed(
    sender: &MailSender,
    app_url: &Url,
    email: &str,
    to: &str,
    locale: &str,
) -> Result<(), MailError> {
    let m = email_changed_mail(app_url, to, locale);
    sender.send(email, &m.subject, &m.text, Some(m.html)).await
}
