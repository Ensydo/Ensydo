//! Mail: `mail.ts` and `mail-html.ts` (the SMTP sender and the templates the ported routes send).
//!
//! [`MailSender`] is `smtpSender` on lettre. It speaks plain SMTP only (`SMTP_SECURITY=off`):
//! the server's TLS (rustls with the `ring` provider) comes in a later change, and until then a
//! config that asks for TLS is refused when the sender is made, so the server doesn't start
//! instead of sending in plain text. The HTML is [`html::mail_html`], the sign-up route's two
//! emails are in [`templates`].

pub mod html;
pub mod sharing;
pub mod templates;
pub mod trial;

use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use lettre::message::header::ContentType;
use lettre::message::{Attachment, Mailbox, MultiPart, SinglePart};
use lettre::transport::smtp::authentication::Credentials;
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

const NEEDS_TLS: &str = "this server sends mail without TLS only for now: set SMTP_SECURITY=off";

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

/// The transport for the settings: `smtpSender`'s `nodemailer.createTransport`.
fn transport(options: &MailTransport) -> Result<AsyncSmtpTransport<Tokio1Executor>, MailError> {
    let (host, port, credentials) = match options {
        MailTransport::Smtp {
            host,
            port,
            secure,
            require_tls,
            ignore_tls,
            auth,
        } => {
            if *secure || *require_tls || !*ignore_tls {
                return Err(MailError::Config(NEEDS_TLS.into()));
            }
            (host.clone(), *port, auth.clone())
        }
        MailTransport::Url(raw) => {
            // nodemailer's URL: `smtp://user:pass@host:port/?ignoreTLS=true`; without that
            // option it would start TLS when the server offers it, which isn't served yet.
            let url = Url::parse(raw)
                .map_err(|e| MailError::Config(format!("SMTP_URL is not a URL: {e}")))?;
            let ignore_tls = url
                .query_pairs()
                .any(|(k, v)| k == "ignoreTLS" && v == "true");
            if url.scheme() != "smtp" || !ignore_tls {
                return Err(MailError::Config(format!(
                    "SMTP_URL: {NEEDS_TLS} (smtp://…?ignoreTLS=true)"
                )));
            }
            let Some(host) = url.host_str() else {
                return Err(MailError::Config("SMTP_URL has no host".into()));
            };
            let auth = (!url.username().is_empty()).then(|| MailAuth {
                user: percent_decode(url.username()),
                pass: percent_decode(url.password().unwrap_or("")),
            });
            (host.to_string(), url.port().unwrap_or(25), auth)
        }
    };
    let mut builder = AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(host)
        .port(port)
        .timeout(Some(SMTP_TIMEOUT));
    if let Some(auth) = credentials {
        builder = builder.credentials(Credentials::new(auth.user, auth.pass));
    }
    Ok(builder.build())
}

impl MailSender {
    /// Through the instance's SMTP server (see `MailConfig`): `smtpSender`.
    ///
    /// # Errors
    /// [`MailError::Config`] for a config that asks for TLS (not served yet), or whose `from`
    /// or `reply_to` isn't an address.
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

    #[test]
    fn a_config_that_asks_for_tls_is_refused() {
        for (secure, require_tls, ignore_tls) in [
            (true, false, false),
            (false, true, false),
            (false, false, false),
        ] {
            let config = smtp_config(MailTransport::Smtp {
                host: "smtp.example.test".into(),
                port: 587,
                secure,
                require_tls,
                ignore_tls,
                auth: None,
            });
            assert!(matches!(
                MailSender::smtp(&config),
                Err(MailError::Config(_))
            ));
        }
        for url in [
            "smtps://u:p@smtp.example.test",
            "smtp://smtp.example.test:587",
        ] {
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
