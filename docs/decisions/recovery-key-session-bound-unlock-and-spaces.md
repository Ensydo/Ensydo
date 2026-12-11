# Recovery key, session-bound unlock and spaces

- **A generated recovery key wraps the master key next to the password.**
  **Why:** a forgotten password must not lose everything; same model as Ente and Proton's recovery phrase. A generated key alone would make every new device need a long key.
- **Session-bound unlock:** the server keeps a local key per session, encrypted at rest with a key derived from the session token, using `node:crypto`; client crypto stays in `packages/core`.
  **Why:** like Proton Mail: no password prompt after the first unlock, remote lockout by ending the session, works over plain HTTP.
- **Spaces:** a personal space (ID = user ID) plus one space per list; space keys in key records with deterministic IDs; AAD bound to the space; per-space cursors; spaces created implicitly on push.
  **Why:** sharing needs records owned by a space rather than a user; changing that later would have meant a format break.
