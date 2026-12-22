# Passkey checks are our own code over RustCrypto

2026-12-22, CKkRuYET. An exception to "crypto only through established libraries, never our own".

The server checks passkeys (registration and sign-in) in `crates/ensydo-server/src/webauthn.rs`: a
port of simplewebauthn's checks of the client data, the origin, the authenticator data and the
counter. The signatures themselves are checked by RustCrypto (`p256`, `ed25519-dalek`, `rsa`), and
the CBOR is read by `ciborium`. No cipher or signature is written by hand.

**Why:** the maintained library for this, `webauthn-rs`, needs OpenSSL, which the server otherwise
does without ([server crates](../../crates/docs/adr-002-server-crates.md)). What the server needs is
small: three key types, no attestation, user verification always.

**What keeps it safe:** it stays a port, so a change in it follows the WebAuthn specification or
simplewebauthn and comes with a test, including one that must be refused. If a maintained library
without OpenSSL appears, it replaces this file.
