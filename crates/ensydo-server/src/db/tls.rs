//! TLS to Postgres: what postgres.js' `ssl` option does in db.ts (`connect`, `databaseTls`), as
//! tokio-postgres' TLS hook on rustls with `ring` (the server's TLS stack, ADR 002).
//!
//! postgres.js 4 takes the mode from the URL's `sslmode` (or `ssl`), its files from `sslrootcert`,
//! `sslcert` and `sslkey` (`certificates`, `withCertificates`) and, with `DATABASE_CA`, a `ca` of
//! its own ([`TlsPlan::of`] and [`TlsPlan::with_files`] decide it the same way):
//!
//! - no mode, `disable` or `false`, and no CA or file: plain TCP;
//! - `require`, `prefer`, `allow` without a CA: encrypted, any certificate; `prefer` and `allow`
//!   connect without TLS when the server has none, `require` refuses;
//! - any other mode without a CA (`verify-full`, `verify-ca`, `true`, or `sslrootcert=system`):
//!   Node's defaults, the chain against the system's CA certificates and the host name;
//! - `DATABASE_CA` (whatever the mode): TLS is a must, the chain is checked against that CA only,
//!   the host name too only with `sslmode=verify-full` (libpq's `verify-ca`/`verify-full`);
//! - a file (`sslrootcert=<path>`, or a client certificate) without `DATABASE_CA`: TLS is a must
//!   (`require` when no mode is given) unless the mode is `disable`; `verify-full` and `true`
//!   check the chain (against the file, else the system's) and the name, any other mode the
//!   chain against the file only, or nothing without one. `DATABASE_CA` wins over the file.
//!
//! A client certificate (`sslcert` and `sslkey`, PEM) goes with whatever plan. SCRAM's channel
//! binding (`tls-server-end-point`) works over it, as in postgres.js and libpq.

use std::future::Future;
use std::io;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};

use rustls::client::WebPkiServerVerifier;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{CryptoProvider, WebPkiSupportedAlgorithms};
use rustls::pki_types::pem::PemObject as _;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, ServerName, UnixTime};
use rustls::{
    CertificateError, ClientConfig, DigitallySignedStruct, RootCertStore, SignatureScheme,
};
use sha2::{Digest as _, Sha256, Sha384, Sha512};
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio_postgres::Socket;
use tokio_postgres::config::SslMode;
use tokio_postgres::tls::{ChannelBinding, MakeTlsConnect, TlsConnect};

/// How the server's certificate is checked.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verify {
    /// Any certificate (`rejectUnauthorized: false`): encrypted, not authenticated.
    Any,
    /// The chain against the system's CA certificates, and the host name (Node's defaults).
    System,
    /// The chain against `DATABASE_CA`; the host name only when `hostname` (`verify-full`).
    Ca {
        /// Whether the host name must match the certificate too.
        hostname: bool,
    },
}

/// What postgres.js does for a URL and `DATABASE_CA`: TLS or not, and how it checks.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TlsPlan {
    /// Plain TCP (no `sslmode`, `disable`, or `false`, and no CA).
    Off,
    /// TLS.
    On {
        /// Without TLS when the server has none (`prefer`, `allow`).
        fallback: bool,
        /// How the certificate is checked.
        verify: Verify,
    },
}

impl TlsPlan {
    /// postgres.js' choice for `ssl` (the URL's `sslmode`, else its `ssl`; `databaseTls` when
    /// there's a CA, `DATABASE_CA`). `PGSSLMODE` isn't read (the TS server's settings don't name
    /// it either).
    #[must_use]
    pub fn of(mode: Option<&str>, has_ca: bool) -> Self {
        if has_ca {
            return Self::On {
                fallback: false,
                verify: Verify::Ca {
                    hostname: mode == Some("verify-full"),
                },
            };
        }
        match mode {
            None | Some("" | "disable" | "false") => Self::Off,
            Some("require") => Self::On {
                fallback: false,
                verify: Verify::Any,
            },
            Some("prefer" | "allow") => Self::On {
                fallback: true,
                verify: Verify::Any,
            },
            Some(_) => Self::On {
                fallback: false,
                verify: Verify::System,
            },
        }
    }

    /// postgres.js' `withCertificates` without `DATABASE_CA`: `ca` when `sslrootcert` names a
    /// file, `client` with `sslcert` and `sslkey` (`sslrootcert=system` is the mode
    /// `verify-full`). With either, TLS is a must unless the mode is `disable`, and `require` is
    /// the mode when none is given.
    #[must_use]
    pub fn with_files(mode: Option<&str>, ca: bool, client: bool) -> Self {
        if !ca && !client {
            return Self::of(mode, false);
        }
        let verify = match mode.unwrap_or("") {
            "disable" | "false" => return Self::Off,
            "true" | "verify-full" if ca => Verify::Ca { hostname: true },
            "true" | "verify-full" => Verify::System,
            _ if ca => Verify::Ca { hostname: false },
            _ => Verify::Any,
        };
        Self::On {
            fallback: false,
            verify,
        }
    }

    /// tokio-postgres' mode for it.
    #[must_use]
    pub fn ssl_mode(self) -> SslMode {
        match self {
            Self::Off => SslMode::Disable,
            Self::On { fallback: true, .. } => SslMode::Prefer,
            Self::On {
                fallback: false, ..
            } => SslMode::Require,
        }
    }
}

/// A client certificate for the database (`sslcert` and `sslkey`): the PEM files' text.
pub struct ClientCert {
    /// The certificate, then any intermediates.
    pub cert: String,
    /// Its private key (PKCS #8, PKCS #1 or SEC1, unencrypted).
    pub key: String,
}

impl std::fmt::Debug for ClientCert {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ClientCert").finish_non_exhaustive()
    }
}

/// Why TLS to the database can't be set up.
#[derive(Debug, thiserror::Error)]
pub enum TlsError {
    /// The CA (`DATABASE_CA`, else `sslrootcert`'s file) holds no usable certificate.
    #[error("the CA certificate (DATABASE_CA, else sslrootcert): {0}")]
    Ca(String),
    /// `sslcert` or `sslkey` holds no usable certificate or key.
    #[error("{0}")]
    Client(String),
    /// The system's CA certificates couldn't be read.
    #[error("the system's CA certificates: {0}")]
    Roots(String),
    /// rustls refused the setup.
    #[error("TLS: {0}")]
    Rustls(#[from] rustls::Error),
}

/// ring, the provider ADR 002 chose (as outbound.rs).
fn provider() -> Arc<CryptoProvider> {
    #[expect(deprecated, reason = "ring's provider: the TLS crypto ADR 002 chose")]
    let provider = rustls::crypto::ring::default_provider();
    Arc::new(provider)
}

fn ca_roots(ca: &str) -> Result<RootCertStore, TlsError> {
    let mut roots = RootCertStore::empty();
    for cert in CertificateDer::pem_slice_iter(ca.as_bytes()) {
        roots
            .add(cert.map_err(|e| TlsError::Ca(e.to_string()))?)
            .map_err(|e| TlsError::Ca(e.to_string()))?;
    }
    if roots.is_empty() {
        return Err(TlsError::Ca("no certificate in it".into()));
    }
    Ok(roots)
}

fn system_roots() -> Result<RootCertStore, TlsError> {
    let found = rustls_native_certs::load_native_certs();
    let mut roots = RootCertStore::empty();
    let (_, _) = roots.add_parsable_certificates(found.certs);
    if roots.is_empty() {
        return Err(TlsError::Roots(match found.errors.first() {
            Some(err) => err.to_string(),
            None => "none found".into(),
        }));
    }
    Ok(roots)
}

/// The certificate chain and key of a [`ClientCert`].
fn client_identity(
    client: &ClientCert,
) -> Result<(Vec<CertificateDer<'static>>, PrivateKeyDer<'static>), TlsError> {
    let chain = CertificateDer::pem_slice_iter(client.cert.as_bytes())
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| TlsError::Client(format!("sslcert: {e}")))?;
    if chain.is_empty() {
        return Err(TlsError::Client("sslcert: no certificate in it".into()));
    }
    let key = PrivateKeyDer::from_pem_slice(client.key.as_bytes())
        .map_err(|e| TlsError::Client(format!("sslkey: {e}")))?;
    Ok((chain, key))
}

/// The rustls setup for a plan (`None` for [`TlsPlan::Off`]), with the CA ([`Verify::Ca`]) and
/// the client certificate if any; `alpn`: `sslnegotiation=direct`, which names the protocol as
/// postgres.js does.
///
/// # Errors
/// An unusable CA or client certificate, no system CA certificates where they're needed, or
/// rustls refusing.
pub fn client_config(
    plan: TlsPlan,
    ca: Option<&str>,
    client: Option<&ClientCert>,
    alpn: bool,
) -> Result<Option<Arc<ClientConfig>>, TlsError> {
    let TlsPlan::On { verify, .. } = plan else {
        return Ok(None);
    };
    let provider = provider();
    let builder = ClientConfig::builder_with_provider(Arc::clone(&provider))
        .with_safe_default_protocol_versions()?;
    let builder = match verify {
        Verify::Any => builder
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(AnyCertificate(
                provider.signature_verification_algorithms,
            ))),
        Verify::System => builder.with_root_certificates(system_roots()?),
        Verify::Ca { hostname } => {
            let roots = ca_roots(ca.unwrap_or(""))?;
            if hostname {
                builder.with_root_certificates(roots)
            } else {
                let chain = WebPkiServerVerifier::builder_with_provider(Arc::new(roots), provider)
                    .build()
                    .map_err(|e| TlsError::Ca(e.to_string()))?;
                builder
                    .dangerous()
                    .with_custom_certificate_verifier(Arc::new(ChainOnly(chain)))
            }
        }
    };
    let mut config = match client {
        Some(client) => {
            let (chain, key) = client_identity(client)?;
            builder
                .with_client_auth_cert(chain, key)
                .map_err(|e| TlsError::Client(format!("sslcert and sslkey: {e}")))?
        }
        None => builder.with_no_client_auth(),
    };
    if alpn {
        config.alpn_protocols = vec![b"postgresql".to_vec()];
    }
    Ok(Some(Arc::new(config)))
}

/// `rejectUnauthorized: false`: any certificate, though the handshake's signatures still have
/// to be made with its key.
#[derive(Debug)]
struct AnyCertificate(WebPkiSupportedAlgorithms);

impl ServerCertVerifier for AnyCertificate {
    fn verify_server_cert(
        &self,
        _end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.0)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.0)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.0.supported_schemes()
    }
}

/// `databaseTls` without `verify-full`: the chain against the CA, any host name
/// (`checkServerIdentity: () => undefined`). webpki checks the chain before the name, so a
/// name error means the chain was good.
#[derive(Debug)]
struct ChainOnly(Arc<WebPkiServerVerifier>);

impl ServerCertVerifier for ChainOnly {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        server_name: &ServerName<'_>,
        ocsp_response: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        match self
            .0
            .verify_server_cert(end_entity, intermediates, server_name, ocsp_response, now)
        {
            Err(rustls::Error::InvalidCertificate(
                CertificateError::NotValidForName | CertificateError::NotValidForNameContext { .. },
            )) => Ok(ServerCertVerified::assertion()),
            other => other,
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        self.0.verify_tls12_signature(message, cert, dss)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        self.0.verify_tls13_signature(message, cert, dss)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.0.supported_verify_schemes()
    }
}

/// tokio-postgres' TLS hook: [`TlsPlan::Off`] never connects (tokio-postgres doesn't ask with
/// `SslMode::Disable`).
#[derive(Clone)]
pub struct MakeTls(Option<Arc<ClientConfig>>);

impl MakeTls {
    /// For a [`client_config`].
    #[must_use]
    pub fn new(config: Option<Arc<ClientConfig>>) -> Self {
        Self(config)
    }
}

impl std::fmt::Debug for MakeTls {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_tuple("MakeTls").field(&self.0.is_some()).finish()
    }
}

impl MakeTlsConnect<Socket> for MakeTls {
    type Stream = TlsStream;
    type TlsConnect = Connector;
    type Error = io::Error;

    fn make_tls_connect(&mut self, domain: &str) -> Result<Connector, io::Error> {
        Ok(Connector {
            config: self.0.clone(),
            domain: domain.to_owned(),
        })
    }
}

/// One connection's TLS handshake (`servername`: the host, or its IP address, which rustls
/// leaves out of SNI as Node does).
pub struct Connector {
    config: Option<Arc<ClientConfig>>,
    domain: String,
}

impl TlsConnect<Socket> for Connector {
    type Stream = TlsStream;
    type Error = io::Error;
    type Future = Pin<Box<dyn Future<Output = io::Result<TlsStream>> + Send>>;

    fn connect(self, stream: Socket) -> Self::Future {
        Box::pin(async move {
            let Some(config) = self.config else {
                return Err(io::Error::other("TLS to the database is off"));
            };
            let name = ServerName::try_from(self.domain)
                .map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e))?;
            let stream = tokio_rustls::TlsConnector::from(config)
                .connect(name, stream)
                .await?;
            Ok(TlsStream(Box::new(stream)))
        })
    }
}

/// A TLS connection to the database.
pub struct TlsStream(Box<tokio_rustls::client::TlsStream<Socket>>);

impl AsyncRead for TlsStream {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        Pin::new(&mut *self.0).poll_read(cx, buf)
    }
}

impl AsyncWrite for TlsStream {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        Pin::new(&mut *self.0).poll_write(cx, buf)
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut *self.0).poll_flush(cx)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut *self.0).poll_shutdown(cx)
    }
}

impl tokio_postgres::tls::TlsStream for TlsStream {
    fn channel_binding(&self) -> ChannelBinding {
        let (_, session) = self.0.get_ref();
        match session
            .peer_certificates()
            .and_then(<[_]>::first)
            .and_then(|cert| tls_server_end_point(cert.as_ref()))
        {
            Some(hash) => ChannelBinding::tls_server_end_point(hash),
            None => ChannelBinding::none(),
        }
    }
}

/// RFC 5929's `tls-server-end-point`: the certificate hashed with its signature's hash, SHA-256
/// for MD5 and SHA-1; `None` for an algorithm without one (Ed25519, RSA-PSS), as libpq.
#[must_use]
pub fn tls_server_end_point(cert: &[u8]) -> Option<Vec<u8>> {
    use spki::der::{Decode as _, Reader as _, SliceReader, asn1::AnyRef};
    let mut reader = SliceReader::new(cert).ok()?;
    let algorithm = reader
        .sequence(|r| {
            let _tbs = AnyRef::decode(r)?;
            let algorithm = spki::AlgorithmIdentifierRef::decode(r)?;
            let _signature = AnyRef::decode(r)?;
            Ok::<_, spki::der::Error>(algorithm.oid)
        })
        .ok()?;
    // RSA (PKCS #1 v1.5) and ECDSA, by the hash in their OIDs.
    let oid = algorithm.to_string();
    match oid.as_str() {
        "1.2.840.113549.1.1.4"
        | "1.2.840.113549.1.1.5"
        | "1.2.840.113549.1.1.11"
        | "1.2.840.10045.4.1"
        | "1.2.840.10045.4.3.2" => Some(Sha256::digest(cert).to_vec()),
        "1.2.840.113549.1.1.12" | "1.2.840.10045.4.3.3" => Some(Sha384::digest(cert).to_vec()),
        "1.2.840.113549.1.1.13" | "1.2.840.10045.4.3.4" => Some(Sha512::digest(cert).to_vec()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_plan_follows_postgres_js() {
        let any = |fallback| TlsPlan::On {
            fallback,
            verify: Verify::Any,
        };
        let system = TlsPlan::On {
            fallback: false,
            verify: Verify::System,
        };
        for mode in [None, Some(""), Some("disable"), Some("false")] {
            assert_eq!(TlsPlan::of(mode, false), TlsPlan::Off, "{mode:?}");
        }
        assert_eq!(TlsPlan::of(Some("require"), false), any(false));
        assert_eq!(TlsPlan::of(Some("prefer"), false), any(true));
        assert_eq!(TlsPlan::of(Some("allow"), false), any(true));
        for mode in ["verify-full", "verify-ca", "true"] {
            assert_eq!(TlsPlan::of(Some(mode), false), system, "{mode}");
        }
        // DATABASE_CA: TLS whatever the mode; the host name only with verify-full.
        for mode in [
            None,
            Some("disable"),
            Some("prefer"),
            Some("require"),
            Some("verify-ca"),
        ] {
            assert_eq!(
                TlsPlan::of(mode, true),
                TlsPlan::On {
                    fallback: false,
                    verify: Verify::Ca { hostname: false }
                },
                "{mode:?}"
            );
        }
        assert_eq!(
            TlsPlan::of(Some("verify-full"), true),
            TlsPlan::On {
                fallback: false,
                verify: Verify::Ca { hostname: true }
            }
        );
        assert_eq!(TlsPlan::Off.ssl_mode(), SslMode::Disable);
        assert_eq!(any(true).ssl_mode(), SslMode::Prefer);
        assert_eq!(any(false).ssl_mode(), SslMode::Require);
    }

    #[test]
    fn files_follow_postgres_js_with_certificates() {
        let on = |verify| TlsPlan::On {
            fallback: false,
            verify,
        };
        // No file: as without.
        assert_eq!(TlsPlan::with_files(None, false, false), TlsPlan::Off);
        assert_eq!(
            TlsPlan::with_files(Some("prefer"), false, false),
            TlsPlan::of(Some("prefer"), false)
        );
        // A CA file: `require` when no mode is given, the chain without the name; prefer too.
        for mode in [
            None,
            Some(""),
            Some("require"),
            Some("prefer"),
            Some("verify-ca"),
        ] {
            assert_eq!(
                TlsPlan::with_files(mode, true, false),
                on(Verify::Ca { hostname: false }),
                "{mode:?}"
            );
        }
        for mode in ["verify-full", "true"] {
            assert_eq!(
                TlsPlan::with_files(Some(mode), true, false),
                on(Verify::Ca { hostname: true })
            );
            assert_eq!(
                TlsPlan::with_files(Some(mode), false, true),
                on(Verify::System)
            );
        }
        // A client certificate alone: any server certificate, TLS a must.
        assert_eq!(TlsPlan::with_files(None, false, true), on(Verify::Any));
        assert_eq!(
            TlsPlan::with_files(Some("prefer"), false, true),
            on(Verify::Any)
        );
        for mode in ["disable", "false"] {
            assert_eq!(TlsPlan::with_files(Some(mode), true, true), TlsPlan::Off);
        }
    }

    #[test]
    fn a_client_certificate_must_be_usable() {
        let plan = TlsPlan::of(Some("require"), false);
        let key = rcgen::KeyPair::generate().unwrap();
        let cert = rcgen::CertificateParams::new(vec!["client".into()])
            .unwrap()
            .self_signed(&key)
            .unwrap();
        let good = ClientCert {
            cert: cert.pem(),
            key: key.serialize_pem(),
        };
        assert!(client_config(plan, None, Some(&good), false).is_ok());
        let no_key = ClientCert {
            cert: cert.pem(),
            key: "nothing".into(),
        };
        assert!(matches!(
            client_config(plan, None, Some(&no_key), false),
            Err(TlsError::Client(m)) if m.starts_with("sslkey")
        ));
        let no_cert = ClientCert {
            cert: "nothing".into(),
            key: key.serialize_pem(),
        };
        assert!(matches!(
            client_config(plan, None, Some(&no_cert), false),
            Err(TlsError::Client(m)) if m.starts_with("sslcert")
        ));
    }

    #[test]
    fn a_ca_that_isnt_a_certificate_is_refused() {
        let plan = TlsPlan::of(None, true);
        assert!(matches!(
            client_config(plan, Some("not pem"), None, false),
            Err(TlsError::Ca(_))
        ));
        let broken = "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n";
        assert!(matches!(
            client_config(plan, Some(broken), None, false),
            Err(TlsError::Ca(_))
        ));
    }

    #[test]
    fn off_has_no_tls_setup() {
        assert!(
            client_config(TlsPlan::Off, None, None, false)
                .unwrap()
                .is_none()
        );
        let on = client_config(TlsPlan::of(Some("require"), false), None, None, true)
            .unwrap()
            .unwrap();
        assert_eq!(on.alpn_protocols, vec![b"postgresql".to_vec()]);
    }

    #[test]
    fn channel_binding_hashes_with_the_signature_s_hash() {
        let key = rcgen::KeyPair::generate_for(&rcgen::PKCS_ECDSA_P256_SHA256).unwrap();
        let cert = rcgen::CertificateParams::new(vec!["db.example.test".into()])
            .unwrap()
            .self_signed(&key)
            .unwrap();
        let der = cert.der().as_ref();
        assert_eq!(
            tls_server_end_point(der),
            Some(Sha256::digest(der).to_vec())
        );
        let key = rcgen::KeyPair::generate_for(&rcgen::PKCS_ECDSA_P384_SHA384).unwrap();
        let cert = rcgen::CertificateParams::new(vec!["db.example.test".into()])
            .unwrap()
            .self_signed(&key)
            .unwrap();
        let der = cert.der().as_ref();
        assert_eq!(
            tls_server_end_point(der),
            Some(Sha384::digest(der).to_vec())
        );
        let key = rcgen::KeyPair::generate_for(&rcgen::PKCS_ED25519).unwrap();
        let cert = rcgen::CertificateParams::new(vec!["db.example.test".into()])
            .unwrap()
            .self_signed(&key)
            .unwrap();
        assert_eq!(tls_server_end_point(cert.der().as_ref()), None);
        assert_eq!(tls_server_end_point(b"not a certificate"), None);
    }
}
