# Initial stack and scope

- **Everything is end-to-end encrypted.** The server stores opaque encrypted records. The admin can see metadata (accounts, record counts and sizes, sync times, reminder fire times) but no content.
  **Why:** privacy is the main reason this project exists.
- **Local-first.** Each client keeps the full dataset locally and syncs encrypted records with the server. Search, filtering and views all run on the client.
  **Why:** the server can't query data it can't read. It also makes the UI instant and usable offline.
- **Sync merges per field, and the last write wins for each field** (hybrid logical clock timestamps inside the encrypted payload). No CRDT library.
  **Why:** that's enough for tasks. A CRDT can be added for collaborative note editing if it's ever needed.
- **Each list has its own key**, wrapped by the user's master key.
  **Why:** sharing a list with another user just means wrapping its key for them. No data migration.
- **Signing in and unlocking are separate steps:** the server checks who you are; the keys are opened on the device (password, passkey, recovery key or another device).
  **Why:** a login can't provide an encryption secret the server doesn't also see; the key to the data must never reach the server.
- **Reminder fire times may be visible to the server.**
  **Why:** the web can't schedule local notifications, so Web Push needs the server to know when to send. Payloads stay encrypted. The Android app schedules alarms locally.
- **No CalDAV.**
  **Why:** a CalDAV server has to serve plaintext, which doesn't work with E2EE. We borrow iCalendar semantics (VTODO, RRULE) so ICS import/export stays easy.
- **TypeScript everywhere, in a pnpm monorepo.** Server: Hono on Node. Shared package for the data model, crypto and sync.
  **Why:** server and client must agree exactly on the sync protocol and encryption, so they share code. The server does almost no computation, so a faster language wouldn't make a difference you'd notice.
- **Postgres from day one** (driver `postgres.js`, plain SQL migrations).
  **Why:** the right choice for multi-user. With so few tables, an ORM isn't worth it.
- **Web client: SvelteKit (SPA mode) + Tailwind + shadcn-svelte.** Local storage in IndexedDB via Dexie.
  **Why:** Svelte is lighter than React. Server rendering is pointless when the server can't read the content.
- **Crypto: libsodium** (XChaCha20-Poly1305, Argon2id, X25519).
  **Why:** the same primitives exist on Android (lazysodium), and it doesn't depend on WebCrypto, which only works over HTTPS.
- **Android: a Capacitor app next to the PWA,** for exact local alarms, widgets, quick add and the share intent.
  **Why:** the PWA's share target and Web Push only work reliably in Chrome; in other browsers (Brave, for one) they don't.
- **Repeating tasks move on when completed, and leave a completed copy behind** (like TickTick). The next date counts from the start date (or from the completion, see [Repeat after completion](repeat-after-completion.md)), but is never in the past.
  **Why:** one task keeps its identity, list position and reminders; the copy keeps the history in "Completed". A rule stored on the task (instead of pre-created occurrences) needs no server work and merges like any other field.
