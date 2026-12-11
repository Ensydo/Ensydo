# Shared account flows and one typed client

- **Login, key blob, session-bound unlock, identity and share acceptance live once in `packages/core/src/account.ts`;** the web app and the CLI call it.
  **Why:** both had their own copy, and a fix in one (key blob conflicts, which shares to accept) silently missed the other.
- **The CLI uses the typed Hono client from `packages/client`,** as the web app does, instead of string paths.
  **Why:** a changed route fails the CLI's type check. The package imports the server's types only (`import type`), so the CLI bundle has no server code; `apps/server/test/cli.test.ts` imports the CLI by relative path so the packages don't form a cycle.
- **Recovery keys use `@scure/base`'s Crockford base32** instead of our own encoder.
  **Why:** no hand-written encodings (see AGENTS.md).
