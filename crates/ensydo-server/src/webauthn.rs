//! WebAuthn ceremonies as `@simplewebauthn/server` 14 runs them for routes/passkeys.ts: the
//! options for `navigator.credentials.create()` and `.get()`, and the checks of the answers.
//!
//! Only what the TS server uses: every ceremony requires user verification, registration asks for
//! no attestation (`attestation: "none"`), and the keys are EdDSA (Ed25519), ES256 (P-256) and
//! RS256. Known differences from the library (docs/decisions, the Rust server's WebAuthn row):
//! attestation statements of formats other than `none` are accepted without verifying their
//! certificate chain (the server asked for none and uses none), and an ES256 key must be on P-256.

use base64ct::{Base64UrlUnpadded, Encoding};
use ciborium::Value as Cbor;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

/// How long the browser's dialog may take (`timeout: 5 * 60_000`).
pub const TIMEOUT_MS: u64 = 5 * 60_000;
/// EdDSA, ES256, RS256: not the library's experimental ML-DSA default.
const ALGS: [i64; 3] = [-8, -7, -257];

/// A passkey the options name (`excludeCredentials`, `allowCredentials`).
pub struct Known<'a> {
    /// The credential ID, base64url
    pub id: &'a str,
    /// Where the browser may look for it (`usb`, `internal`, ...)
    pub transports: &'a [String],
}

fn b64url(bytes: &[u8]) -> String {
    Base64UrlUnpadded::encode_string(bytes)
}

/// A new challenge: 32 random bytes, base64url (`generateChallenge`).
#[must_use]
pub fn challenge() -> String {
    b64url(&crate::random::bytes::<32>())
}

fn credentials(known: &[Known<'_>]) -> Value {
    known
        .iter()
        .map(|k| json!({ "id": k.id.trim_end_matches('='), "transports": k.transports, "type": "public-key" }))
        .collect()
}

/// `generateRegistrationOptions` with routes/passkeys.ts' arguments. The user handle is the
/// user's ID (its 16 bytes), the same for all of a user's passkeys.
#[must_use]
pub fn registration_options(
    challenge: &str,
    rp_id: &str,
    user_id: Uuid,
    email: Option<&str>,
    existing: &[Known<'_>],
) -> Value {
    let params: Vec<Value> = ALGS
        .iter()
        .map(|alg| json!({ "alg": alg, "type": "public-key" }))
        .collect();
    json!({
        "challenge": challenge,
        "rp": { "name": "Ensydo", "id": rp_id },
        "user": {
            "id": b64url(user_id.as_bytes()),
            "name": email.unwrap_or("ensydo"),
            "displayName": email.unwrap_or(""),
        },
        "pubKeyCredParams": params,
        "timeout": TIMEOUT_MS,
        "attestation": "none",
        "excludeCredentials": credentials(existing),
        "authenticatorSelection": {
            "residentKey": "required",
            "userVerification": "required",
            "requireResidentKey": true,
        },
        "extensions": { "credProps": true },
        "hints": [],
    })
}

/// `generateAuthenticationOptions`: any of the user's passkeys (`allow` none, a discoverable
/// sign-in), or one of these.
#[must_use]
pub fn authentication_options(challenge: &str, rp_id: &str, allow: Option<&[Known<'_>]>) -> Value {
    let mut options = serde_json::Map::new();
    options.insert("rpId".into(), json!(rp_id));
    options.insert("challenge".into(), json!(challenge));
    if let Some(allow) = allow {
        options.insert("allowCredentials".into(), credentials(allow));
    }
    options.insert("timeout".into(), json!(TIMEOUT_MS));
    options.insert("userVerification".into(), json!("required"));
    Value::Object(options)
}

/// What the ceremony is checked against.
pub struct Expected<'a> {
    /// The challenge the options carried, base64url
    pub challenge: &'a str,
    /// The origins a ceremony may come from (the app's, PASSKEY_ORIGINS, the Android app's)
    pub origins: &'a [String],
    /// The RP ID: the domain the passkeys belong to
    pub rp_id: &'a str,
}

/// A verified registration (`registrationInfo`).
#[derive(Debug)]
pub struct Registered {
    /// The credential ID, base64url
    pub id: String,
    /// The COSE key as the library stores it (decoded and encoded again).
    pub public_key: Vec<u8>,
    /// The authenticator's signature counter (0: it keeps none)
    pub counter: u32,
    /// What the browser said it used (`transports`)
    pub transports: Vec<String>,
    /// Hyphenated, all zeros when the authenticator doesn't say.
    pub aaguid: String,
    /// Synced between devices
    pub backed_up: bool,
}

/// A verified sign-in (`authenticationInfo`).
#[derive(Debug)]
pub struct Asserted {
    /// The authenticator's counter now
    pub new_counter: u32,
    /// Synced between devices
    pub backed_up: bool,
}

/// base64url as `isoBase64URL.toBuffer` reads it: `=` padding ignored, and the last character's
/// spare bits too (as Node does).
fn from_b64url(value: &str) -> Option<Vec<u8>> {
    const URL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let chars = value.trim_end_matches('=');
    if chars.len() % 4 == 1 {
        return None;
    }
    let mut text = chars.to_owned();
    let spare = match chars.len() % 4 {
        2 => 0b1111,
        3 => 0b11,
        _ => 0,
    };
    if spare != 0 {
        let last = text.pop()?;
        let index = URL.iter().position(|&c| u32::from(c) == u32::from(last))?;
        text.push(char::from(*URL.get(index & !spare)?));
    }
    Base64UrlUnpadded::decode_vec(&text).ok()
}

fn field<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

/// The common start of both answers: the credential's ID, type, and its client data.
fn client_data(
    credential: &Value,
    expect: &Expected<'_>,
    ceremony: &str,
) -> Result<(Value, Vec<u8>), String> {
    let id = field(credential, "id").filter(|id| !id.is_empty());
    let Some(id) = id else {
        return Err("Missing credential ID".into());
    };
    if field(credential, "rawId") != Some(id) {
        return Err("Credential ID was not base64url-encoded".into());
    }
    if field(credential, "type") != Some("public-key") {
        return Err("Unexpected credential type".into());
    }
    let response = credential.get("response").unwrap_or(&Value::Null);
    let raw = field(response, "clientDataJSON")
        .and_then(from_b64url)
        .ok_or("Credential response clientDataJSON was not a string")?;
    let data: Value = serde_json::from_slice(&raw).map_err(|e| e.to_string())?;
    if field(&data, "type") != Some(ceremony) {
        return Err(format!("Unexpected response type, expected {ceremony}"));
    }
    if field(&data, "challenge") != Some(expect.challenge) {
        return Err("Unexpected response challenge".into());
    }
    Ok((data, raw))
}

fn check_origin(data: &Value, expect: &Expected<'_>) -> Result<(), String> {
    let origin = field(data, "origin");
    if origin.is_some_and(|o| expect.origins.iter().any(|e| e == o)) {
        Ok(())
    } else {
        Err("Unexpected response origin".into())
    }
}

fn check_token_binding(data: &Value, statuses: &[&str]) -> Result<(), String> {
    match data.get("tokenBinding") {
        None | Some(Value::Null | Value::Bool(false)) => Ok(()),
        Some(Value::String(s)) if s.is_empty() => Ok(()),
        Some(Value::Number(n)) if n.as_f64() == Some(0.0) => Ok(()),
        Some(Value::Object(binding)) => {
            let status = binding.get("status").and_then(Value::as_str);
            if status.is_some_and(|s| statuses.contains(&s)) {
                Ok(())
            } else {
                Err("Unexpected tokenBinding status".into())
            }
        }
        Some(_) => Err("Unexpected value for TokenBinding".into()),
    }
}

struct Flags {
    up: bool,
    uv: bool,
    be: bool,
    bs: bool,
}

struct AuthData {
    rp_id_hash: [u8; 32],
    flags: Flags,
    counter: u32,
    /// With attested credential data: the AAGUID, the credential ID and its COSE key.
    attested: Option<([u8; 16], Vec<u8>, Vec<u8>)>,
}

/// The first CBOR item of `bytes`, encoded again (what the library keeps, and how far it moves).
fn first_item(bytes: &[u8]) -> Result<(Cbor, Vec<u8>), String> {
    let item: Cbor = ciborium::from_reader(bytes).map_err(|e| format!("CBOR: {e}"))?;
    let mut encoded = Vec::new();
    ciborium::into_writer(&item, &mut encoded).map_err(|e| format!("CBOR: {e}"))?;
    Ok((item, encoded))
}

/// `parseAuthenticatorData`.
fn parse_auth_data(data: &[u8]) -> Result<AuthData, String> {
    let (rp_id_hash, rest) = data
        .split_first_chunk::<32>()
        .ok_or("Authenticator data was too short")?;
    let (&[flags], rest) = rest
        .split_first_chunk::<1>()
        .ok_or("Authenticator data was too short")?;
    let (counter, mut rest) = rest
        .split_first_chunk::<4>()
        .ok_or("Authenticator data was too short")?;
    let flags_at = flags & 0x40 != 0;
    let flags_ed = flags & 0x80 != 0;
    let mut attested = None;
    if flags_at {
        let (aaguid, after) = rest
            .split_first_chunk::<16>()
            .ok_or("Authenticator data ended early")?;
        let (len, after) = after
            .split_first_chunk::<2>()
            .ok_or("Authenticator data ended early")?;
        let len = usize::from(u16::from_be_bytes(*len));
        let (id, after) = after
            .split_at_checked(len)
            .ok_or("Authenticator data ended early")?;
        // Some authenticators wrote EdDSA keys as a map of 3 that holds 4 entries.
        const BAD_EDDSA: [u8; 17] = [
            0xa3, 0x01, 0x63, 0x4f, 0x4b, 0x50, 0x03, 0x27, 0x20, 0x67, 0x45, 0x64, 0x32, 0x35,
            0x35, 0x31, 0x39,
        ];
        let (_, key) = if after.starts_with(&BAD_EDDSA) {
            let mut fixed = after.to_vec();
            if let Some(first) = fixed.first_mut() {
                *first = 0xa4;
            }
            first_item(&fixed)?
        } else {
            first_item(after)?
        };
        rest = after
            .get(key.len()..)
            .ok_or("Authenticator data ended early")?;
        attested = Some((*aaguid, id.to_vec(), key));
    }
    if flags_ed {
        let (_, extensions) = first_item(rest)?;
        rest = rest
            .get(extensions.len()..)
            .ok_or("Authenticator data ended early")?;
    }
    if !rest.is_empty() {
        return Err("Leftover bytes detected while parsing authenticator data".into());
    }
    Ok(AuthData {
        rp_id_hash: *rp_id_hash,
        flags: Flags {
            up: flags & 0x01 != 0,
            uv: flags & 0x04 != 0,
            be: flags & 0x08 != 0,
            bs: flags & 0x10 != 0,
        },
        counter: u32::from_be_bytes(*counter),
        attested,
    })
}

/// The RP ID hash, user presence and verification, and the backup flags (`parseBackupFlags`).
fn check_auth_data(auth: &AuthData, expect: &Expected<'_>) -> Result<bool, String> {
    let rp_hash: [u8; 32] = Sha256::digest(expect.rp_id.as_bytes()).into();
    if auth.rp_id_hash != rp_hash {
        return Err("Unexpected RP ID hash".into());
    }
    if !auth.flags.up {
        return Err("User presence was required, but user was not present".into());
    }
    if !auth.flags.uv {
        return Err("User verification was required, but user could not be verified".into());
    }
    if auth.flags.bs && !auth.flags.be {
        return Err("Single-device credential indicated that it was backed up".into());
    }
    Ok(auth.flags.bs)
}

fn map_get(map: &[(Cbor, Cbor)], key: i64) -> Option<&Cbor> {
    map.iter()
        .find(|(k, _)| k.as_integer().and_then(|i| i64::try_from(i).ok()) == Some(key))
        .map(|(_, v)| v)
}

fn cose_map(key: &[u8]) -> Result<Vec<(Cbor, Cbor)>, String> {
    let item: Cbor = ciborium::from_reader(key).map_err(|e| format!("COSE key: {e}"))?;
    match item {
        Cbor::Map(map) => Ok(map),
        _ => Err("COSE key was not a map".into()),
    }
}

fn cose_alg(map: &[(Cbor, Cbor)]) -> Result<i64, String> {
    map_get(map, 3)
        .and_then(Cbor::as_integer)
        .and_then(|i| i64::try_from(i).ok())
        .ok_or_else(|| "Credential public key was missing numeric alg".into())
}

fn cose_bytes<'a>(map: &'a [(Cbor, Cbor)], key: i64, what: &str) -> Result<&'a [u8], String> {
    map_get(map, key)
        .and_then(Cbor::as_bytes)
        .map(Vec::as_slice)
        .ok_or_else(|| format!("Public key was missing {what}"))
}

/// `verifySignature` with a COSE key: ES256 on P-256, EdDSA (Ed25519) and RS256.
fn verify_signature(key: &[u8], data: &[u8], signature: &[u8]) -> Result<bool, String> {
    let map = cose_map(key)?;
    let kty = map_get(&map, 1)
        .and_then(Cbor::as_integer)
        .and_then(|i| i64::try_from(i).ok());
    let alg = cose_alg(&map)?;
    let crv = map_get(&map, -1)
        .and_then(Cbor::as_integer)
        .and_then(|i| i64::try_from(i).ok());
    match (kty, alg) {
        (Some(2), -7) => {
            use p256::ecdsa::signature::Verifier;
            if crv != Some(1) {
                return Err("Unexpected COSE crv (EC2)".into());
            }
            let x = cose_bytes(&map, -2, "x (EC2)")?;
            let y = cose_bytes(&map, -3, "y (EC2)")?;
            let mut point = vec![0x04];
            point.extend_from_slice(x);
            point.extend_from_slice(y);
            let key = p256::ecdsa::VerifyingKey::from_sec1_bytes(&point)
                .map_err(|_| "Invalid EC2 public key")?;
            let sig =
                p256::ecdsa::Signature::from_der(signature).map_err(|_| "Invalid EC2 signature")?;
            // WebCrypto accepts either S; normalize so the check doesn't depend on it.
            Ok(key.verify(data, &sig.normalize_s()).is_ok())
        }
        (Some(1), -8) => {
            use ed25519_dalek::Verifier;
            if crv != Some(6) {
                return Err("Unexpected COSE crv (OKP)".into());
            }
            let x: &[u8; 32] = cose_bytes(&map, -2, "x (OKP)")?
                .try_into()
                .map_err(|_| "Invalid OKP public key")?;
            let key =
                ed25519_dalek::VerifyingKey::from_bytes(x).map_err(|_| "Invalid OKP public key")?;
            let Ok(sig) = ed25519_dalek::Signature::from_slice(signature) else {
                return Ok(false);
            };
            Ok(key.verify(data, &sig).is_ok())
        }
        (Some(3), -257) => {
            use rsa::signature::Verifier;
            let n = cose_bytes(&map, -1, "n (RSA)")?;
            let e = cose_bytes(&map, -2, "e (RSA)")?;
            let key = rsa::PublicKey::new(
                rsa::BoxedUint::from_be_slice_vartime(n),
                rsa::BoxedUint::from_be_slice_vartime(e),
            )
            .map_err(|_| "Invalid RSA public key")?;
            let key = rsa::pkcs1v15::VerifyingKey::<Sha256>::new(key);
            let Ok(sig) = rsa::pkcs1v15::Signature::try_from(signature) else {
                return Ok(false);
            };
            Ok(key.verify(data, &sig).is_ok())
        }
        _ => Err(format!(
            "Signature verification with public key of kty {kty:?} and alg {alg} is not supported"
        )),
    }
}

/// The attestation statement's format. `none` must come with an empty statement; the others are
/// accepted without checking their certificates (the options ask for none, and the server keeps
/// no attestation).
fn check_attestation(fmt: Option<&str>, statement: Option<&Cbor>) -> Result<(), String> {
    match fmt {
        Some("none") => match statement {
            Some(Cbor::Map(m)) if m.is_empty() => Ok(()),
            _ => Err("None attestation had unexpected attestation statement".into()),
        },
        Some("packed" | "fido-u2f" | "android-key" | "android-safetynet" | "tpm" | "apple") => {
            Ok(())
        }
        _ => Err("Unsupported Attestation Format".into()),
    }
}

/// `verifyRegistrationResponse` with `requireUserVerification`.
///
/// # Errors
/// Why the answer isn't accepted (logged; the client only learns `invalid`).
pub fn verify_registration(
    credential: &Value,
    expect: &Expected<'_>,
) -> Result<Registered, String> {
    let (data, _) = client_data(credential, expect, "webauthn.create")?;
    check_origin(&data, expect)?;
    check_token_binding(&data, &["present", "supported", "not-supported"])?;
    let response = credential.get("response").unwrap_or(&Value::Null);
    let raw = field(response, "attestationObject")
        .and_then(from_b64url)
        .ok_or("Credential response attestationObject was not base64url")?;
    let object: Cbor = ciborium::from_reader(raw.as_slice()).map_err(|e| format!("CBOR: {e}"))?;
    let Cbor::Map(object) = object else {
        return Err("Attestation object was not a map".into());
    };
    let entry = |name: &str| {
        object
            .iter()
            .find(|(k, _)| k.as_text() == Some(name))
            .map(|(_, v)| v)
    };
    let auth_data = entry("authData")
        .and_then(Cbor::as_bytes)
        .ok_or("Attestation object had no authData")?;
    let auth = parse_auth_data(auth_data)?;
    let backed_up = check_auth_data(&auth, expect)?;
    let Some((aaguid, id, key)) = auth.attested else {
        return Err("No credential ID was provided by authenticator".into());
    };
    let alg = cose_alg(&cose_map(&key)?)?;
    if !ALGS.contains(&alg) {
        return Err(format!("Unexpected public key alg \"{alg}\""));
    }
    check_attestation(entry("fmt").and_then(Cbor::as_text), entry("attStmt"))?;
    let transports = response
        .get("transports")
        .and_then(Value::as_array)
        .map(|t| {
            t.iter()
                .filter_map(|t| t.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    Ok(Registered {
        id: b64url(&id),
        public_key: key,
        counter: auth.counter,
        transports,
        aaguid: Uuid::from_bytes(aaguid).hyphenated().to_string(),
        backed_up,
    })
}

/// `verifyAuthenticationResponse` with `requireUserVerification`, against a stored passkey's key
/// and counter. `Ok(None)`: the signature doesn't match (`verified: false`).
///
/// # Errors
/// Why the answer isn't accepted (logged; the client only learns `invalid`).
pub fn verify_authentication(
    credential: &Value,
    expect: &Expected<'_>,
    public_key: &[u8],
    stored_counter: u32,
) -> Result<Option<Asserted>, String> {
    let (data, raw_client_data) = client_data(credential, expect, "webauthn.get")?;
    let cross_origin = data.get("crossOrigin").is_some_and(truthy);
    let top_origin = data.get("topOrigin").filter(|t| truthy(t));
    if cross_origin {
        if top_origin.is_some() {
            return Err("Detected cross-origin authentication response".into());
        }
    } else if top_origin.is_some() {
        return Err("Unexpected top origin within a non-cross-origin response".into());
    }
    check_origin(&data, expect)?;
    let response = credential.get("response").unwrap_or(&Value::Null);
    let url_chars = |s: &str| {
        s.trim_end_matches('=')
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    };
    let auth_text = field(response, "authenticatorData")
        .filter(|s| url_chars(s))
        .ok_or("Credential response authenticatorData was not a base64url string")?;
    let sig_text = field(response, "signature")
        .filter(|s| url_chars(s))
        .ok_or("Credential response signature was not a base64url string")?;
    if response
        .get("userHandle")
        .is_some_and(|h| truthy(h) && !h.is_string())
    {
        return Err("Credential response userHandle was not a string".into());
    }
    check_token_binding(&data, &["present", "supported", "notSupported"])?;
    let auth_bytes = from_b64url(auth_text).ok_or("Invalid authenticatorData")?;
    let auth = parse_auth_data(&auth_bytes)?;
    let backed_up = check_auth_data(&auth, expect)?;
    let signature = from_b64url(sig_text).ok_or("Invalid signature")?;
    if (auth.counter > 0 || stored_counter > 0) && auth.counter <= stored_counter {
        return Err(format!(
            "Response counter value {} was lower than expected {stored_counter}",
            auth.counter
        ));
    }
    let mut signed = auth_bytes.clone();
    signed.extend_from_slice(&Sha256::digest(&raw_client_data));
    if !verify_signature(public_key, &signed, &signature)? {
        return Ok(None);
    }
    Ok(Some(Asserted {
        new_counter: auth.counter,
        backed_up,
    }))
}

/// JavaScript's truthiness, for the client data's optional fields.
fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use p256::ecdsa::signature::Signer as _;

    const ORIGIN: &str = "https://app.example.test";
    const RP: &str = "app.example.test";
    const CHALLENGE: &str = "Y2hhbGxlbmdl";

    /// A software authenticator, like apps/server/test/authenticator.ts.
    enum Key {
        P256(p256::ecdsa::SigningKey),
        Ed(ed25519_dalek::SigningKey),
    }

    impl Key {
        fn p256() -> Self {
            Self::P256(p256::ecdsa::SigningKey::from_slice(&[7; 32]).unwrap())
        }
        fn ed() -> Self {
            Self::Ed(ed25519_dalek::SigningKey::from_bytes(&[9; 32]))
        }
        fn cose(&self) -> Vec<u8> {
            let int = |i: i64| Cbor::Integer(i.into());
            let map = match self {
                Self::P256(k) => {
                    let point = k.verifying_key().to_sec1_point(false);
                    vec![
                        (int(1), int(2)),
                        (int(3), int(-7)),
                        (int(-1), int(1)),
                        (int(-2), Cbor::Bytes(point.x().unwrap().to_vec())),
                        (int(-3), Cbor::Bytes(point.y().unwrap().to_vec())),
                    ]
                }
                Self::Ed(k) => vec![
                    (int(1), int(1)),
                    (int(3), int(-8)),
                    (int(-1), int(6)),
                    (int(-2), Cbor::Bytes(k.verifying_key().to_bytes().to_vec())),
                ],
            };
            let mut out = Vec::new();
            ciborium::into_writer(&Cbor::Map(map), &mut out).unwrap();
            out
        }
        fn sign(&self, data: &[u8]) -> Vec<u8> {
            match self {
                Self::P256(k) => {
                    let sig: p256::ecdsa::Signature = k.sign(data);
                    sig.to_der().as_bytes().to_vec()
                }
                Self::Ed(k) => ed25519_dalek::Signer::sign(k, data).to_bytes().to_vec(),
            }
        }
    }

    fn auth_data(flags: u8, counter: u32, attested: Option<&[u8]>) -> Vec<u8> {
        let mut out = Sha256::digest(RP.as_bytes()).to_vec();
        out.push(flags | if attested.is_some() { 0x40 } else { 0 });
        out.extend_from_slice(&counter.to_be_bytes());
        if let Some(cose) = attested {
            out.extend_from_slice(&[0xab; 16]);
            out.extend_from_slice(&[0, 3, 1, 2, 3]);
            out.extend_from_slice(cose);
        }
        out
    }

    fn client_data(kind: &str, origin: &str) -> Vec<u8> {
        json!({ "type": kind, "challenge": CHALLENGE, "origin": origin })
            .to_string()
            .into_bytes()
    }

    fn registration(auth: &[u8], fmt: &str, statement: Cbor) -> Value {
        let object = Cbor::Map(vec![
            (Cbor::Text("fmt".into()), Cbor::Text(fmt.into())),
            (Cbor::Text("attStmt".into()), statement),
            (Cbor::Text("authData".into()), Cbor::Bytes(auth.to_vec())),
        ]);
        let mut bytes = Vec::new();
        ciborium::into_writer(&object, &mut bytes).unwrap();
        json!({
            "id": "AQID", "rawId": "AQID", "type": "public-key",
            "response": {
                "clientDataJSON": b64url(&client_data("webauthn.create", ORIGIN)),
                "attestationObject": b64url(&bytes),
                "transports": ["internal"],
            },
            "clientExtensionResults": {},
        })
    }

    fn assertion(key: &Key, auth: &[u8], origin: &str) -> Value {
        let data = client_data("webauthn.get", origin);
        let mut signed = auth.to_vec();
        signed.extend_from_slice(&Sha256::digest(&data));
        json!({
            "id": "AQID", "rawId": "AQID", "type": "public-key",
            "response": {
                "clientDataJSON": b64url(&data),
                "authenticatorData": b64url(auth),
                "signature": b64url(&key.sign(&signed)),
            },
            "clientExtensionResults": {},
        })
    }

    fn expect(origins: &[String]) -> Expected<'_> {
        Expected {
            challenge: CHALLENGE,
            origins,
            rp_id: RP,
        }
    }

    #[test]
    fn registers_and_signs_in_with_p256_and_ed25519() {
        let origins = [ORIGIN.to_owned()];
        for key in [Key::p256(), Key::ed()] {
            let cose = key.cose();
            let auth = auth_data(0x01 | 0x04 | 0x08 | 0x10, 0, Some(&cose));
            let reg = verify_registration(
                &registration(&auth, "none", Cbor::Map(vec![])),
                &expect(&origins),
            )
            .unwrap();
            assert_eq!(reg.id, "AQID");
            assert_eq!(reg.public_key, cose);
            assert_eq!(reg.transports, ["internal"]);
            assert_eq!(reg.aaguid, "abababab-abab-abab-abab-abababababab");
            assert!(reg.backed_up);

            let signed = assertion(&key, &auth_data(0x05, 4, None), ORIGIN);
            let ok = verify_authentication(&signed, &expect(&origins), &cose, 3).unwrap();
            assert_eq!(ok.unwrap().new_counter, 4);
            // The counter must move on (unless the authenticator keeps none).
            assert!(verify_authentication(&signed, &expect(&origins), &cose, 4).is_err());
            let none = assertion(&key, &auth_data(0x05, 0, None), ORIGIN);
            assert!(
                verify_authentication(&none, &expect(&origins), &cose, 0)
                    .unwrap()
                    .is_some()
            );
            // Another key's signature.
            let other = if matches!(key, Key::P256(_)) {
                Key::ed()
            } else {
                Key::p256()
            };
            let forged = assertion(&other, &auth_data(0x05, 5, None), ORIGIN);
            assert!(!matches!(
                verify_authentication(&forged, &expect(&origins), &cose, 3),
                Ok(Some(_))
            ));
        }
    }

    #[test]
    fn refuses_what_the_library_refuses() {
        let origins = [ORIGIN.to_owned()];
        let key = Key::p256();
        let cose = key.cose();
        let reg = |auth: &[u8], fmt: &str, statement: Cbor| {
            verify_registration(&registration(auth, fmt, statement), &expect(&origins))
        };
        let good = auth_data(0x05, 0, Some(&cose));
        assert!(reg(&good, "none", Cbor::Map(vec![])).is_ok());
        // No user verification, no presence, backed up without being eligible.
        assert!(reg(&auth_data(0x01, 0, Some(&cose)), "none", Cbor::Map(vec![])).is_err());
        assert!(reg(&auth_data(0x04, 0, Some(&cose)), "none", Cbor::Map(vec![])).is_err());
        assert!(reg(&auth_data(0x15, 0, Some(&cose)), "none", Cbor::Map(vec![])).is_err());
        // `none` with a statement, an unknown format; a known one isn't checked further.
        let statement = Cbor::Map(vec![(Cbor::Text("x".into()), Cbor::Integer(1.into()))]);
        assert!(reg(&good, "none", statement).is_err());
        assert!(reg(&good, "mystery", Cbor::Map(vec![])).is_err());
        assert!(reg(&good, "packed", Cbor::Map(vec![])).is_ok());
        // Leftover bytes after the key.
        let mut long = good.clone();
        long.push(0);
        assert!(reg(&long, "none", Cbor::Map(vec![])).is_err());
        // Another RP's hash.
        let mut other_rp = good.clone();
        other_rp[0] ^= 1;
        assert!(reg(&other_rp, "none", Cbor::Map(vec![])).is_err());
        // Another origin, another challenge, rawId other than id.
        let signed = assertion(&key, &auth_data(0x05, 1, None), "https://evil.test");
        assert!(verify_authentication(&signed, &expect(&origins), &cose, 0).is_err());
        let signed = assertion(&key, &auth_data(0x05, 1, None), ORIGIN);
        let other = Expected {
            challenge: "b3RoZXI",
            origins: &origins,
            rp_id: RP,
        };
        assert!(verify_authentication(&signed, &other, &cose, 0).is_err());
        let mut renamed = signed.clone();
        renamed["rawId"] = json!("AQIE");
        assert!(verify_authentication(&renamed, &expect(&origins), &cose, 0).is_err());
        // A registration answer where a sign-in is expected.
        let wrong = registration(&good, "none", Cbor::Map(vec![]));
        assert!(verify_authentication(&wrong, &expect(&origins), &cose, 0).is_err());
    }

    #[test]
    fn checks_rs256_as_the_library_does() {
        let f: Value =
            serde_json::from_str(include_str!("../fixtures/webauthn-rs256.fixture.json")).unwrap();
        let hex = f["publicKey"].as_str().unwrap().as_bytes();
        let key: Vec<u8> = hex
            .as_chunks::<2>()
            .0
            .iter()
            .map(|pair| u8::from_str_radix(std::str::from_utf8(pair).unwrap(), 16).unwrap())
            .collect();
        let origins = ["http://localhost:5173".to_owned()];
        let expect = Expected {
            challenge: CHALLENGE,
            origins: &origins,
            rp_id: "localhost",
        };
        let ok = verify_authentication(&f["credential"], &expect, &key, 3).unwrap();
        assert_eq!(ok.unwrap().new_counter, 7);
        let mut tampered = f["credential"].clone();
        let signature = f["credential"]["response"]["signature"].as_str().unwrap();
        let rest: String = signature.chars().skip(1).collect();
        tampered["response"]["signature"] = json!(format!("A{rest}"));
        assert!(!matches!(
            verify_authentication(&tampered, &expect, &key, 3),
            Ok(Some(_))
        ));
    }

    #[test]
    fn options_as_the_library_writes_them() {
        let user = Uuid::parse_str("01234567-89ab-cdef-0123-456789abcdef").unwrap();
        let transports = ["usb".to_owned()];
        let known = [Known {
            id: "AQID",
            transports: &transports,
        }];
        let options = registration_options(CHALLENGE, RP, user, Some("a@b.test"), &known);
        assert_eq!(
            options.to_string(),
            r#"{"challenge":"Y2hhbGxlbmdl","rp":{"name":"Ensydo","id":"app.example.test"},"user":{"id":"ASNFZ4mrze8BI0VniavN7w","name":"a@b.test","displayName":"a@b.test"},"pubKeyCredParams":[{"alg":-8,"type":"public-key"},{"alg":-7,"type":"public-key"},{"alg":-257,"type":"public-key"}],"timeout":300000,"attestation":"none","excludeCredentials":[{"id":"AQID","transports":["usb"],"type":"public-key"}],"authenticatorSelection":{"residentKey":"required","userVerification":"required","requireResidentKey":true},"extensions":{"credProps":true},"hints":[]}"#
        );
        assert_eq!(
            authentication_options(CHALLENGE, RP, None).to_string(),
            r#"{"rpId":"app.example.test","challenge":"Y2hhbGxlbmdl","timeout":300000,"userVerification":"required"}"#
        );
        assert_eq!(challenge().len(), 43);
    }
}
