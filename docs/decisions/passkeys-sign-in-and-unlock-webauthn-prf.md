# Passkeys sign in and unlock (WebAuthn PRF)

Passkeys for the app's own domain sign in **and** unlock with one tap. The master key is wrapped with a key from the passkey's PRF output; details in [crypto.md](../crypto.md) and [auth](../architecture/auth.md). The login screen starts a conditional (autofill) request as it opens: no "use passkey" click needed; a button stays for browsers without autofill.

**Why:** a passkey's PRF gives the app a secret to encrypt with, without a passphrase. Passkey slots live with each passkey on the server instead of in the key blob: see crypto.md. Every ceremony requires user verification, since PRF (hmac-secret) answers differently with and without it. A passkey is always an extra way in; the passphrase and recovery key stay.
