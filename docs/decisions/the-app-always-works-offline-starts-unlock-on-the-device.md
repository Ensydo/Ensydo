# The app always works offline: starts unlock on the device

A known device keeps a copy of its session's local key next to the sealed master key (core
`unlockOnDevice`, `DEVICE_COPY`; Keystore-wrapped in the Android app) and opens unlocked without
waiting for `/api/me`. The server's check comes before the first sync (`App.checkSession`): an
ended session or a key that no longer opens drops the binding and the copy, and the app reloads
into the login or unlock. See also [The device's storage is encrypted with a storage key](the-device-s-storage-is-encrypted-with-a-storage-key.md).

**Why:** a start that waits for the server's answer takes a median of over half a second on
Android and over a second at p90, and with a slow or no network the app would open locked.

**Cost:** a revoked device that stays offline keeps opening ([crypto-details.md](../crypto-details.md),
"Known limits"); its decrypted records were readable there anyway. No expiry offline, by the same
rule.
