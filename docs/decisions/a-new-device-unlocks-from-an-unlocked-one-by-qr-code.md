# A new device unlocks from an unlocked one by QR code

The locked device shows a QR code with a one-time public key; the unlocked device opens it (camera or link), asks, and seals the master key to that key through the server. Details in [auth](../architecture/auth.md) ("Adding a device from an unlocked one").

**Why:** a new device without the passphrase at hand, and without a passkey that unlocks (no PRF, or the Android app on a phone without Google Password Manager). The QR code carries the key, so the server, which relays, can't put its own in; the device that hands over always asks, and only the same account's devices can use a link. A link (URL) instead of an in-app scanner: every phone camera opens it, and the Android app gets it as an App Link, so no camera permission is needed.
