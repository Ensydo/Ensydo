# The Android app binds its token and sealed key to the Keystore

Kept plainly in localStorage and IndexedDB, the session token and the sealed master key are
readable in the app's files; with the session's local key from the server, a copy of those files
(root, a forensic extraction of an unlocked phone) could sign in and unlock elsewhere. So both
are wrapped by an AES-256-GCM key in the AndroidKeyStore (`Vault.kt`, `native/vault.ts`), which
can't be exported. The rest of the device's storage: [The device's storage is encrypted with a
storage key](the-device-s-storage-is-encrypted-with-a-storage-key.md).

- **No user authentication on the key.** **Why:** the background page syncs and shows reminders
  while the phone is locked; a key that needs the screen lock would stop that.
- **The wrap is native, outside `packages/core`.** **Why:** it's the platform's primitive (like
  the server's `node:crypto`), and the point is that the key never reaches JavaScript. Everything
  else stays in core.
- **Moving to a new phone signs in again.** Device-to-device transfer copies the files but not
  the Keystore key, so the token and sealed key don't open there: the app shows the login, then
  unlock (passphrase, password, passkey, recovery key or another device), with the local data
  still there. **Why:** a session that moves with a file copy is what this closes.
- **Old values are rewrapped, never dropped:** the plain copy goes only once the wrapped one reads
  back; an APK without the Keystore part keeps them plain.
