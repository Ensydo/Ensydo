/**
 * What GitHub's CI (.github/workflows/ci.yml, bCYc3fwG) runs for a pull request, a merge-queue
 * group or a push to main: the e2e specs the diff can break (affected.ts, with the nightly coverage
 * map), whether the screenshots run, what motion:check plays, whether the Android emulator runs and
 * whether the core's tests run on the Rust kernel (the WASM shim), whether the Rust workspace's
 * fmt, clippy and tests run (`rust`), and whether the web e2e suite runs on the kernel too.
 * Only the diff base..head decides: no forge, no commit statuses, no carried passes, so a fork's
 * pull request gets the same answer as a maintainer's. `full`
 * (the nightly, a release) runs all of it.
 *
 *   node packages/release/src/cli.ts pr-gates <base> <head> [--map <file>] [--full]
 *
 * Writes its outputs (`e2e`, `e2e_specs`, `e2e_shards`, `screenshots`, `motion`, `motion_scope`,
 * `motion_surfaces`, `motion_specs`, `android`, `native`, `shim`, `rust`, `rust_e2e`, `full_rust_e2e`, `tokens`) to $GITHUB_OUTPUT and why to
 * $GITHUB_STEP_SUMMARY.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { readMap, type CoverageMap, type Selection } from './affected.ts';
import { affected } from './affected-specs.ts';
import { Git } from './git.ts';
import {
  ANDROID_SEES,
  forPush,
  gitTree,
  pickMotion,
  pickOutputs,
  type MotionPick,
  type Tree,
} from './motion-gating.ts';
import { UNSEEN } from './unseen.ts';

/**
 * What the web app on the Rust kernel (ENSYDO_CORE=rust, ci.yml `e2e-rust`) is made of besides the
 * app itself: the kernel, its WASM binding and shim, the switch in the web's build, and the stack
 * its jobs start. A change to CI itself runs it too (`own`), as it does the shim.
 */
const RUST_E2E_SEES = [
  /^\.github\/actions\/stack\//,
  /^crates\/(Cargo\.(toml|lock)|rust-toolchain\.toml)$/,
  /^crates\/ensydo-(kernel|types|wasm)\//,
  /^apps\/web\/vite\.config\.ts$/,
];

/** What the full Rust stack adds to `RUST_E2E_SEES`: the Rust server and the schema it runs. */
const FULL_RUST_E2E_SEES = [
  ...RUST_E2E_SEES,
  /^crates\/ensydo-server\//,
  /^apps\/server\/migrations\//,
  /^apps\/web\/e2e\/(dogfood|server-restart|sync-scenarios)\.spec\.ts$/,
];

/** GitHub's CI itself: a change to it runs every part, the whole e2e suite and the emulator too. */
const OWN_WORKFLOW = /^\.github\/(workflows\/ci\.yml|actions\/)/;

/**
 * What the shim's run sees (crates/AGENTS.md, "The WASM shim"): `packages/core`'s tests on
 * `ensydo-wasm` and the crates it builds, and the dependencies both install. Not the Rust server,
 * which the shim doesn't build, nor the crates' docs.
 */
export const SHIM_SEES = [
  /^packages\/core\//,
  /^crates\/(?!ensydo-server\/|docs\/|AGENTS\.md$)/,
  /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/,
];

/**
 * What the Rust workspace's fmt, clippy and tests (ci.yml `rust-lint`, `rust-test`) see: the
 * workspace, its docs too (a doc test can include them), and the server's migrations, which
 * ensydo-server's build embeds. Under `gate`, so the merge queue runs them on the group's commit:
 * two pull requests each green alone can't break the workspace's build on main.
 */
export const RUST_SEES = [/^crates\//, /^apps\/server\/migrations\//];

/**
 * What the native Android app's smoke run sees (native-app.yml, YAFjltcK): the app, the Capacitor
 * app's shared Kotlin it builds on, the crates (the core it binds, the Rust server it signs in to),
 * the CLI (its second device) with the packages it builds from and the dependencies, the server's
 * migrations and the Dockerfile whose last stage runs it, and the workflow itself. (`@ensydo/server` is only the client's types: not seen.)
 */
export const NATIVE_SEES = [
  /^apps\/android\/native\//,
  /^apps\/android\/android\/(shared\/|variables\.gradle$)/,
  /^crates\/(?!docs\/|AGENTS\.md$)/,
  /^apps\/cli\//,
  /^packages\/(core|client)\//,
  /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/,
  /^apps\/server\/migrations\//,
  /^Dockerfile$/,
  /^\.github\/workflows\/native-app\.yml$/,
];

/**
 * What the native Android theme's check (ci.yml `tokens`) sees: the web CSS and the file that
 * lists it, the tint table that makes tints.css, the motion tokens, the generator and its output, and the
 * dependencies (Tailwind's and Playwright's versions). A change to CI itself runs it too (`own`).
 */
export const TOKENS_SEE = [
  /^apps\/web\/src\/routes\/[^/]+\.css$/,
  /^apps\/web\/src\/routes\/\+layout\.svelte$/,
  /^apps\/web\/src\/lib\/tints\.ts$/,
  /^apps\/web\/src\/lib\/motion\/tokens\.ts$/,
  /^apps\/android\/native\/tokens\//,
  /^apps\/android\/native\/app\/src\/main\/java\/com\/ensydo\/nativeapp\/ui\/tokens\//,
  /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/,
  /^apps\/web\/package\.json$/,
];

export interface Plan {
  /** none: no spec can break; some: `e2eSpecs`; all: the whole suite */
  e2e: 'none' | 'some' | 'all';
  /** Playwright's file filters, from apps/web (`e2e/x.spec.ts`) */
  e2eSpecs: string[];
  /** The e2e job's shards: [1..n] */
  shards: number[];
  screenshots: boolean;
  motion: { run: boolean; scope: string; surfaces: string; specs: string };
  android: boolean;
  /** The native Android app's smoke run on an emulator (native-app.yml), a gate like `android` */
  native: boolean;
  /** The core's tests on the Rust kernel (the WASM shim), every one of which must pass */
  shim: boolean;
  /** The Rust workspace's fmt, clippy and tests (`cargo test --workspace`) */
  rust: boolean;
  /**
   * The whole web e2e suite on the Rust kernel too (crates/AGENTS.md, "The WASM shim"), a gate on
   * pull requests like `e2e`. In full runs and when the kernel, its shim or the switch changed.
   */
  rustE2e: boolean;
  /**
   * The whole web e2e suite on the full Rust stack (ci.yml `e2e-full-rust`, rNnIhgCz): the Rust
   * server serving the web app on the Rust kernel. Not a gate yet. When what `rustE2e` sees, the
   * Rust server or the migrations changed, and in full runs.
   */
  fullRustE2e: boolean;
  /** The native Android theme against the web CSS (ci.yml `tokens`) */
  tokens: boolean;
  /** One line per part: what runs and why */
  why: string[];
}

/**
 * Shards for a spec count: a few specs in one job (the image and stack take ~4 min each), the
 * whole suite in 8 (in 4, a shard's specs took 12–16 min after ~2 min of starting the stack).
 */
export function shardsFor(e2e: Plan['e2e'], specs: number): number[] {
  const n =
    e2e === 'none' ? 0 : e2e === 'all' || specs > 32 ? 8 : specs > 16 ? 4 : specs > 6 ? 2 : 1;
  return Array.from({ length: n }, (_, i) => i + 1);
}

const seenBy = (context: keyof typeof UNSEEN, changed: string[]) =>
  changed.filter((f) => !UNSEEN[context]!.some((re) => re.test(f)));

const fromWeb = (p: string) => p.replace(/^apps\/web\//, '');

/**
 * The plan for `changed` (base..head's paths, both sides of a rename), with e2e's selection
 * (null: no diff to select from, the whole suite) and the head's tree for motion's import scan.
 */
export function plan(
  changed: string[],
  sel: Selection | null,
  tree: Tree,
  { full = false, push = false }: { full?: boolean; push?: boolean } = {},
): Plan {
  if (push && !full) return pushPlan();
  const why: string[] = [];
  // e2e: affected.ts's selection, which knows what reaches the suite (the map, the server's
  // routes, messages, the whole-suite paths).
  let e2e: Plan['e2e'];
  let e2eSpecs: string[] = [];
  const own = changed.filter((f) => OWN_WORKFLOW.test(f));
  if (own.length && !full) {
    e2e = 'all';
    why.push(`e2e: the whole suite (CI changed: ${own.slice(0, 2).join(', ')})`);
  } else if (full || !sel) {
    e2e = 'all';
    why.push(`e2e: the whole suite (${full ? 'full run' : 'no diff to select from'})`);
  } else if (sel.all.length) {
    e2e = 'all';
    why.push(`e2e: the whole suite (${sel.all.slice(0, 3).join('; ')})`);
  } else if (sel.specs.size) {
    e2e = 'some';
    e2eSpecs = [...sel.specs.keys()].sort().map(fromWeb);
    why.push(
      `e2e: ${e2eSpecs.length} spec files (${e2eSpecs.slice(0, 5).join(', ')}${e2eSpecs.length > 5 ? ', …' : ''})`,
    );
  } else {
    e2e = 'none';
    why.push('e2e: nothing the suite sees changed');
  }

  const visual = seenBy('visual', changed);
  const screenshots = full || visual.length > 0;
  why.push(
    screenshots
      ? `screenshots: ${full ? 'full run' : `changed: ${visual.slice(0, 3).join(', ')}`}`
      : 'screenshots: nothing they see changed',
  );

  // motion: a push's set (the smoke scenarios and conformance specs), narrowed to a surface when
  // only its files changed (motion-gating.ts); everything, bug guards too, in a full run.
  let motion: Plan['motion'] = { run: false, scope: 'all', surfaces: '', specs: '' };
  const forMotion = seenBy('motion', changed);
  if (full) {
    motion = { run: true, ...pickOutputs({ all: 'full run' }) };
    why.push('motion: all of motion:check (full run)');
  } else if (forMotion.length) {
    let pick: MotionPick;
    try {
      pick = pickMotion(forMotion, tree);
    } catch (err) {
      pick = { all: `can't read the commit's files: ${String(err).split('\n')[0]}` };
    }
    const played = forPush(pick);
    motion = { run: true, ...pickOutputs(played) };
    why.push(
      `motion: ${'all' in pick ? `the push set (${pick.all})` : `the ${motion.surfaces || 'listed'} scenarios`}: ${motion.specs}`,
    );
  } else why.push('motion: nothing it sees changed');

  const forAndroid = changed.filter((f) => ANDROID_SEES.some((re) => re.test(f)));
  const android = full || own.length > 0 || forAndroid.length > 0;
  why.push(
    android
      ? `android: ${full ? 'full run' : own.length ? 'CI changed' : `changed: ${forAndroid.slice(0, 3).join(', ')}`}`
      : 'android: nothing the emulator sees changed',
  );

  const forNative = changed.filter((f) => NATIVE_SEES.some((re) => re.test(f)));
  const native = full || own.length > 0 || forNative.length > 0;
  why.push(
    native
      ? `native app: ${full ? 'full run' : own.length ? 'CI changed' : `changed: ${forNative.slice(0, 3).join(', ')}`}`
      : 'native app: nothing its smoke run sees changed',
  );

  const forShim = changed.filter((f) => SHIM_SEES.some((re) => re.test(f)));
  const shim = full || own.length > 0 || forShim.length > 0;
  why.push(
    shim
      ? `shim: ${full ? 'full run' : own.length ? 'CI changed' : `changed: ${forShim.slice(0, 3).join(', ')}`}`
      : 'shim: neither the core nor the kernel changed',
  );

  const forWorkspace = changed.filter((f) => RUST_SEES.some((re) => re.test(f)));
  const rust = full || own.length > 0 || forWorkspace.length > 0;
  why.push(
    rust
      ? `rust: ${full ? 'full run' : own.length ? 'CI changed' : `changed: ${forWorkspace.slice(0, 3).join(', ')}`}`
      : 'rust: neither the crates nor the migrations changed',
  );

  const forRust = changed.filter((f) => RUST_E2E_SEES.some((re) => re.test(f)));
  const rustE2e = full || own.length > 0 || forRust.length > 0;
  why.push(
    rustE2e
      ? `e2e on the Rust kernel: ${full ? 'full run' : own.length ? 'CI changed' : `changed: ${forRust.slice(0, 3).join(', ')}`}`
      : 'e2e on the Rust kernel: neither the kernel nor its shim changed',
  );

  const forFullRust = changed.filter((f) => FULL_RUST_E2E_SEES.some((re) => re.test(f)));
  const fullRustE2e = full || own.length > 0 || forFullRust.length > 0;
  why.push(
    fullRustE2e
      ? `e2e on the full Rust stack: ${full ? 'full run' : own.length ? 'CI changed' : `changed: ${forFullRust.slice(0, 3).join(', ')}`}`
      : 'e2e on the full Rust stack: neither the Rust server nor the kernel changed',
  );

  const forTokens = changed.filter((f) => TOKENS_SEE.some((re) => re.test(f)));
  const tokens = full || own.length > 0 || forTokens.length > 0;
  why.push(
    tokens
      ? `tokens: ${full ? 'full run' : own.length ? 'CI changed' : `changed: ${forTokens.slice(0, 3).join(', ')}`}`
      : 'tokens: neither the web CSS nor the Android theme changed',
  );

  return {
    e2e,
    e2eSpecs,
    shards: shardsFor(e2e, e2eSpecs.length),
    screenshots,
    motion,
    android,
    native,
    shim,
    rust,
    rustE2e,
    fullRustE2e,
    tokens,
    why,
  };
}

/**
 * A push to main: the merge queue ran the browser gates on this exact commit (its group's head),
 * so main's run keeps only the always-on jobs. Only when ci.yml's `reuse` found no passed run of
 * the commit (the queue bypassed, GitHub's API failing): otherwise nothing runs but `warm`.
 */
function pushPlan(): Plan {
  const why = "main's push: the merge queue checked this commit";
  return {
    e2e: 'none',
    e2eSpecs: [],
    shards: [],
    screenshots: false,
    motion: { run: false, scope: 'all', surfaces: '', specs: '' },
    android: false,
    native: false,
    shim: false,
    rust: false,
    rustE2e: false,
    fullRustE2e: false,
    tokens: false,
    why: [
      `e2e, screenshots, motion, android, native app, shim, rust, tokens, e2e on Rust: skipped (${why})`,
    ],
  };
}

/** `pr-gates <base> <head> [--map <file>] [--full] [--push]`; an empty base means no diff. */
export function parseArgs(argv: string[]): {
  base: string;
  head: string;
  map?: string;
  full: boolean;
  push: boolean;
} {
  const pos: string[] = [];
  let map: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--map') map = argv[++i];
    else if (!argv[i]!.startsWith('--')) pos.push(argv[i]!);
  }
  return {
    base: pos[0] ?? '',
    head: pos[1] || 'HEAD',
    map,
    full: argv.includes('--full'),
    push: argv.includes('--push'),
  };
}

/** The parts every run has (besides plan): the checks, the unit and server tests, the images. */
const ALWAYS_RUN = [
  'check',
  'test-server',
  'test-rust-server',
  'test-web',
  'test-rest',
  'test-coverage',
  'image-server',
  'image-web',
  'image',
];

/**
 * ci.yml's `gate`: the jobs it waits for (`toJSON(needs)`) are green when each passed or was
 * skipped by the plan; plan, check, the unit and server tests (test-*) and the image (image-*) never skip, so
 * skipped there means they didn't run.
 * Except in a merge group whose files its pull request's run already passed, or main's push whose
 * commit its merge group's run passed (`reuse` names that run, same-tree.ts): then everything else
 * may skip, but nothing may fail. `reuse` runs on every
 * event and must pass: had it failed, every job below plan, check and image would have skipped.
 */
export function verdict(
  needs: Record<string, { result: string; outputs?: Record<string, string> }>,
): string[] {
  const always = new Set([
    'reuse',
    ...(needs.reuse?.outputs?.pr_run ? [] : ['plan', ...ALWAYS_RUN]),
  ]);
  return Object.entries(needs)
    .filter(([job, { result }]) =>
      always.has(job) ? result !== 'success' : result !== 'success' && result !== 'skipped',
    )
    .map(([job, { result }]) => `${job}: ${result}`);
}

/** cli.ts `gate-verdict`: reads RESULTS (`toJSON(needs)`), exit 1 when a part isn't green. */
export function verdictMain(env: NodeJS.ProcessEnv = process.env): number {
  const needs = JSON.parse(env.RESULTS || '{}') as Parameters<typeof verdict>[0];
  for (const [job, { result }] of Object.entries(needs)) console.log(`${job}: ${result}`);
  const bad = verdict(needs);
  if (!Object.keys(needs).length) bad.push('no jobs given (RESULTS)');
  if (bad.length) console.log(`::error::red or not run: ${bad.join(', ')}`);
  else if (needs.reuse?.outputs?.pr_run)
    console.log(`all green: run ${needs.reuse.outputs.pr_run} passed these files`);
  else console.log('all green');
  return bad.length ? 1 : 0;
}

/** The plan's outputs, as the workflow reads them. */
export function outputs(p: Plan): Record<string, string> {
  return {
    e2e: p.e2e,
    e2e_specs: p.e2eSpecs.join(' '),
    e2e_shards: JSON.stringify(p.shards),
    e2e_shard_count: String(p.shards.length),
    screenshots: String(p.screenshots),
    motion: String(p.motion.run),
    motion_scope: p.motion.scope,
    motion_surfaces: p.motion.surfaces,
    motion_specs: p.motion.specs,
    android: String(p.android),
    native: String(p.native),
    shim: String(p.shim),
    rust: String(p.rust),
    rust_e2e: String(p.rustE2e),
    full_rust_e2e: String(p.fullRustE2e),
    tokens: String(p.tokens),
  };
}

/** cli.ts `pr-gates <base> <head> [--map <file>] [--full]`. */
export function main(argv: string[], env: NodeJS.ProcessEnv = process.env): number {
  const { base, head, map: file, full, push } = parseArgs(argv);
  const git = new Git();
  const headSha = git.commit(head);
  if (!headSha) throw new Error(`unknown head ${head}`);
  const baseSha = base ? git.commit(base) : null;
  let map: CoverageMap | null = null;
  if (file && existsSync(file)) {
    try {
      map = readMap(readFileSync(file));
    } catch (err) {
      console.log(
        `the coverage map ${file} doesn't read (${String(err)}): app changes run the whole suite`,
      );
    }
  } else if (!full) console.log('no coverage map: app changes run the whole suite');
  let changed: string[] = [];
  let sel: Selection | null = null;
  if (baseSha && !full) {
    changed = git
      .run('diff', '--name-status', '--no-renames', baseSha, headSha)
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split('\t')[1]!);
    sel = affected(git, baseSha, headSha, map);
  }
  const tree = gitTree({ git }, headSha, (p) => !UNSEEN.motion!.some((re) => re.test(p)));
  const p = plan(changed, sel, tree, { full: full || !baseSha, push });
  const out = outputs(p);
  const range = baseSha ? `${baseSha.slice(0, 8)}..${headSha.slice(0, 8)}` : headSha.slice(0, 8);
  console.log(
    `pr-gates ${range}: ${changed.length} files changed${map ? `, map of ${map.commit.slice(0, 8)} (${map.built.slice(0, 10)})` : ''}`,
  );
  for (const w of p.why) console.log(`  ${w}`);
  for (const [k, v] of Object.entries(out)) {
    console.log(`${k}=${v}`);
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${k}=${v}\n`);
  }
  if (env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      `### What this run checks (${range})\n\n${p.why.map((w) => `- ${w}`).join('\n')}\n${map ? `\nCoverage map of ${map.commit.slice(0, 8)}, built ${map.built.slice(0, 16)} UTC.\n` : '\nNo coverage map.\n'}`,
    );
  return 0;
}
