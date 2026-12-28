/**
 * What GitHub's CI (.github/workflows/ci.yml, bCYc3fwG) runs for a pull request, a merge-queue
 * group or a push to main: the e2e specs the diff can break (affected.ts, with the nightly coverage
 * map), whether the screenshots run, what motion:check plays, whether the Android emulator runs and
 * whether @ensydo/kernel's tests run on the Rust kernel (`kernel_tests`), and whether the Rust
 * workspace's fmt, clippy and tests run (`rust`).
 * Only the diff base..head decides: no forge, no commit statuses, no carried passes, so a fork's
 * pull request gets the same answer as a maintainer's. `full`
 * (the nightly, a release) runs all of it.
 *
 *   node packages/release/src/cli.ts pr-gates <base> <head> [--map <file>] [--full] [--push | --next]
 *
 * Writes its outputs (`e2e`, `e2e_specs`, `e2e_shards`, `screenshots`, `motion`, `motion_scope`,
 * `motion_surfaces`, `motion_specs`, `motion_shards`, `android`, `native`, `kernel_tests`, `rust`,
 * `tokens`, `next`) to $GITHUB_OUTPUT and why to $GITHUB_STEP_SUMMARY.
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
import { NATIVE_FIXED, nativeInputs, pathPattern } from './native-sees.ts';
import { UNSEEN } from './unseen.ts';

/** GitHub's CI itself: a change to it runs every part, the whole e2e suite and the emulator too. */
const OWN_WORKFLOW = /^\.github\/(workflows\/ci\.yml|actions\/)/;

/**
 * What @ensydo/kernel's tests see (ci.yml `kernel-tests`): the package and its test support, on
 * `ensydo-wasm` and the crates it builds (its entry points are checked against its exports), and
 * the dependencies they install. Not the Rust server, which they don't build, nor the crates' docs.
 */
export const KERNEL_TESTS_SEE = [
  /^packages\/(kernel|test-support)\//,
  /^crates\/(?!ensydo-server\/|docs\/|AGENTS\.md$)/,
  /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/,
];

/**
 * What the Rust workspace's fmt, clippy and tests (ci.yml `rust-lint`, `rust-test`) see: the
 * workspace, its docs too (a doc test can include them), and the server's migrations in it, which
 * ensydo-server's build embeds. Under `gate`, so the merge queue runs them on the group's commit:
 * two pull requests each green alone can't break the workspace's build on main. Also the Android
 * app's `CoreReaders.kt`, which ensydo-core-uniffi's `readers` test makes and checks.
 */
export const RUST_SEES = [
  /^crates\//,
  /^apps\/android\/native\/app\/src\/main\/java\/com\/ensydo\/nativeapp\/core\/CoreReaders\.kt$/,
];

/**
 * What the native Android app's jobs see (native-app.yml, YAFjltcK): what they build from, derived
 * from the build graphs (native-sees.ts: the crates the core, the server and the CLI's kernel build
 * from in `cargo metadata`; the Gradle build's projects and scripts; the CLI's workspace packages),
 * the Cargo and pnpm workspaces' root files, crates/dev's scripts, the Dockerfile whose last stage
 * runs the server, and the workflow itself. Not the crates none of them builds (ensydo-core-wasm,
 * ensydo-sync-e2e), nor the crates' docs.
 */
export const NATIVE_SEES = (() => {
  const { crates, gradle, js } = nativeInputs();
  return [...crates, ...gradle, ...js, ...NATIVE_FIXED].map(pathPattern);
})();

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
  /** @ensydo/kernel's tests (on the Rust kernel) */
  kernel_tests: boolean;
  /** The Rust workspace's fmt, clippy and tests (`cargo test --workspace`) */
  rust: boolean;
  /** The native Android theme against the web CSS (ci.yml `tokens`) */
  tokens: boolean;
  /** next's fast run (`nextPlan`): e2e without the restart */
  next: boolean;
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

/**
 * motion:check's shards: all of it in 4, what a change reaches in 2. In 2, all of it took 20–24 min
 * and was a full run's last job; on a runner four times as slow it ran out of its 35 min (xDzlhfj8).
 */
export function motionShardsFor(motion: Pick<Plan['motion'], 'run' | 'scope'>): number[] {
  const n = !motion.run ? 0 : motion.scope === 'all' ? 4 : 2;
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
  {
    full = false,
    push = false,
    next = false,
  }: { full?: boolean; push?: boolean; next?: boolean } = {},
): Plan {
  if (next && !full) return nextPlan();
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

  const forKernel = changed.filter((f) => KERNEL_TESTS_SEE.some((re) => re.test(f)));
  const kernel_tests = full || own.length > 0 || forKernel.length > 0;
  why.push(
    kernel_tests
      ? `kernel tests: ${full ? 'full run' : own.length ? 'CI changed' : `changed: ${forKernel.slice(0, 3).join(', ')}`}`
      : 'kernel tests: neither the kernel nor its crates changed',
  );

  const forWorkspace = changed.filter((f) => RUST_SEES.some((re) => re.test(f)));
  const rust = full || own.length > 0 || forWorkspace.length > 0;
  why.push(
    rust
      ? `rust: ${full ? 'full run' : own.length ? 'CI changed' : `changed: ${forWorkspace.slice(0, 3).join(', ')}`}`
      : 'rust: neither the crates nor the migrations changed',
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
    kernel_tests,
    rust,
    tokens,
    next: false,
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
    kernel_tests: false,
    rust: false,
    tokens: false,
    next: false,
    why: [
      `e2e, screenshots, motion, android, native app, kernel tests, rust, tokens, e2e on Rust: skipped (${why})`,
    ],
  };
}

/**
 * The core web specs of next's one e2e shard: signing in, adding, editing and completing a task,
 * unlocking a second device, and changes reaching it.
 */
export const NEXT_SPECS = [
  'e2e/auth.spec.ts',
  'e2e/inbox-quick-add.spec.ts',
  'e2e/instant-edits.spec.ts',
  'e2e/live-sync.spec.ts',
  'e2e/own-edits.spec.ts',
];

/**
 * A push to `next`, the branch many agents push to and that lands on main in batches: a fast run
 * that finds a broken commit early. It replaces nothing: the pull request that lands the batch runs its
 * own checks. The same parts whatever changed: of the pushes that wait for a run only the newest
 * gets one, so a push's own diff would leave the others' unchecked.
 */
function nextPlan(): Plan {
  return {
    e2e: 'some',
    e2eSpecs: NEXT_SPECS,
    shards: [1],
    screenshots: false,
    motion: { run: false, scope: 'all', surfaces: '', specs: '' },
    android: false,
    native: true,
    kernel_tests: true,
    rust: true,
    tokens: false,
    next: true,
    why: [
      `e2e: the core specs (${NEXT_SPECS.join(', ')})`,
      'native app: its unit tests and the release APK on an emulator, always on next',
      'kernel tests, rust: always on next',
      'screenshots, motion, android, tokens: skipped (the pull request to main runs what the diff reaches)',
    ],
  };
}

/** `pr-gates <base> <head> [--map <file>] [--full] [--push | --next]`; an empty base means no diff. */
export function parseArgs(argv: string[]): {
  base: string;
  head: string;
  map?: string;
  full: boolean;
  push: boolean;
  next: boolean;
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
    next: argv.includes('--next'),
  };
}

/** The parts every run has (besides plan): the checks, the unit and server tests, the images. */
const ALWAYS_RUN = [
  'check',
  'test-rust-server',
  'test-web',
  'test-rest',
  'test-coverage',
  'image-server',
  'image-web',
  'image-site',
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
  const motionShards = motionShardsFor(p.motion);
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
    motion_shards: JSON.stringify(motionShards),
    motion_shard_count: String(motionShards.length),
    android: String(p.android),
    native: String(p.native),
    kernel_tests: String(p.kernel_tests),
    rust: String(p.rust),
    tokens: String(p.tokens),
    next: String(p.next),
  };
}

/** cli.ts `pr-gates <base> <head> [--map <file>] [--full]`. */
export function main(argv: string[], env: NodeJS.ProcessEnv = process.env): number {
  const { base, head, map: file, full, push, next } = parseArgs(argv);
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
  const p = plan(changed, sel, tree, { full: full || (!baseSha && !next), push, next });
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
