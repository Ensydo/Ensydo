//! Mail: `mail.ts` and `mail-html.ts` (the SMTP sender and the templates the ported routes send).
//!
//! [`MailSender`] is `smtpSender` on lettre, with TLS on rustls (`ring`, the system's CA
//! certificates): `SMTP_SECURITY=tls` (TLS from the start), `starttls` (STARTTLS required) or
//! `off`, and `SMTP_URL` as nodemailer reads it ([`smtp_plan`]). The HTML is
//! [`html::mail_html`], the sign-up route's two emails are in [`templates`].

pub mod html;
pub mod sharing;
pub mod templates;
pub mod trial;

use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use lettre::message::header::ContentType;
use lettre::message::{Attachment, Mailbox, MultiPart, SinglePart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::client::{Tls, TlsParameters};
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use url::Url;

use crate::config::{MailAuth, MailConfig, MailTransport};
pub use html::{MAIL_ICON_CID, MailButton, MailContent, mail_html};
pub use templates::{
    Added, CodePurpose, MailParts, SignInAddedNotice, email_changed_mail, email_code_mail,
    email_have_account_mail, password_reset_mail, send_email_changed, send_email_code,
    send_email_have_account, send_password_reset, send_sign_in_added, send_two_step_changed,
    sign_in_added_mail, two_step_changed_mail,
};

/// The icon of the HTML part (`apps/web/static/icons/icon-192.png`): `MAIL_ICON_PNG`.
const MAIL_ICON_PNG: &[u8] = include_bytes!("../assets/mail-icon.png");

/// nodemailer's `SMTP_TIMEOUTS` has a connection (10 s), a greeting (10 s) and a socket (30 s)
/// timeout; lettre has one for the connection and every command, so it takes the longest: a
/// down SMTP server still fails inside it, in the reminder scheduler's tick as well.
const SMTP_TIMEOUT: Duration = Duration::from_secs(30);

/// Why a mail wasn't made or sent.
#[derive(Debug, thiserror::Error)]
pub enum MailError {
    /// The SMTP settings can't be served; the server refuses to start.
    #[error("{0}")]
    Config(String),
    /// An address or the message itself is invalid.
    #[error("invalid mail: {0}")]
    Message(String),
    /// The SMTP server refused or couldn't be reached.
    #[error("sending mail failed: {0}")]
    Send(String),
}

/// A mail that [`MailSender::capture`] kept instead of sending.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SentMail {
    /// The recipient.
    pub to: String,
    /// `subject`
    pub subject: String,
    /// The plain-text part.
    pub text: String,
    /// The HTML part, if any.
    pub html: Option<String>,
}

/// The mails a [`MailSender::capture`] sender kept, for tests.
#[derive(Debug, Clone, Default)]
pub struct Outbox(Arc<Mutex<Vec<SentMail>>>);

impl Outbox {
    /// The mails sent so far, oldest first.
    #[must_use]
    pub fn sent(&self) -> Vec<SentMail> {
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
}

#[derive(Clone)]
enum Backend {
    Smtp(AsyncSmtpTransport<Tokio1Executor>),
    Capture(Outbox),
}

/// Sends one email: plain text, and an HTML part ([`mail_html`]) when given: `MailSender`.
/// Cheap to clone into a spawned task.
#[derive(Clone)]
pub struct MailSender {
    backend: Backend,
    from: Mailbox,
    reply_to: Option<Mailbox>,
}

impl std::fmt::Debug for MailSender {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MailSender")
            .field("from", &self.from)
            .finish_non_exhaustive()
    }
}

fn mailbox(what: &str, address: &str) -> Result<Mailbox, MailError> {
    address
        .parse()
        .map_err(|e| MailError::Config(format!("{what} is not an email address: {address} ({e})")))
}

fn hex_digit(b: u8) -> Option<u8> {
    u8::try_from(char::from(b).to_digit(16)?).ok()
}

/// A URL's `%XX` escapes, as nodemailer's `decodeURIComponent` of the login.
fn percent_decode(s: &str) -> String {
    let mut out = Vec::with_capacity(s.len());
    let mut bytes = s.bytes();
    while let Some(b) = bytes.next() {
        if b != b'%' {
            out.push(b);
            continue;
        }
        let (high, low) = (bytes.next(), bytes.next());
        match (high.and_then(hex_digit), low.and_then(hex_digit)) {
            (Some(h), Some(l)) => out.push(h * 16 + l),
            _ => {
                out.push(b);
                out.extend(high);
                out.extend(low);
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// How the SMTP connection is secured: nodemailer's `secure`, `requireTLS` and `ignoreTLS`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SmtpSecurity {
    /// TLS from the first byte (`secure`, `SMTP_SECURITY=tls`, `smtps://`, port 465).
    Implicit,
    /// STARTTLS, and no mail without it (`requireTLS`, `SMTP_SECURITY=starttls`).
    StartTls,
    /// STARTTLS when the server offers it (nodemailer's default for an `smtp://` URL).
    Opportunistic,
    /// Never TLS (`ignoreTLS`, `SMTP_SECURITY=off`).
    Plain,
}

/// What `nodemailer.createTransport` makes of the settings: where it connects and how.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SmtpPlan {
    /// The server.
    pub host: String,
    /// Its port: 465 for implicit TLS, 587 otherwise, unless given.
    pub port: u16,
    /// TLS or not.
    pub security: SmtpSecurity,
    /// `tls.rejectUnauthorized=false` in `SMTP_URL`: any certificate.
    pub accept_invalid_certs: bool,
    /// The login.
    pub auth: Option<MailAuth>,
}

/// A URL query value as nodemailer's `parseConnectionUrl` keeps it (a number, a boolean or the
/// string).
#[derive(Debug, Clone, PartialEq)]
enum QueryValue {
    Bool(bool),
    Number(f64),
    Text(String),
}

impl QueryValue {
    fn of(raw: &str) -> Self {
        let number = crate::config::js::number(raw);
        if !number.is_nan() {
            return Self::Number(number);
        }
        match raw {
            "true" => Self::Bool(true),
            "false" => Self::Bool(false),
            _ => Self::Text(raw.to_owned()),
        }
    }

    /// JavaScript's truthiness.
    fn truthy(&self) -> bool {
        match self {
            Self::Bool(b) => *b,
            Self::Number(n) => *n != 0.0 && !n.is_nan(),
            Self::Text(s) => !s.is_empty(),
        }
    }
}

/// nodemailer's `SMTPConnection`: the port (465 when secure, else 587, unless set; an unset
/// `secure` on 465 is secure) and whether it uses TLS (`requireTLS` beats `ignoreTLS`).
fn security_of(
    secure: Option<bool>,
    port: Option<u16>,
    require_tls: bool,
    ignore_tls: bool,
) -> (u16, SmtpSecurity) {
    let mut implicit = secure.unwrap_or(false);
    let port = port
        .filter(|p| *p != 0)
        .unwrap_or(if implicit { 465 } else { 587 });
    if secure.is_none() && port == 465 {
        implicit = true;
    }
    let security = if implicit {
        SmtpSecurity::Implicit
    } else if require_tls {
        SmtpSecurity::StartTls
    } else if ignore_tls {
        SmtpSecurity::Plain
    } else {
        SmtpSecurity::Opportunistic
    };
    (port, security)
}

/// A port nodemailer would take (`Number(x)`, a whole number that fits).
fn port_of(value: &QueryValue) -> Option<u16> {
    match value {
        QueryValue::Number(n) if n.fract() == 0.0 && (1.0..=65535.0).contains(n) => {
            Some(crate::config::js::to_u16(*n))
        }
        _ => None,
    }
}

/// `SMTP_URL` as nodemailer's `parseConnectionUrl` reads it: `smtp://` (STARTTLS when offered)
/// or `smtps://` (TLS from the start), the login, and the query's options; the scheme's
/// `secure` beats the query's, and of a repeated option the first counts.
fn url_plan(raw: &str) -> Result<SmtpPlan, MailError> {
    let url =
        Url::parse(raw).map_err(|e| MailError::Config(format!("SMTP_URL is not a URL: {e}")))?;
    let secure = match url.scheme() {
        "smtp" => Some(false),
        "smtps" => Some(true),
        other => {
            return Err(MailError::Config(format!(
                "SMTP_URL must be smtp:// or smtps://, not {other}://"
            )));
        }
    };
    let mut options: Vec<(String, QueryValue)> = Vec::new();
    let mut tls_options: Vec<(String, QueryValue)> = Vec::new();
    for (key, value) in url.query_pairs() {
        let (list, key) = match key.strip_prefix("tls.") {
            Some(rest) => (&mut tls_options, rest.to_owned()),
            None if key.contains('.') => continue,
            None => (&mut options, key.into_owned()),
        };
        if !list.iter().any(|(k, _)| *k == key) {
            list.push((key, QueryValue::of(&value)));
        }
    }
    let option = |name: &str| options.iter().find(|(k, _)| k == name).map(|(_, v)| v);
    let host = match url.host_str().filter(|h| !h.is_empty()) {
        Some(h) => h.trim_start_matches('[').trim_end_matches(']').to_owned(),
        None => match option("host") {
            Some(QueryValue::Text(h)) => h.clone(),
            _ => "localhost".to_owned(),
        },
    };
    let port = url.port().or_else(|| option("port").and_then(port_of));
    let flag = |name: &str| option(name).is_some_and(QueryValue::truthy);
    let (port, security) = security_of(secure, port, flag("requireTLS"), flag("ignoreTLS"));
    let accept_invalid_certs = tls_options
        .iter()
        .any(|(k, v)| k == "rejectUnauthorized" && *v == QueryValue::Bool(false));
    let auth =
        (!url.username().is_empty() || url.password().is_some_and(|p| !p.is_empty())).then(|| {
            MailAuth {
                user: percent_decode(url.username()),
                pass: percent_decode(url.password().unwrap_or("")),
            }
        });
    Ok(SmtpPlan {
        host,
        port,
        security,
        accept_invalid_certs,
        auth,
    })
}

/// Where and how `smtpSender`'s `nodemailer.createTransport` would send.
///
/// # Errors
/// [`MailError::Config`] for an `SMTP_URL` that isn't an `smtp://` or `smtps://` URL.
pub fn smtp_plan(options: &MailTransport) -> Result<SmtpPlan, MailError> {
    match options {
        MailTransport::Smtp {
            host,
            port,
            secure,
            require_tls,
            ignore_tls,
            auth,
        } => {
            let (port, security) =
                security_of(Some(*secure), Some(*port), *require_tls, *ignore_tls);
            Ok(SmtpPlan {
                host: host.clone(),
                port,
                security,
                accept_invalid_certs: false,
                auth: auth.clone(),
            })
        }
        MailTransport::Url(raw) => url_plan(raw),
    }
}

/// The transport for the settings: `smtpSender`'s `nodemailer.createTransport`. TLS is rustls
/// with the system's CA certificates; the host name is checked (Node's defaults).
fn transport(options: &MailTransport) -> Result<AsyncSmtpTransport<Tokio1Executor>, MailError> {
    let plan = smtp_plan(options)?;
    let parameters = || {
        TlsParameters::builder(plan.host.clone())
            .dangerous_accept_invalid_certs(plan.accept_invalid_certs)
            .build_rustls()
            .map_err(|e| MailError::Config(format!("SMTP TLS: {e}")))
    };
    let tls = match plan.security {
        SmtpSecurity::Implicit => Tls::Wrapper(parameters()?),
        SmtpSecurity::StartTls => Tls::Required(parameters()?),
        SmtpSecurity::Opportunistic => Tls::Opportunistic(parameters()?),
        SmtpSecurity::Plain => Tls::None,
    };
    let mut builder = AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(plan.host.clone())
        .port(plan.port)
        .tls(tls)
        .timeout(Some(SMTP_TIMEOUT));
    if let Some(auth) = plan.auth {
        builder = builder.credentials(Credentials::new(auth.user, auth.pass));
    }
    Ok(builder.build())
}

impl MailSender {
    /// Through the instance's SMTP server (see `MailConfig`): `smtpSender`.
    ///
    /// # Errors
    /// [`MailError::Config`] for an `SMTP_URL` that isn't `smtp://` or `smtps://`, or a `from`
    /// or `reply_to` that isn't an address.
    pub fn smtp(config: &MailConfig) -> Result<Self, MailError> {
        Ok(Self {
            backend: Backend::Smtp(transport(&config.transport)?),
            from: mailbox("SMTP_FROM", &config.from)?,
            reply_to: config
                .reply_to
                .as_deref()
                .map(|a| mailbox("SMTP_REPLY_TO", a))
                .transpose()?,
        })
    }

    /// A sender that keeps what it is given instead of sending, with the [`Outbox`] to read it
    /// (for tests).
    ///
    /// # Errors
    /// Never in practice: the address it sends from is a constant.
    pub fn capture() -> Result<(Self, Outbox), MailError> {
        let outbox = Outbox::default();
        let sender = Self {
            backend: Backend::Capture(outbox.clone()),
            from: mailbox("the capture sender", "Ensydo <ensydo@example.test>")?,
            reply_to: None,
        };
        Ok((sender, outbox))
    }

    /// The message `send` sends: the plain text, and with `html` the HTML part with the icon
    /// attached inline (`smtpSender`'s `sendMail`).
    ///
    /// # Errors
    /// [`MailError::Message`] when `to` isn't an address.
    pub fn message(
        &self,
        to: &str,
        subject: &str,
        text: &str,
        html: Option<&str>,
    ) -> Result<Message, MailError> {
        let to: Mailbox = to
            .parse()
            // Not the address: the error gets logged.
            .map_err(|e| MailError::Message(format!("recipient: {e}")))?;
        let mut builder = Message::builder().from(self.from.clone());
        if let Some(reply_to) = &self.reply_to {
            builder = builder.reply_to(reply_to.clone());
        }
        let builder = builder.to(to).subject(subject);
        let built = match html.filter(|h| !h.is_empty()) {
            Some(html) => {
                let icon = Attachment::new_inline(MAIL_ICON_CID.to_string()).body(
                    MAIL_ICON_PNG.to_vec(),
                    ContentType::parse("image/png")
                        .map_err(|e| MailError::Message(e.to_string()))?,
                );
                builder.multipart(
                    MultiPart::related()
                        .multipart(MultiPart::alternative_plain_html(
                            text.to_string(),
                            html.to_string(),
                        ))
                        .singlepart(icon),
                )
            }
            None => builder.singlepart(SinglePart::plain(text.to_string())),
        };
        built.map_err(|e| MailError::Message(e.to_string()))
    }

    /// Sends one email: `MailSender`.
    ///
    /// # Errors
    /// [`MailError`] when the message is invalid or the SMTP server refuses it.
    pub async fn send(
        &self,
        to: &str,
        subject: &str,
        text: &str,
        html: Option<String>,
    ) -> Result<(), MailError> {
        let message = self.message(to, subject, text, html.as_deref())?;
        match &self.backend {
            Backend::Smtp(transport) => transport
                .send(message)
                .await
                .map(|_| ())
                .map_err(|e| MailError::Send(e.to_string())),
            Backend::Capture(outbox) => {
                outbox
                    .0
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .push(SentMail {
                        to: to.to_string(),
                        subject: subject.to_string(),
                        text: text.to_string(),
                        html,
                    });
                Ok(())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::templates::{feedback_reply_mail, join_invitation_mail, new_feedback_mail};
    use super::*;
    use crate::config::MailAuth;
    use serde::Deserialize;
    use sha2::{Digest, Sha256};

    #[derive(Deserialize)]
    struct Fixture {
        #[serde(rename = "appUrl")]
        app_url: String,
        #[serde(rename = "iconSha256")]
        icon_sha256: String,
        mails: Vec<FixtureMail>,
    }

    #[derive(Deserialize)]
    struct FixtureMail {
        name: String,
        subject: String,
        text: String,
        html: String,
    }

    const FEEDBACK_LINK: &str = "https://app.example.test/settings/feedback";
    const JOIN_LINK: &str = "https://app.example.test/join#token=abc";

    fn fixture() -> Fixture {
        serde_json::from_str(include_str!("../fixtures/mails.json")).unwrap()
    }

    fn smtp_config(transport: MailTransport) -> MailConfig {
        MailConfig {
            transport,
            from: "\"Ensydo\" <ensydo@example.test>".into(),
            reply_to: Some("help@example.test".into()),
        }
    }

    fn plain(auth: Option<MailAuth>) -> MailTransport {
        MailTransport::Smtp {
            host: "localhost".into(),
            port: 1025,
            secure: false,
            require_tls: false,
            ignore_tls: true,
            auth,
        }
    }

    /// What TS renders for each case (`rust-mail-fixture.test.ts`), byte for byte.
    #[test]
    fn templates_render_what_ts_renders() {
        let f = fixture();
        let url = Url::parse(&f.app_url).unwrap();
        for m in &f.mails {
            let (kind, rest) = m.name.split_once(' ').unwrap();
            let rendered = match kind {
                "email_code" => {
                    let (purpose, locale) = rest.split_once(' ').unwrap();
                    assert_eq!(purpose, "signup");
                    email_code_mail(&url, "012345", CodePurpose::Signup, locale)
                }
                "email_have_account" => email_have_account_mail(&url, rest),
                "email_invitation" => {
                    let (what, locale) = rest.split_once(' ').unwrap();
                    let what = match what {
                        "list" => sharing::InviteWhat::List,
                        "group" => sharing::InviteWhat::Group,
                        "watch" => sharing::InviteWhat::Watch,
                        other => panic!("unknown invitation {other}"),
                    };
                    sharing::invitation_mail(&url, "friend@example.test", locale, what)
                }
                "email_share_join" | "email_share_notice" => {
                    let (what, locale) = rest.split_once(' ').unwrap();
                    let what = match what {
                        "list" => sharing::JoinWhat::List,
                        "group" => sharing::JoinWhat::Group,
                        other => panic!("unknown share {other}"),
                    };
                    if kind == "email_share_join" {
                        let link = "https://app.example.test/join#token=abc";
                        sharing::share_join_mail(&url, "friend@example.test", link, locale, what)
                    } else {
                        sharing::share_notice_mail(&url, "friend@example.test", locale, what)
                    }
                }
                "sign_in_added" => {
                    // `sign_in_added <kind> <locale> <device|nodevice> <password|nopassword> <passkeys>`
                    let p: Vec<&str> = rest.split(' ').collect();
                    let [kind, locale, device, password, passkeys] = p.as_slice() else {
                        panic!("bad case {}", m.name)
                    };
                    let notice = SignInAddedNotice {
                        added: match *kind {
                            "passkey" => Added::Passkey,
                            "api_key" => Added::ApiKey,
                            "agent" => Added::Agent,
                            other => panic!("unknown kind {other}"),
                        },
                        device: (*device == "device").then(|| "Firefox · Android".to_string()),
                        password: *password == "password",
                        passkeys: passkeys.parse().unwrap(),
                    };
                    sign_in_added_mail(&url, locale, &notice)
                }
                "new_feedback" => new_feedback_mail(&url, rest, FEEDBACK_LINK),
                "feedback_reply" => {
                    let text = match rest {
                        "en" => "Thanks!\n\nIt is fixed in 1.2.".to_string(),
                        "de" => "Danke!\n\nEs ist in 1.2 behoben.".to_string(),
                        "long" => format!(
                            "{}\n\n\nSecond paragraph.",
                            "Thanks for the report, we looked at it. ".repeat(5)
                        ),
                        other => panic!("unknown reply case {other}"),
                    };
                    let locale = if rest == "de" { "de-AT" } else { "en" };
                    feedback_reply_mail(&url, locale, &text)
                }
                "join_invitation" => {
                    let (locale, android) = match rest {
                        "en" => ("en", false),
                        "de android" => ("de", true),
                        other => panic!("unknown join case {other}"),
                    };
                    join_invitation_mail(&url, "Ann", JOIN_LINK, locale, android)
                }
                "two_step_changed" => {
                    // `two_step_changed <on|off> <locale> <device|nodevice>`
                    let p: Vec<&str> = rest.split(' ').collect();
                    let [state, locale, device] = p.as_slice() else {
                        panic!("bad case {}", m.name)
                    };
                    let device = (*device == "device").then_some("Firefox · Android");
                    two_step_changed_mail(&url, locale, *state == "on", device)
                }
                "password_reset" => {
                    password_reset_mail(&url, "per son+x@example.test", "tok/en=1&x y", rest)
                }
                "email_changed" => email_changed_mail(&url, "new.address@example.test", rest),
                other => panic!("unknown case {other}"),
            };
            assert_eq!(rendered.subject, m.subject, "{}", m.name);
            assert_eq!(rendered.text, m.text, "{}", m.name);
            assert_eq!(rendered.html, m.html, "{}", m.name);
        }
        assert_eq!(f.mails.len(), 4 + 6 + 4 + 4 + 5 + 7 + 8);
    }

    #[test]
    fn the_icon_is_the_one_ts_sends() {
        let digest = Sha256::digest(MAIL_ICON_PNG);
        let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(hex, fixture().icon_sha256);
    }

    #[test]
    fn every_code_purpose_has_a_why() {
        let url = Url::parse("https://app.example.test/").unwrap();
        for locale in ["en", "de"] {
            let texts: Vec<String> = [
                CodePurpose::Signup,
                CodePurpose::Change,
                CodePurpose::Confirm,
            ]
            .into_iter()
            .map(|p| email_code_mail(&url, "111111", p, locale).text)
            .collect();
            assert!(texts.iter().all(|t| t.contains("111111")));
            assert_ne!(texts.first(), texts.get(1));
            assert_ne!(texts.get(1), texts.get(2));
        }
    }

    #[test]
    fn html_escapes_what_people_type() {
        let html = mail_html(&MailContent {
            lang: "en".into(),
            heading: "<b>\"x\" & 'y'</b>".into(),
            ..MailContent::default()
        });
        assert!(html.contains("&lt;b&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/b&gt;"));
    }

    #[test]
    fn the_message_has_the_subject_and_both_parts_with_the_icon() {
        let sender = MailSender::smtp(&smtp_config(plain(None))).unwrap();
        let m = email_code_mail(
            &Url::parse("https://app.example.test/").unwrap(),
            "012345",
            CodePurpose::Signup,
            "en",
        );
        let raw = sender
            .message("person@example.test", &m.subject, &m.text, Some(&m.html))
            .unwrap()
            .formatted();
        let raw = String::from_utf8_lossy(&raw);
        assert!(raw.contains("Subject: 012345 is your Ensydo code"), "{raw}");
        assert!(raw.contains("From: Ensydo <ensydo@example.test>"));
        assert!(raw.contains("Reply-To: help@example.test"));
        assert!(raw.contains("To: person@example.test"));
        assert!(raw.contains("Content-Type: multipart/related"));
        assert!(raw.contains("Content-Type: text/plain"));
        assert!(raw.contains("Content-Type: text/html"));
        assert!(raw.contains("Content-Type: image/png"));
        assert!(raw.contains("Content-ID: <icon@ensydo>"));
        assert!(raw.contains("Content-Disposition: inline"));
    }

    #[test]
    fn without_html_the_message_is_plain_text_only() {
        let sender = MailSender::smtp(&smtp_config(plain(None))).unwrap();
        let raw = sender
            .message("person@example.test", "Hi", "Hello", None)
            .unwrap()
            .formatted();
        let raw = String::from_utf8_lossy(&raw);
        assert!(raw.contains("Content-Type: text/plain"));
        assert!(!raw.contains("multipart"));
        assert!(!raw.contains("image/png"));
    }

    #[test]
    fn a_bad_recipient_is_an_error() {
        let sender = MailSender::smtp(&smtp_config(plain(None))).unwrap();
        assert!(matches!(
            sender.message("not an address", "Hi", "Hello", None),
            Err(MailError::Message(_))
        ));
    }

    fn smtp(port: u16, secure: bool, require_tls: bool, ignore_tls: bool) -> MailTransport {
        MailTransport::Smtp {
            host: "smtp.example.test".into(),
            port,
            secure,
            require_tls,
            ignore_tls,
            auth: None,
        }
    }

    fn plan_of(url: &str) -> SmtpPlan {
        smtp_plan(&MailTransport::Url(url.into())).unwrap()
    }

    #[test]
    fn smtp_security_picks_the_transport() {
        // SMTP_SECURITY=tls, starttls, off (config.rs sets exactly one).
        for (transport, security) in [
            (smtp(465, true, false, false), SmtpSecurity::Implicit),
            (smtp(587, false, true, false), SmtpSecurity::StartTls),
            (smtp(25, false, false, true), SmtpSecurity::Plain),
            // Neither: nodemailer upgrades when the server offers STARTTLS.
            (smtp(2525, false, false, false), SmtpSecurity::Opportunistic),
            // requireTLS beats ignoreTLS (SMTPConnection).
            (smtp(587, false, true, true), SmtpSecurity::StartTls),
            // secure set to false: port 465 stays STARTTLS.
            (smtp(465, false, true, false), SmtpSecurity::StartTls),
        ] {
            let plan = smtp_plan(&transport).unwrap();
            assert_eq!(plan.security, security, "{transport:?}");
            assert!(!plan.accept_invalid_certs);
            assert_eq!(plan.host, "smtp.example.test");
        }
        assert_eq!(
            smtp_plan(&smtp(2525, true, false, false)).unwrap().port,
            2525
        );
        for (secure, require_tls, ignore_tls) in [
            (true, false, false),
            (false, true, false),
            (false, false, true),
        ] {
            let config = smtp_config(smtp(587, secure, require_tls, ignore_tls));
            assert!(MailSender::smtp(&config).is_ok());
        }
    }

    #[test]
    fn smtp_url_reads_as_nodemailer_does() {
        let plan = plan_of("smtps://us%40er:p%2Fw@mail.example.test");
        assert_eq!(
            plan,
            SmtpPlan {
                host: "mail.example.test".into(),
                port: 465,
                security: SmtpSecurity::Implicit,
                accept_invalid_certs: false,
                auth: Some(MailAuth {
                    user: "us@er".into(),
                    pass: "p/w".into(),
                }),
            }
        );
        let plan = plan_of("smtp://mail.example.test");
        assert_eq!(
            (plan.port, plan.security, plan.auth),
            (587, SmtpSecurity::Opportunistic, None)
        );
        assert_eq!(
            plan_of("smtp://mail.example.test:587?requireTLS=true").security,
            SmtpSecurity::StartTls
        );
        assert_eq!(
            plan_of("smtp://localhost:1025/?ignoreTLS=true").security,
            SmtpSecurity::Plain
        );
        // requireTLS beats ignoreTLS; JS truthiness of the values; the first of a repeated one.
        assert_eq!(
            plan_of("smtp://h?ignoreTLS=true&requireTLS=1").security,
            SmtpSecurity::StartTls
        );
        assert_eq!(
            plan_of("smtp://h?ignoreTLS=0").security,
            SmtpSecurity::Opportunistic
        );
        assert_eq!(
            plan_of("smtp://h?ignoreTLS=false&ignoreTLS=true").security,
            SmtpSecurity::Opportunistic
        );
        // smtp:// sets secure, so the query's doesn't count; 465 stays STARTTLS when offered.
        let plan = plan_of("smtp://h:465?secure=true");
        assert_eq!(
            (plan.port, plan.security),
            (465, SmtpSecurity::Opportunistic)
        );
        // smtps:// on another port is TLS from the start.
        let plan = plan_of("smtps://h:2465");
        assert_eq!((plan.port, plan.security), (2465, SmtpSecurity::Implicit));
        // A port in the query when the URL has none.
        assert_eq!(plan_of("smtp://h?port=2525").port, 2525);
        assert_eq!(plan_of("smtp://h:26?port=2525").port, 26);
        // tls.rejectUnauthorized=false: any certificate (only the boolean false).
        assert!(plan_of("smtps://h?tls.rejectUnauthorized=false").accept_invalid_certs);
        assert!(!plan_of("smtps://h?tls.rejectUnauthorized=0").accept_invalid_certs);
        // Nested options other than tls.* are ignored.
        assert_eq!(plan_of("smtp://h?auth.user=x").auth, None);
        // IPv6 hosts without brackets, as url.parse's hostname.
        assert_eq!(plan_of("smtp://[::1]:25").host, "::1");
        assert!(
            MailSender::smtp(&smtp_config(MailTransport::Url(
                "smtps://u:p@smtp.example.test".into()
            )))
            .is_ok()
        );
    }

    #[test]
    fn other_url_schemes_are_refused() {
        for url in ["direct://h", "https://h", "not a url"] {
            let config = smtp_config(MailTransport::Url(url.into()));
            assert!(
                matches!(MailSender::smtp(&config), Err(MailError::Config(_))),
                "{url}"
            );
        }
    }

    #[test]
    fn plain_smtp_with_login_and_url_is_served() {
        let auth = MailAuth {
            user: "u".into(),
            pass: "p".into(),
        };
        assert!(MailSender::smtp(&smtp_config(plain(Some(auth)))).is_ok());
        let url = MailTransport::Url("smtp://us%40er:p%2Fw@localhost:1025/?ignoreTLS=true".into());
        assert!(MailSender::smtp(&smtp_config(url)).is_ok());
    }

    #[test]
    fn a_bad_from_is_refused() {
        let mut config = smtp_config(plain(None));
        config.from = "nonsense".into();
        assert!(matches!(
            MailSender::smtp(&config),
            Err(MailError::Config(_))
        ));
    }

    #[test]
    fn percent_escapes_are_decoded() {
        assert_eq!(percent_decode("a%40b%2fc%zz%4"), "a@b/c%zz%4");
    }

    #[tokio::test]
    async fn the_capture_sender_keeps_what_the_templates_send() {
        let (sender, outbox) = MailSender::capture().unwrap();
        let url = Url::parse("https://app.example.test/").unwrap();
        send_email_code(
            &sender,
            &url,
            "a@example.test",
            "012345",
            CodePurpose::Signup,
            "de",
        )
        .await
        .unwrap();
        send_email_have_account(&sender, &url, "a@example.test", "en")
            .await
            .unwrap();
        let sent = outbox.sent();
        assert_eq!(sent.len(), 2);
        assert_eq!(
            sent.first().map(|m| m.subject.as_str()),
            Some("012345 ist dein Ensydo-Code")
        );
        assert_eq!(
            sent.get(1).map(|m| m.subject.as_str()),
            Some("You already have an Ensydo account")
        );
        assert!(
            sent.get(1)
                .and_then(|m| m.html.as_deref())
                .is_some_and(|h| h.contains("<html"))
        );
    }
}
