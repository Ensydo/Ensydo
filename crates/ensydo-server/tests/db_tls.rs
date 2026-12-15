//! TLS to Postgres (`db::Database`, db.ts `connect` and `databaseTls`): real handshakes against a
//! stand-in server on 127.0.0.1 that answers the SSL request as Postgres does, takes the
//! startup message (over TLS or not) and refuses it with an error of its own. No Postgres needed.

#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::sync::Arc;

use ensydo_server::db::Database;
use rcgen::{BasicConstraints, CertificateParams, CertifiedIssuer, IsCa, KeyPair};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use tokio::io::{AsyncRead, AsyncReadExt as _, AsyncWrite, AsyncWriteExt as _};
use tokio::net::TcpListener;

/// The SSL request's code (`80877103`).
const SSL_REQUEST: [u8; 4] = [0x04, 0xd2, 0x16, 0x2f];

/// A CA and a server certificate it issued for `names`.
struct Pki {
    ca_pem: String,
    server: Arc<rustls::ServerConfig>,
}

fn issue(names: &[&str]) -> Pki {
    let mut ca = CertificateParams::new(Vec::<String>::new()).unwrap();
    ca.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
    ca.distinguished_name
        .push(rcgen::DnType::CommonName, "Ensydo test CA");
    let ca = CertifiedIssuer::self_signed(ca, KeyPair::generate().unwrap()).unwrap();
    let key = KeyPair::generate().unwrap();
    let names: Vec<String> = names.iter().map(|n| (*n).to_owned()).collect();
    let leaf = CertificateParams::new(names)
        .unwrap()
        .signed_by(&key, &ca)
        .unwrap();
    let chain: Vec<CertificateDer<'static>> = vec![leaf.der().clone()];
    let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key.serialize_der()));
    #[expect(deprecated, reason = "ring's provider, as the server's")]
    let provider = rustls::crypto::ring::default_provider();
    let server = rustls::ServerConfig::builder_with_provider(Arc::new(provider))
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(chain, key)
        .unwrap();
    Pki {
        ca_pem: ca.pem(),
        server: Arc::new(server),
    }
}

/// What the stand-in saw of the one connection it took.
#[derive(Debug, PartialEq, Eq)]
struct Seen {
    /// The startup message came over TLS.
    tls: bool,
    /// A startup message came at all.
    startup: bool,
}

/// Reads one startup message (its length first) and refuses it with an `ErrorResponse`.
async fn refuse_startup<S: AsyncRead + AsyncWrite + Unpin>(stream: &mut S, head: &[u8]) -> bool {
    let mut head = head.to_vec();
    if head.len() < 4 {
        let mut len = [0_u8; 4];
        if stream.read_exact(&mut len).await.is_err() {
            return false;
        }
        head = len.to_vec();
    }
    let len = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as usize;
    let mut rest = vec![0_u8; len - head.len()];
    if stream.read_exact(&mut rest).await.is_err() {
        return false;
    }
    let mut fields = Vec::new();
    for (code, value) in [(b'S', "FATAL"), (b'C', "28000"), (b'M', "stand-in server")] {
        fields.push(code);
        fields.extend_from_slice(value.as_bytes());
        fields.push(0);
    }
    fields.push(0);
    let mut message = vec![b'E'];
    message.extend_from_slice(&u32::try_from(fields.len() + 4).unwrap().to_be_bytes());
    message.extend_from_slice(&fields);
    let _ = stream.write_all(&message).await;
    let _ = stream.flush().await;
    true
}

/// A stand-in Postgres for one connection: `tls` answers the SSL request with `S` and does the
/// handshake with it, `None` answers `N`.
async fn stand_in(tls: Option<Arc<rustls::ServerConfig>>) -> (u16, tokio::task::JoinHandle<Seen>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let task = tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let mut head = [0_u8; 8];
        socket.read_exact(&mut head).await.unwrap();
        if head[4..] != SSL_REQUEST {
            let startup = refuse_startup(&mut socket, &head).await;
            return Seen {
                tls: false,
                startup,
            };
        }
        let Some(config) = tls else {
            socket.write_all(b"N").await.unwrap();
            let startup = refuse_startup(&mut socket, &[]).await;
            return Seen {
                tls: false,
                startup,
            };
        };
        socket.write_all(b"S").await.unwrap();
        match tokio_rustls::TlsAcceptor::from(config).accept(socket).await {
            Ok(mut stream) => {
                let startup = refuse_startup(&mut stream, &[]).await;
                Seen { tls: true, startup }
            }
            Err(_) => Seen {
                tls: false,
                startup: false,
            },
        }
    });
    (port, task)
}

/// Connects to the stand-in as `url` (with `{port}`) and `ca` say; whether the server's own
/// error came back (the connection got through to the startup).
async fn connect(
    url: &str,
    ca: Option<&str>,
    tls: Option<Arc<rustls::ServerConfig>>,
) -> (bool, Seen) {
    let (port, seen) = stand_in(tls).await;
    let url = url.replace("{port}", &port.to_string());
    let database = Database::new(&url, ca).unwrap();
    let err = database.connect().await.err().unwrap();
    let got_through = err
        .as_db_error()
        .is_some_and(|e| e.message() == "stand-in server");
    (got_through, seen.await.unwrap())
}

const THROUGH_TLS: (bool, Seen) = (
    true,
    Seen {
        tls: true,
        startup: true,
    },
);
const PLAIN: (bool, Seen) = (
    true,
    Seen {
        tls: false,
        startup: true,
    },
);
const REFUSED: (bool, Seen) = (
    false,
    Seen {
        tls: false,
        startup: false,
    },
);

#[tokio::test]
async fn without_sslmode_it_speaks_plain_tcp() {
    let pki = issue(&["localhost"]);
    let url = "postgres://u:p@127.0.0.1:{port}/x";
    assert_eq!(connect(url, None, Some(pki.server.clone())).await, PLAIN);
    let url = "postgres://u:p@127.0.0.1:{port}/x?sslmode=disable";
    assert_eq!(connect(url, None, Some(pki.server)).await, PLAIN);
}

#[tokio::test]
async fn require_encrypts_and_takes_any_certificate() {
    // Issued by a CA the client doesn't know, for another name.
    let pki = issue(&["db.example.test"]);
    let url = "postgres://u:p@127.0.0.1:{port}/x?sslmode=require";
    assert_eq!(connect(url, None, Some(pki.server)).await, THROUGH_TLS);
    // Without TLS on the server it refuses.
    assert_eq!(connect(url, None, None).await, REFUSED);
}

#[tokio::test]
async fn prefer_and_allow_go_without_tls_when_the_server_has_none() {
    let pki = issue(&["db.example.test"]);
    for mode in ["prefer", "allow"] {
        let url = format!("postgres://u:p@127.0.0.1:{{port}}/x?sslmode={mode}");
        assert_eq!(connect(&url, None, None).await, PLAIN, "{mode}");
        assert_eq!(
            connect(&url, None, Some(pki.server.clone())).await,
            THROUGH_TLS,
            "{mode}"
        );
    }
}

#[tokio::test]
async fn verify_full_without_a_ca_checks_against_the_system_s_certificates() {
    let pki = issue(&["localhost"]);
    for url in [
        "postgres://u:p@localhost:{port}/x?sslmode=verify-full",
        "postgres://u:p@localhost:{port}/x?ssl=true",
    ] {
        assert_eq!(
            connect(url, None, Some(pki.server.clone())).await,
            REFUSED,
            "{url}"
        );
    }
}

#[tokio::test]
async fn database_ca_checks_the_chain_and_the_name_only_with_verify_full() {
    let pki = issue(&["db.example.test"]);
    let ca = Some(pki.ca_pem.as_str());
    // TLS whatever the mode, the chain checked, any name.
    for url in [
        "postgres://u:p@127.0.0.1:{port}/x",
        "postgres://u:p@127.0.0.1:{port}/x?sslmode=require",
        "postgres://u:p@127.0.0.1:{port}/x?sslmode=verify-ca",
    ] {
        assert_eq!(
            connect(url, ca, Some(pki.server.clone())).await,
            THROUGH_TLS,
            "{url}"
        );
    }
    // A TLS-less server is refused, prefer or not.
    let url = "postgres://u:p@127.0.0.1:{port}/x?sslmode=prefer";
    assert_eq!(connect(url, ca, None).await, REFUSED);
    // verify-full: the name too.
    let url = "postgres://u:p@127.0.0.1:{port}/x?sslmode=verify-full";
    assert_eq!(connect(url, ca, Some(pki.server.clone())).await, REFUSED);
    let named = issue(&["localhost"]);
    let url = "postgres://u:p@localhost:{port}/x?sslmode=verify-full";
    assert_eq!(
        connect(url, Some(&named.ca_pem), Some(named.server)).await,
        THROUGH_TLS
    );
    // Another CA's certificate is refused.
    let other = issue(&["db.example.test"]);
    let url = "postgres://u:p@127.0.0.1:{port}/x?sslmode=require";
    assert_eq!(connect(url, ca, Some(other.server)).await, REFUSED);
}

#[test]
fn urls_and_cas_that_cant_work_are_refused_before_connecting() {
    assert!(Database::new("host=localhost user=u", None).is_err());
    assert!(Database::new("postgres://u@localhost/x", Some("not a certificate")).is_err());
    assert!(
        Database::new(
            "postgres://u@localhost/x?sslmode=verify-full&application_name=a",
            None
        )
        .is_ok()
    );
}
