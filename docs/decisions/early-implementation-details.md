# Early implementation details

- **TypeScript is pinned to 6.0.x**, not 7.
  **Why:** SvelteKit, svelte-check and typescript-eslint declare `typescript ^6` (or `<6.1`) as their peer dependency.
- **The local IndexedDB database is per user (named after the user ID)**, and the last `/api/me` response and the key blob are cached, so the app opens offline.
  **Why:** another login on the same browser must never see a different user's data, and an installed PWA has to start without a network.
