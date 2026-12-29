/**
 * Which repo paths each check (e2e, visual, motion) can't see (UNSEEN), for the pull-request
 * plan (pr-gates.ts).
 */

/**
 * The Rust workspace's parts in the app's image (RTiwfx33): the server (ensydo-server) and the
 * web app's kernel (ensydo-wasm and the crates it builds), with the workspace's lockfile and
 * toolchain; not their tests (Rust, and the server's TypeScript ones in ts-tests/) or docs.
 * affected.ts runs the whole e2e suite on them.
 */
export const SHIPPED_CRATES =
  /^crates\/(Cargo\.(toml|lock)$|rust-toolchain\.toml$|ensydo-(kernel|types|wasm|server)\/(?!tests\/|ts-tests\/|.*\.md$))/;

/** Repo paths no check sees: other apps, the release tooling, docs, unit tests (UNSEEN). */
const UNSEEN_BY_ALL = [
  /^docs\//,
  /\.md$/,
  // The feature-parity manifest (8ALs0c9Z): only packages/release reads it.
  /^features\//,
  /^apps\/(site|desktop|extension)\//,
  // The CLI's dev scripts (load data, write the docs' MCP tool list): no check runs them.
  /^apps\/cli\/dev\//,
  // The icon's and fonts' sources: the checks see the files `pnpm assets` writes into the apps.
  /^assets\//,
  /^packages\/release\//,
  // The other workflows (ci.yml's own changes run every part: pr-gates.ts OWN_WORKFLOW).
  /^\.github\/workflows\/(release|nightly|android-unit|android-startspike|native-app|native-inspect|native-meaning-measure|ios|ios-inspect|rust|api|onnxruntime|onnxruntime-advisories)\.yml$/,
  // The Rust workspace's parts the app's image doesn't hold (rust.yml checks them): the image is
  // the Rust server and the web on the Rust kernel (RTiwfx33, SHIPPED_CRATES), the rest isn't.
  // Not its build output (target/, gitignored, so in no diff): the CLI reads the kernel from there.
  /^crates\/(?!target\/|Cargo\.(toml|lock)$|rust-toolchain\.toml$|ensydo-(kernel|types|wasm|server)\/(?!tests\/|ts-tests\/|.*\.md$))/,
  // The native start spike (MAUZHD3D): a project of its own, android-startspike.yml runs it.
  /^apps\/android\/startspike\//,
  // Our own ONNX Runtime for Android (rOhEQvBu): onnxruntime.yml builds it.
  /^dev\/onnxruntime\//,
  // The native app (YAFjltcK): a build of its own, native-app.yml runs it.
  /^apps\/android\/native\//,
  // The iOS app (K5EMCfye): a build of its own, ios.yml runs it.
  /^apps\/ios\//,
  // The pull-request tools (packages/release src/pr.ts, affected-specs.ts) run nothing a check sees.
  /^dev\/(pr|affected-specs)$/,
  /^\.(claude|githooks)\//,
  /^renovate\.json$/,
  // knip's config: which files knip reads, nothing any check runs.
  /^knip\.jsonc$/,
  // Vitest's; Playwright's are .spec.ts.
  /\.test\.ts$/,
];
const E2E_SPECS = /^apps\/web\/e2e\/.*\.spec\.ts$/;
/** The Android and watch apps: no browser check plays them. */
const ANDROID_APP = /^apps\/android\//;
const MOTION = /^apps\/web\/(e2e-motion\/|playwright\.motion\.config\.ts$)/;
const SCREENSHOTS = /^apps\/web\/(e2e-screenshots\/|playwright\.screenshots\.config\.ts$)/;
/** Updating from the last releases: the nightly's `releases` job alone. */
const RELEASES = /^apps\/web\/(e2e-releases\/|playwright\.releases\.config\.ts$)/;
/** The real clients together: the nightly's `real-clients` job alone. */
const REAL_CLIENTS = /^apps\/web\/(e2e-real-clients\/|playwright\.real-clients\.config\.ts$)/;
const MARKETING = /^apps\/web\/(e2e-marketing\/|playwright\.marketing\.config\.ts$)/;
/**
 * /dev labs (1ur0Fwd4): their routes and the lab list Settings › Developer links (lib/dev-labs.ts,
 * plain data: unseen.test.ts holds it to that). Not the labs a spec opens (`/dev/<name>` anywhere
 * in a spec folder or Playwright config: unseen.test.ts fails when one is missing here), and not
 * what the app or those labs import (the tuners +layout.svelte loads over the real app, LabStage:
 * the import scan keeps them seen).
 */
const LABS = [
  /^apps\/web\/src\/routes\/dev\/(?!(diagram|motion|motion-conform|row-wrap)\/)/,
  /^apps\/web\/src\/lib\/dev-labs\.ts$/,
];

/**
 * What a check can't see: repo paths whose changes can't change its result. A pull request runs
 * screenshots and motion:check only when it changed something they see (pr-gates.ts), and the
 * motion scope reads the tree without them. A path not listed counts, so a new folder is checked
 * until it's added here. unseen.test.ts fails when a file a check sees imports one it can't see.
 * - e2e: the app (web, server, core, client), apps/cli (agents.spec drives its source) and
 *   e2e-marketing's demo data (calendar-view.spec).
 * - visual (motion:check, screenshots, card-frames on Android): the app; screenshots sign up a
 *   demo user on the server, so it counts. Its emulator part runs only for what
 *   motion-gating.ts ANDROID_SEES names.
 * - motion: the web app only: every e2e-motion spec answers /api/** itself (stage.ts).
 * None of them sees the /dev labs no spec opens (LABS).
 */
export const UNSEEN: Record<string, RegExp[]> = {
  // (Not e2e-marketing: calendar-view.spec plays its demo data.)
  e2e: [...UNSEEN_BY_ALL, ANDROID_APP, ...LABS, MOTION, SCREENSHOTS, RELEASES, REAL_CLIENTS],
  visual: [
    ...UNSEEN_BY_ALL,
    ANDROID_APP,
    ...LABS,
    E2E_SPECS,
    MARKETING,
    RELEASES,
    REAL_CLIENTS,
    /^apps\/cli\//,
  ],
  motion: [
    ...UNSEEN_BY_ALL,
    ANDROID_APP,
    ...LABS,
    E2E_SPECS,
    SCREENSHOTS,
    MARKETING,
    RELEASES,
    REAL_CLIENTS,
    /^apps\/cli\//,
    /^crates\/ensydo-server\//,
  ],
};
