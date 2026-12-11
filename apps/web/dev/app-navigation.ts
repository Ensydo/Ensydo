// What `$app/navigation` (and `$app/state`: app-state.ts) resolve to in the `client` unit tests (vitest.config.ts):
// SvelteKit's plugin isn't loaded there, and the client environment won't transform a module
// whose imports don't resolve, even when the test mocks them (vi.mock). Tests give their own.
export {};
