# Notes, merging and smaller stack choices

- **Tasks and notes share one record type, `item`, with a `kind` field.** The task description field is called `body` (Markdown) and doubles as note content.
  **Why:** like in TickTick, notes live in the same lists as tasks and can be converted, so they share lists, ordering, tags and search.
- **Merge strategy is chosen per field.** Mostly last write wins; `body` (notes and task descriptions) gets a three-way line merge against the last synced version. A CRDT only if live multi-user editing becomes a goal.
  **Why:** with last write wins, concurrent offline edits to a long note lose one side completely.
- **Payloads carry a `schema` version, and the client keeps the last synced version of the records it has changed.**
  **Why:** new merge strategies and fields can then be added without a data migration.
- **Valibot** validates API payloads and decrypted records.
  **Why:** decrypted data might come from an older client. Valibot is small and tree-shakeable.
- **Record IDs are random UUIDv4, not v7.**
  **Why:** v7 embeds the creation time, which the server would then see.
- **SvelteKit's built-in service worker instead of `@vite-pwa/sveltekit`.**
  **Why:** push and share-target handlers need custom code anyway, and caching the SPA shell is a few dozen lines.
- **Typed API calls via `hono/client`.**
  **Why:** the clients get types straight from the server routes, without a separate API spec.
- **All encryption and the sync engine live in `packages/core`**, behind a storage adapter (Dexie on the web, SQLite for the CLI).
  **Why:** the CLI, the Capacitor app and an MCP server can reuse it, and it's testable in Node.
- **Dexie; SQLite in WebAssembly is the fallback.**
  **Why:** Dexie is small and reactive. SQLite-WebAssembly would give identical storage on web, CLI and Capacitor, but costs about 1 MB and more setup. The storage adapter keeps the switch contained.
