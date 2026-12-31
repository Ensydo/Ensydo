# Architecture

How the app is built, as implemented on `main`: this page is the map, each area has its own file under [architecture/](architecture/). When the code changes, update the area's file in the same commit.

## Overview

```
┌──────────── client (browser / PWA) ────────────┐        ┌──────── server ────────┐
│ Svelte UI                                       │        │ Rust (axum)            │
│   ↕ live queries                                │        │  - login (password, passkeys)
│ local DB (IndexedDB, Dexie): records sealed     │  HTTPS │  - sessions            │
│   ↕                                             │ ◀────▶ │  - key blob per user   │
│ core: crypto (libsodium), merge, sync           │        │  - encrypted records   │
└─────────────────────────────────────────────────┘        │ Postgres               │
                                                           └────────────────────────┘
```

The server can't read any content. It authenticates users, stores ciphertext and hands out what changed. Everything else (views, search, merging) happens on the client.

## Repository layout

```
apps/web        SvelteKit SPA (adapter-static), Tailwind, shadcn-svelte
apps/android    Android app: native/ is the app people get (Jetpack Compose over the Rust core); android/ holds the watch app and the shared module
apps/desktop    desktop app (Electron): the web app's build at app://local, login through the system browser
apps/extension  browser extension (web clipper): the web app's build plus a service worker
apps/cli        `ensydo` command line client and MCP server, used by agents (Node, SQLite)
apps/site       website (Astro): marketing pages, user guide (/guide/), docs (/docs/)
packages/kernel @ensydo/kernel: the shared core's API (data model, crypto, HLC, merge, sync engine, account flows, protocol types) on the Rust kernel's WASM (ensydo-wasm), entry points generated (dev/gen.ts); its schemas, constants and shell in TS (decisions/2026-12-21-no-typescript-core.md)
packages/test-support  what the tests share: the fake server, storage cases, fuzz, test-world
packages/client typed API client (hono/client on the API's types, `api-types.ts`) and its error handling, used by the web app and the CLI
packages/release release tooling (release.yml's steps, CI's plan, dev/pr)
crates          Rust workspace: the server (ensydo-server: the API; also serves the built web app), the kernel and its WASM (crates/AGENTS.md)
```

## Shared core and clients

The shared core is the Rust kernel (`crates/ensydo-kernel`), which every TS client runs as WASM through `@ensydo/kernel` (`packages/kernel`, [how](../crates/docs/wasm-shim.md)); there's no TypeScript core ([decision](decisions/2026-12-21-no-typescript-core.md)). **All encryption and the sync engine live there, not in UI code.** The sync engine talks to two interfaces:

- **Storage adapter:** Dexie (IndexedDB) on the web and in the desktop app, with records sealed by the device's storage key (`lib/storage.ts`, `lib/local-key.ts`; [crypto.md](crypto.md), "The device's storage"); SQLite for the CLI, and for the Android app through the Rust core (`ensydo-store-sqlite`); in-memory for tests
- **Transport:** `fetch`

The account flows both clients share live in `crates/ensydo-kernel/src/account.rs` behind a small `AccountApi` (keys, session key, identity, shares): creating and replacing the key blob (with its `rev` conflict handling), session-bound unlock, registering the identity, accepting shares. `packages/client` implements `AccountApi` on the typed Hono client. Sharing lists and lists inside shared lists work the same way (`nesting.ts` behind `SharingApi`: invites that take the lists inside along, nesting into a shared list, removing someone with key rotation in every list they were in). So do the operations on a task with its subtasks (`trashTree`, `moveTree`, `changeItem` in `repo/items.rs`; finishing one and moving it to another list with their Undo in `repo/acts.rs`) and what the clients show of the data: Today, Upcoming, search, tags, saved filters and a list's default order (`tasks.ts`, `tags.ts`, `filters.ts`, `dates.ts`). A rule that decides what happens to the data or which tasks show belongs in core, so the web app and the CLI can't drift apart; labels, i18n, colours and animation stay in the app. The web app's `App` (`apps/web/src/lib/app.svelte.ts`) holds the app's state, logout and account deletion, and is a facade over the modules in `src/lib/app/`: `Boot` (the launch link via the pure `routeLaunch`, the offline-first start, `checkSession`), `SyncLoop` (start/stop, syncs and the housekeeping after each sync as a list of jobs, [why](decisions/housekeeping-after-a-sync-is-a-list-of-jobs-that-fail-alone.md)), `LocalMode` (local mode, Start syncing, restores, folder backups), account, sharing, profiles, synced settings, launch requests and sync triggers.

So the same core runs in the web app and PWA, the desktop app, the extension, a CLI and an MCP server, and natively (through UniFFI) in the Android app. The server (Rust) mirrors only its protocol types (`crates/ensydo-types`); it never decrypts anything.

## What the server can and can't see

| Server sees                                                                                                   | Server can't see                                                                           |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Login email, sessions (coarse device name, times)                                                             | Task titles, notes, list names, any field                                                  |
| Number, size and IDs of records, which key encrypts each one, their order per space (`seq`; no write times)   | Record types within a space (task vs. list)                                                |
| Spaces and who belongs to them now                                                                            | Who belonged to them before, whose contacts or members a record is (derived IDs are keyed) |
| Who invited whom to a list, until it was answered                                                             | Names and pictures (profiles)                                                              |
| When a client syncs                                                                                           | The master key and list keys                                                               |
| Which records are in the trash and since when (server time, to empty it after 30 days)                        | What they are, or which task a trashed comment belongs to                                  |
| Reminder fire times, each with an opaque token; Web Push subscriptions                                        | Which task a reminder is for, reminder contents, due dates themselves                      |
| External calendars while it fetches them for a client (passed on, never stored or logged)                     | Which calendars a user has (links are in encrypted records), events afterwards             |
| A list's read-only link: that there is one, its token's hash, its sealed blob, expiry and opens               | The link's secret, what the blob holds, who was given the link                             |
| With Titles for links on (web): each typed link and its page's title, once (not kept)                         | Links typed in the Android app (it reads pages itself), where a link ends up               |
| With telemetry on: timings, errors, screens loaded (no queries)                                               | Anything of the above it can't see                                                         |
| Feedback sent with Send feedback (app.ensydo.com only): its text, screenshot, the device info and email given | Anything not in the message; the sender's IP; which device holds the reply key             |

The privacy note (`PrivacyNote.svelte`, messages `privacy_*`, a dialog from the login screen and Settings) tells users this table in plain words, and Ensydo Sync's privacy policy (https://ensydo.com/privacy, `apps/site/src/views/Privacy.astro`) says it too: change them with the table.

Not in scope: hiding metadata, or protecting against a malicious server that ships modified client code. That would need signed, separately distributed clients, e.g. the Android app.

## Invariants

What every change keeps true. Each is explained in its area's file; [AGENTS.md](../AGENTS.md) has the working rules around them.

- **The server never sees plaintext content or keys** and never needs them to work: it authenticates, stores ciphertext and hands out what changed. The opt-in exceptions are in the table above.
- **All client crypto goes through the kernel** (`crates/ensydo-kernel`, `sodium.rs`: libsodium's calls on RustCrypto; `@ensydo/kernel` in TS). The Android Keystore and Electron's safeStorage only wrap keys the kernel made.
- **Clients merge, the server doesn't:** fields merge by HLC time on the client ([records](architecture/records.md#records)); the server only accepts a write whose `base_seq` matches ([sync](architecture/sync.md)).
- **Data is never lost:** formats are migrated, not dropped; a purge wins on the server, but a device keeps what it changed and hadn't synced ([records](architecture/records.md#records)); a restored database heals through the sync epoch ([sync](architecture/sync.md)).
- **Every client works offline and without a server:** start, unlock and editing never wait for the network; sync is an add-on.
- **One core for every client:** the web app, desktop and the extension run the web build; the Android app runs the Rust core natively; the CLI runs core in Node. Logic that more than one client needs lives in core.

## Areas

| File                                                       | What it covers                                                                                                           |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [Keys and records](architecture/records.md)                | Keys, the record format, merging, trash, purging and moves                                                               |
| [Sync](architecture/sync.md)                               | Pull and push, the sync epoch, when devices sync, the engine, local state; limits; paid sync                             |
| [Sharing, profiles and agents](architecture/sharing.md)    | Identity, invitations, members and owners, key rotation, deleted accounts, pending shares; profiles; agents and API keys |
| [Auth](architecture/auth.md)                               | Logins (password, passkeys), sessions, unlock, re-authentication                                                         |
| [Attachments and link titles](architecture/attachments.md) | Encrypted files, storage and quotas; titles for typed links                                                              |
| [External calendars](architecture/calendars.md)            | ICS subscriptions fetched through the server, expansion on the client                                                    |
| [Dates, reminders and activity](architecture/reminders.md) | Due dates and reminders, server-sent reminder pushes, activity notifications and history                                 |
| [Backups](architecture/backups.md)                         | The client's encrypted backups (web, Android, desktop)                                                                   |
| [Web client](architecture/web.md)                          | The SvelteKit SPA: routes, service worker and updates, views, settings, offline start                                    |
| [Android app](architecture/android.md)                     | Compose over the Rust core, the watch app, instant sync                                                                  |
| [iOS app](architecture/ios.md)                             | SwiftUI over the Rust core: first version, simulator only                                                                |
| [Desktop app](architecture/desktop.md)                     | Electron shell at app://local: sign-in, vault, quick entry, tray, backups, packaging                                     |
| [Browser extension](architecture/extension.md)             | The web clipper: the web build plus a service worker                                                                     |
| [CLI](architecture/cli.md)                                 | The `ensydo` command line client and its MCP server                                                                      |
| [Telemetry](architecture/telemetry.md)                     | What is measured, how it is kept free of content                                                                         |
| [Server and deployment](architecture/server.md)            | Server tables, the Docker image, backups of the database, several instances                                              |

## Keeping these files current

- They describe how things are now. Why something is the way it is, and what it was before, goes into [decisions](decisions/) (one file per decision); the area's file may link to it.
- A new area gets its own file and a row above. Keep this page short: it's read before any change.
