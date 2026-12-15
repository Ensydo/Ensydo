//! SMTP over TLS (`mail::MailSender`, mail.ts's nodemailer): real handshakes against a stand-in
//! SMTP server on 127.0.0.1, TLS from the start (`smtps://`, `SMTP_SECURITY=tls`) and STARTTLS
//! (`SMTP_SECURITY=starttls`), with a certificate no system trusts.

#![expect(
    clippy::unwrap_used,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::sync::Arc;

use ensydo_server::config::{MailConfig, MailTransport};
use ensydo_server::mail::{MailError, MailSender};
use rcgen::{CertificateParams, KeyPair};
use rustls::pki_types::{PrivateKeyDer, PrivatePkcs8KeyDer};
use tokio::io::{AsyncBufReadExt as _, AsyncRead, AsyncWrite, AsyncWriteExt as _, BufReader};
use tokio::net::TcpListener;

/// A self-signed certificate for `localhost`.
fn server_config() -> Arc<rustls::ServerConfig> {
    let key = KeyPair::generate().unwrap();
    let cert = CertificateParams::new(vec!["localhost".into()])
        .unwrap()
        .self_signed(&key)
        .unwrap();
    let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key.serialize_der()));
    #[expect(deprecated, reason = "ring's provider, as the server's")]
    let provider = rustls::crypto::ring::default_provider();
    Arc::new(
        rustls::ServerConfig::builder_with_provider(Arc::new(provider))
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(vec![cert.der().clone()], key)
            .unwrap(),
    )
}

/// What the stand-in got: the message's text, and whether it came over TLS.
#[derive(Debug, Default)]
struct Got {
    tls: bool,
    /// The client logged in (offered only once TLS is on).
    auth: bool,
    data: Option<String>,
}

/// The SMTP dialogue after the greeting, until QUIT or the end of the connection. `starttls`:
/// EHLO offers it; returns `true` when the client asked for it.
async fn dialogue<S: AsyncRead + AsyncWrite + Unpin>(
    stream: &mut BufReader<S>,
    starttls: bool,
    got: &mut Got,
) -> bool {
    let mut line = String::new();
    loop {
        line.clear();
        if stream.read_line(&mut line).await.unwrap_or(0) == 0 {
            return false;
        }
        let command = line.trim_end().to_ascii_uppercase();
        let reply: &[u8] = if command.starts_with("EHLO") {
            if starttls {
                b"250-localhost\r\n250 STARTTLS\r\n"
            } else {
                b"250-localhost\r\n250 AUTH PLAIN LOGIN\r\n"
            }
        } else if command.starts_with("AUTH") {
            got.auth = true;
            b"235 authenticated\r\n"
        } else if command == "STARTTLS" {
            stream.write_all(b"220 go ahead\r\n").await.unwrap();
            stream.flush().await.unwrap();
            return true;
        } else if command == "DATA" {
            stream.write_all(b"354 go on\r\n").await.unwrap();
            stream.flush().await.unwrap();
            let mut data = String::new();
            loop {
                line.clear();
                if stream.read_line(&mut line).await.unwrap_or(0) == 0 {
                    return false;
                }
                if line == ".\r\n" {
                    break;
                }
                data.push_str(&line);
            }
            got.data = Some(data);
            b"250 queued\r\n"
        } else if command == "QUIT" {
            stream.write_all(b"221 bye\r\n").await.unwrap();
            return false;
        } else {
            b"250 ok\r\n"
        };
        stream.write_all(reply).await.unwrap();
        stream.flush().await.unwrap();
    }
}

/// A stand-in SMTP server for one connection: TLS from the start (`implicit`) or STARTTLS.
async fn stand_in(implicit: bool) -> (u16, tokio::task::JoinHandle<Got>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let acceptor = tokio_rustls::TlsAcceptor::from(server_config());
    let task = tokio::spawn(async move {
        let mut got = Got::default();
        let (socket, _) = listener.accept().await.unwrap();
        if implicit {
            let Ok(tls) = acceptor.accept(socket).await else {
                return got;
            };
            got.tls = true;
            let mut tls = BufReader::new(tls);
            tls.write_all(b"220 localhost ready\r\n").await.unwrap();
            tls.flush().await.unwrap();
            dialogue(&mut tls, false, &mut got).await;
            return got;
        }
        let mut plain = BufReader::new(socket);
        plain.write_all(b"220 localhost ready\r\n").await.unwrap();
        plain.flush().await.unwrap();
        if !dialogue(&mut plain, true, &mut got).await {
            return got;
        }
        let Ok(tls) = acceptor.accept(plain.into_inner()).await else {
            return got;
        };
        got.tls = true;
        let mut tls = BufReader::new(tls);
        dialogue(&mut tls, false, &mut got).await;
        got
    });
    (port, task)
}

fn config(transport: MailTransport) -> MailConfig {
    MailConfig {
        transport,
        from: "\"Ensydo\" <ensydo@example.test>".into(),
        reply_to: None,
    }
}

async fn send(transport: MailTransport) -> Result<(), MailError> {
    let sender = MailSender::smtp(&config(transport)).unwrap();
    sender
        .send("person@example.test", "Hi", "Hello over TLS", None)
        .await
}

#[tokio::test]
async fn smtps_sends_over_tls_from_the_first_byte() {
    let (port, got) = stand_in(true).await;
    let url = format!("smtps://u:p@localhost:{port}/?tls.rejectUnauthorized=false");
    send(MailTransport::Url(url)).await.unwrap();
    let got = got.await.unwrap();
    assert!(got.tls && got.auth);
    assert!(got.data.unwrap().contains("Hello over TLS"));
}

#[tokio::test]
async fn starttls_upgrades_before_the_mail() {
    let (port, got) = stand_in(false).await;
    let url = format!("smtp://u:p@localhost:{port}/?requireTLS=true&tls.rejectUnauthorized=false");
    send(MailTransport::Url(url)).await.unwrap();
    let got = got.await.unwrap();
    assert!(got.tls && got.auth);
    assert!(got.data.unwrap().contains("Hello over TLS"));
    // smtp:// without options: STARTTLS because the server offers it.
    let (port, got) = stand_in(false).await;
    let url = format!("smtp://localhost:{port}/?tls.rejectUnauthorized=false");
    send(MailTransport::Url(url)).await.unwrap();
    assert!(got.await.unwrap().tls);
}

#[tokio::test]
async fn an_untrusted_certificate_is_refused() {
    // SMTP_SECURITY=tls and starttls check the certificate against the system's CAs.
    for (implicit, secure, require_tls) in [(true, true, false), (false, false, true)] {
        let (port, got) = stand_in(implicit).await;
        let transport = MailTransport::Smtp {
            host: "localhost".into(),
            port,
            secure,
            require_tls,
            ignore_tls: false,
            auth: None,
        };
        assert!(matches!(send(transport).await, Err(MailError::Send(_))));
        let got = got.await.unwrap();
        assert!(!got.tls && got.data.is_none(), "{got:?}");
    }
}
